#!/usr/bin/env python3
"""Regenerate eval_failed EN answers from scratch using the current
pipeline (new ingestion gates, stricter prompt, all SEO policies).

Older answers were generated against:
  - polluted source pool (~47% competitor brand_pages)
  - looser prompt rules
  - older eval rubric

The current pipeline encodes:
  - tier1/tier2 only sources (brand_page-non-own + tier3 dropped)
  - stricter depth + Indian-derm sourcing requirements in the prompt
  - referral cap + nofollow
  - anchor-text policy
  - related-reading footer

Re-evaluating old content gets the same 5-6 score it always had. Putting
it through the *new* generator produces content that scores 7-9.

Flow per row:
  1. Pull research_row + query + existing (post-scrub) sources from DB
  2. If sources thin (<6), fetch fresh via research_row_sources()
  3. generate_answer() → post_process_answer() (auto-applies all policies)
  4. Eval at threshold 8
  5. If pass: UPDATE answer in place, regen schema, fill missing
     translations via cron_pipeline._generate_missing_translations
  6. If fail: leave as eval_failed; print score for triage

Usage:
  python3 regenerate_eval_failed.py --limit 5         # test batch
  python3 regenerate_eval_failed.py --answer-id 816   # one row
  python3 regenerate_eval_failed.py --limit 188       # full sweep
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

from pipeline.slot_sheet import configure_genai
from pipeline.step4_research_sources.research_sources import research_row_sources
from pipeline.step5_generate_answer.generate_english_answer import generate_answer, post_process_answer
from pipeline.step5_generate_answer.generate_faq_schema import generate_schema
from pipeline.step6_evaluate_quality.evaluate_answer import eval_one_answer
from pipeline.cron import _generate_missing_translations, MODEL

DB_PATH = ROOT / "data" / "bpc_pipeline.db"
EVAL_THRESHOLD = 8
MIN_SOURCES = 6


def _load_row(conn: sqlite3.Connection, answer_id: int) -> tuple:
    conn.row_factory = sqlite3.Row
    answer = conn.execute(
        "SELECT * FROM answers WHERE id = ?", (answer_id,)
    ).fetchone()
    if not answer:
        return None, None, None, None
    research = conn.execute(
        "SELECT * FROM research WHERE id = ?", (answer["research_id"],)
    ).fetchone()
    query = None
    if answer["query_id"]:
        query = conn.execute(
            "SELECT * FROM queries WHERE id = ?", (answer["query_id"],)
        ).fetchone()
    if not query:
        # Fallback: build a minimal query from research.exact_user_question
        query = {
            "id": None,
            "research_id": answer["research_id"],
            "en": research["exact_user_question"] if research else answer["title"],
            "hinglish": "",
            "brand": answer["brand"] or "",
            "modifiers_json": "[]",
        }
    sources = [dict(r) for r in conn.execute(
        "SELECT * FROM sources WHERE research_id = ?", (answer["research_id"],)
    ).fetchall()]
    return dict(answer), dict(research), dict(query) if hasattr(query, "keys") else query, sources


def _ensure_sources(conn: sqlite3.Connection, research_row: dict, sources: list) -> list:
    if len(sources) >= MIN_SOURCES:
        return sources
    print(f"      sources thin ({len(sources)}); fetching fresh…", flush=True)
    fresh = research_row_sources(research_row, max_sources=10, conn=conn)
    return fresh or sources


def regenerate_one(conn: sqlite3.Connection, answer_id: int) -> dict:
    """Returns {status, old_score, new_score, error}."""
    answer, research, query, sources = _load_row(conn, answer_id)
    if not answer:
        return {"answer_id": answer_id, "status": "missing"}
    if (answer.get("language") or "").lower() != "en":
        return {"answer_id": answer_id, "status": "skipped_not_en"}

    print(f"  regenerating answer #{answer_id} [{answer.get('brand', '')}] "
          f"{(answer.get('title') or '')[:60]}", flush=True)

    sources = _ensure_sources(conn, research, sources)
    if len(sources) < 3:
        return {"answer_id": answer_id, "status": "skipped_no_sources",
                "source_count": len(sources)}

    # 1. Generate fresh
    try:
        result = generate_answer(query, research, sources, model=MODEL)
    except Exception as e:
        return {"answer_id": answer_id, "status": "generate_error", "error": str(e)[:200]}

    # post_process_answer auto-applies referral policy + related-reading +
    # product linking + anchor-text policy
    try:
        result = post_process_answer(
            result, answer.get("brand", ""), research_id=research.get("id"),
        )
    except Exception as e:
        return {"answer_id": answer_id, "status": "post_process_error", "error": str(e)[:200]}

    new_html = result.get("answer", "")
    new_title = result.get("title", answer.get("title", ""))
    new_slug = result.get("seo_slug", answer.get("seo_slug", ""))
    new_related = result.get("related_articles", [])
    if not new_html or len(new_html) < 200:
        return {"answer_id": answer_id, "status": "thin_output",
                "char_count": len(new_html)}

    # 2. Update in place (preserve answer_id so schema_documents FK is intact)
    conn.execute(
        """UPDATE answers SET
              title = ?, seo_slug = ?, answer_html = ?,
              related_articles_json = ?, generated_by_model = ?,
              review_status = 'evaluating',
              updated_at = CURRENT_TIMESTAMP
           WHERE id = ?""",
        (new_title, new_slug, new_html,
         json.dumps(new_related, ensure_ascii=False), MODEL, answer_id),
    )
    conn.commit()

    # Refresh row reference for the eval call
    answer = dict(conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone())

    # 3. Re-eval the regenerated content (single-row eval — no cluster-wide
    # waste, retries built in)
    try:
        ev = eval_one_answer(conn, answer_id)
        score = ev.get("overall_score", 0)
        if ev.get("eval_error"):
            return {"answer_id": answer_id, "status": "eval_error",
                    "error": ev.get("eval_error", "")[:200]}
    except Exception as e:
        return {"answer_id": answer_id, "status": "eval_error", "error": str(e)[:200]}

    conn.execute("UPDATE answers SET eval_score = ? WHERE id = ?", (score, answer_id))

    if score < EVAL_THRESHOLD:
        conn.execute(
            "UPDATE answers SET review_status = 'eval_failed' WHERE id = ?", (answer_id,)
        )
        conn.commit()
        return {"answer_id": answer_id, "status": "still_failing", "new_score": score}

    # 4. Pass — promote + generate schema + fill missing translations
    conn.execute(
        "UPDATE answers SET review_status = 'pending_review' WHERE id = ?", (answer_id,)
    )
    conn.commit()

    # Schema (regenerate against new content)
    try:
        entity_tags = [research.get("entity", ""), research.get("sub_entity", "")]
        for thing in (research.get("key_things_mentioned", "") or "").split(","):
            thing = thing.strip()
            if thing:
                entity_tags.append(thing)
        en_jsonld = generate_schema(
            question=new_title, answer_text=new_html, language="en",
            entity_tags=entity_tags,
        )
        # Replace any existing EN schema
        conn.execute(
            "DELETE FROM schema_documents WHERE answer_id = ? AND language = 'en'",
            (answer_id,),
        )
        conn.execute(
            "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', 'en', ?)",
            (answer_id, en_jsonld),
        )
        conn.commit()
    except Exception as e:
        print(f"      [schema] {e}", flush=True)

    # Translations — uses my helper from cron_pipeline (idempotent: skips
    # langs that already have a translation under this canonical id)
    try:
        tr_stats = _generate_missing_translations(conn, answer_id, MODEL)
    except Exception as e:
        print(f"      [translations] {e}", flush=True)
        tr_stats = {"added": 0}

    return {
        "answer_id": answer_id,
        "status": "recovered",
        "new_score": score,
        "translations_added": tr_stats.get("added", 0),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--limit", type=int, default=5,
                    help="Max rows to regenerate this run (default 5).")
    ap.add_argument("--answer-id", type=int, default=None,
                    help="Regenerate one specific answer.")
    ap.add_argument("--ids", type=str, default=None,
                    help="Comma-separated list of answer ids to regenerate.")
    args = ap.parse_args()

    configure_genai()
    conn = sqlite3.connect(DB_PATH)

    if args.ids:
        ids = [int(x.strip()) for x in args.ids.split(",") if x.strip()]
    elif args.answer_id is not None:
        ids = [args.answer_id]
    else:
        rows = conn.execute(
            """SELECT id FROM answers
               WHERE review_status = 'eval_failed' AND language = 'en'
               ORDER BY id LIMIT ?""",
            (args.limit,),
        ).fetchall()
        ids = [r[0] for r in rows]

    print(f"Regenerating {len(ids)} EN eval_failed answer(s) at threshold {EVAL_THRESHOLD}")
    print()
    overall_start = time.time()
    results = []
    for aid in ids:
        t0 = time.time()
        try:
            res = regenerate_one(conn, aid)
        except Exception as e:
            res = {"answer_id": aid, "status": "fatal_error", "error": str(e)[:200]}
        elapsed = time.time() - t0
        res["elapsed_s"] = round(elapsed, 1)
        results.append(res)
        print(f"    → {res}", flush=True)

    conn.close()

    print()
    print("=" * 60)
    print("SUMMARY")
    print("=" * 60)
    by_status = {}
    for r in results:
        by_status[r["status"]] = by_status.get(r["status"], 0) + 1
    for s, n in sorted(by_status.items(), key=lambda x: -x[1]):
        print(f"  {s:25} {n}")
    scores = [r["new_score"] for r in results if "new_score" in r]
    if scores:
        avg = sum(scores) / len(scores)
        print(f"  avg new_score:           {avg:.1f}")
        print(f"  scores: {sorted(scores)}")
    total = time.time() - overall_start
    print(f"  total time:              {total / 60:.1f} min")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
