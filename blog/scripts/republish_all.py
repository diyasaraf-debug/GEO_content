#!/usr/bin/env python3
"""
TEMPORARY — one-off retro fix for the 33 already-published articles.

Applies the new publish-time sanitizer (_build_body → _sanitize_body_html)
retroactively:
  - Downgrades in-body <h1> → <h2> so the title stops rendering twice.
  - Unwraps short (<=2 word) bolds so eye-stopper bolding stops being noise.
  - PUTs author = Dr. Saugata Dutta (belt-and-suspenders).
  - For blogs 5–14: GETs the EN article to pick up the minted image CDN URL
    (Shopify has had time to process the attachment), persists it to
    blog_posts.image_cdn_url, then PUTs that CDN URL as image.src on the
    Hinglish and Hindi articles so their featured image becomes the new
    no-text version.

Delete this file once the retro pass has run.

Usage:
  python3 blog/republish_all.py --dry-run          # preview only
  python3 blog/republish_all.py                    # run it
  python3 blog/republish_all.py --blog-id 9        # just one
"""

import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

from pipeline.step7_publish.publish_to_shopify import SHOPIFY_API_VERSION, get_brand_config
from blog.step3_publish.publish_to_shopify import (
    ARTICLE_AUTHOR, LANGUAGES,
    _build_body, _lang_schema, refresh_brand_token,
)
from blog.shared.buy_button import generate_buy_buttons_for_products

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")


def _article_url(domain, blog_id, article_id):
    return (
        f"https://{domain}/admin/api/{SHOPIFY_API_VERSION}"
        f"/blogs/{str(blog_id).split('/')[-1]}/articles/"
        f"{str(article_id).split('/')[-1]}.json"
    )


def _get_article(domain, token, url):
    r = requests.get(url, headers={"X-Shopify-Access-Token": token}, timeout=30)
    r.raise_for_status()
    return r.json().get("article", {})


def _put_article(domain, token, url, payload):
    r = requests.put(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": payload}, timeout=60,
    )
    r.raise_for_status()
    return r.json().get("article", {})


def process_one(conn, blog_id, dry_run=False):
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
        raise RuntimeError(f"No Shopify token for brand {brand}")

    numeric_blog_id = str(config["blog_id"]).split("/")[-1]
    image_cdn_url = blog.get("image_cdn_url") or ""
    image_b64 = blog.get("image_base64") or ""
    image_filename = blog.get("image_filename") or ""

    # Step 1: ensure the NEW image_base64 in DB is what's live on Shopify.
    # Compare current live image filename against DB image_filename; if they
    # differ, PUT image.attachment to re-upload with the new bytes, then GET
    # to capture the freshly-minted CDN URL.
    en_article_id = blog.get("shopify_article_id_en") or blog.get("shopify_article_id")
    if en_article_id:
        try:
            live = _get_article(
                config["domain"], config["token"],
                _article_url(config["domain"], numeric_blog_id, en_article_id),
            )
            live_img = live.get("image") or {}
            live_src = (live_img.get("src") or "") if isinstance(live_img, dict) else ""
            # Extract the filename portion from live src (before ?v=...)
            live_fname = live_src.rsplit("/", 1)[-1].split("?")[0] if live_src else ""
            needs_upload = bool(
                image_b64 and image_filename
                and (not live_fname or image_filename not in live_fname)
            )
            if needs_upload:
                if dry_run:
                    print(f"  [{brand}] blog {blog_id}: would upload new image "
                          f"(live='{live_fname}' vs db='{image_filename}')")
                    # keep existing cdn for preview
                    image_cdn_url = live_src or image_cdn_url
                else:
                    print(f"  [{brand}] blog {blog_id}: uploading new image "
                          f"(live='{live_fname[-45:]}' -> db='{image_filename[-45:]}')")
                    _put_article(
                        config["domain"], config["token"],
                        _article_url(config["domain"], numeric_blog_id, en_article_id),
                        {
                            "id": str(en_article_id).split("/")[-1],
                            "image": {"attachment": image_b64, "filename": image_filename},
                            "author": ARTICLE_AUTHOR,
                        },
                    )
                    # Shopify mints the CDN URL async. Poll GET until filename updates
                    # or 10s budget exhausted.
                    new_cdn = ""
                    for _ in range(5):
                        time.sleep(2)
                        art2 = _get_article(
                            config["domain"], config["token"],
                            _article_url(config["domain"], numeric_blog_id, en_article_id),
                        )
                        img2 = art2.get("image") or {}
                        if isinstance(img2, dict):
                            src2 = img2.get("src") or ""
                            if image_filename in src2:
                                new_cdn = src2
                                break
                    image_cdn_url = new_cdn or image_cdn_url
                    if image_cdn_url:
                        conn.execute(
                            "UPDATE blog_posts SET image_cdn_url = ? WHERE id = ?",
                            (image_cdn_url, blog_id),
                        )
                        conn.commit()
            else:
                # Already in sync OR we have nothing newer to upload; capture
                # whatever Shopify currently serves so Hinglish/Hindi match it.
                if live_src:
                    image_cdn_url = live_src
                    if not dry_run:
                        conn.execute(
                            "UPDATE blog_posts SET image_cdn_url = ? WHERE id = ?",
                            (image_cdn_url, blog_id),
                        )
                        conn.commit()
        except Exception as e:
            print(f"  [{brand}] blog {blog_id}: image step FAILED: {e}")

    # Buy buttons (rebuild against current products table).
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

    updated, skipped = {}, {}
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
            updated[lang] = f"would update {article_id} ({len(body)}B)"
            continue

        url = _article_url(config["domain"], numeric_blog_id, article_id)
        payload = {
            "id": str(article_id).split("/")[-1],
            "body_html": body,
            "author": ARTICLE_AUTHOR,
        }
        if lang != "en" and image_cdn_url:
            payload["image"] = {"src": image_cdn_url}
        try:
            _put_article(config["domain"], config["token"], url, payload)
            updated[lang] = f"updated {article_id}"
        except Exception as e:
            skipped[lang] = f"PUT failed: {e}"

    return {
        "id": blog_id, "brand": brand, "title": blog.get("title_cleaned", ""),
        "image_cdn_url": image_cdn_url, "updated": updated, "skipped": skipped,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db-path", default=DB_PATH)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--blog-id", type=int, default=None)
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
                "ORDER BY id"
            ).fetchall()
        ]

    mode = "DRY-RUN " if args.dry_run else ""
    print(f"{mode}Republishing {len(blog_ids)} blog(s) with sanitized body + author fix\n")

    for bid in blog_ids:
        try:
            r = process_one(conn, bid, dry_run=args.dry_run)
            for lang, msg in r["updated"].items():
                print(f"  [{r['brand']}] blog{r['id']} {lang:8s} {msg}")
            for lang, msg in r["skipped"].items():
                print(f"  [{r['brand']}] blog{r['id']} {lang:8s} SKIP ({msg})")
            print(f"  → {r['title'][:70]}  cdn={'yes' if r['image_cdn_url'] else 'no'}")
        except Exception as e:
            print(f"  FAILED blog {bid}: {e}")

    conn.close()
    print("\nDone.")


if __name__ == "__main__":
    main()
