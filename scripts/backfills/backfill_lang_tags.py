#!/usr/bin/env python3
"""Backfill `lang:<code>` tags onto already-published Shopify articles.

Walks `answers` and `blog_posts` for the target brand, finds rows with a
shopify_article_id, and PUTs each article with its existing tags + the
new `lang:<code>` tag (additive — preserves any existing tags).

Default scope: --brand Aqualogica (per the SEO test rollout). Use
--all-brands to do every brand.

Usage:
  python3 backfill_lang_tags.py --dry-run                # default: Aqualogica only
  python3 backfill_lang_tags.py --apply
  python3 backfill_lang_tags.py --apply --all-brands
"""
from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from pathlib import Path
from typing import Optional

import requests
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
load_dotenv(ROOT / ".env")

from pipeline.step7_publish.publish_to_shopify import (
    BRAND_SHOPIFY_CONFIG, get_brand_config, _refresh_brand_token,
    SHOPIFY_API_VERSION,
)

DB_PATH = ROOT / "data" / "bpc_pipeline.db"


def _fetch_article_tags(domain: str, token: str, blog_id: str, article_id: str) -> str:
    """Read current tags from Shopify so we don't clobber editorial tags."""
    nbid = str(blog_id).split("/")[-1]
    naid = str(article_id).split("/")[-1]
    url = f"https://{domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{nbid}/articles/{naid}.json"
    r = requests.get(url, headers={"X-Shopify-Access-Token": token}, timeout=30)
    r.raise_for_status()
    return r.json().get("article", {}).get("tags", "") or ""


def _put_article_tags(domain: str, token: str, blog_id: str, article_id: str, tags: str) -> None:
    nbid = str(blog_id).split("/")[-1]
    naid = str(article_id).split("/")[-1]
    url = f"https://{domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{nbid}/articles/{naid}.json"
    r = requests.put(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": {"id": naid, "tags": tags}},
        timeout=30,
    )
    r.raise_for_status()


def _merge_tag(existing: str, new_tag: str) -> str:
    """Add `new_tag` if absent; strip any other lang:* so we don't have stale ones."""
    parts = [t.strip() for t in (existing or "").split(",") if t.strip()]
    parts = [t for t in parts if not t.lower().startswith("lang:")]
    parts.append(new_tag)
    seen, ordered = set(), []
    for t in parts:
        if t.lower() not in seen:
            seen.add(t.lower())
            ordered.append(t)
    return ", ".join(ordered)


def backfill_brand(conn: sqlite3.Connection, brand: str, apply: bool) -> dict:
    config = get_brand_config(brand, conn)
    fresh = _refresh_brand_token(brand)
    if fresh:
        config["token"] = fresh
    domain = config.get("domain") or ""
    token = config.get("token") or ""
    if not domain or not token:
        print(f"  [{brand}] missing domain/token — skipping")
        return {"brand": brand, "skipped": "no_creds"}

    faq_blog_id = config.get("faq_blog_id") or ""
    blog_id = config.get("blog_id") or ""

    # FAQ answers
    ans_rows = conn.execute(
        """SELECT id, language, shopify_article_id
           FROM answers
           WHERE brand = ?
             AND shopify_article_id IS NOT NULL AND shopify_article_id != ''
             AND published_url IS NOT NULL AND published_url != ''""",
        (brand,),
    ).fetchall()

    # Blog posts (per-language article ids stored in dedicated columns)
    blog_rows = conn.execute(
        """SELECT id, brand,
                  shopify_article_id_en, shopify_article_id_hindi, shopify_article_id_hinglish
           FROM blog_posts
           WHERE brand = ?""",
        (brand,),
    ).fetchall()

    blog_jobs = []
    for bid, _, en_id, hi_id, hg_id in blog_rows:
        if en_id:
            blog_jobs.append((bid, "en", en_id))
        if hi_id:
            blog_jobs.append((bid, "hi", hi_id))
        if hg_id:
            blog_jobs.append((bid, "hinglish", hg_id))

    print(f"  [{brand}] {len(ans_rows)} FAQs · {len(blog_jobs)} blog articles to tag")

    ok = fail = unchanged = 0

    def _do(blog_id_for_call: str, article_id: str, lang: str, surface: str, row_id: int):
        nonlocal ok, fail, unchanged
        tag = f"lang:{(lang or 'en').lower()}"
        try:
            existing = _fetch_article_tags(domain, token, blog_id_for_call, article_id)
            new_tags = _merge_tag(existing, tag)
            if new_tags == existing:
                unchanged += 1
                return
            if apply:
                _put_article_tags(domain, token, blog_id_for_call, article_id, new_tags)
            ok += 1
        except Exception as e:
            print(f"    [{surface} #{row_id} {lang}] error: {e}")
            fail += 1

    for aid, lang, sid in ans_rows:
        if not faq_blog_id:
            print(f"    [answer #{aid}] missing faq_blog_id, skipping")
            fail += 1
            continue
        _do(faq_blog_id, sid, lang or "en", "answer", aid)

    for bid, lang, sid in blog_jobs:
        if not blog_id:
            print(f"    [blog #{bid}] missing blog_id, skipping")
            fail += 1
            continue
        _do(blog_id, sid, lang, "blog", bid)

    return {"brand": brand, "tagged": ok, "unchanged": unchanged, "errors": fail}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--brand", default="Aqualogica")
    ap.add_argument("--all-brands", action="store_true")
    ap.add_argument("--db-path", default=str(DB_PATH))
    args = ap.parse_args()

    if args.dry_run and args.apply:
        print("ERROR: pick --dry-run OR --apply", file=sys.stderr)
        return 2
    apply = bool(args.apply)
    print(f"[{'APPLY' if apply else 'DRY-RUN'}] Backfilling lang:<code> tags")

    conn = sqlite3.connect(args.db_path)
    brands = list(BRAND_SHOPIFY_CONFIG.keys()) if args.all_brands else [args.brand]
    results = []
    for b in brands:
        results.append(backfill_brand(conn, b, apply))
    conn.close()

    print()
    for r in results:
        print(f"  {r}")
    if not apply:
        print()
        print("(dry-run — no Shopify writes. Re-run with --apply to commit.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
