#!/usr/bin/env python3
"""
Evaluate queries and answers, then regenerate any that fail quality checks.
Overwrites corrected responses directly in the DB.

Usage:
  python3 eval_and_fix.py --limit 5
  python3 eval_and_fix.py --research-id 1
"""

import argparse
import json
import os
import sqlite3
import sys
import time
from pathlib import Path

os.environ.setdefault("SERPER_API_KEY", "9b3a1c445b4f3315c07933e20613ed716c8b1318")

import google.generativeai as genai
from google.oauth2 import service_account as sa

from build_slot_sheet import generate_slot_queries, configure_genai
from generate_answers import generate_answer
from research_sources import research_row_sources
from eval_pipeline import eval_queries, eval_answers, configure_genai as eval_configure

SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)

QUERY_PASS_THRESHOLD = 9
ANSWER_PASS_THRESHOLD = 7


def parse_args():
    parser = argparse.ArgumentParser(description="Evaluate and fix queries + answers.")
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--research-id", type=int, default=None)
    parser.add_argument("--limit", type=int, default=5)
    parser.add_argument("--fix-queries", action="store_true", default=True)
    parser.add_argument("--skip-answers", action="store_true", default=False)
    parser.add_argument("--model", default="gemini-3.1-pro-preview")
    return parser.parse_args()


def get_research_ids(conn, args):
    if args.research_id:
        return [args.research_id]
    rows = conn.execute(
        "SELECT DISTINCT research_id FROM queries ORDER BY research_id LIMIT ?",
        (args.limit,),
    ).fetchall()
    return [r[0] for r in rows]


def regenerate_queries(conn, research_id, model, issues_context=""):
    """Delete old queries for this research_id and regenerate."""
    conn.row_factory = sqlite3.Row
    research = dict(conn.execute("SELECT * FROM research WHERE id = ?", (research_id,)).fetchone())

    # Pass eval issues as context so the model avoids the same mistakes
    already_used = ""
    if issues_context:
        already_used = f"PREVIOUS ISSUES TO AVOID:\n{issues_context}"

    queries = generate_slot_queries(
        slot=research, row={},
        model=model, temperature=0.7, max_retries=3,
        already_used_combinations=already_used,
    )

    # Delete old queries
    conn.execute("DELETE FROM queries WHERE research_id = ?", (research_id,))

    # Insert new
    count = 0
    main = queries.get("main_query", {})
    if main.get("en"):
        conn.execute(
            "INSERT INTO queries (research_id, query_type, en, hinglish, brand) VALUES (?, ?, ?, ?, ?)",
            (research_id, "main", main["en"], main.get("hinglish", ""), main.get("brand", "")),
        )
        count += 1

    for qt in ["personalized_queries", "comparison_queries", "freshness_queries", "follow_up_queries"]:
        qtype = qt.replace("_queries", "")
        for q in queries.get(qt, []):
            conn.execute(
                "INSERT INTO queries (research_id, query_type, en, hinglish, brand, modifiers_json) VALUES (?, ?, ?, ?, ?, ?)",
                (research_id, qtype, q["en"], q.get("hinglish", ""), q.get("brand", ""),
                 json.dumps(q.get("modifiers", []), ensure_ascii=False)),
            )
            count += 1

    conn.commit()
    return count


def regenerate_answer(conn, answer_id, research_row, query_obj, sources, model):
    """Regenerate a single answer and overwrite in DB."""
    result = generate_answer(query_obj, research_row, sources, model=model)

    conn.execute(
        """UPDATE answers SET
             title = ?, seo_slug = ?, answer_html = ?,
             verification_json = ?, related_articles_json = ?,
             generated_by_model = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?""",
        (
            result.get("title", ""),
            result.get("seo_slug", ""),
            result.get("answer", ""),
            json.dumps(result.get("verification", {}), ensure_ascii=False),
            json.dumps(result.get("related_articles", []), ensure_ascii=False),
            model,
            answer_id,
        ),
    )
    conn.commit()
    return result


def main():
    args = parse_args()
    configure_genai()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    research_ids = get_research_ids(conn, args)
    print(f"Evaluating and fixing {len(research_ids)} research rows")
    print(f"Pass threshold: queries >= {QUERY_PASS_THRESHOLD}, answers >= {ANSWER_PASS_THRESHOLD}")
    print()

    stats = {"queries_evaled": 0, "queries_fixed": 0, "answers_evaled": 0, "answers_fixed": 0}

    for rid in research_ids:
        research = dict(conn.execute("SELECT * FROM research WHERE id = ?", (rid,)).fetchone())
        print(f"\n{'='*60}")
        print(f"Research #{rid}: {research['exact_user_question'][:55]}...")
        print(f"{'='*60}")

        # ── Evaluate + Fix Queries ──
        if args.fix_queries:
            query_count = conn.execute("SELECT COUNT(*) FROM queries WHERE research_id = ?", (rid,)).fetchone()[0]
            if query_count == 0:
                print(f"  No queries. Generating fresh...")
                count = regenerate_queries(conn, rid, args.model)
                print(f"  Generated {count} queries.")

            print(f"  Evaluating queries...", end=" ", flush=True)
            try:
                qeval = eval_queries(conn, rid)
                score = qeval.get("overall_score", 0)
                stats["queries_evaled"] += 1
                print(f"Score: {score}/10")

                if score < QUERY_PASS_THRESHOLD:
                    # Build issues context for regeneration
                    issues_text = "\n".join(
                        f"- {i['issue']} (fix: {i.get('fix', 'N/A')})"
                        for i in qeval.get("issues", [])
                    )
                    print(f"  BELOW THRESHOLD. Regenerating with {len(qeval.get('issues', []))} fixes...")
                    count = regenerate_queries(conn, rid, args.model, issues_text)
                    stats["queries_fixed"] += 1
                    print(f"  Regenerated {count} queries.")

                    # Re-evaluate
                    print(f"  Re-evaluating...", end=" ", flush=True)
                    qeval2 = eval_queries(conn, rid)
                    print(f"New score: {qeval2.get('overall_score', 0)}/10")
                else:
                    if qeval.get("issues"):
                        for i in qeval["issues"][:3]:
                            print(f"    [{i.get('severity', '?')}] {i['issue'][:70]}")
            except Exception as e:
                print(f"ERROR: {e}")

        # ── Evaluate + Fix Answers ──
        if not args.skip_answers:
            answers = conn.execute(
                "SELECT * FROM answers WHERE research_id = ? ORDER BY id", (rid,)
            ).fetchall()

            if not answers:
                print(f"  No answers. Skipping answer eval.")
                continue

            print(f"  Evaluating {len(answers)} answers...")

            # Re-research sources with new depth (10 sources, 8 search queries)
            print(f"  Re-researching sources (max 10)...")
            sources = research_row_sources(research, max_sources=10, conn=conn)
            print(f"  -> {len(sources)} sources")

            try:
                aevals = eval_answers(conn, rid)

                for ae, answer in zip(aevals, answers):
                    answer = dict(answer)
                    score = ae.get("overall_score", 0)
                    stats["answers_evaled"] += 1

                    # Persist eval score
                    conn.execute("UPDATE answers SET eval_score = ? WHERE id = ?", (score, answer["id"]))
                    conn.commit()

                    status = "PASS" if score >= ANSWER_PASS_THRESHOLD else "FAIL"
                    print(f"    [{answer.get('brand', '?'):15}] {status} {score}/10 — {answer['title'][:45]}...")

                    if score < ANSWER_PASS_THRESHOLD:
                        query_obj = json.loads(answer.get("query_json", "{}") or "{}")
                        if not query_obj.get("en"):
                            # Rebuild query_obj from queries table
                            q = conn.execute("SELECT * FROM queries WHERE id = ?", (answer["query_id"],)).fetchone()
                            if q:
                                q = dict(q)
                                query_obj = {
                                    "en": q["en"], "hinglish": q.get("hinglish", ""),
                                    "brand": q.get("brand", ""),
                                    "modifiers": json.loads(q.get("modifiers_json", "[]")),
                                }

                        if query_obj.get("en"):
                            print(f"      Regenerating...", end=" ", flush=True)
                            try:
                                regenerate_answer(conn, answer["id"], research, query_obj, sources, args.model)
                                stats["answers_fixed"] += 1
                                print(f"Done.")
                            except Exception as e:
                                print(f"ERROR: {e}")
                        else:
                            print(f"      Cannot regenerate — no query data.")

                    time.sleep(0.3)

            except Exception as e:
                print(f"  Answer eval ERROR: {e}")

    conn.close()

    print(f"\n{'='*60}")
    print(f"SUMMARY:")
    print(f"  Queries evaluated: {stats['queries_evaled']}")
    print(f"  Queries regenerated: {stats['queries_fixed']}")
    print(f"  Answers evaluated: {stats['answers_evaled']}")
    print(f"  Answers regenerated: {stats['answers_fixed']}")
    print(f"{'='*60}")


if __name__ == "__main__":
    main()
