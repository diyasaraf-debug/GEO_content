#!/usr/bin/env python3
"""Strip non-own brand_page anchor links from already-stored FAQ + blog HTML.

Rule (matches the rendering rule in api.py /api/sources):
  An anchor <a href="X">text</a> is unwrapped to text iff:
    - URL X exists in the `sources` table with source_type='brand_page', AND
    - host of X is NOT in OWN_BRANDS.
  Otherwise keep the anchor as-is. URLs not present in `sources` are kept.

Trust the classifier: editorial / review_article / clinical_study / news /
dermatologist_opinion sources stay linked because they're not brand_pages.

Tables touched:
  - answers.answer_html       (all languages)
  - blog_posts.blog_html_en   (also _hinglish, _hindi)
  - blog_posts.extra_translations_json (each language's blog_html)
  - sources                   (DELETE rows where source_type='brand_page' and
                               host not in OWN_BRANDS — same rule, surface-
                               level cleanup)

Idempotent. Default is --dry-run; pass --apply to write changes.

Usage:
  python3 scrub_competitor_anchors.py --dry-run          # default: report only
  python3 scrub_competitor_anchors.py --apply            # actually write
  python3 scrub_competitor_anchors.py --apply --answer-id 42  # one row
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
from pipeline.step4_research_sources.filter_sources import is_own_brand, host_of

DB_PATH = ROOT / "data" / "bpc_pipeline.db"

ANCHOR_RE = re.compile(
    r'<a\b[^>]*\bhref\s*=\s*["\']([^"\']+)["\'][^>]*>(.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)


def load_brand_page_url_set(conn: sqlite3.Connection) -> set[str]:
    """Return the set of URLs classified as source_type='brand_page' from a
    non-own host. Anchors pointing at these URLs get unwrapped; everything
    else (editorial, news, clinical_study, dermatologist_opinion, review)
    is left alone — they were classified non-brand_page, so per the rule
    we don't strip them.
    """
    targets: set[str] = set()
    rows = conn.execute(
        "SELECT url FROM sources WHERE source_type = 'brand_page' AND url IS NOT NULL"
    ).fetchall()
    for (url,) in rows:
        if not url:
            continue
        if not is_own_brand(url):
            targets.add(url)
    return targets


def scrub_html(html: str, target_urls: set[str]) -> tuple[str, int, list[str]]:
    """Return (new_html, count_stripped, list_of_hosts_stripped).

    Strips an anchor only when its href is in target_urls (URLs we know are
    classified as brand_page from a non-own host).
    """
    if not html:
        return html, 0, []
    stripped_hosts: list[str] = []

    def _replace(m: re.Match) -> str:
        href = m.group(1)
        inner = m.group(2)
        if href in target_urls:
            stripped_hosts.append(host_of(href))
            return inner  # unwrap
        return m.group(0)  # keep as-is

    new_html = ANCHOR_RE.sub(_replace, html)
    return new_html, len(stripped_hosts), stripped_hosts


def scrub_answers(
    conn: sqlite3.Connection, apply: bool, answer_id: int | None,
    target_urls: set[str],
) -> dict:
    """Walk answers.answer_html. Returns stats dict."""
    if answer_id is not None:
        rows = conn.execute(
            "SELECT id, answer_html FROM answers WHERE id = ?", (answer_id,)
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT id, answer_html FROM answers WHERE answer_html IS NOT NULL"
        ).fetchall()

    rows_changed = 0
    anchors_stripped = 0
    host_counts: dict[str, int] = {}
    for aid, html in rows:
        new_html, n, hosts = scrub_html(html, target_urls)
        if n > 0:
            rows_changed += 1
            anchors_stripped += n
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
        "table": "answers",
        "rows_scanned": len(rows),
        "rows_changed": rows_changed,
        "anchors_stripped": anchors_stripped,
        "top_hosts": sorted(host_counts.items(), key=lambda x: -x[1])[:10],
    }


def scrub_blog_posts(
    conn: sqlite3.Connection, apply: bool, target_urls: set[str],
) -> dict:
    """Walk blog_posts HTML columns + extra_translations_json blobs."""
    rows = conn.execute(
        """SELECT id, blog_html_en, blog_html_hinglish, blog_html_hindi,
                  extra_translations_json
           FROM blog_posts"""
    ).fetchall()
    rows_changed = 0
    anchors_stripped = 0
    host_counts: dict[str, int] = {}
    for bid, html_en, html_hg, html_hi, extra_json in rows:
        new_en, n_en, hosts_en = scrub_html(html_en or "", target_urls)
        new_hg, n_hg, hosts_hg = scrub_html(html_hg or "", target_urls)
        new_hi, n_hi, hosts_hi = scrub_html(html_hi or "", target_urls)

        # Extra translations: parse JSON → scrub each blog_html → re-serialise
        extra = {}
        try:
            extra = json.loads(extra_json or "{}")
        except json.JSONDecodeError:
            extra = {}
        n_extra = 0
        hosts_extra: list[str] = []
        for lang_code, payload in extra.items():
            inner_html = payload.get("blog_html") or ""
            new_inner, n_i, hs_i = scrub_html(inner_html, target_urls)
            if n_i > 0:
                payload["blog_html"] = new_inner
                n_extra += n_i
                hosts_extra.extend(hs_i)

        total_n = n_en + n_hg + n_hi + n_extra
        if total_n > 0:
            rows_changed += 1
            anchors_stripped += total_n
            for h in hosts_en + hosts_hg + hosts_hi + hosts_extra:
                host_counts[h] = host_counts.get(h, 0) + 1
            if apply:
                conn.execute(
                    """UPDATE blog_posts SET
                          blog_html_en = ?, blog_html_hinglish = ?,
                          blog_html_hindi = ?, extra_translations_json = ?,
                          updated_at = CURRENT_TIMESTAMP
                       WHERE id = ?""",
                    (new_en, new_hg, new_hi, json.dumps(extra, ensure_ascii=False), bid),
                )
    if apply:
        conn.commit()
    return {
        "table": "blog_posts",
        "rows_scanned": len(rows),
        "rows_changed": rows_changed,
        "anchors_stripped": anchors_stripped,
        "top_hosts": sorted(host_counts.items(), key=lambda x: -x[1])[:10],
    }


def prune_sources(conn: sqlite3.Connection, apply: bool) -> dict:
    """Delete sources rows where source_type='brand_page' AND host is not
    in OWN_BRANDS. Same rule the rendering layer uses to strip the link."""
    rows = conn.execute(
        "SELECT id, url, source_type FROM sources WHERE source_type = 'brand_page'"
    ).fetchall()
    delete_ids = []
    for sid, url, stype in rows:
        if not url:
            continue
        if not is_own_brand(url):
            delete_ids.append(sid)
    if apply and delete_ids:
        conn.executemany("DELETE FROM sources WHERE id = ?", [(i,) for i in delete_ids])
        conn.commit()
    return {
        "table": "sources",
        "rows_scanned": len(rows),
        "rows_deleted": len(delete_ids),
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
    ap.add_argument("--skip-sources", action="store_true",
                    help="Skip pruning rows from the sources table.")
    args = ap.parse_args()

    if args.dry_run and args.apply:
        print("ERROR: pick --dry-run OR --apply, not both", file=sys.stderr)
        return 2
    apply = bool(args.apply)
    mode = "APPLY" if apply else "DRY-RUN"

    print(f"[{mode}] Scrubbing competitor anchors in {args.db_path}")
    print()

    conn = sqlite3.connect(args.db_path)
    target_urls = load_brand_page_url_set(conn)
    print(f"Target set: {len(target_urls)} URLs classified as brand_page from non-own host")
    print()
    stats = []
    stats.append(scrub_answers(conn, apply, args.answer_id, target_urls))
    stats.append(scrub_blog_posts(conn, apply, target_urls))
    if not args.skip_sources:
        stats.append(prune_sources(conn, apply))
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
