"""Retroactively update the recommended-products block on already-published
Mamaearth FAQ WP posts.

The new `_build_wp_recommended_products_html` (post products.image_url
backfill) renders an <img> per card. Existing live posts have the OLD
block (title + Shop Now button only). This script:

  1. For each Mamaearth answer with a live post (shopify_article_id set),
  2. GETs the current post content from WP
  3. Re-runs _lookup_recommended_products + _build_wp_recommended_products_html
     to get the new image-bearing block
  4. Locates the old <div class="recommended-products">...</div> in the body
     via regex and substitutes the new block
  5. POSTs the updated content back to WP /wp-json/wp/v2/posts/{id}

Idempotent — if the post body already matches the new block, no change.
Also updates answers.answer_html so the DB stays in sync.
"""
from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

import requests

from blog.step3_publish.publish_to_wordpress import (
    _wp_base, _auth_header,
    _lookup_recommended_products, _build_wp_recommended_products_html,
)

# Match the wrapper div the current renderer emits. Greedy on the inside —
# the only div with this exact class is ours.
RECO_BLOCK_RE = re.compile(
    r'<div class="recommended-products"[^>]*>.*?</div>\s*</div>',
    re.S,
)


def get_post(post_id: str) -> dict | None:
    try:
        r = requests.get(
            f"{_wp_base()}/wp-json/wp/v2/posts/{post_id}",
            headers=_auth_header(),
            timeout=30,
        )
        r.raise_for_status()
        return r.json()
    except Exception as e:
        print(f"  GET post {post_id} failed: {e}")
        return None


def patch_post_content(post_id: str, content: str) -> bool:
    try:
        r = requests.post(
            f"{_wp_base()}/wp-json/wp/v2/posts/{post_id}",
            headers=_auth_header(),
            json={"content": content},
            timeout=60,
        )
        return r.status_code in (200, 201)
    except Exception as e:
        print(f"  PATCH post {post_id} failed: {e}")
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--answer-id", type=int)
    args = ap.parse_args()

    conn = sqlite3.connect(str(ROOT / "data" / "bpc_pipeline.db"), timeout=30)
    conn.row_factory = sqlite3.Row

    # Source of recommended-products: parse answer_html for own-brand product
    # anchors. (`products_recommended_json` column doesn't exist on answers —
    # historic data was never stored. Anchors in the body are the only
    # retroactive evidence of which products this FAQ pitched.)
    if args.answer_id:
        rows = conn.execute(
            "SELECT id, language, brand, shopify_article_id, answer_html "
            "FROM answers WHERE id = ?",
            (args.answer_id,),
        ).fetchall()
    else:
        rows = conn.execute(
            """SELECT id, language, brand, shopify_article_id, answer_html
                 FROM answers
                WHERE brand = 'Mamaearth'
                  AND published_url IS NOT NULL AND published_url != ''
                  AND shopify_article_id IS NOT NULL AND shopify_article_id != ''
                ORDER BY id"""
        ).fetchall()
        if not args.all:
            rows = rows[: args.limit]

    print(f"Targets: {len(rows)} Mamaearth FAQ posts", flush=True)

    ANCHOR_RE = re.compile(r'href="(https?://mamaearth\.in/product[s]?/[^"#?]+)"', re.I)

    ok = noop = err = 0
    for i, r in enumerate(rows, 1):
        aid = r["id"]
        lang = r["language"]
        post_id = r["shopify_article_id"]
        body = r["answer_html"] or ""

        # Extract Mamaearth product URLs from the body's anchors
        urls = list(dict.fromkeys(ANCHOR_RE.findall(body)))
        if not urls:
            noop += 1
            print(f"  [{i}/{len(rows)}] #{aid} {lang} → no Mamaearth product anchors, skip")
            continue

        # Look up each URL (with /product/ vs /products/ normalization)
        matched = []
        seen = set()
        for url in urls:
            cands = [url]
            if "/products/" in url:
                cands.append(url.replace("/products/", "/product/"))
            elif "/product/" in url:
                cands.append(url.replace("/product/", "/products/"))
            ph = ",".join("?" * len(cands))
            row = conn.execute(
                f"SELECT brand, name, display_name, url, image_url FROM products WHERE url IN ({ph}) LIMIT 1",
                cands,
            ).fetchone()
            if row and row["url"] not in seen:
                seen.add(row["url"])
                matched.append(dict(row))
        if not matched:
            noop += 1
            print(f"  [{i}/{len(rows)}] #{aid} {lang} → no products matched, skip")
            continue

        new_block = _build_wp_recommended_products_html(matched, lang)
        if not new_block:
            noop += 1
            continue

        # Pull live post content (don't trust DB.answer_html — older posts
        # may have been edited in WP since insert)
        post = get_post(post_id)
        if not post:
            err += 1
            continue
        old_content = (post.get("content", {}) or {}).get("rendered", "") or ""
        # WP REST returns the rendered field for GET; for POST we need raw.
        # Fall back to fetch with context=edit which returns "raw".
        if "raw" in (post.get("content", {}) or {}):
            old_content = post["content"]["raw"]
        else:
            try:
                r2 = requests.get(
                    f"{_wp_base()}/wp-json/wp/v2/posts/{post_id}?context=edit",
                    headers=_auth_header(), timeout=30,
                )
                r2.raise_for_status()
                old_content = r2.json().get("content", {}).get("raw", old_content)
            except Exception:
                pass

        if 'class="recommended-products"' not in old_content:
            # Block was never inserted — append now (rare).
            new_content = old_content + "\n\n" + new_block
            action = "APPEND"
        elif new_block in old_content:
            noop += 1
            print(f"  [{i}/{len(rows)}] #{aid} {lang} → already current, skip")
            continue
        else:
            new_content, n_subs = RECO_BLOCK_RE.subn(new_block, old_content, count=1)
            if not n_subs:
                err += 1
                print(f"  [{i}/{len(rows)}] #{aid} {lang} → regex didn't match block")
                continue
            action = "REPLACE"

        if args.dry_run:
            print(f"  [{i}/{len(rows)}] #{aid} {lang} → {action} (dry-run, +{len(matched)} cards)")
            continue

        if patch_post_content(post_id, new_content):
            conn.execute(
                "UPDATE answers SET answer_html = ?, updated_at=CURRENT_TIMESTAMP WHERE id = ?",
                (new_content, aid),
            )
            conn.commit()
            ok += 1
            print(f"  [{i}/{len(rows)}] #{aid} {lang} → {action} OK ({len(matched)} cards)")
            time.sleep(1)
        else:
            err += 1
            print(f"  [{i}/{len(rows)}] #{aid} {lang} → PATCH failed")

    print(f"\nDone. ok={ok}, noop={noop}, err={err}, total={len(rows)}")
    conn.close()
    return 0 if err == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
