#!/usr/bin/env python3
"""Apply the SEO referral-link policy retroactively to stored FAQ + blog HTML.

Rule (from seo_policy.enforce_referral_policy):
  - Internal anchors (host in OWN_BRANDS): pass through.
  - External anchors: keep only the highest-authority one (tier1 > tier2,
    falling back to first by document order). Strip the rest by unwrapping.
  - The kept external gets rel="nofollow noopener".

Tables touched:
  - answers.answer_html       (all languages)
  - blog_posts.blog_html_en, blog_html_hinglish, blog_html_hindi
  - blog_posts.extra_translations_json (each language's blog_html)

Idempotent. Default is --dry-run; pass --apply to write.

Usage:
  python3 apply_referral_policy.py --dry-run
  python3 apply_referral_policy.py --apply
  python3 apply_referral_policy.py --apply --answer-id 42
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
from pipeline.shared.seo_link_policy import enforce_referral_policy

DB_PATH = ROOT / "data" / "bpc_pipeline.db"


def scrub_answers(
    conn: sqlite3.Connection, apply: bool, answer_id: int | None,
) -> dict:
    if answer_id is not None:
        rows = conn.execute(
            "SELECT id, answer_html FROM answers WHERE id = ?", (answer_id,)
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT id, answer_html FROM answers WHERE answer_html IS NOT NULL"
        ).fetchall()

    rows_changed = 0
    total_stripped = 0
    total_rel_added = 0
    for aid, html in rows:
        new_html, stats = enforce_referral_policy(html, conn)
        if stats["stripped"] > 0 or new_html != html:
            rows_changed += 1
            total_stripped += stats["stripped"]
            total_rel_added += stats["rel_added"]
            if apply:
                conn.execute(
                    "UPDATE answers SET answer_html = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    (new_html, aid),
                )
    if apply:
        conn.commit()
    return {
        "table": "answers",
        "rows_scanned": len(rows),
        "rows_changed": rows_changed,
        "external_anchors_stripped": total_stripped,
        "nofollow_added": total_rel_added,
    }


def scrub_blog_posts(conn: sqlite3.Connection, apply: bool) -> dict:
    rows = conn.execute(
        """SELECT id, blog_html_en, blog_html_hinglish, blog_html_hindi,
                  extra_translations_json
           FROM blog_posts"""
    ).fetchall()
    rows_changed = 0
    total_stripped = 0
    total_rel_added = 0
    for bid, html_en, html_hg, html_hi, extra_json in rows:
        new_en, s_en = enforce_referral_policy(html_en or "", conn)
        new_hg, s_hg = enforce_referral_policy(html_hg or "", conn)
        new_hi, s_hi = enforce_referral_policy(html_hi or "", conn)
        try:
            extra = json.loads(extra_json or "{}")
        except json.JSONDecodeError:
            extra = {}
        s_extra_strip = 0
        s_extra_rel = 0
        for lang, payload in extra.items():
            inner = payload.get("blog_html") or ""
            new_inner, s_i = enforce_referral_policy(inner, conn)
            if s_i["stripped"] > 0 or new_inner != inner:
                payload["blog_html"] = new_inner
                s_extra_strip += s_i["stripped"]
                s_extra_rel += s_i["rel_added"]

        any_change = (
            new_en != (html_en or "") or new_hg != (html_hg or "")
            or new_hi != (html_hi or "") or s_extra_strip > 0
        )
        if any_change:
            rows_changed += 1
            total_stripped += (
                s_en["stripped"] + s_hg["stripped"] + s_hi["stripped"] + s_extra_strip
            )
            total_rel_added += (
                s_en["rel_added"] + s_hg["rel_added"] + s_hi["rel_added"] + s_extra_rel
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
                        json.dumps(extra, ensure_ascii=False),
                        bid,
                    ),
                )
    if apply:
        conn.commit()
    return {
        "table": "blog_posts",
        "rows_scanned": len(rows),
        "rows_changed": rows_changed,
        "external_anchors_stripped": total_stripped,
        "nofollow_added": total_rel_added,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true",
                    help="Actually write changes. Default is dry-run.")
    ap.add_argument("--dry-run", action="store_true",
                    help="Report only (default behaviour).")
    ap.add_argument("--answer-id", type=int, default=None,
                    help="Limit answers scrub to one row (for testing).")
    ap.add_argument("--db-path", default=str(DB_PATH))
    args = ap.parse_args()

    if args.dry_run and args.apply:
        print("ERROR: pick --dry-run OR --apply, not both", file=sys.stderr)
        return 2
    apply = bool(args.apply)
    mode = "APPLY" if apply else "DRY-RUN"

    print(f"[{mode}] Applying SEO referral policy in {args.db_path}")
    print()
    conn = sqlite3.connect(args.db_path)
    stats = []
    stats.append(scrub_answers(conn, apply, args.answer_id))
    stats.append(scrub_blog_posts(conn, apply))
    conn.close()

    for s in stats:
        print(f"=== {s['table']} ===")
        for k, v in s.items():
            if k == "table":
                continue
            print(f"  {k}: {v}")
        print()

    if not apply:
        print("(dry-run — no writes. Re-run with --apply to commit.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
