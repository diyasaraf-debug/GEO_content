#!/usr/bin/env python3
"""Publish a small batch of approved FAQ answers to the aqua-staging
Shopify store, in EN + every enabled translation. Each article carries
the `lang:<code>` tag (added automatically by publish_shopify.publish_article).

Used to seed enough multilingual content on aqua-staging to demonstrate
the language-tabs listing without touching the production Aqualogica
store. Pulls source rows from existing Aqualogica answers (the easiest
quality EN-approved ones) and publishes them to a *different* Shopify
store via the "Aqua Staging" brand config.

Important: the SOURCE answers stay branded as "Aqualogica" in the
pipeline DB. Their `published_url` and `shopify_article_id` fields
are NOT overwritten — we record the staging publish into a separate
log file so we can roll back later if needed.

Usage:
  python3 publish_sample_to_staging.py --dry-run --count 4
  python3 publish_sample_to_staging.py --apply --count 4
  python3 publish_sample_to_staging.py --apply --answer-id 47   # one-off
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

from pipeline.step7_publish.publish_to_shopify import (
    BRAND_SHOPIFY_CONFIG, get_brand_config, publish_article,
    FAQ_BLOG_HANDLE,
)

DB_PATH = ROOT / "data" / "bpc_pipeline.db"
LOG_PATH = ROOT / "data" / "staging_publish_log.jsonl"

STAGING_BRAND = "Aqua Staging"


def _staging_config_or_die() -> dict:
    cfg = BRAND_SHOPIFY_CONFIG.get(STAGING_BRAND, {})
    missing = [k for k in ("domain", "token", "faq_blog_id") if not cfg.get(k)]
    if missing:
        raise SystemExit(
            f"\nERROR: aqua-staging is missing env vars: {missing}\n"
            "  Set in .env:\n"
            "    SHOPIFY_AQUASTAGING_DOMAIN=aqualogicadev.myshopify.com\n"
            "    SHOPIFY_AQUASTAGING_TOKEN=<paste from OAuth install>\n"
            "    SHOPIFY_AQUASTAGING_FAQ_BLOG_ID=<numeric blog id for /blogs/faq>\n"
            "    SHOPIFY_AQUASTAGING_BLOG_ID=<numeric blog id for /blogs/news>\n"
        )
    return cfg


def _pick_answer_ids(conn: sqlite3.Connection, count: int) -> list[int]:
    """Pick N approved Aqualogica EN answers that already have at least
    one translation — so we can demonstrate the language-tab feature."""
    rows = conn.execute(
        """SELECT a.id
           FROM answers a
           WHERE a.brand = 'Aqualogica'
             AND a.language = 'en'
             AND a.review_status IN ('approved', 'pending_review')
             AND EXISTS (
                 SELECT 1 FROM answers t
                 WHERE t.canonical_answer_id = a.id
                   AND t.language != 'en'
                   AND t.review_status IN ('approved', 'pending_review')
             )
           ORDER BY a.id DESC
           LIMIT ?""",
        (count,),
    ).fetchall()
    return [r[0] for r in rows]


def _cluster(conn: sqlite3.Connection, en_id: int) -> list[sqlite3.Row]:
    """EN canonical + every translation. Order: EN first, then siblings."""
    conn.row_factory = sqlite3.Row
    return conn.execute(
        """SELECT a.id, a.language, a.title, a.seo_slug, a.answer_html,
                  a.author_name, sd.jsonld AS schema_jsonld
           FROM answers a
           LEFT JOIN schema_documents sd
                  ON sd.answer_id = a.id AND sd.language = a.language
           WHERE a.id = ? OR a.canonical_answer_id = ?
           ORDER BY CASE WHEN a.language = 'en' THEN 0 ELSE 1 END, a.id""",
        (en_id, en_id),
    ).fetchall()


def _log_publish(record: dict) -> None:
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    with LOG_PATH.open("a") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--count", type=int, default=4)
    ap.add_argument("--answer-id", type=int, default=None)
    args = ap.parse_args()
    apply = bool(args.apply)
    if args.dry_run and apply:
        print("ERROR: pick --dry-run OR --apply", file=sys.stderr)
        return 2

    cfg = _staging_config_or_die()
    print(f"Target: aqua-staging ({cfg['domain']})")
    print(f"FAQ blog id: {cfg['faq_blog_id']}")
    print()

    conn = sqlite3.connect(DB_PATH)
    if args.answer_id is not None:
        en_ids = [args.answer_id]
    else:
        en_ids = _pick_answer_ids(conn, args.count)
        if not en_ids:
            print("No approved Aqualogica EN answers with translations to use.")
            return 1
        print(f"Picked EN canonical IDs: {en_ids}")

    total_articles = 0
    for en_id in en_ids:
        cluster = _cluster(conn, en_id)
        print(f"\n  Cluster from EN #{en_id}: {len(cluster)} language version(s)")
        for row in cluster:
            lang = (row["language"] or "en").lower()
            base_slug = row["seo_slug"] or ""
            handle = base_slug if lang == "en" else f"{base_slug}-{lang}"
            print(f"    [{lang:8}] #{row['id']} → handle={handle}")
            if not apply:
                total_articles += 1
                continue
            try:
                article = publish_article(
                    store_domain=cfg["domain"],
                    token=cfg["token"],
                    blog_id=cfg["faq_blog_id"],
                    title=row["title"],
                    body_html=row["answer_html"] or "",
                    handle=handle,
                    schema_jsonld=row["schema_jsonld"] or "",
                    author_name=(row["author_name"] or "Dr. Saugata Dutta"),
                    blog_handle=FAQ_BLOG_HANDLE,
                    tags=f"lang:{lang}",
                )
                _log_publish({
                    "ts": time.time(),
                    "answer_id": row["id"],
                    "language": lang,
                    "url": article.get("onlineStoreUrl", ""),
                    "shopify_article_id": article.get("id", ""),
                    "store": "aqua-staging",
                })
                print(f"      → {article.get('onlineStoreUrl', '(no url)')}")
                total_articles += 1
                time.sleep(1.0)  # gentle pacing
            except Exception as e:
                print(f"      FAILED: {e}")

    conn.close()
    print()
    print(f"{'Would publish' if not apply else 'Published'} "
          f"{total_articles} articles to aqua-staging.")
    print(f"Log: {LOG_PATH}")
    if not apply:
        print("(dry-run — no Shopify writes. Re-run with --apply to commit.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
