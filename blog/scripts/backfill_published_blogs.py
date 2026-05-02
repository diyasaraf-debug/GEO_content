#!/usr/bin/env python3
"""
TEMPORARY — one-off backfill.

Rewrites body_html + author on already-published Shopify blog articles so
they pick up the fixes that landed AFTER the original publish:
  - Author byline set to Dr. Saugata Dutta (was defaulting to "Shopify API")
  - Inline hero image prepended to body (so it renders regardless of theme)
  - Updated buy-button layout (flex-wrap container; 50%-width cards)

Delete this file once the backfill has run and the fixes are confirmed.

Usage:
  python3 blog/backfill_published_blogs.py --dry-run         # preview only
  python3 blog/backfill_published_blogs.py                   # all published blogs
  python3 blog/backfill_published_blogs.py --blog-id 4       # just one
"""

import argparse
import json
import sqlite3
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from pipeline.step7_publish.publish_to_shopify import SHOPIFY_API_VERSION, get_brand_config
from blog.step3_publish.publish_to_shopify import (
    ARTICLE_AUTHOR,
    LANGUAGES,
    _build_body,
    _lang_schema,
    refresh_brand_token,
)
from blog.shared.buy_button import generate_buy_buttons_for_products

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")


def _article_url(domain: str, blog_id: str, article_id: str) -> str:
    return (
        f"https://{domain}/admin/api/{SHOPIFY_API_VERSION}"
        f"/blogs/{str(blog_id).split('/')[-1]}/articles/"
        f"{str(article_id).split('/')[-1]}.json"
    )


def _put_article(domain: str, token: str, url: str, payload: dict) -> dict:
    r = requests.put(
        url,
        headers={
            "X-Shopify-Access-Token": token,
            "Content-Type": "application/json",
        },
        json={"article": payload},
        timeout=60,
    )
    r.raise_for_status()
    return r.json().get("article", {})


def backfill_one(conn: sqlite3.Connection, blog_id: int, dry_run: bool = False) -> dict:
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM blog_posts WHERE id = ?", (blog_id,)).fetchone()
    if not row:
        raise ValueError(f"Blog post {blog_id} not found")
    blog = dict(row)
    brand = blog["brand"]

    config = get_brand_config(brand)
    if not config["domain"] or not config["blog_id"]:
        raise RuntimeError(f"Missing Shopify domain/blog_id for brand {brand}")

    fresh = refresh_brand_token(brand)
    if fresh:
        config["token"] = fresh
    if not config["token"]:
        raise RuntimeError(f"No Shopify token available for brand {brand}")

    # Rebuild buy-buttons block (flex-wrap layout from the updated generator).
    buy_buttons_html = ""
    products = json.loads(blog.get("products_json", "[]") or "[]")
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

    numeric_blog_id = str(config["blog_id"]).split("/")[-1]
    updated, skipped = {}, {}

    # ── Step 1: push the new image to EN article, capture fresh CDN URL. ──
    en_article_id = blog.get("shopify_article_id_en") or blog.get("shopify_article_id")
    image_cdn_url = blog.get("image_cdn_url") or ""
    image_b64 = blog.get("image_base64") or ""
    image_filename = blog.get("image_filename") or ""

    if not image_cdn_url and image_b64 and image_filename and en_article_id and not dry_run:
        print(f"  [{brand}] uploading new image to EN article {en_article_id}...", end=" ", flush=True)
        url = _article_url(config["domain"], numeric_blog_id, en_article_id)
        try:
            result = _put_article(
                config["domain"], config["token"], url,
                {
                    "id": str(en_article_id).split("/")[-1],
                    "image": {"attachment": image_b64, "filename": image_filename},
                    "author": ARTICLE_AUTHOR,
                },
            )
            img = result.get("image") or {}
            if isinstance(img, dict):
                image_cdn_url = img.get("src", "") or image_cdn_url
            print(f"OK (cdn: ...{image_cdn_url[-40:] if image_cdn_url else '?'})")
            # Persist the new CDN URL so later runs / future publishes reuse it.
            conn.execute(
                "UPDATE blog_posts SET image_cdn_url = ? WHERE id = ?",
                (image_cdn_url, blog_id),
            )
            conn.commit()
        except Exception as e:
            print(f"FAILED image upload: {e}")

    # ── Step 2: for each language, PUT body + author + image src. ──
    for entry in LANGUAGES:
        lang = entry["lang"]
        article_id = (
            blog.get(f"shopify_article_id_{lang}")
            or (blog.get("shopify_article_id") if lang == "en" else "")
        )
        if not article_id:
            skipped[lang] = "not published"
            continue

        body = _build_body(blog, lang, buy_buttons_html, image_cdn_url)
        if not body:
            skipped[lang] = "no body in DB"
            continue

        schema_json = _lang_schema(blog, lang, image_cdn_url)
        if schema_json:
            body += f'\n<script type="application/ld+json">\n{schema_json}\n</script>'

        if dry_run:
            updated[lang] = f"would update article {article_id} ({len(body)} bytes)"
            continue

        url = _article_url(config["domain"], numeric_blog_id, article_id)
        payload = {
            "id": str(article_id).split("/")[-1],
            "body_html": body,
            "author": ARTICLE_AUTHOR,
        }
        # For Hinglish/Hindi articles, also point their featured-image src at
        # the new CDN URL so they display the new no-text image.
        if lang != "en" and image_cdn_url:
            payload["image"] = {"src": image_cdn_url}
        try:
            _put_article(config["domain"], config["token"], url, payload)
            updated[lang] = f"updated article {article_id}"
        except Exception as e:
            skipped[lang] = f"PUT failed: {e}"

    return {
        "id": blog_id,
        "brand": brand,
        "title": blog.get("title_cleaned", ""),
        "image_cdn_url": image_cdn_url,
        "updated": updated,
        "skipped": skipped,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db-path", default=DB_PATH)
    parser.add_argument("--dry-run", action="store_true",
                        help="Print what would change; don't hit Shopify.")
    parser.add_argument("--blog-id", type=int, default=None,
                        help="Target a single blog row by id.")
    args = parser.parse_args()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    if args.blog_id is not None:
        blog_ids = [args.blog_id]
    else:
        blog_ids = [
            r[0] for r in conn.execute(
                "SELECT id FROM blog_posts "
                "WHERE status = 'published' AND published_url IS NOT NULL AND published_url != '' "
                "ORDER BY id",
            ).fetchall()
        ]

    mode = "DRY-RUN " if args.dry_run else ""
    print(f"{mode}Backfilling {len(blog_ids)} published blogs\n")

    for bid in blog_ids:
        try:
            result = backfill_one(conn, bid, dry_run=args.dry_run)
            for lang, msg in result["updated"].items():
                print(f"  [{result['brand']}] {lang} {msg}")
            for lang, msg in result["skipped"].items():
                print(f"  [{result['brand']}] {lang} SKIP ({msg})")
            print(f"  → {result['title'][:70]}")
        except Exception as e:
            print(f"  FAILED blog {bid}: {e}")

    conn.close()
    print("\nDone.")


if __name__ == "__main__":
    main()
