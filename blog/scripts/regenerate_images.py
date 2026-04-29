#!/usr/bin/env python3
"""
TEMPORARY — one-off image regeneration for already-published blogs.

Re-runs generate_blog_image() (with the updated no-text Imagen prompt)
for every published blog, overwriting image_base64 + image_filename in
the DB and clearing image_cdn_url so the next publish/backfill pushes
the new image to Shopify.

Delete this script after the image backfill runs.

Usage:
  python3 blog/regenerate_images.py --dry-run          # list what would regen
  python3 blog/regenerate_images.py --blog-id 4        # one blog
  python3 blog/regenerate_images.py                    # all published blogs
  python3 blog/regenerate_images.py --include-unpublished
                                                       # all blogs in DB (incl. drafts)
"""

import argparse
import base64
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from blog.step1_generate_blog.generate_blog import generate_blog_image

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")


def regenerate(conn: sqlite3.Connection, blog_id: int, dry_run: bool) -> dict:
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT id, brand, title_cleaned, image_filename FROM blog_posts WHERE id = ?",
        (blog_id,),
    ).fetchone()
    if not row:
        raise ValueError(f"Blog {blog_id} not found")
    blog = dict(row)
    print(f"[{blog_id}] [{blog['brand']}] {blog['title_cleaned'][:60]}")
    print(f"  old image: {blog['image_filename'] or '(none)'}")

    if dry_run:
        print(f"  DRY-RUN: would regenerate image with new Imagen prompt")
        return {"id": blog_id, "dry_run": True}

    print(f"  calling Imagen...", end=" ", flush=True)
    t0 = time.time()
    img_bytes, new_filename = generate_blog_image(blog["title_cleaned"], blog["brand"])
    elapsed = time.time() - t0
    b64 = base64.b64encode(img_bytes).decode()
    print(f"OK ({elapsed:.1f}s, {len(img_bytes) // 1024} KB)")
    print(f"  new image: {new_filename}")

    # Clear image_cdn_url — next publish/backfill will re-upload via attachment.
    conn.execute(
        """UPDATE blog_posts SET
             image_base64 = ?, image_filename = ?, image_cdn_url = '',
             updated_at = CURRENT_TIMESTAMP
           WHERE id = ?""",
        (b64, new_filename, blog_id),
    )
    conn.commit()
    return {"id": blog_id, "filename": new_filename, "bytes": len(img_bytes)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db-path", default=DB_PATH)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--blog-id", type=int, default=None)
    parser.add_argument("--include-unpublished", action="store_true",
                        help="Include drafts/unpublished blogs (default: published only).")
    args = parser.parse_args()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    if args.blog_id is not None:
        blog_ids = [args.blog_id]
    elif args.include_unpublished:
        blog_ids = [
            r[0] for r in conn.execute(
                "SELECT id FROM blog_posts ORDER BY id"
            ).fetchall()
        ]
    else:
        blog_ids = [
            r[0] for r in conn.execute(
                "SELECT id FROM blog_posts "
                "WHERE status = 'published' AND published_url IS NOT NULL AND published_url != '' "
                "ORDER BY id"
            ).fetchall()
        ]

    mode = "DRY-RUN " if args.dry_run else ""
    print(f"{mode}Regenerating images for {len(blog_ids)} blog(s)\n")
    ok = fail = 0
    for bid in blog_ids:
        try:
            regenerate(conn, bid, args.dry_run)
            ok += 1
        except Exception as e:
            print(f"  FAILED blog {bid}: {e}")
            fail += 1
        print()
    conn.close()
    print(f"Done. OK: {ok}, Failed: {fail}")


if __name__ == "__main__":
    main()
