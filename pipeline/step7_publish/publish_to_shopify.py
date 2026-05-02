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

PUBLISH_GAP_SECONDS = 10  # bulk run: was 600 (10min), reduced for one-time backfill
MAMAEARTH_NOT_ON_SHOPIFY = {"Mamaearth"}

# Brands whose catalogs may cross-recommend into each other's articles.
# Mamaearth is excluded because it's not on Shopify (no Buy Button path).
# When the HOST brand is Mamaearth, we stay Mamaearth-only (HTML hyperlinks
# against Mamaearth's DB products, no cross-brand).
CROSS_BRAND_POOL = ("Aqualogica", "Dr. Sheth's", "The Derma Co", "BBlunt")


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
        "faq_blog_id": os.environ.get("SHOPIFY_MAMAEARTH_FAQ_BLOG_ID", ""),
    },
    "Dr. Sheth's": {
        "domain": os.environ.get("SHOPIFY_DRSHETHS_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_DRSHETHS_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_DRSHETHS_BLOG_ID", ""),
        "faq_blog_id": os.environ.get("SHOPIFY_DRSHETHS_FAQ_BLOG_ID", ""),
    },
    "The Derma Co": {
        "domain": os.environ.get("SHOPIFY_THEDERMACO_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_THEDERMACO_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_THEDERMACO_BLOG_ID", ""),
        "faq_blog_id": os.environ.get("SHOPIFY_THEDERMACO_FAQ_BLOG_ID", ""),
    },
    "Aqualogica": {
        "domain": os.environ.get("SHOPIFY_AQUALOGICA_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_AQUALOGICA_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_AQUALOGICA_BLOG_ID", ""),
        "faq_blog_id": os.environ.get("SHOPIFY_AQUALOGICA_FAQ_BLOG_ID", ""),
    },
    "BBlunt": {
        "domain": os.environ.get("SHOPIFY_BBLUNT_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_BBLUNT_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_BBLUNT_BLOG_ID", ""),
        "faq_blog_id": os.environ.get("SHOPIFY_BBLUNT_FAQ_BLOG_ID", ""),
    },
    # aqua-staging dev store — Aqualogica's dev/staging Shopify. Used for
    # rolling out new content surfaces (e.g. language-tab listings) before
    # touching production. Requires content scopes: write_content +
    # write_files on the OAuth app install.
    "Aqua Staging": {
        "domain": os.environ.get("SHOPIFY_AQUASTAGING_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_AQUASTAGING_TOKEN", ""),
        "blog_id": os.environ.get("SHOPIFY_AQUASTAGING_BLOG_ID", ""),
        "faq_blog_id": os.environ.get("SHOPIFY_AQUASTAGING_FAQ_BLOG_ID", ""),
    },
}

# Blog-handle that Shopify uses for URL construction. FAQs live under
# /blogs/faq/<handle>; topical blog posts live under /blogs/news/<handle>.
FAQ_BLOG_HANDLE = "faq"
NEWS_BLOG_HANDLE = "news"


def _BRAND_ENV_SLUG(brand: str) -> str:
    return {
        "Aqualogica": "AQUALOGICA", "Dr. Sheth's": "DRSHETHS",
        "The Derma Co": "THEDERMACO", "BBlunt": "BBLUNT", "Mamaearth": "MAMAEARTH",
        "Aqua Staging": "AQUASTAGING",
    }.get(brand, brand.upper().replace(" ", "_").replace(".", "").replace("'", ""))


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
    blog_handle: str = NEWS_BLOG_HANDLE,
    tags: str = "",
    seo_title: str = "",
    seo_description: str = "",
) -> dict:
    """Create a Shopify article via REST (admin/api/.../articles.json).

    `blog_id` targets the Shopify Blog resource the article belongs to.
    `blog_handle` is the URL slug for that blog — used only to construct
    the returned public URL (`/blogs/{blog_handle}/{article_handle}`).
    Shopify doesn't expose the blog's handle on the article create
    response, so the caller supplies it.

    `seo_title` / `seo_description` are written as the standard Shopify
    SEO metafields (`global.title_tag` / `global.description_tag`) so the
    article appears with proper SEO metadata in search engine listings —
    Shopify's equivalent of WordPress Yoast meta_title / meta_description.

    Returns a dict matching the previous GraphQL shape:
      { "id": <numeric id>, "handle": "...", "onlineStoreUrl": "..." }
    """
    if schema_jsonld:
        body_html += f'\n<script type="application/ld+json">\n{schema_jsonld}\n</script>'

    numeric_blog_id = str(blog_id).split("/")[-1]
    article_payload = {
        "title": title,
        "body_html": body_html,
        "published": True,
    }
    if handle:
        article_payload["handle"] = handle
    if author_name:
        article_payload["author"] = author_name
    if tags:
        # Shopify expects tags as a comma-separated string. The theme reads
        # `lang:<code>` to filter the listing on /blogs/faq and /blogs/news.
        article_payload["tags"] = tags
    seo_metafields = []
    if seo_title:
        seo_metafields.append({
            "namespace": "global", "key": "title_tag",
            "type": "single_line_text_field", "value": seo_title,
        })
    if seo_description:
        seo_metafields.append({
            "namespace": "global", "key": "description_tag",
            "type": "multi_line_text_field", "value": seo_description,
        })
    if seo_metafields:
        article_payload["metafields"] = seo_metafields

    url = (
        f"https://{store_domain}/admin/api/{SHOPIFY_API_VERSION}"
        f"/blogs/{numeric_blog_id}/articles.json"
    )
    r = requests.post(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": article_payload},
        timeout=60,
    )
    r.raise_for_status()
    article = r.json().get("article", {})

    online_url = (
        f"https://{store_domain}/blogs/{blog_handle}/{article.get('handle','')}"
        if article.get("handle") else ""
    )
    return {
        "id": str(article.get("id", "")),
        "handle": article.get("handle", ""),
        "onlineStoreUrl": online_url,
    }


def markdown_to_html(markdown_text: str) -> str:
    paragraphs = [block.strip() for block in markdown_text.split("\n\n") if block.strip()]
    return "\n".join(f"<p>{p.replace(chr(10), '<br>')}</p>" for p in paragraphs)


# Map Shopify dev/admin hostnames to the public custom-domain hostname.
# Shopify's REST `onlineStoreUrl` returns the admin/dev hostname (e.g.
# `thedermaco.myshopify.com`), which is what we store in `published_url`.
# When that URL appears in cross-language links inside an article body
# OR is shared anywhere user-facing, browsers resolve it to the dev
# storefront — bad UX (sometimes redirects, sometimes 404), bad SEO
# (juice flows to the dev domain). Rewrite to the custom domain here.
SHOPIFY_DEV_TO_PROD_DOMAIN: dict = {
    "aqualogicaprod.myshopify.com": "aqualogica.in",
    "dr-sheths.myshopify.com": "drsheths.com",
    "thedermaco.myshopify.com": "thedermaco.com",
    "bblunt.myshopify.com": "bblunt.com",
}


def _to_public_url(url: str) -> str:
    if not url:
        return url
    for dev, prod in SHOPIFY_DEV_TO_PROD_DOMAIN.items():
        if f"//{dev}/" in url or url.startswith(f"https://{dev}/") or url.startswith(f"http://{dev}/"):
            return url.replace(dev, prod)
    return url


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
        public = _to_public_url(alternate["published_url"])
        body_html += f'\n<p><strong>{label}:</strong> <a href="{public}">{public}</a></p>'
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
        # Mamaearth blog + FAQ content lives on WordPress at mamaearth.in/blog.
        # Route the FAQ answer through the WP publisher; it writes back to the
        # same answers table columns so the UI + cap logic stay brand-agnostic.
        from blog.step3_publish.publish_to_wordpress import publish_mamaearth_answer
        return publish_mamaearth_answer(conn, answer_id)

    config = get_brand_config(brand, conn)
    # FAQ answers go to the brand's `/blogs/faq` blog, separate from topical
    # blog posts which live at `/blogs/news`. Routing requires a dedicated
    # SHOPIFY_{BRAND}_FAQ_BLOG_ID env var.
    faq_blog_id = config.get("faq_blog_id") or ""
    if not config["domain"] or not faq_blog_id:
        raise RuntimeError(
            f"Missing Shopify domain or FAQ blog_id for brand {brand} "
            f"(set SHOPIFY_{_BRAND_ENV_SLUG(brand)}_FAQ_BLOG_ID)"
        )

    fresh = _refresh_brand_token(brand)
    if fresh:
        config["token"] = fresh
    if not config["token"]:
        raise RuntimeError(f"No Shopify access token for brand {brand}")

    title = answer["title"]
    body_html = answer["answer_html"] or ""
    body_html = maybe_append_alternate_link(conn, answer, body_html)

    # Handle must be unique per Shopify blog. When a Hinglish/Hindi clone
    # shares seo_slug with its EN canonical, append a language suffix — same
    # convention blog/publish_blog.py uses.
    base_slug = answer["seo_slug"] or ""
    lang = (answer["language"] or "en").lower()
    handle = base_slug
    if base_slug and lang != "en":
        handle = f"{base_slug}-{lang}"

    # Defense-in-depth: if author_name wasn't set upstream (historical gap on
    # Hinglish inserts), default to the canonical byline instead of shipping
    # an empty string — Shopify falls back to the app name ("Shopify API") on
    # empty, which is wrong for our content. See mistakes log 2026-04-23.
    _author = ((answer["author_name"] if "author_name" in answer.keys() else "") or "").strip()
    if not _author:
        _author = "Dr. Saugata Dutta"
    # Read SEO meta from the answer row — set by the Yoast backfill (Mamaearth
    # WP) but the same columns are reused for Shopify SEO listings.
    _seo_title = (answer["meta_title"] if "meta_title" in answer.keys() else "") or ""
    _seo_desc = (answer["meta_description"] if "meta_description" in answer.keys() else "") or ""
    article = publish_article(
        store_domain=config["domain"],
        token=config["token"],
        blog_id=faq_blog_id,
        title=title,
        body_html=body_html,
        handle=handle,
        schema_jsonld=answer["schema_jsonld"] if "schema_jsonld" in answer.keys() else "",
        author_name=_author,
        blog_handle=FAQ_BLOG_HANDLE,
        tags=f"lang:{lang}",  # theme filters /blogs/faq listing by this tag
        seo_title=_seo_title,
        seo_description=_seo_desc,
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


def _sibling_answer_ids(conn: sqlite3.Connection, answer_id: int) -> list:
    """Return ids of the language-cluster for this answer.

    If `answer_id` is the EN canonical, returns [en_id, ...translation_ids].
    If `answer_id` is a translation, returns [en_canonical_id, ...siblings].
    Always puts the EN canonical first so the publish order is EN → translations.
    """
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT id, language, canonical_answer_id FROM answers WHERE id = ?",
        (answer_id,),
    ).fetchone()
    if not row:
        return [answer_id]
    canonical_id = row["canonical_answer_id"] or row["id"]  # translations point to EN
    # All rows in the cluster: the EN canonical + every translation of it.
    cluster = conn.execute(
        "SELECT id, language FROM answers "
        "WHERE id = ? OR canonical_answer_id = ? "
        "ORDER BY CASE WHEN language = 'en' THEN 0 ELSE 1 END, id",
        (canonical_id, canonical_id),
    ).fetchall()
    return [r["id"] for r in cluster]


def refresh_cross_links(conn: sqlite3.Connection, answer_id: int) -> dict:
    """Rebuild the published article's body_html using the CURRENT DB state
    of the cross-language alternate link, then PUT it to Shopify.

    Idempotent — if the body already reflects the current state, Shopify's
    PUT is a near-no-op (only `updated_at` changes on the article).

    Returns {"updated": bool, "reason": "..."}.
    """
    conn.row_factory = sqlite3.Row
    ans = conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone()
    if not ans:
        return {"updated": False, "reason": "not_found"}
    if not (ans["published_url"] or "").strip():
        return {"updated": False, "reason": "not_published"}

    brand = ans["brand"] or ""
    if brand in MAMAEARTH_NOT_ON_SHOPIFY:
        return {"updated": False, "reason": "mamaearth_wp_path_not_handled_here"}

    sid = (ans["shopify_article_id"] or "").split("/")[-1]
    if not sid:
        return {"updated": False, "reason": "no_shopify_id"}

    config = get_brand_config(brand, conn)
    faq_blog_id = config.get("faq_blog_id") or ""
    if not (config.get("domain") and faq_blog_id):
        return {"updated": False, "reason": "missing_brand_config"}

    token = _refresh_brand_token(brand) or config.get("token")
    if not token:
        return {"updated": False, "reason": "no_token"}

    # Rebuild body using current DB state.
    body = ans["answer_html"] or ""
    body = maybe_append_alternate_link(conn, ans, body)
    sd = conn.execute(
        "SELECT jsonld FROM schema_documents WHERE answer_id = ? LIMIT 1",
        (answer_id,),
    ).fetchone()
    if sd and sd["jsonld"]:
        body += f'\n<script type="application/ld+json">\n{sd["jsonld"]}\n</script>'

    # GET live body to compare — avoids pointless PUTs that bump Shopify's
    # article updated_at (which some store themes surface as "last updated").
    get_url = (
        f"https://{config['domain']}/admin/api/{SHOPIFY_API_VERSION}"
        f"/blogs/{faq_blog_id}/articles/{sid}.json"
    )
    try:
        live = requests.get(
            get_url, headers={"X-Shopify-Access-Token": token}, timeout=30,
        ).json().get("article", {})
    except Exception as e:
        return {"updated": False, "reason": f"get_failed: {e}"}
    live_body = (live.get("body_html") or "")

    # Compare only the "English version:" / "Hinglish version:" link region.
    # Cheap hash over the alt-link substring would be nicer; for now, check
    # if the expected alternate URL is already present.
    from pipeline.step7_publish.publish_to_shopify import maybe_append_alternate_link as _dummy  # ensure import
    alt_canonical = conn.execute(
        "SELECT published_url FROM answers WHERE id = ?",
        (ans["canonical_answer_id"] or -1,),
    ).fetchone()
    alt_translation = conn.execute(
        "SELECT published_url FROM answers WHERE canonical_answer_id = ? AND language != ? LIMIT 1",
        (answer_id, ans["language"] or "en"),
    ).fetchone()
    expected_alt_url = (
        (alt_canonical["published_url"] if alt_canonical and alt_canonical["published_url"] else "")
        or (alt_translation["published_url"] if alt_translation and alt_translation["published_url"] else "")
    )

    # If the expected link is already in the live body AND no stale OTHER
    # alternate URL is lingering → no-op.
    has_expected = (expected_alt_url and expected_alt_url in live_body) or (not expected_alt_url)
    # Detect a stale "...version:" block whose URL isn't the expected one.
    import re as _re
    stale_link_pat = _re.compile(
        r'<p><strong>(?:English|Hinglish|Hindi) version:</strong>\s*<a href="([^"]+)"',
        _re.IGNORECASE,
    )
    live_alt_urls = {m.group(1) for m in stale_link_pat.finditer(live_body)}
    has_stale = bool(live_alt_urls and (expected_alt_url not in live_alt_urls))

    if has_expected and not has_stale:
        return {"updated": False, "reason": "already_in_sync"}

    # Divergent — PUT the rebuilt body.
    put_url = get_url
    r = requests.put(
        put_url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": {"id": sid, "body_html": body}},
        timeout=60,
    )
    r.raise_for_status()
    return {
        "updated": True,
        "reason": "stale_alt_link" if has_stale else "added_alt_link",
        "expected": expected_alt_url,
    }


def publish_answer_cluster(conn: sqlite3.Connection, answer_id: int) -> dict:
    """Atomic publish: publish the answer's entire language cluster (EN + all
    translations) in one call, then refresh cross-links so each sibling
    references the others.

    Safe on partial state — already-published siblings are skipped; newly-
    published ones join the cluster; cross-link refresh runs against the
    final state.
    """
    ids = _sibling_answer_ids(conn, answer_id)
    results: dict = {"published": [], "skipped": [], "refreshed": []}

    for aid in ids:
        row = conn.execute(
            "SELECT review_status, published_url FROM answers WHERE id = ?", (aid,)
        ).fetchone()
        if not row:
            continue
        already_published = bool((row["published_url"] or "").strip())
        if already_published:
            results["skipped"].append({"id": aid, "reason": "already_published"})
            continue
        if row["review_status"] not in ("approved", "published"):
            results["skipped"].append({"id": aid, "reason": f"status_{row['review_status']}"})
            continue
        try:
            pub = publish_one_answer(conn, aid)
            results["published"].append(pub)
        except Exception as e:
            results["skipped"].append({"id": aid, "reason": f"publish_error: {e}"})

    # Cross-link refresh for every published sibling in the cluster (both the
    # ones we just published AND any that were already live — their links may
    # have been stale).
    for aid in ids:
        try:
            r = refresh_cross_links(conn, aid)
            if r.get("updated"):
                results["refreshed"].append({"id": aid, **r})
        except Exception as e:
            results["refreshed"].append({"id": aid, "updated": False, "error": str(e)})

    return results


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
                    author_name=(answer["author_name"] or "").strip() or "Dr. Saugata Dutta",
                    seo_title=(answer["meta_title"] if "meta_title" in answer.keys() else "") or "",
                    seo_description=(answer["meta_description"] if "meta_description" in answer.keys() else "") or "",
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
