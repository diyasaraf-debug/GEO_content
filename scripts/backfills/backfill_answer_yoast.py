#!/usr/bin/env python3
"""Generate Yoast SEO fields (focus_keyword, meta_title, meta_description)
for FAQ answers that lack them, then optionally push the metadata to
already-published WordPress posts (Mamaearth) so Yoast scores green
without needing a republish.

Uses gemini-2.5-flash with a strict rubric:
  - focus_keyword: 2-4 word informational phrase derived from the title
  - meta_title: 50-60 chars, focus_keyword at the START
  - meta_description: 120-156 chars, contains focus_keyword

Default scope: Mamaearth published EN answers only (the immediate Yoast
complaint surface). Use --all-brands to backfill the full corpus.

Usage:
  python3 scripts/backfills/backfill_answer_yoast.py --dry-run
  python3 scripts/backfills/backfill_answer_yoast.py --apply
  python3 scripts/backfills/backfill_answer_yoast.py --apply --all-brands
  python3 scripts/backfills/backfill_answer_yoast.py --apply --push-wp   # also PATCH live WP posts
"""
from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

import google.generativeai as genai
from google.oauth2 import service_account as sa
import requests

DB_PATH = ROOT / "data" / "bpc_pipeline.db"
SA_PATH = "/Users/diyasaraf/Downloads/gso-dashboard-creds.json"
SCOPES = ["https://www.googleapis.com/auth/generative-language"]

YOAST_PROMPT = """You produce Yoast-compliant SEO metadata AND content
revisions for an Indian skincare/haircare FAQ answer.

INPUT: a question (title) + the current answer body (HTML).

OUTPUT JSON ONLY:
{
  "focus_keyword": "<2-4 word informational phrase the question targets>",
  "meta_title": "<50-60 chars, focus_keyword at the very start>",
  "meta_description": "<120-156 chars, contains focus_keyword>",
  "intro_revision": {
    "needed": <true|false>,
    "new_first_paragraph_html": "<replacement <p>...</p> if needed, '' otherwise>"
  },
  "body_mentions": [
    {"find": "<exact substring in body>", "replace": "<same substring with focus_keyword woven in>"}
  ]
}

RULES:
- focus_keyword: 2-4 meaningful words, search-intent core. NOT a sentence,
  NOT a brand name. Examples: "vitamin c serum oily skin", "sunscreen for
  dusty skin", "retinol night routine".
- meta_title: starts with focus_keyword. Indian English (en-IN, British
  spellings: moisturiser, colour). 50-60 chars. No "buy/best price" promo.
- meta_description: contains focus_keyword in first 100 chars. 120-156 chars.
  NO trailing ellipsis.
- intro_revision:
  * If focus_keyword (or a near-verbatim variant — same words in any order,
    case-insensitive) ALREADY appears in the FIRST <p> of the answer body,
    set "needed": false and "new_first_paragraph_html": "".
  * Otherwise, write a replacement first <p> that:
    - Contains focus_keyword in the first 100 characters
    - Preserves the answer's substance (rephrase the lead-in only)
    - 1-2 sentences, MAX 60 words
    - Return the FULL <p>...</p> tag (no extra wrapping)
- body_mentions: 1-2 substitutions to lift keyword density from ~0% to ~0.5%.
  * Each "find" MUST be an EXACT verbatim substring of the answer body (case-
    sensitive, with surrounding spaces preserved). Common targets: "this
    product", "the formula", "this sunscreen", "the cream".
  * Each "replace" naturally fits where "find" appears, weaving the
    focus_keyword in: e.g. "this gel sunscreen for dusty skin".
  * If focus_keyword (or near-variant) already appears 2+ times in the body,
    return body_mentions: [].
- All four metadata fields must be informational, not transactional.

LANGUAGE OVERRIDE — when input includes "language": "hinglish":
- focus_keyword stays in English (search queries are typed in English even
  by Hinglish readers).
- meta_title in Hinglish (Latin script Hinglish, NOT Devanagari). Embed the
  English focus_keyword naturally within the Hinglish phrasing. Example:
  title="Sunscreen oily skin ke liye best Indian options"
  with focus_keyword="sunscreen for oily skin".
- meta_description in Hinglish (Latin script). Contains the English
  focus_keyword in first 100 chars.
- intro_revision: when the first <p> doesn't have the English keyword,
  rewrite it in Hinglish, naturally embedding the English focus_keyword.
- body_mentions: substitutions in Hinglish; keep focus_keyword English.
"""


def _configure_gemini():
    creds = sa.Credentials.from_service_account_file(SA_PATH, scopes=SCOPES)
    genai.configure(credentials=creds)


def _strip_html(html: str, cap: int = 1500) -> str:
    txt = re.sub(r"<[^>]+>", " ", html or "")
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt[:cap]


def _clip(text: str, max_chars: int) -> str:
    """Trim `text` to <= max_chars, cutting at last sentence/word boundary
    within ~30 chars of the limit. Yoast scores best at 50-60 chars for
    title and 120-156 for meta description, so we belt-and-suspenders the
    LLM's output even though the prompt asks for the same range."""
    if not text or len(text) <= max_chars:
        return text or ""
    candidate = text[:max_chars]
    for delim in [". ", "! ", "? ", "; ", ", ", " "]:
        idx = candidate.rfind(delim)
        if idx > max_chars - 30:
            return candidate[: idx + len(delim) - 1].rstrip()
    return candidate.rstrip()


_FIRST_P_RE = re.compile(r"<p\b[^>]*>.*?</p>", re.DOTALL | re.IGNORECASE)


def _apply_intro_revision(html: str, new_first_p_html: str) -> tuple[str, bool]:
    """Replace the first <p>...</p> in html with new_first_p_html. Returns
    (new_html, replaced)."""
    if not new_first_p_html or not new_first_p_html.strip().startswith("<p"):
        return html, False
    new_html, n = _FIRST_P_RE.subn(lambda _m: new_first_p_html, html, count=1)
    return new_html, n > 0


def _apply_body_mentions(html: str, mentions: list) -> tuple[str, int]:
    """Apply 1-2 'find -> replace' substitutions, each at most once. Skips any
    pair whose 'find' isn't a verbatim substring."""
    applied = 0
    for m in mentions or []:
        find = (m.get("find") or "")
        replace = (m.get("replace") or "")
        if not find or not replace or find == replace:
            continue
        if find in html:
            html = html.replace(find, replace, 1)
            applied += 1
    return html, applied


def _gen_yoast(title: str, body_html: str, language: str = "en") -> dict:
    payload = json.dumps({
        "title": title,
        "answer_text": _strip_html(body_html),
        "language": language,
    }, ensure_ascii=False)
    m = genai.GenerativeModel("gemini-2.5-flash", system_instruction=YOAST_PROMPT)
    resp = m.generate_content(
        payload,
        generation_config=genai.GenerationConfig(
            temperature=0.1,
            response_mime_type="application/json",
        ),
    )
    text = (resp.text or "").strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return json.loads(text)


def _push_yoast_to_wp(wp_base: str, post_id: str, kw: str, mtitle: str, mdesc: str,
                     auth_header: dict) -> tuple[int, str]:
    headers = dict(auth_header)
    headers["Content-Type"] = "application/json"
    payload = {
        "meta": {
            "_yoast_wpseo_focuskw": kw,
            "_yoast_wpseo_title": mtitle,
            "_yoast_wpseo_metadesc": mdesc,
        }
    }
    r = requests.post(
        f"{wp_base.rstrip('/')}/wp-json/wp/v2/posts/{post_id}",
        headers=headers, json=payload, timeout=30,
    )
    return r.status_code, r.text[:200]


def _wp_auth_and_base():
    """Return (wp_base, basic_auth_header_dict) for Mamaearth WP, or None."""
    import os, base64
    base = os.environ.get("WP_MAMAEARTH_URL", "").strip()
    user = os.environ.get("WP_MAMAEARTH_USER", "").strip()
    pwd = os.environ.get("WP_MAMAEARTH_APP_PASSWORD", "").strip()
    if not (base and user and pwd):
        return None, None
    creds = base64.b64encode(f"{user}:{pwd}".encode()).decode()
    return base, {"Authorization": f"Basic {creds}"}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--all-brands", action="store_true",
                    help="Default: Mamaearth EN published only. Pass to do every brand.")
    ap.add_argument("--include-pending", action="store_true",
                    help="Mamaearth scope: include pending_review rows (not just "
                         "already-published). Pre-fills Yoast for upcoming publishes "
                         "so they don't go live with empty Yoast meta.")
    ap.add_argument("--push-wp", action="store_true",
                    help="After DB update, also PATCH live WP posts via REST API.")
    ap.add_argument("--limit", type=int, default=0,
                    help="Cap rows processed this run (0 = no cap).")
    ap.add_argument("--force", action="store_true",
                    help="Re-process rows that already have focus_keyword set "
                         "(default: skip them). Use when re-running with an "
                         "improved Yoast prompt to refresh metadata + apply "
                         "intro/body content revisions.")
    ap.add_argument("--language", default="en", choices=["en", "hinglish"],
                    help="Which language column to backfill (default: en). "
                         "'hinglish' produces Hinglish meta_title/description "
                         "with English focus_keyword.")
    args = ap.parse_args()
    if args.dry_run and args.apply:
        print("ERROR: pick --dry-run OR --apply", file=sys.stderr)
        return 2
    apply = bool(args.apply)
    print(f"[{'APPLY' if apply else 'DRY-RUN'}] Backfilling Yoast SEO fields on answers")

    _configure_gemini()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    # Default scope: Mamaearth published EN. Most likely to need it now (Yoast
    # complaints fired against mamaearth.in). Pass --all-brands for the rest.
    where = "language=? AND answer_html IS NOT NULL"
    params: tuple = (args.language,)
    if not args.force:
        where += " AND (focus_keyword IS NULL OR focus_keyword='')"
    if args.all_brands:
        scope_label = "ALL brands"
    else:
        where += " AND brand='Mamaearth'"
        if args.include_pending:
            scope_label = "Mamaearth (published + pending_review)"
        else:
            where += " AND published_url IS NOT NULL AND published_url != ''"
            scope_label = "Mamaearth published only"
    if args.limit:
        rows = conn.execute(
            f"SELECT * FROM answers WHERE {where} ORDER BY id LIMIT ?",
            (*params, args.limit),
        ).fetchall()
    else:
        rows = conn.execute(
            f"SELECT * FROM answers WHERE {where} ORDER BY id",
            params,
        ).fetchall()
    print(f"  scope: {scope_label}; rows to backfill: {len(rows)}")
    print()

    wp_base, wp_auth = _wp_auth_and_base() if args.push_wp else (None, None)
    if args.push_wp and not wp_base:
        print("  --push-wp requested but WP_MAMAEARTH_URL/USER/APP_PASSWORD env vars are missing.")
        print("  DB will be backfilled regardless; live WP push skipped.")
        print()

    ok = fail = pushed = 0
    for r in rows:
        row = dict(r)
        try:
            seo = _gen_yoast(row.get("title", ""), row.get("answer_html", ""),
                             language=args.language)
            kw = (seo.get("focus_keyword") or "").strip()
            mtitle = _clip((seo.get("meta_title") or "").strip(), 60)
            mdesc = _clip((seo.get("meta_description") or "").strip(), 156)
            if not kw or not mtitle or not mdesc:
                raise ValueError(f"missing fields: {seo}")
            # Apply intro + body revisions to ensure focus_keyword is in body
            answer_html = row.get("answer_html", "") or ""
            intro = seo.get("intro_revision") or {}
            intro_replaced = False
            if intro.get("needed") and intro.get("new_first_paragraph_html"):
                answer_html, intro_replaced = _apply_intro_revision(
                    answer_html, intro["new_first_paragraph_html"]
                )
            answer_html, body_count = _apply_body_mentions(
                answer_html, seo.get("body_mentions") or []
            )
            print(f"  #{row['id']} [{row.get('brand', '')}]")
            print(f"    kw    : {kw}")
            print(f"    title : {mtitle}  ({len(mtitle)} chars)")
            print(f"    desc  : {mdesc[:80]}…  ({len(mdesc)} chars)")
            print(f"    intro_rewrite={intro_replaced}  body_mentions_applied={body_count}")
            if apply:
                conn.execute(
                    """UPDATE answers SET
                          focus_keyword = ?, meta_title = ?, meta_description = ?,
                          answer_html = ?,
                          updated_at = CURRENT_TIMESTAMP
                       WHERE id = ?""",
                    (kw, mtitle, mdesc, answer_html, row["id"]),
                )
                conn.commit()
                if args.push_wp and wp_base and row.get("shopify_article_id"):
                    # Mamaearth uses the shopify_article_id column to store WP post id
                    status, body = _push_yoast_to_wp(
                        wp_base, str(row["shopify_article_id"]),
                        kw, mtitle, mdesc, wp_auth,
                    )
                    if 200 <= status < 300:
                        pushed += 1
                        print(f"    → WP post {row['shopify_article_id']} updated ({status})")
                    else:
                        print(f"    WP push FAILED ({status}): {body}")
            ok += 1
            time.sleep(0.5)
        except Exception as e:
            fail += 1
            print(f"  #{row['id']} ERROR: {e}")

    conn.close()
    print()
    print(f"Done. OK: {ok}, Failed: {fail}, WP posts updated: {pushed}")
    if not apply:
        print("(dry-run — no DB writes. Re-run with --apply to commit.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
