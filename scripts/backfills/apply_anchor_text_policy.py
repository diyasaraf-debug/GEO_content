#!/usr/bin/env python3
"""Strip internal product anchors whose visible text fails the anchor-text
policy (seo_policy.is_acceptable_anchor_text).

Rule: anchor text must be a specific multi-word product name. Single
category words like "sunscreen", "serum", "face wash" are unwrapped —
the visible word stays in prose, but the <a> wrapper is removed.

Only touches anchors whose host is one of OWN_BRANDS (internal product
links). External anchors are out of scope (handled by the referral policy).

Tables touched:
  - answers.answer_html       (all languages)
  - blog_posts.blog_html_en, blog_html_hinglish, blog_html_hindi
  - blog_posts.extra_translations_json (each language's blog_html)

Idempotent. Default is --dry-run; pass --apply to write.

Usage:
  python3 apply_anchor_text_policy.py --dry-run
  python3 apply_anchor_text_policy.py --apply
"""
from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
from pipeline.shared.seo_link_policy import is_acceptable_anchor_text
from pipeline.step4_research_sources.filter_sources import is_own_brand, host_of

DB_PATH = ROOT / "data" / "bpc_pipeline.db"

_ANCHOR_RE = re.compile(
    r'<a\b([^>]*)\bhref\s*=\s*["\']([^"\']+)["\']([^>]*)>(.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)


def scrub_html(html: str) -> tuple[str, int, list[str]]:
    """Unwrap internal product anchors that fail the anchor-text policy."""
    if not html:
        return html, 0, []
    stripped_hosts: list[str] = []

    def _replace(m: re.Match) -> str:
        href = m.group(2)
        inner = m.group(4)
        if not is_own_brand(href):
            return m.group(0)  # external — out of scope
        if is_acceptable_anchor_text(inner):
            return m.group(0)  # already a good anchor
        stripped_hosts.append(host_of(href))
        return inner  # unwrap

    new_html = _ANCHOR_RE.sub(_replace, html)
    return new_html, len(stripped_hosts), stripped_hosts


def scrub_answers(conn: sqlite3.Connection, apply: bool) -> dict:
    rows = conn.execute(
        "SELECT id, answer_html FROM answers WHERE answer_html IS NOT NULL"
    ).fetchall()
    rows_changed = 0
    total_stripped = 0
    host_counts: dict[str, int] = {}
    for aid, html in rows:
        new_html, n, hosts = scrub_html(html)
        if n > 0:
            rows_changed += 1
            total_stripped += n
            for h in hosts:
                host_counts[h] = host_counts.get(h, 0) + 1
            if apply:
                conn.execute(
                    "UPDATE answers SET answer_html = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    (new_html, aid),
                )
    if apply:
        conn.commit()
    return {
        "table": "answers", "rows_scanned": len(rows),
        "rows_changed": rows_changed, "anchors_unwrapped": total_stripped,
        "top_hosts": sorted(host_counts.items(), key=lambda x: -x[1])[:8],
    }


def scrub_blog_posts(conn: sqlite3.Connection, apply: bool) -> dict:
    rows = conn.execute(
        """SELECT id, blog_html_en, blog_html_hinglish, blog_html_hindi,
                  extra_translations_json
           FROM blog_posts"""
    ).fetchall()
    rows_changed = 0
    total_stripped = 0
    host_counts: dict[str, int] = {}
    for bid, html_en, html_hg, html_hi, extra_json in rows:
        new_en, n_en, h_en = scrub_html(html_en or "")
        new_hg, n_hg, h_hg = scrub_html(html_hg or "")
        new_hi, n_hi, h_hi = scrub_html(html_hi or "")
        try:
            extra = json.loads(extra_json or "{}")
        except json.JSONDecodeError:
            extra = {}
        n_extra = 0
        h_extra: list[str] = []
        for lang, payload in extra.items():
            inner = payload.get("blog_html") or ""
            new_inner, n_i, h_i = scrub_html(inner)
            if n_i > 0:
                payload["blog_html"] = new_inner
                n_extra += n_i
                h_extra.extend(h_i)
        total = n_en + n_hg + n_hi + n_extra
        if total > 0:
            rows_changed += 1
            total_stripped += total
            for h in h_en + h_hg + h_hi + h_extra:
                host_counts[h] = host_counts.get(h, 0) + 1
            if apply:
                conn.execute(
                    """UPDATE blog_posts SET
                          blog_html_en = ?, blog_html_hinglish = ?,
                          blog_html_hindi = ?, extra_translations_json = ?,
                          updated_at = CURRENT_TIMESTAMP
                       WHERE id = ?""",
                    (new_en, new_hg, new_hi,
                     json.dumps(extra, ensure_ascii=False), bid),
                )
    if apply:
        conn.commit()
    return {
        "table": "blog_posts", "rows_scanned": len(rows),
        "rows_changed": rows_changed, "anchors_unwrapped": total_stripped,
        "top_hosts": sorted(host_counts.items(), key=lambda x: -x[1])[:8],
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--db-path", default=str(DB_PATH))
    args = ap.parse_args()
    if args.dry_run and args.apply:
        print("ERROR: pick --dry-run OR --apply", file=sys.stderr)
        return 2
    apply = bool(args.apply)
    print(f"[{'APPLY' if apply else 'DRY-RUN'}] Anchor-text policy")
    print()
    conn = sqlite3.connect(args.db_path)
    for fn in (scrub_answers, scrub_blog_posts):
        s = fn(conn, apply)
        print(f"=== {s['table']} ===")
        for k, v in s.items():
            if k == "table":
                continue
            print(f"  {k}: {v}")
        print()
    conn.close()
    if not apply:
        print("(dry-run — no writes. Re-run with --apply to commit.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
