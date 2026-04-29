#!/usr/bin/env python3
"""Push the regenerated image_base64 from the DB to existing Shopify blog
articles. Used after blog/regenerate_images.py rewrites image_base64 +
clears image_cdn_url. Updates the article's image only — leaves body /
title / handle alone.

For each blog row with image_base64 set + image_cdn_url empty, walks
the per-language shopify_article_id columns and PUTs the new image.
After Shopify mints the CDN URL, write it back to image_cdn_url so
subsequent re-publishes reuse it.

Usage:
  python3 push_blog_images.py --dry-run
  python3 push_blog_images.py --apply
  python3 push_blog_images.py --apply --blog-id 4
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path

import requests
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
load_dotenv(ROOT / ".env")

from pipeline.publish.shopify import (
    BRAND_SHOPIFY_CONFIG, get_brand_config, _refresh_brand_token,
    SHOPIFY_API_VERSION,
)

DB_PATH = ROOT / "data" / "bpc_pipeline.db"

LANG_COLS = [
    ("en", "shopify_article_id_en"),
    ("hinglish", "shopify_article_id_hinglish"),
    ("hindi", "shopify_article_id_hindi"),
]


def _put_article_image(domain: str, token: str, blog_id: str, article_id: str,
                       attachment_b64: str, filename: str) -> dict:
    """PUT /articles/{id}.json with new image attachment. Shopify mints
    a fresh CDN URL on receipt."""
    nbid = str(blog_id).split("/")[-1]
    naid = str(article_id).split("/")[-1]
    url = f"https://{domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{nbid}/articles/{naid}.json"
    r = requests.put(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": {
            "id": naid,
            "image": {"attachment": attachment_b64, "filename": filename},
        }},
        timeout=60,
    )
    r.raise_for_status()
    return r.json().get("article", {})


def push_one(conn, blog: dict, apply: bool) -> dict:
    brand = blog["brand"]
    cfg = get_brand_config(brand, conn)
    fresh = _refresh_brand_token(brand)
    if fresh:
        cfg["token"] = fresh
    domain = cfg.get("domain") or ""
    blog_id_shopify = cfg.get("blog_id") or ""
    token = cfg.get("token") or ""
    if not domain or not token or not blog_id_shopify:
        return {"id": blog["id"], "brand": brand, "status": "missing_creds"}
    if not blog.get("image_base64") or not blog.get("image_filename"):
        return {"id": blog["id"], "brand": brand, "status": "no_image_in_db"}

    # Find any per-language article ids that exist
    targets = [(lang, blog.get(col)) for lang, col in LANG_COLS if blog.get(col)]
    if not targets:
        return {"id": blog["id"], "brand": brand, "status": "no_shopify_articles"}

    new_cdn_url = ""
    pushed = []
    errors = []
    for lang, art_id in targets:
        try:
            if not apply:
                pushed.append((lang, "(dry-run)"))
                continue
            article = _put_article_image(
                domain, token, blog_id_shopify, art_id,
                blog["image_base64"], blog["image_filename"],
            )
            # Shopify often returns the CDN url asynchronously; poll briefly.
            cdn = (article.get("image") or {}).get("src", "") if isinstance(article.get("image"), dict) else ""
            if not cdn:
                # GET to pick up the populated CDN URL
                for _ in range(5):
                    time.sleep(2)
                    nbid = str(blog_id_shopify).split("/")[-1]
                    naid = str(art_id).split("/")[-1]
                    url = f"https://{domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{nbid}/articles/{naid}.json"
                    r = requests.get(url, headers={"X-Shopify-Access-Token": token}, timeout=30)
                    if r.ok:
                        a = r.json().get("article", {})
                        img = a.get("image") or {}
                        if isinstance(img, dict) and img.get("src"):
                            cdn = img["src"]; break
            if cdn and not new_cdn_url:
                new_cdn_url = cdn
            pushed.append((lang, cdn or "(no-cdn-yet)"))
        except Exception as e:
            errors.append((lang, str(e)[:120]))

    # Persist the freshly-minted CDN URL so future republishes reuse it.
    if apply and new_cdn_url:
        conn.execute(
            "UPDATE blog_posts SET image_cdn_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (new_cdn_url, blog["id"]),
        )
        conn.commit()

    return {
        "id": blog["id"], "brand": brand,
        "status": "ok" if not errors else "partial",
        "pushed": pushed, "errors": errors,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--blog-id", type=int, default=None)
    args = ap.parse_args()
    if args.dry_run and args.apply:
        print("ERROR: pick --dry-run OR --apply", file=sys.stderr)
        return 2
    apply = bool(args.apply)
    print(f"[{'APPLY' if apply else 'DRY-RUN'}] Pushing regenerated blog images to Shopify")
    print()

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    where_id = "AND id = ?" if args.blog_id is not None else ""
    params: tuple = (args.blog_id,) if args.blog_id is not None else ()
    rows = conn.execute(
        f"""SELECT * FROM blog_posts
            WHERE image_base64 IS NOT NULL AND image_base64 != ''
              AND (image_cdn_url IS NULL OR image_cdn_url = '')
              {where_id}
            ORDER BY id""",
        params,
    ).fetchall()
    print(f"  blogs needing image push: {len(rows)}")
    print()

    ok = fail = 0
    for blog in rows:
        b = dict(blog)
        print(f"  [{b['id']}] [{b['brand']}] {(b['title_cleaned'] or '')[:55]}")
        res = push_one(conn, b, apply)
        if res.get("status") == "ok":
            ok += 1
        else:
            fail += 1
        print(f"      → {res}")
    conn.close()

    print()
    print(f"Done. OK: {ok}, Failed: {fail}")
    if not apply:
        print("(dry-run — no Shopify writes. Re-run with --apply to commit.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
