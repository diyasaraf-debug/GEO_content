"""Recover from publish runs where Shopify article creates succeeded but the
DB UPDATE failed (e.g. SQLite locks during concurrent batch imports).

Symptom: review_status='approved', published_url IS NULL, but a retry hits
Shopify 422 because the article handle is already taken.

Algorithm per row:
  1. Build expected Shopify handle (seo_slug + '-{lang}' suffix for non-EN).
  2. GET /admin/api/<ver>/blogs/<faq_blog_id>/articles.json?handle=<handle>
  3. If 1+ articles returned → write published_url + shopify_article_id back
     to DB and set review_status='published'.
  4. If none → fall back to publish_one_answer (creates the article fresh).

Skips Mamaearth (WordPress path; no collision issue observed).

Usage:
  /usr/bin/python3 scripts/recovery/recover_orphaned_publishes.py            # full recovery
  /usr/bin/python3 scripts/recovery/recover_orphaned_publishes.py --dry-run  # report-only
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

import requests

from pipeline.step7_publish.publish_to_shopify import (
    SHOPIFY_API_VERSION, FAQ_BLOG_HANDLE,
    get_brand_config, _refresh_brand_token,
    publish_one_answer, MAMAEARTH_NOT_ON_SHOPIFY,
)


def expected_handle(seo_slug: str, lang: str) -> str:
    """Mirror publish_one_answer's handle convention: EN keeps the bare slug;
    Hinglish/Hindi append a language suffix to keep handles unique on the
    same Shopify blog."""
    seo_slug = (seo_slug or "").strip()
    lang = (lang or "en").lower()
    if not seo_slug or lang == "en":
        return seo_slug
    return f"{seo_slug}-{lang}"


def lookup_article_by_handle(domain: str, token: str, faq_blog_id: str, handle: str) -> dict | None:
    if not handle:
        return None
    url = (
        f"https://{domain}/admin/api/{SHOPIFY_API_VERSION}"
        f"/blogs/{faq_blog_id}/articles.json"
    )
    r = requests.get(
        url,
        headers={"X-Shopify-Access-Token": token},
        params={"handle": handle, "limit": 1},
        timeout=30,
    )
    if r.status_code != 200:
        return None
    arts = r.json().get("articles", [])
    return arts[0] if arts else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    con = sqlite3.connect(str(ROOT / "data" / "bpc_pipeline.db"))
    con.row_factory = sqlite3.Row

    rows = con.execute(
        """SELECT id, brand, language, seo_slug FROM answers
            WHERE review_status='approved'
              AND (published_url IS NULL OR published_url='')
              AND brand NOT IN ('Mamaearth')
            ORDER BY brand, id"""
    ).fetchall()
    total = len(rows)
    print(f"Orphan candidates (Shopify brands, approved+unpublished): {total}")
    if args.dry_run:
        print("(dry-run — no writes)")

    # Cache fresh tokens per brand to avoid hammering refresh on every row.
    token_cache: dict[str, dict] = {}
    recovered = created = missing_config = errors = 0

    for i, r in enumerate(rows, 1):
        aid, brand, lang, slug = r["id"], r["brand"], r["language"], r["seo_slug"]
        if brand in MAMAEARTH_NOT_ON_SHOPIFY:
            continue

        if brand not in token_cache:
            cfg = get_brand_config(brand, con)
            fresh = _refresh_brand_token(brand)
            if fresh:
                cfg["token"] = fresh
            token_cache[brand] = cfg
        cfg = token_cache[brand]
        faq_blog_id = cfg.get("faq_blog_id") or ""
        domain = cfg.get("domain") or ""
        token = cfg.get("token") or ""
        if not (domain and token and faq_blog_id):
            missing_config += 1
            print(f"  [{i}/{total}] #{aid} ({brand}): missing config — skip")
            continue

        handle = expected_handle(slug, lang)
        try:
            article = lookup_article_by_handle(domain, token, faq_blog_id, handle)
        except Exception as e:
            errors += 1
            print(f"  [{i}/{total}] #{aid} ({brand}): lookup error — {e}")
            continue

        if article:
            article_handle = article.get("handle", handle)
            article_id = str(article.get("id", ""))
            online_url = f"https://{domain}/blogs/{FAQ_BLOG_HANDLE}/{article_handle}"
            if args.dry_run:
                print(f"  [{i}/{total}] #{aid} ({brand}/{lang}) RECOVER → {online_url}")
            else:
                con.execute(
                    """UPDATE answers SET
                         published_url=?, shopify_article_id=?,
                         review_status='published', updated_at=CURRENT_TIMESTAMP
                       WHERE id=?""",
                    (online_url, article_id, aid),
                )
                con.commit()
                print(f"  [{i}/{total}] #{aid} ({brand}/{lang}) RECOVERED → {online_url}")
            recovered += 1
        else:
            # No article on Shopify — create it.
            if args.dry_run:
                print(f"  [{i}/{total}] #{aid} ({brand}/{lang}) CREATE (dry-run skipped)")
                continue
            try:
                res = publish_one_answer(con, aid)
                print(f"  [{i}/{total}] #{aid} ({brand}/{lang}) CREATED → {res.get('url','')}")
                created += 1
                # Light gap to be polite to Shopify rate limits.
                time.sleep(1)
            except Exception as e:
                errors += 1
                print(f"  [{i}/{total}] #{aid} ({brand}/{lang}) CREATE FAILED — {e}")

    con.close()
    print(
        f"\nDone. recovered={recovered}, created={created}, "
        f"missing_config={missing_config}, errors={errors}, total={total}"
    )
    return 0 if errors == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
