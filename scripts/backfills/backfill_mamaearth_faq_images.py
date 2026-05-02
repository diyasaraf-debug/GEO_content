"""Backfill featured images on already-published Mamaearth FAQ posts.

Mirrors the per-blog featured-image flow but for the FAQ answers that
shipped before publish_mamaearth_answer was wired to upload images.

Per-row flow:
  1. Skip if image_cdn_url is already set in DB.
  2. generate_blog_image(title, "Mamaearth") via Imagen.
  3. POST to /wp-json/wp/v2/media to upload.
  4. PATCH the WP post (POST to /wp-json/wp/v2/posts/<id>) with featured_media.
  5. Update answers row with image_base64 / image_filename / image_cdn_url.

Skips rows whose shopify_article_id (== WP post id for Mamaearth) is missing.
Hinglish posts share the EN canonical's image — set image_cdn_url on both.

Usage:
  /usr/bin/python3 scripts/backfills/backfill_mamaearth_faq_images.py --dry-run
  /usr/bin/python3 scripts/backfills/backfill_mamaearth_faq_images.py --limit 5
  /usr/bin/python3 scripts/backfills/backfill_mamaearth_faq_images.py --all
"""
from __future__ import annotations

import argparse
import base64
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

import requests

from blog.step1_generate_blog.generate_blog import generate_blog_image
from blog.step3_publish.publish_to_wordpress import _wp_base, _auth_header, _upload_media


def patch_post_featured_media(post_id: str, media_id: int) -> bool:
    url = f"{_wp_base()}/wp-json/wp/v2/posts/{post_id}"
    r = requests.post(
        url, headers=_auth_header(),
        json={"featured_media": int(media_id)},
        timeout=60,
    )
    return r.status_code in (200, 201)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--answer-id", type=int)
    args = ap.parse_args()

    conn = sqlite3.connect(str(ROOT / "data" / "bpc_pipeline.db"))
    conn.row_factory = sqlite3.Row

    if args.answer_id:
        rows = conn.execute(
            "SELECT id, title, language, shopify_article_id, image_cdn_url, canonical_answer_id "
            "FROM answers WHERE id = ?",
            (args.answer_id,),
        ).fetchall()
    else:
        rows = conn.execute(
            """SELECT id, title, language, shopify_article_id, image_cdn_url, canonical_answer_id
                 FROM answers
                WHERE brand = 'Mamaearth'
                  AND published_url IS NOT NULL AND published_url != ''
                  AND shopify_article_id IS NOT NULL AND shopify_article_id != ''
                  AND (image_cdn_url IS NULL OR image_cdn_url = '')
                ORDER BY language ASC, id"""  # 'en' < 'hinglish' alphabetically — EN first
        ).fetchall()

    if not args.all and not args.answer_id:
        rows = rows[: args.limit]

    print(f"Targets: {len(rows)}")

    # EN-first ordering means Hinglish twins find the canonical's image_b64
    # already saved to DB on the second pass.
    ok = err = skipped = 0
    for i, r in enumerate(rows, 1):
        aid = r["id"]
        title = r["title"]
        lang = r["language"]
        post_id = r["shopify_article_id"]
        canonical_id = r["canonical_answer_id"]

        # Translation: reuse the EN canonical's image — same featured_media id
        if lang in ("hinglish", "hindi") and canonical_id:
            en_row = conn.execute(
                "SELECT image_base64, image_filename, image_cdn_url FROM answers WHERE id = ?",
                (canonical_id,),
            ).fetchone()
            if en_row and en_row["image_base64"]:
                img_b64 = en_row["image_base64"]
                img_filename = en_row["image_filename"]
                img_cdn = en_row["image_cdn_url"]
            else:
                # EN canonical hasn't been imaged yet (will be in this run since
                # we ordered EN first); skip for now.
                skipped += 1
                print(f"  [{i}/{len(rows)}] #{aid} {lang} → skip (EN canonical has no image yet)")
                continue
            if args.dry_run:
                print(f"  [{i}/{len(rows)}] #{aid} {lang} → REUSE EN image (dry-run)")
                continue
            try:
                # Re-upload media to WP for this language's slug context, OR
                # reuse the canonical's media id. Simpler: upload once per lang.
                media = _upload_media(img_b64, img_filename)
                if media:
                    if patch_post_featured_media(post_id, media["id"]):
                        conn.execute(
                            "UPDATE answers SET image_base64=?, image_filename=?, image_cdn_url=? WHERE id=?",
                            (img_b64, img_filename, media.get("source_url"), aid),
                        )
                        conn.commit()
                        ok += 1
                        print(f"  [{i}/{len(rows)}] #{aid} {lang} → PATCHED → {media.get('source_url','')[:80]}")
                    else:
                        err += 1
                        print(f"  [{i}/{len(rows)}] #{aid} {lang} → PATCH FAILED")
                else:
                    err += 1
                    print(f"  [{i}/{len(rows)}] #{aid} {lang} → upload failed")
            except Exception as e:
                err += 1
                print(f"  [{i}/{len(rows)}] #{aid} {lang} → ERROR: {e}")
            continue

        # EN canonical: generate fresh image
        if args.dry_run:
            print(f"  [{i}/{len(rows)}] #{aid} EN → GENERATE & PATCH (dry-run): {title[:60]}")
            continue
        try:
            img_bytes, img_filename = generate_blog_image(title, "Mamaearth")
            if not img_bytes:
                err += 1
                print(f"  [{i}/{len(rows)}] #{aid} EN → generate returned empty")
                continue
            img_b64 = base64.b64encode(img_bytes).decode("ascii")
            media = _upload_media(img_b64, img_filename)
            if not media:
                err += 1
                print(f"  [{i}/{len(rows)}] #{aid} EN → media upload failed")
                continue
            if not patch_post_featured_media(post_id, media["id"]):
                err += 1
                print(f"  [{i}/{len(rows)}] #{aid} EN → PATCH failed")
                continue
            conn.execute(
                "UPDATE answers SET image_base64=?, image_filename=?, image_cdn_url=? WHERE id=?",
                (img_b64, img_filename, media.get("source_url"), aid),
            )
            conn.commit()
            ok += 1
            print(f"  [{i}/{len(rows)}] #{aid} EN → DONE → {media.get('source_url','')[:80]}")
            time.sleep(1)
        except Exception as e:
            err += 1
            print(f"  [{i}/{len(rows)}] #{aid} EN → ERROR: {e}")

    print(f"\nDone. ok={ok}, errors={err}, skipped={skipped}")
    conn.close()
    return 0 if err == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
