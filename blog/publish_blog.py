#!/usr/bin/env python3
"""
Publish approved blog posts to Shopify.

For each blog we now publish THREE Shopify articles — one per language —
using slug suffixes so they live as siblings under the same Shopify blog:

  EN       → /blogs/news/<slug>
  Hinglish → /blogs/news/<slug>-hinglish
  Hindi    → /blogs/news/<slug>-hindi

Each article carries that language's body, meta title/description, and
JSON-LD schema. Per-language URLs + Shopify article IDs are stored in
blog_posts.published_url_<lang> / shopify_article_id_<lang>.

Usage:
  python3 blog/publish_blog.py --limit 3
"""

import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path
from typing import Optional

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from publish_shopify import (
    SHOPIFY_API_VERSION,
    get_brand_config, update_published_answer,
)
from blog.buy_button import generate_buy_buttons_for_products

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")

# Map brand display names → env-var prefixes for OAuth refresh.
_BRAND_ENV_KEY = {
    "Aqualogica": "AQUALOGICA",
    "Dr. Sheth's": "DRSHETHS",
    "The Derma Co": "THEDERMACO",
    "BBlunt": "BBLUNT",
    "Mamaearth": "MAMAEARTH",
}


def refresh_brand_token(brand: str) -> Optional[str]:
    """Refresh a brand's Shopify access token via client_credentials OAuth.
    Returns the fresh token, or None if creds are missing/refresh fails."""
    env_key = _BRAND_ENV_KEY.get(brand)
    if not env_key:
        return None
    domain = os.environ.get(f"SHOPIFY_{env_key}_DOMAIN", "")
    client_id = os.environ.get(f"SHOPIFY_{env_key}_CLIENT_ID", "")
    client_secret = os.environ.get(f"SHOPIFY_{env_key}_CLIENT_SECRET", "")
    if not (domain and client_id and client_secret):
        return None
    try:
        r = requests.post(
            f"https://{domain}/admin/oauth/access_token",
            params={
                "grant_type": "client_credentials",
                "client_id": client_id,
                "client_secret": client_secret,
            },
            timeout=30,
        )
        r.raise_for_status()
        return r.json().get("access_token")
    except Exception:
        return None

# Languages we publish. Order matters: EN goes first so its image upload
# populates the CDN URL that later languages reference (avoids re-uploading).
LANGUAGES = [
    {"lang": "en",        "slug_suffix": ""},
    {"lang": "hinglish",  "slug_suffix": "-hinglish"},
    {"lang": "hindi",     "slug_suffix": "-hindi"},
]


def _post_article(store_domain, token, blog_id, payload):
    numeric_blog_id = str(blog_id).split("/")[-1]
    url = f"https://{store_domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{numeric_blog_id}/articles.json"
    res = requests.post(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": payload},
        timeout=60,
    )
    res.raise_for_status()
    return res.json().get("article", {})


def _put_article_body(store_domain, token, blog_id, article_id, body_html):
    numeric_blog_id = str(blog_id).split("/")[-1]
    numeric_article_id = str(article_id).split("/")[-1]
    url = f"https://{store_domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{numeric_blog_id}/articles/{numeric_article_id}.json"
    requests.put(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": {"id": numeric_article_id, "body_html": body_html}},
        timeout=30,
    ).raise_for_status()


def _patch_schema(stored_schema, cdn_url, meta_title=None, meta_desc=None, faqs_json_str=None):
    """Replace image/headline/description/faqs in a stored JSON-LD schema."""
    if not stored_schema:
        return ""
    try:
        obj = json.loads(stored_schema)
    except (json.JSONDecodeError, TypeError):
        return stored_schema
    if meta_title:
        obj["headline"] = meta_title
    if meta_desc:
        obj["description"] = meta_desc
    if faqs_json_str:
        try:
            faqs = json.loads(faqs_json_str)
            if faqs:
                obj["hasPart"] = {
                    "@context": "https://schema.org",
                    "@type": "FAQPage",
                    "mainEntity": [
                        {"@type": "Question", "name": f["question"],
                         "acceptedAnswer": {"@type": "Answer", "text": f["answer"]}}
                        for f in faqs
                    ],
                }
        except (json.JSONDecodeError, TypeError):
            pass
    if cdn_url:
        obj["image"] = {
            "@type": "ImageObject", "url": cdn_url,
            "name": obj.get("headline", ""), "width": "1024", "height": "576",
        }
    return json.dumps(obj, ensure_ascii=False, indent=2)


def _build_body(blog_row, lang, buy_buttons_html):
    """Pick the HTML body for the given language, with buy buttons appended."""
    body_col = f"blog_html_{lang}" if lang != "en" else "blog_html_en"
    body = blog_row.get(body_col) or ""
    if not body:
        return ""
    if buy_buttons_html:
        body += "\n\n" + buy_buttons_html
    return body


def _lang_title(blog_row, lang):
    if lang == "hinglish":
        return blog_row.get("meta_title_hinglish") or blog_row.get("title_cleaned", "")
    if lang == "hindi":
        return blog_row.get("meta_title_hindi") or blog_row.get("title_cleaned", "")
    return blog_row.get("meta_title") or blog_row.get("title_cleaned", "")


def _lang_meta_desc(blog_row, lang):
    if lang == "hinglish":
        return blog_row.get("meta_description_hinglish") or blog_row.get("meta_description", "")
    if lang == "hindi":
        return blog_row.get("meta_description_hindi") or blog_row.get("meta_description", "")
    return blog_row.get("meta_description", "") or ""


def _lang_schema(blog_row, lang, cdn_url):
    if lang == "hinglish":
        return _patch_schema(
            blog_row.get("schema_jsonld_hinglish") or "",
            cdn_url,
            blog_row.get("meta_title_hinglish") or "",
            blog_row.get("meta_description_hinglish") or "",
            blog_row.get("faqs_json_hinglish") or "",
        )
    if lang == "hindi":
        return _patch_schema(
            blog_row.get("schema_jsonld_hindi") or "",
            cdn_url,
            blog_row.get("meta_title_hindi") or "",
            blog_row.get("meta_description_hindi") or "",
            blog_row.get("faqs_json_hindi") or "",
        )
    return _patch_schema(blog_row.get("schema_jsonld_en") or "", cdn_url)


def main():
    parser = argparse.ArgumentParser(description="Publish approved blog posts to Shopify.")
    parser.add_argument("--db-path", default=DB_PATH)
    parser.add_argument("--limit", type=int, default=3)
    args = parser.parse_args()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    blogs = conn.execute("""
        SELECT * FROM blog_posts
        WHERE status = 'approved' AND (published_url IS NULL OR published_url = '')
        ORDER BY frequency DESC
        LIMIT ?
    """, (args.limit,)).fetchall()

    if not blogs:
        print("No approved unpublished blogs.")
        return

    print(f"Publishing {len(blogs)} blogs (up to 3 language articles each)\n")

    for blog in blogs:
        blog = dict(blog)
        brand = blog["brand"]
        config = get_brand_config(brand)

        if not config["domain"] or not config["blog_id"]:
            print(f"  Skipping [{brand}] {blog['title_cleaned'][:40]}... - missing domain/blog_id")
            continue

        # Refresh access token via OAuth client_credentials so cached .env
        # tokens that have rotated/expired don't 401 us mid-publish.
        fresh = refresh_brand_token(brand)
        if fresh:
            config["token"] = fresh
        elif not config["token"]:
            print(f"  Skipping [{brand}] {blog['title_cleaned'][:40]}... - no token")
            continue

        # Build buy-buttons block once — product embeds are language-agnostic.
        buy_buttons_html = ""
        products = json.loads(blog.get("products_json", "[]"))
        if products:
            product_rows = conn.execute(
                "SELECT name, url FROM products WHERE brand = ?", (brand,)
            ).fetchall()
            matched = []
            for pname in products:
                for pr in product_rows:
                    if pname.lower() in pr["name"].lower() or pr["name"].lower() in pname.lower():
                        matched.append(dict(pr))
                        break
            if matched:
                buy_buttons_html = generate_buy_buttons_for_products(brand, matched)

        seo_slug = blog.get("seo_slug", "") or ""
        image_cdn_url = blog.get("image_cdn_url") or ""
        per_lang_url = {}
        per_lang_article_id = {}

        for entry in LANGUAGES:
            lang = entry["lang"]
            body_lang = _build_body(blog, lang, buy_buttons_html)
            if not body_lang:
                print(f"  [{brand}] skip {lang} — no body")
                continue

            slug_for_lang = f"{seo_slug}{entry['slug_suffix']}" if seo_slug else ""
            title_for_lang = _lang_title(blog, lang)
            meta_desc_for_lang = _lang_meta_desc(blog, lang)

            payload = {
                "title": title_for_lang,
                "body_html": body_lang,
                "published": True,
            }
            if slug_for_lang:
                payload["handle"] = slug_for_lang
            if meta_desc_for_lang:
                payload["summary"] = meta_desc_for_lang

            # Image: EN uploads the attachment (first pass). Later languages
            # reference the returned CDN URL via `image.src` — no re-upload.
            if lang == "en" and not image_cdn_url:
                if blog.get("image_base64") and blog.get("image_filename"):
                    payload["image"] = {
                        "attachment": blog["image_base64"],
                        "filename": blog["image_filename"],
                    }
            elif image_cdn_url:
                payload["image"] = {"src": image_cdn_url}

            try:
                article = _post_article(config["domain"], config["token"], config["blog_id"], payload)
            except Exception as e:
                print(f"  [{brand}] {lang} FAILED create: {e}")
                continue

            # Capture CDN URL from EN's response if we didn't have one yet
            if lang == "en" and not image_cdn_url:
                img = article.get("image") or {}
                if isinstance(img, dict):
                    image_cdn_url = img.get("src", "") or image_cdn_url

            # Patch that language's schema (now with the CDN URL) into the body.
            schema_json = _lang_schema(blog, lang, image_cdn_url)
            if schema_json:
                body_with_schema = body_lang + f'\n<script type="application/ld+json">\n{schema_json}\n</script>'
                try:
                    _put_article_body(config["domain"], config["token"], config["blog_id"],
                                      article.get("id", ""), body_with_schema)
                except Exception as e:
                    print(f"  [{brand}] {lang} WARN schema patch failed: {e}")

            per_lang_url[lang] = f"https://{config['domain']}/blogs/news/{slug_for_lang}" if slug_for_lang else ""
            per_lang_article_id[lang] = str(article.get("id", ""))
            print(f"  [{brand}] {lang} OK /{slug_for_lang}")

        if not per_lang_url:
            print(f"  [{brand}] {blog['title_cleaned'][:40]}... — no languages published")
            continue

        # Persist. Mirror _en into the legacy published_url / shopify_article_id
        # columns so old consumers keep working.
        en_url = per_lang_url.get("en", "")
        en_article_id = per_lang_article_id.get("en", "")
        conn.execute(
            """UPDATE blog_posts SET
                 published_url = ?, shopify_article_id = ?,
                 published_url_en = ?, shopify_article_id_en = ?,
                 published_url_hinglish = ?, shopify_article_id_hinglish = ?,
                 published_url_hindi = ?, shopify_article_id_hindi = ?,
                 image_cdn_url = ?,
                 status = 'published', updated_at = CURRENT_TIMESTAMP
               WHERE id = ?""",
            (
                en_url, en_article_id,
                en_url, en_article_id,
                per_lang_url.get("hinglish", ""), per_lang_article_id.get("hinglish", ""),
                per_lang_url.get("hindi", ""),    per_lang_article_id.get("hindi", ""),
                image_cdn_url,
                blog["id"],
            ),
        )
        conn.commit()
        print(f"  Published [{brand}] {blog['title_cleaned'][:50]}")
        if image_cdn_url:
            print(f"  Image: {image_cdn_url}")

    conn.close()
    print("\nDone.")


if __name__ == "__main__":
    main()
