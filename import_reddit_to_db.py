#!/usr/bin/env python3
"""
Import Reddit CSV files into the SQLite DB.

Reads all CSVs from data-sources/reddit-scrapes/ and outputs/reddit/, groups comments per post,
and upserts into the reddit_posts table. Handles both old (9-col) and new (16-col) formats.

Usage:
  python3 import_reddit_to_db.py
  python3 import_reddit_to_db.py --db-path data/bpc_pipeline.db
"""

import argparse
import csv
import json
import re
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def parse_args():
    parser = argparse.ArgumentParser(description="Import Reddit CSVs into DB.")
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    return parser.parse_args()


def extract_subreddit_from_url(url: str) -> str:
    """Extract subreddit name from a Reddit URL."""
    match = re.search(r"/r/([^/]+)", url)
    return match.group(1) if match else ""


def load_csv(path: Path) -> list:
    """Load a CSV and return list of row dicts."""
    try:
        with open(path, newline="", encoding="utf-8-sig") as f:
            return list(csv.DictReader(f))
    except Exception as e:
        print(f"  skip {path.name}: {e}", file=sys.stderr)
        return []


def group_posts(csv_rows: list, source_file: str) -> dict:
    """Group CSV rows by post_id, aggregating comments.

    Returns {post_id: {post_fields..., comments: [{author, text, score}]}}
    """
    posts = {}

    for row in csv_rows:
        pid = row.get("post_id", "").strip()
        if not pid:
            continue

        # Determine subreddit (new format has it, old format needs URL parsing)
        subreddit = row.get("subreddit", "").strip()
        if not subreddit:
            url = row.get("url", "") or row.get("permalink", "") or ""
            subreddit = extract_subreddit_from_url(url)
        if not subreddit:
            continue

        if pid not in posts:
            posts[pid] = {
                "post_id": pid,
                "subreddit": subreddit,
                "title": (row.get("title", "") or "").strip(),
                "description": (row.get("description", "") or "").strip(),
                "author": (row.get("author", "") or "").strip(),
                "post_score": int(row.get("post_score", 0) or 0),
                "post_created_utc": row.get("post_created_utc", ""),
                "permalink": row.get("permalink", "") or row.get("url", ""),
                "post_url": row.get("post_url", "") or row.get("url", ""),
                "mode": row.get("mode", ""),
                "imported_from": source_file,
                "comments": [],
            }

        # Add comment if present
        comment_text = (row.get("comment", "") or "").strip()
        if comment_text:
            posts[pid]["comments"].append({
                "author": (row.get("comment_author", "") or "").strip(),
                "text": comment_text,
                "score": int(row.get("comment_score", 0) or 0),
            })

    return posts


def upsert_posts(conn: sqlite3.Connection, posts: dict):
    """Upsert posts into reddit_posts table."""
    inserted = 0
    updated = 0

    for post in posts.values():
        comments_json = json.dumps(post["comments"], ensure_ascii=False)
        comment_count = len(post["comments"])

        existing = conn.execute(
            "SELECT post_id, comments_json FROM reddit_posts WHERE post_id = ?",
            (post["post_id"],),
        ).fetchone()

        if existing:
            # Merge comments (deduplicate by text)
            old_comments = json.loads(existing[1] or "[]")
            old_texts = {c["text"] for c in old_comments}
            new_comments = [c for c in post["comments"] if c["text"] not in old_texts]
            if new_comments:
                merged = old_comments + new_comments
                conn.execute(
                    """UPDATE reddit_posts
                       SET comments_json = ?, comment_count = ?,
                           post_score = MAX(post_score, ?)
                       WHERE post_id = ?""",
                    (json.dumps(merged, ensure_ascii=False), len(merged),
                     post["post_score"], post["post_id"]),
                )
                updated += 1
        else:
            conn.execute(
                """INSERT INTO reddit_posts
                   (post_id, subreddit, title, description, author, post_score,
                    post_created_utc, permalink, post_url, comments_json,
                    comment_count, mode, imported_from)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (post["post_id"], post["subreddit"], post["title"],
                 post["description"], post["author"], post["post_score"],
                 post["post_created_utc"], post["permalink"], post["post_url"],
                 comments_json, comment_count, post["mode"],
                 post["imported_from"]),
            )
            inserted += 1

    conn.commit()
    return inserted, updated


def main():
    args = parse_args()
    db_path = Path(args.db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(db_path)
    # Ensure reddit_posts table exists
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS reddit_posts (
            post_id TEXT PRIMARY KEY,
            subreddit TEXT NOT NULL,
            title TEXT,
            description TEXT,
            author TEXT,
            post_score INTEGER DEFAULT 0,
            post_created_utc TEXT,
            permalink TEXT,
            post_url TEXT,
            comments_json TEXT DEFAULT '[]',
            comment_count INTEGER DEFAULT 0,
            mode TEXT,
            imported_from TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reddit_posts_subreddit ON reddit_posts(subreddit);
    """)

    csv_dirs = [ROOT / "data-sources" / "reddit-scrapes", ROOT / "outputs" / "reddit"]
    all_csvs = []
    for d in csv_dirs:
        if d.exists():
            all_csvs.extend(sorted(d.glob("*.csv")))

    print(f"Found {len(all_csvs)} CSV files")

    total_inserted = 0
    total_updated = 0

    for csv_path in all_csvs:
        rows = load_csv(csv_path)
        if not rows:
            continue

        posts = group_posts(rows, csv_path.name)
        inserted, updated = upsert_posts(conn, posts)
        total_inserted += inserted
        total_updated += updated

        if inserted or updated:
            print(f"  {csv_path.name}: {len(posts)} posts ({inserted} new, {updated} merged)")

    conn.close()

    print(f"\nDone. {total_inserted} inserted, {total_updated} updated in {db_path}")


if __name__ == "__main__":
    main()
