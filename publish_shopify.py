#!/usr/bin/env python3
"""
Publish human-approved answers to Shopify blog articles.

Each brand has its own Shopify store. Answers route by brand field.
URL structure: <brand-domain>/faq/<seo-slug>

Setup:
1. Create a blog with handle 'faq' in each Shopify store
   (Settings > Blog > create blog named 'FAQ')
2. Set env vars per brand:
   SHOPIFY_MAMAEARTH_DOMAIN=mamaearth.myshopify.com
   SHOPIFY_MAMAEARTH_TOKEN=shpat_xxx
   SHOPIFY_MAMAEARTH_BLOG_ID=gid://shopify/Blog/xxx

Official docs:
- Shopify articleCreate: https://shopify.dev/docs/api/admin-graphql/latest/mutations/articleCreate
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import time
from pathlib import Path
from typing import List

import requests

PUBLISH_GAP_SECONDS = 600  # 10 minutes between articles
MAMAEARTH_NOT_ON_SHOPIFY = {"Mamaearth"}


SHOPIFY_API_VERSION = "2025-10"

# Each brand has its own Shopify store. Configure via env vars:
#   SHOPIFY_MAMAEARTH_DOMAIN, SHOPIFY_MAMAEARTH_TOKEN, SHOPIFY_MAMAEARTH_BLOG_ID
#   SHOPIFY_DRSHETHS_DOMAIN, SHOPIFY_DRSHETHS_TOKEN, SHOPIFY_DRSHETHS_BLOG_ID
#   etc.
BRAND_SHOPIFY_CONFIG = {
    "Mamaearth": {
        "domain": os.environ.get("SHOPIFY_MAMAEARTH_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_MAMAEARTH_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_MAMAEARTH_BLOG_ID", ""),
    },
    "Dr. Sheth's": {
        "domain": os.environ.get("SHOPIFY_DRSHETHS_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_DRSHETHS_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_DRSHETHS_BLOG_ID", ""),
    },
    "The Derma Co": {
        "domain": os.environ.get("SHOPIFY_THEDERMACO_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_THEDERMACO_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_THEDERMACO_BLOG_ID", ""),
    },
    "Aqualogica": {
        "domain": os.environ.get("SHOPIFY_AQUALOGICA_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_AQUALOGICA_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_AQUALOGICA_BLOG_ID", ""),
    },
    "BBlunt": {
        "domain": os.environ.get("SHOPIFY_BBLUNT_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_BBLUNT_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_BBLUNT_BLOG_ID", ""),
    },
}


def get_brand_config(brand: str, conn: sqlite3.Connection | None = None) -> dict:
    """Get Shopify config for a brand.
    Token priority: pipeline_config DB > env var > static config.
    """
    config = dict(BRAND_SHOPIFY_CONFIG.get(brand, {}))

    # Override token from pipeline_config DB if available
    if conn:
        key = f"shopify_token_{brand.lower().replace(' ', '_').replace('.', '')}"
        row = conn.execute("SELECT value FROM pipeline_config WHERE key = ?", (key,)).fetchone()
        if row and row[0]:
            config["token"] = row[0]

    if config.get("domain") and config.get("token") and config.get("blog_id"):
        return config
    # Fallback to generic env vars
    return {
        "domain": os.environ.get("SHOPIFY_STORE_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_ADMIN_ACCESS_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_BLOG_ID", ""),
    }


ARTICLE_CREATE_MUTATION = """
mutation ArticleCreate($blogId: ID!, $article: ArticleCreateInput!) {
  articleCreate(blogId: $blogId, article: $article) {
    article {
      id
      handle
      onlineStoreUrl
    }
    userErrors {
      field
      message
    }
  }
}
"""

ARTICLE_UPDATE_MUTATION = """
mutation ArticleUpdate($id: ID!, $article: ArticleUpdateInput!) {
  articleUpdate(id: $id, article: $article) {
    article {
      id
      handle
      onlineStoreUrl
    }
    userErrors {
      field
      message
    }
  }
}
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Publish approved answers to Shopify.")
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--answer-id", type=int, default=None)
    return parser.parse_args()


def fetch_approved_answers(conn: sqlite3.Connection, answer_id: int | None, limit: int) -> List[sqlite3.Row]:
    conn.row_factory = sqlite3.Row
    if answer_id is not None:
        return conn.execute(
            """
            SELECT a.*, a.brand, r.entity, r.sub_entity, sd.jsonld AS schema_jsonld
            FROM answers a
            JOIN research r ON r.id = a.research_id
            JOIN schema_documents sd ON sd.answer_id = a.id
            WHERE a.id = ? AND a.review_status = 'approved' AND a.published_url IS NULL
            """,
            (answer_id,),
        ).fetchall()

    return conn.execute(
        """
        SELECT a.*, a.brand, r.entity, r.sub_entity, sd.jsonld AS schema_jsonld
        FROM answers a
        JOIN research r ON r.id = a.research_id
        JOIN schema_documents sd ON sd.answer_id = a.id
        WHERE a.review_status = 'approved' AND a.published_url IS NULL
        ORDER BY a.created_at
        LIMIT ?
        """,
        (limit,),
    ).fetchall()


def publish_article(
    store_domain: str,
    token: str,
    blog_id: str,
    title: str,
    body_html: str,
    handle: str = "",
    schema_jsonld: str = "",
    author_name: str = "",
) -> dict:
    """Create a Shopify blog article with slug, schema, and author.

    - handle: URL slug (e.g. 'retinol-safety-pregnancy'). Shopify auto-generates if empty.
    - schema_jsonld: embedded as <script type="application/ld+json"> at end of body.
    - author_name: displayed as article author.
    """
    # Append schema as ld+json script tag
    if schema_jsonld:
        body_html += f'\n<script type="application/ld+json">\n{schema_jsonld}\n</script>'

    article_input: dict = {
        "title": title,
        "body": body_html,
        "isPublished": True,
    }
    if handle:
        article_input["handle"] = handle
    # Author stored in DB for schema but not shown on Shopify frontend

    url = f"https://{store_domain}/admin/api/{SHOPIFY_API_VERSION}/graphql.json"
    response = requests.post(
        url,
        headers={
            "X-Shopify-Access-Token": token,
            "Content-Type": "application/json",
        },
        json={
            "query": ARTICLE_CREATE_MUTATION,
            "variables": {
                "blogId": blog_id,
                "article": article_input,
            },
        },
        timeout=60,
    )
    response.raise_for_status()
    payload = response.json()
    if payload.get("errors"):
        raise RuntimeError(json.dumps(payload["errors"]))

    result = payload["data"]["articleCreate"]
    if result["userErrors"]:
        raise RuntimeError(json.dumps(result["userErrors"]))
    return result["article"]


def markdown_to_html(markdown_text: str) -> str:
    paragraphs = [block.strip() for block in markdown_text.split("\n\n") if block.strip()]
    return "\n".join(f"<p>{p.replace(chr(10), '<br>')}</p>" for p in paragraphs)


def maybe_append_alternate_link(conn: sqlite3.Connection, answer: sqlite3.Row, body_html: str) -> str:
    conn.row_factory = sqlite3.Row
    alternate = None
    if answer["canonical_answer_id"]:
        alternate = conn.execute(
            "SELECT language, published_url FROM answers WHERE id = ?",
            (answer["canonical_answer_id"],),
        ).fetchone()
    else:
        alternate = conn.execute(
            """
            SELECT language, published_url
            FROM answers
            WHERE canonical_answer_id = ? AND language != ?
            LIMIT 1
            """,
            (answer["id"], answer["language"]),
        ).fetchone()

    if alternate and alternate["published_url"]:
        label = "English version" if alternate["language"] == "en" else "Hinglish version"
        body_html += f'\n<p><strong>{label}:</strong> <a href="{alternate["published_url"]}">{alternate["published_url"]}</a></p>'
    return body_html


def update_published_answer(conn: sqlite3.Connection, answer_id: int, article: dict) -> None:
    conn.execute(
        """
        UPDATE answers
        SET published_url = ?, shopify_article_id = ?,
            review_status = 'published', updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (
            article.get("onlineStoreUrl", ""),
            article.get("id", ""),
            answer_id,
        ),
    )
    conn.commit()


def _refresh_brand_token(brand: str):
    """Refresh a brand's Shopify access token via OAuth client_credentials.
    Returns fresh token or None if refresh fails / creds missing."""
    env_key = {
        "Aqualogica": "AQUALOGICA", "Dr. Sheth's": "DRSHETHS",
        "The Derma Co": "THEDERMACO", "BBlunt": "BBLUNT", "Mamaearth": "MAMAEARTH",
    }.get(brand)
    if not env_key:
        return None
    domain = os.environ.get(f"SHOPIFY_{env_key}_DOMAIN", "")
    cid = os.environ.get(f"SHOPIFY_{env_key}_CLIENT_ID", "")
    cs  = os.environ.get(f"SHOPIFY_{env_key}_CLIENT_SECRET", "")
    if not (domain and cid and cs):
        return None
    try:
        r = requests.post(
            f"https://{domain}/admin/oauth/access_token",
            params={"grant_type": "client_credentials", "client_id": cid, "client_secret": cs},
            timeout=30,
        )
        r.raise_for_status()
        return r.json().get("access_token")
    except Exception:
        return None


def publish_one_answer(conn: sqlite3.Connection, answer_id: int) -> dict:
    """Publish one approved FAQ answer to Shopify. Returns dict with url + article_id.

    Called by both the CLI loop and the /api/answers/{id}/publish endpoint.
    No inter-article delay here — that's a bulk-only SEO throttle.
    """
    conn.row_factory = sqlite3.Row
    answer = conn.execute(
        """
        SELECT a.*, r.entity, r.sub_entity, sd.jsonld AS schema_jsonld
        FROM answers a
        LEFT JOIN research r ON r.id = a.research_id
        LEFT JOIN schema_documents sd ON sd.answer_id = a.id
        WHERE a.id = ?
        """,
        (answer_id,),
    ).fetchone()
    if not answer:
        raise ValueError(f"Answer {answer_id} not found")
    brand = answer["brand"] or ""

    if brand in MAMAEARTH_NOT_ON_SHOPIFY:
        raise RuntimeError(f"Brand {brand} is not on Shopify")

    config = get_brand_config(brand, conn)
    if not config["domain"] or not config["blog_id"]:
        raise RuntimeError(f"Missing Shopify domain/blog_id for brand {brand}")

    fresh = _refresh_brand_token(brand)
    if fresh:
        config["token"] = fresh
    if not config["token"]:
        raise RuntimeError(f"No Shopify access token for brand {brand}")

    title = answer["title"]
    body_html = answer["answer_html"] or ""
    body_html = maybe_append_alternate_link(conn, answer, body_html)

    article = publish_article(
        store_domain=config["domain"],
        token=config["token"],
        blog_id=config["blog_id"],
        title=title,
        body_html=body_html,
        handle=answer["seo_slug"] or "",
        schema_jsonld=answer["schema_jsonld"] if "schema_jsonld" in answer.keys() else "",
        author_name=(answer["author_name"] if "author_name" in answer.keys() else "") or "",
    )
    update_published_answer(conn, answer_id, article)
    return {
        "id": answer_id,
        "brand": brand,
        "title": title,
        "url": article.get("onlineStoreUrl", ""),
        "handle": article.get("handle", ""),
        "shopify_article_id": article.get("id", ""),
    }


def main() -> int:
    args = parse_args()

    with sqlite3.connect(Path(args.db_path)) as conn:
        conn.row_factory = sqlite3.Row
        answers = fetch_approved_answers(conn, args.answer_id, args.limit)
        if not answers:
            print("No approved unpublished answers found.")
            return 0

        published_count = 0
        for i, answer in enumerate(answers):
            brand = answer["brand"] if isinstance(answer, sqlite3.Row) else answer.get("brand", "")

            # Mamaearth is not on Shopify — skip
            if brand in MAMAEARTH_NOT_ON_SHOPIFY:
                print(f"Skipping answer {answer['id']} (Mamaearth): not on Shopify")
                continue

            config = get_brand_config(brand, conn)
            if not config["domain"] or not config["token"] or not config["blog_id"]:
                print(f"Skipping answer {answer['id']} ({brand}): no Shopify config", file=sys.stderr)
                continue

            title = answer["title"]
            body_html = answer["answer_html"] or markdown_to_html(answer.get("answer_markdown", "") or "")
            body_html = maybe_append_alternate_link(conn, answer, body_html)

            try:
                article = publish_article(
                    store_domain=config["domain"],
                    token=config["token"],
                    blog_id=config["blog_id"],
                    title=title,
                    body_html=body_html,
                    handle=answer["seo_slug"] or "",
                    schema_jsonld=answer["schema_jsonld"] or "",
                    author_name=answer["author_name"] or "",
                )
                update_published_answer(conn, answer["id"], article)
                print(f"Published [{brand}] #{answer['id']} /{article.get('handle', '')} -> {article.get('onlineStoreUrl', '')}")
                published_count += 1

                # 10-minute gap between articles (skip after last one)
                if i < len(answers) - 1:
                    print(f"  Waiting {PUBLISH_GAP_SECONDS // 60} min before next article...")
                    time.sleep(PUBLISH_GAP_SECONDS)

            except Exception as e:
                print(f"Failed [{brand}] #{answer['id']}: {e}", file=sys.stderr)

    print(f"\nDone. Published {published_count} articles.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
