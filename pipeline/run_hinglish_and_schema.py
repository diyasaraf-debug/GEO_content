#!/usr/bin/env python3
"""
Generate Hinglish answers and JSON-LD schema for all EN answers that don't have them yet.

Usage:
  python3 run_hinglish_and_schema.py
  python3 run_hinglish_and_schema.py --limit 10
"""

import argparse
import json
import os
import sqlite3
import sys
import time
from pathlib import Path

os.environ.setdefault("SERPER_API_KEY", "9b3a1c445b4f3315c07933e20613ed716c8b1318")

from pipeline.step5_generate_answer.generate_hinglish_answer import generate_hinglish_answer, configure_genai
from pipeline.step5_generate_answer.generate_faq_schema import generate_schema

MODEL = "gemini-3.1-pro-preview"


def parse_args():
    parser = argparse.ArgumentParser(description="Generate Hinglish + Schema for EN answers.")
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--limit", type=int, default=None, help="Max EN answers to process.")
    parser.add_argument("--model", default=MODEL)
    return parser.parse_args()


def main():
    args = parse_args()
    configure_genai()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    # Find EN answers without Hinglish versions
    query = """
        SELECT a.*, r.entity, r.sub_entity, r.exact_user_question, r.key_things_mentioned
        FROM answers a
        JOIN research r ON r.id = a.research_id
        WHERE a.language = 'en' AND a.answer_html IS NOT NULL AND a.answer_html != ''
        AND a.eval_score >= 7
        AND NOT EXISTS (
            SELECT 1 FROM answers h
            WHERE h.canonical_answer_id = a.id AND h.language = 'hinglish'
        )
        ORDER BY a.id
    """
    if args.limit:
        query += f" LIMIT {args.limit}"

    en_answers = conn.execute(query).fetchall()
    print(f"EN answers needing Hinglish: {len(en_answers)}")

    # Find answers without schema
    schema_query = """
        SELECT a.*, r.entity, r.sub_entity, r.exact_user_question, r.key_things_mentioned
        FROM answers a
        JOIN research r ON r.id = a.research_id
        WHERE a.answer_html IS NOT NULL AND a.answer_html != ''
        AND NOT EXISTS (
            SELECT 1 FROM schema_documents sd WHERE sd.answer_id = a.id
        )
        ORDER BY a.id
    """
    if args.limit:
        schema_query += f" LIMIT {args.limit * 2}"  # EN + Hinglish

    answers_needing_schema = conn.execute(schema_query).fetchall()
    print(f"Answers needing schema: {len(answers_needing_schema)}")
    print()

    # ── Step 1: Generate Hinglish ──
    print(f"{'='*60}")
    print(f"STEP 1: HINGLISH GENERATION")
    print(f"{'='*60}")

    hinglish_count = 0
    hinglish_errors = 0

    for i, en in enumerate(en_answers):
        en = dict(en)
        print(f"  [{i+1}/{len(en_answers)}] {en['title'][:55]}...", end=" ", flush=True)

        try:
            english_answer = {
                "title": en["title"],
                "answer": en["answer_html"],
                "seo_slug": en.get("seo_slug", ""),
                "related_articles": json.loads(en.get("related_articles_json", "[]") or "[]"),
            }

            hi_result = generate_hinglish_answer(english_answer, en.get("brand", ""), model=args.model)

            conn.execute(
                """INSERT INTO answers
                   (research_id, query_id, language, canonical_answer_id, title,
                    seo_slug, answer_html, brand, generated_by_model, author_name,
                    review_status, related_articles_json)
                   VALUES (?, ?, 'hinglish', ?, ?, ?, ?, ?, ?, 'Dr. Saugata Dutta', 'pending_review', ?)""",
                (
                    en["research_id"], en.get("query_id"),
                    en["id"],
                    hi_result.get("title", ""),
                    en.get("seo_slug", ""),
                    hi_result.get("answer", ""),
                    en.get("brand", ""),
                    args.model,
                    json.dumps(english_answer.get("related_articles", []), ensure_ascii=False),
                ),
            )
            conn.commit()
            hinglish_count += 1
            print("OK")

        except Exception as e:
            hinglish_errors += 1
            print(f"ERROR: {e}")

        time.sleep(0.3)

    print(f"\nHinglish: {hinglish_count} generated, {hinglish_errors} errors")

    # ── Step 2: Generate Schema ──
    print(f"\n{'='*60}")
    print(f"STEP 2: SCHEMA GENERATION")
    print(f"{'='*60}")

    # Re-fetch all answers needing schema (including new Hinglish ones)
    answers_needing_schema = conn.execute("""
        SELECT a.*, r.entity, r.sub_entity, r.key_things_mentioned,
               q.en as query_en
        FROM answers a
        JOIN research r ON r.id = a.research_id
        LEFT JOIN queries q ON q.id = a.query_id
        WHERE a.answer_html IS NOT NULL AND a.answer_html != ''
        AND NOT EXISTS (
            SELECT 1 FROM schema_documents sd WHERE sd.answer_id = a.id
        )
        ORDER BY a.id
    """).fetchall()

    schema_count = 0
    schema_errors = 0

    for i, answer in enumerate(answers_needing_schema):
        answer = dict(answer)
        lang = answer["language"]
        print(f"  [{i+1}/{len(answers_needing_schema)}] [{lang:2}] {answer['title'][:50]}...", end=" ", flush=True)

        try:
            # Build entity tags from research row
            entity_tags = [answer.get("entity", ""), answer.get("sub_entity", "")]
            for thing in (answer.get("key_things_mentioned", "") or "").split(","):
                thing = thing.strip()
                if thing:
                    entity_tags.append(thing)

            jsonld = generate_schema(
                question=answer["title"],
                answer_text=answer["answer_html"],
                language=lang,
                entity_tags=entity_tags,
                author_name=answer.get("author_name", "") or "",
                author_credentials=answer.get("author_credentials", "") or "",
                author_affiliation=answer.get("author_affiliation", "") or "",
                canonical_url=answer.get("published_url"),
                date_created=answer.get("created_at", ""),
                date_modified=answer.get("updated_at", ""),
            )

            conn.execute(
                "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', ?, ?)",
                (answer["id"], lang, jsonld),
            )
            conn.commit()
            schema_count += 1
            print("OK")

        except Exception as e:
            schema_errors += 1
            print(f"ERROR: {e}")

    print(f"\nSchema: {schema_count} generated, {schema_errors} errors")

    # Summary
    total_answers = conn.execute("SELECT COUNT(*) FROM answers").fetchone()[0]
    total_en = conn.execute("SELECT COUNT(*) FROM answers WHERE language='en'").fetchone()[0]
    total_hi = conn.execute("SELECT COUNT(*) FROM answers WHERE language='hinglish'").fetchone()[0]
    total_schemas = conn.execute("SELECT COUNT(*) FROM schema_documents").fetchone()[0]
    conn.close()

    print(f"\n{'='*60}")
    print(f"DONE")
    print(f"  Total answers: {total_answers} (EN: {total_en}, Hinglish: {total_hi})")
    print(f"  Total schemas: {total_schemas}")
    print(f"{'='*60}")


if __name__ == "__main__":
    main()
