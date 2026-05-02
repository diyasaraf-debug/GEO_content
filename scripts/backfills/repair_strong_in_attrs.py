"""Retroactively fix `<strong>` injected inside HTML attribute values.

Symptom (user-reported on a Mamaearth Hinglish FAQ):
  <table style="width: <strong>100%</strong>; ...">
  → browser fails to parse the style attribute, table renders broken.

Root cause: an earlier version of apply_deterministic_bolding wrapped any
percentage-looking token, INCLUDING ones inside `style="width: 100%"`.
The current function (post-fix) skips matches inside open tags, but the
already-published bodies still carry the corruption.

This script:
  1. Re-runs apply_deterministic_bolding on every answer's answer_html
     — its unwrap step (line 211) strips ALL existing <strong>/<b>, then
     re-applies bolding only outside tags. Idempotent.
  2. UPDATEs the DB.
  3. For published rows, re-PATCHes the live Shopify article / WP post
     with the cleaned body so the public URL renders correctly.

Usage:
  /usr/bin/python3 scripts/backfills/repair_strong_in_attrs.py --dry-run
  /usr/bin/python3 scripts/backfills/repair_strong_in_attrs.py --limit 5
  /usr/bin/python3 scripts/backfills/repair_strong_in_attrs.py --all
"""
from __future__ import annotations

import argparse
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

from blog.step2_evaluate_formatting.evaluate_formatting import apply_deterministic_bolding
from pipeline.step7_publish.publish_to_shopify import (
    SHOPIFY_API_VERSION, get_brand_config, _refresh_brand_token,
    MAMAEARTH_NOT_ON_SHOPIFY,
)
from blog.step3_publish.publish_to_wordpress import _wp_base, _auth_header

CORRUPTION_RE = re.compile(r'<\w[^>]*<strong>')


def is_corrupted(html: str) -> bool:
    return bool(html) and CORRUPTION_RE.search(html) is not None


def patch_shopify_article(domain: str, token: str, blog_id: str, article_id: str, body_html: str) -> bool:
    nbid = str(blog_id).split("/")[-1]
    naid = str(article_id).split("/")[-1]
    url = f"https://{domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{nbid}/articles/{naid}.json"
    try:
        r = requests.put(
            url,
            headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
            json={"article": {"id": int(naid), "body_html": body_html}},
            timeout=60,
        )
        return r.status_code in (200, 201)
    except Exception:
        return False


def patch_wp_post(post_id: str, body_html: str) -> bool:
    try:
        r = requests.post(
            f"{_wp_base()}/wp-json/wp/v2/posts/{post_id}",
            headers=_auth_header(),
            json={"content": body_html},
            timeout=60,
        )
        return r.status_code in (200, 201)
    except Exception:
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

    if args.answer_id:
        rows = conn.execute(
            "SELECT id, brand, language, published_url, shopify_article_id, answer_html FROM answers WHERE id = ?",
            (args.answer_id,),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT id, brand, language, published_url, shopify_article_id, answer_html FROM answers ORDER BY id"
        ).fetchall()

    candidates = [r for r in rows if is_corrupted(r["answer_html"])]
    print(f"Total answers in DB: {len(rows)}")
    print(f"Corrupted (<strong> in attribute): {len(candidates)}")

    if not args.all and not args.answer_id:
        candidates = candidates[: args.limit]
    print(f"Processing: {len(candidates)}")

    # Cache brand creds + tokens to avoid hammering refresh
    cred_cache: dict = {}
    db_fixed = live_fixed = errors = no_post_id = 0

    for i, r in enumerate(candidates, 1):
        aid = r["id"]
        brand = r["brand"] or ""
        post_id = r["shopify_article_id"] or ""
        original = r["answer_html"]
        cleaned = apply_deterministic_bolding(original)
        if cleaned == original:
            print(f"  [{i}/{len(candidates)}] #{aid} {brand} → no-op (already clean somehow)")
            continue
        # Sanity: cleaned should no longer have corruption
        if is_corrupted(cleaned):
            errors += 1
            print(f"  [{i}/{len(candidates)}] #{aid} {brand} → STILL CORRUPTED after bolding, skip")
            continue

        if args.dry_run:
            print(f"  [{i}/{len(candidates)}] #{aid} {brand} → would clean ({len(original)}→{len(cleaned)} chars)")
            continue

        # Update DB
        conn.execute(
            "UPDATE answers SET answer_html = ?, updated_at=CURRENT_TIMESTAMP WHERE id = ?",
            (cleaned, aid),
        )
        conn.commit()
        db_fixed += 1

        # PATCH live post if published
        if r["published_url"] and post_id:
            if brand in MAMAEARTH_NOT_ON_SHOPIFY:
                if patch_wp_post(post_id, cleaned):
                    live_fixed += 1
                    print(f"  [{i}/{len(candidates)}] #{aid} [{brand}] DB+WP ok")
                else:
                    errors += 1
                    print(f"  [{i}/{len(candidates)}] #{aid} [{brand}] WP PATCH failed")
            else:
                if brand not in cred_cache:
                    cfg = get_brand_config(brand, conn)
                    fresh = _refresh_brand_token(brand)
                    if fresh:
                        cfg["token"] = fresh
                    cred_cache[brand] = cfg
                cfg = cred_cache[brand]
                blog_id = cfg.get("faq_blog_id") or cfg.get("blog_id") or ""
                if not (cfg.get("domain") and cfg.get("token") and blog_id):
                    errors += 1
                    print(f"  [{i}/{len(candidates)}] #{aid} [{brand}] missing config")
                    continue
                if patch_shopify_article(cfg["domain"], cfg["token"], blog_id, post_id, cleaned):
                    live_fixed += 1
                    print(f"  [{i}/{len(candidates)}] #{aid} [{brand}] DB+Shopify ok")
                else:
                    errors += 1
                    print(f"  [{i}/{len(candidates)}] #{aid} [{brand}] Shopify PATCH failed")
            time.sleep(0.5)
        else:
            no_post_id += 1
            print(f"  [{i}/{len(candidates)}] #{aid} [{brand}] DB ok (not published)")

    print(f"\nDone. db_fixed={db_fixed}, live_fixed={live_fixed}, errors={errors}, no_post_id={no_post_id}")
    conn.close()
    return 0 if errors == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
