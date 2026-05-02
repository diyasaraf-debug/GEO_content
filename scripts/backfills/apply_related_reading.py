#!/usr/bin/env python3
"""Apply the 'Related reading' footer block retroactively to FAQ answers
AND blog posts (every language version of each blog).

Idempotent: if a row already has a block, it's replaced with the freshest
top-3 (so when new pages get published, older content gradually picks up
better links on the next run).

Default is --dry-run; pass --apply to write.

Usage:
  python3 apply_related_reading.py --dry-run
  python3 apply_related_reading.py --apply
  python3 apply_related_reading.py --apply --answer-id 42
  python3 apply_related_reading.py --apply --skip-blogs
  python3 apply_related_reading.py --apply --skip-faqs
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
from pipeline.step5_generate_answer.generate_related_reading import append_related_reading

DB_PATH = ROOT / "data" / "bpc_pipeline.db"


def _scrub_faqs(conn, apply, answer_id):
    if answer_id is not None:
        rows = conn.execute(
            """SELECT id, research_id, brand, answer_html, published_url
               FROM answers WHERE id = ?""",
            (answer_id,),
        ).fetchall()
    else:
        rows = conn.execute(
            """SELECT id, research_id, brand, answer_html, published_url
               FROM answers
               WHERE answer_html IS NOT NULL AND language = 'en'""",
        ).fetchall()

    rows_changed = 0
    counts = {0: 0, 1: 0, 2: 0, 3: 0}
    for aid, rid, brand, html, self_url in rows:
        if rid is None:
            continue
        new_html, stats = append_related_reading(
            html, conn, rid, brand, count=3, self_url=self_url,
        )
        n = stats["appended"]
        counts[n] = counts.get(n, 0) + 1
        if new_html != html:
            rows_changed += 1
            if apply:
                conn.execute(
                    "UPDATE answers SET answer_html = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    (new_html, aid),
                )
    if apply:
        conn.commit()
    return {"rows_scanned": len(rows), "rows_changed": rows_changed, "counts": counts}


def _scrub_blogs(conn, apply):
    import json as _json
    rows = conn.execute(
        """SELECT id, brand, title_cleaned, focus_keyword, published_url,
                  blog_html_en, blog_html_hinglish, blog_html_hindi,
                  extra_translations_json
           FROM blog_posts""",
    ).fetchall()

    rows_changed = 0
    blocks_added = 0
    for (bid, brand, title, fk, self_url, h_en, h_hg, h_hi, extra_json) in rows:
        kwargs = dict(
            conn=conn, blog_id=bid, brand=brand,
            focus_keyword=fk or "", blog_title=title or "",
            self_url=self_url, count=3,
        )
        new_en, s_en = append_related_reading(h_en or "", **kwargs)
        new_hg, s_hg = append_related_reading(h_hg or "", **kwargs)
        new_hi, s_hi = append_related_reading(h_hi or "", **kwargs)
        try:
            extra = _json.loads(extra_json or "{}")
        except _json.JSONDecodeError:
            extra = {}
        extra_block_count = 0
        for lang, payload in extra.items():
            inner = payload.get("blog_html") or ""
            new_inner, s_i = append_related_reading(inner, **kwargs)
            if new_inner != inner:
                payload["blog_html"] = new_inner
                extra_block_count += s_i["appended"]

        any_change = (
            new_en != (h_en or "") or new_hg != (h_hg or "")
            or new_hi != (h_hi or "") or extra_block_count > 0
        )
        if any_change:
            rows_changed += 1
            blocks_added += (
                s_en["appended"] + s_hg["appended"] + s_hi["appended"] + extra_block_count
            )
            if apply:
                conn.execute(
                    """UPDATE blog_posts SET
                          blog_html_en = ?, blog_html_hinglish = ?,
                          blog_html_hindi = ?, extra_translations_json = ?,
                          updated_at = CURRENT_TIMESTAMP
                       WHERE id = ?""",
                    (
                        new_en, new_hg, new_hi,
                        _json.dumps(extra, ensure_ascii=False),
                        bid,
                    ),
                )
    if apply:
        conn.commit()
    return {"rows_scanned": len(rows), "rows_changed": rows_changed, "blocks_added": blocks_added}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--answer-id", type=int, default=None)
    ap.add_argument("--skip-faqs", action="store_true")
    ap.add_argument("--skip-blogs", action="store_true")
    ap.add_argument("--db-path", default=str(DB_PATH))
    args = ap.parse_args()

    if args.dry_run and args.apply:
        print("ERROR: pick --dry-run OR --apply, not both", file=sys.stderr)
        return 2
    apply = bool(args.apply)
    mode = "APPLY" if apply else "DRY-RUN"
    print(f"[{mode}] Adding related-reading footers")
    print()

    conn = sqlite3.connect(args.db_path)

    if not args.skip_faqs:
        s = _scrub_faqs(conn, apply, args.answer_id)
        print("=== answers ===")
        print(f"  rows_scanned:  {s['rows_scanned']}")
        print(f"  rows_changed:  {s['rows_changed']}")
        print(f"  with 3 / 2 / 1 / 0 links:  "
              f"{s['counts'].get(3,0)} / {s['counts'].get(2,0)} / "
              f"{s['counts'].get(1,0)} / {s['counts'].get(0,0)}")
        print()

    if not args.skip_blogs:
        s = _scrub_blogs(conn, apply)
        print("=== blog_posts ===")
        print(f"  rows_scanned:  {s['rows_scanned']}")
        print(f"  rows_changed:  {s['rows_changed']}")
        print(f"  blocks_added:  {s['blocks_added']}")
        print()

    conn.close()
    if not apply:
        print("(dry-run — no writes. Re-run with --apply to commit.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
