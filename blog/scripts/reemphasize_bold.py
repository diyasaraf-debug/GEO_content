#!/usr/bin/env python3
"""
TEMPORARY — one-off deterministic fix for over-bolded blog content.

Rule: unwrap any <strong>/<b> span whose inner text is <= 2 words.
Keeps only multi-word bolded phrases (the real takeaways).

Why this rule:
  <strong>SPF 50</strong>       ← 2 words, unwrap (a stat)
  <strong>98%</strong>          ← 1 word, unwrap (a stat)
  <strong>UVB rays</strong>     ← 2 words, unwrap (a term)
  <strong>apply two finger-lengths daily</strong>   ← 4 words, KEEP
                                (that's a real takeaway)

Trivial "loss": legitimate short-form emphasis like <strong>PA++++</strong>
also gets unwrapped. Acceptable tradeoff vs. the current "everything is
bold" problem. Zero cost, fully deterministic.

Delete this script after the one-off pass has run.

Usage:
  python3 blog/reemphasize_bold.py --dry-run          # show diff
  python3 blog/reemphasize_bold.py --blog-id 4        # one blog
  python3 blog/reemphasize_bold.py                    # all published blogs
"""

import argparse
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from blog.step2_evaluate_formatting.evaluate_formatting import _bold_density

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")

_SHORT_BOLD_MAX_WORDS = 2


def _count_inner_words(inner_html: str) -> int:
    # Count words in the text content of a bolded span, ignoring nested tags.
    text = re.sub(r"<[^>]+>", " ", inner_html)
    return len(re.findall(r"\b\w+\b", text))


def unwrap_short_bold(html: str, max_words: int = _SHORT_BOLD_MAX_WORDS) -> str:
    """Repeatedly unwrap any <strong>/<b> whose inner text is <= max_words
    words. Iterates because nested bolds need multiple passes."""
    pattern = re.compile(
        r"<(strong|b)\b[^>]*>(.*?)</\1>",
        re.IGNORECASE | re.DOTALL,
    )
    changed = True
    while changed:
        changed = False
        for m in pattern.finditer(html):
            inner = m.group(2)
            if _count_inner_words(inner) <= max_words:
                html = html[: m.start()] + inner + html[m.end():]
                changed = True
                break  # restart scan after mutation
    return html


def run_for_blog(conn: sqlite3.Connection, blog_id: int, dry_run: bool) -> dict:
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT id, brand, title_cleaned, blog_html_en, blog_html_hinglish, blog_html_hindi FROM blog_posts WHERE id = ?",
        (blog_id,),
    ).fetchone()
    if not row:
        raise ValueError(f"Blog {blog_id} not found")
    blog = dict(row)

    print(f"\n[{blog_id}] [{blog['brand']}] {blog['title_cleaned'][:60]}")
    updates = {}
    for col in ("blog_html_en", "blog_html_hinglish", "blog_html_hindi"):
        original = blog[col] or ""
        if not original:
            print(f"  {col}: empty, skipping")
            continue
        new_html = unwrap_short_bold(original)
        before = _bold_density(original)
        after = _bold_density(new_html)
        if new_html != original:
            print(f"  {col}: density {before:.1%} → {after:.1%} (changed)")
            updates[col] = new_html
        else:
            print(f"  {col}: density {before:.1%} (unchanged)")

    if not updates:
        return {"id": blog_id, "updated": False}
    if dry_run:
        return {"id": blog_id, "updated": False, "dry_run": True, "would_change": list(updates)}

    sets = ", ".join(f"{col} = ?" for col in updates)
    sets += ", updated_at = CURRENT_TIMESTAMP"
    params = list(updates.values()) + [blog_id]
    conn.execute(f"UPDATE blog_posts SET {sets} WHERE id = ?", params)
    conn.commit()
    return {"id": blog_id, "updated": True, "columns": list(updates)}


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
                "WHERE status IN ('approved', 'published') "
                "ORDER BY id"
            ).fetchall()
        ]

    mode = "DRY-RUN " if args.dry_run else ""
    print(f"{mode}Unwrapping short (<= {_SHORT_BOLD_MAX_WORDS} words) bolded spans in {len(blog_ids)} blog(s)")
    ok = fail = 0
    for bid in blog_ids:
        try:
            run_for_blog(conn, bid, args.dry_run)
            ok += 1
        except Exception as e:
            print(f"  FAILED blog {bid}: {e}")
            fail += 1
    conn.close()
    print(f"\nDone. OK: {ok}, Failed: {fail}")


if __name__ == "__main__":
    main()
