#!/usr/bin/env python3
"""
Retroactive fix for existing answers:
1. Eval all EN answers
2. Regenerate those scoring below threshold (with updated prompt that has formatting + citation rules)
3. Post-process ALL answers: hyperlink products from DB
4. Update in DB

Usage:
  python3 fix_existing_answers.py --limit 50
  python3 fix_existing_answers.py --research-id 1
"""

import argparse
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from typing import Dict, List

os.environ.setdefault("SERPER_API_KEY", "9b3a1c445b4f3315c07933e20613ed716c8b1318")

import google.generativeai as genai
from generate_answers import generate_answer, post_process_answer, configure_genai, _get_brand_products
from generate_hinglish_answers import generate_hinglish_answer
from generate_schema import generate_schema
from research_sources import research_row_sources

ANSWER_EVAL_THRESHOLD = 7
MAX_REGEN = 2
MODEL = "gemini-3.1-pro-preview"

# Lightweight single-answer eval (not the heavy all-at-once eval_answers)
QUICK_EVAL_PROMPT = """Score this FAQ answer 1-10. Be strict.
Check: direct opening, data points with proof, named experts hyperlinked,
Indian context, British spelling, no first-person brand voice, actionable ending.
Return JSON only: {"overall_score": N, "issues": ["issue1", "issue2"]}"""

def quick_eval_answer(answer_html: str, title: str) -> dict:
    """Fast eval of a single answer. Returns {"overall_score": N, "issues": [...]}"""
    configure_genai()
    m = genai.GenerativeModel(MODEL, system_instruction=QUICK_EVAL_PROMPT)
    response = m.generate_content(
        json.dumps({"title": title, "answer": answer_html[:3000]}, ensure_ascii=False),
        generation_config=genai.GenerationConfig(temperature=0.1, response_mime_type="application/json"),
    )
    text = (response.text or "").strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    result = json.loads(text)
    if isinstance(result, list):
        result = result[0] if result else {"overall_score": 5}
    return result


def hyperlink_products_in_html(html: str, brand: str) -> str:
    """Scan answer HTML and hyperlink any product/ingredient mentions to real product URLs."""
    if not html or not brand:
        return html

    products = _get_brand_products(brand, limit=50)
    if not products:
        return html

    for p in products:
        name = p.get("name", "")
        url = p.get("url", "")
        if not name or not url or len(name) < 5:
            continue

        # Skip if already hyperlinked
        if f'>{name}</a>' in html or f'>{name}<' in html:
            continue

        # Replace plain text mentions with hyperlinked version
        # Only replace if not already inside an <a> tag
        pattern = re.compile(re.escape(name), re.IGNORECASE)

        def replace_if_not_linked(match):
            # Check if this match is inside an existing <a> tag
            start = match.start()
            preceding = html[max(0, start-200):start]
            if '<a ' in preceding and '</a>' not in preceding[preceding.rfind('<a '):]:
                return match.group(0)  # Inside a link, don't replace
            return f'<a href="{url}" target="_blank" rel="noopener">{match.group(0)}</a>'

        html = pattern.sub(replace_if_not_linked, html, count=1)  # Only first mention

    return html


def add_formatting_to_html(html: str) -> str:
    """Add <strong> tags to key data patterns that lack formatting."""
    if not html:
        return html

    # Bold percentages: 98%, 34%, etc
    html = re.sub(r'(?<!</strong>)(\b\d+(?:\.\d+)?%)', r'<strong>\1</strong>', html)

    # Bold SPF/PA ratings
    html = re.sub(r'(?<!</strong>)(SPF\s*\d+)', r'<strong>\1</strong>', html, flags=re.IGNORECASE)
    html = re.sub(r'(?<!</strong>)(PA\+{2,4})', r'<strong>\1</strong>', html)

    # Bold Rs/₹ prices
    html = re.sub(r'(?<!</strong>)(₹\s*[\d,]+)', r'<strong>\1</strong>', html)

    # Bold time durations: 4 weeks, 8-12 weeks, 2 months
    html = re.sub(r'(?<!</strong>)(\b\d+(?:-\d+)?\s*(?:weeks?|months?|days?|hours?|minutes?)\b)',
                  r'<strong>\1</strong>', html, flags=re.IGNORECASE)

    # Bold concentrations: 0.1%, 2%, 10%
    html = re.sub(r'(?<!</strong>)(\b\d+(?:\.\d+)?%\s*(?:concentration|niacinamide|retinol|salicylic|glycolic|azelaic|vitamin\s*C))',
                  r'<strong>\1</strong>', html, flags=re.IGNORECASE)

    # Clean up double-bolding
    html = re.sub(r'<strong><strong>', '<strong>', html)
    html = re.sub(r'</strong></strong>', '</strong>', html)

    return html


def parse_args():
    parser = argparse.ArgumentParser(description="Fix existing answers: eval + format + hyperlink products.")
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--limit", type=int, default=100, help="Max individual answers to process.")
    parser.add_argument("--offset", type=int, default=0, help="Skip first N answers (by id order).")
    parser.add_argument("--research-id", type=int, default=None, help="Process only answers for this research row.")
    parser.add_argument("--skip-eval", action="store_true", help="Skip eval, only do formatting + product linking.")
    parser.add_argument("--model", default=MODEL)
    return parser.parse_args()


def main():
    args = parse_args()
    configure_genai()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    # Fetch individual answers (limit applies per answer, not per research row)
    if args.research_id:
        answers = conn.execute("""
            SELECT a.* FROM answers a
            WHERE a.research_id = ? AND a.language = 'en' AND a.answer_html IS NOT NULL
            ORDER BY a.id
        """, (args.research_id,)).fetchall()
    else:
        answers = conn.execute("""
            SELECT a.* FROM answers a
            WHERE a.language = 'en' AND a.answer_html IS NOT NULL
            ORDER BY a.id
            LIMIT ? OFFSET ?
        """, (args.limit, args.offset)).fetchall()

    print(f"Processing {len(answers)} answers")
    print(f"Eval threshold: {ANSWER_EVAL_THRESHOLD}, Skip eval: {args.skip_eval}")
    print()

    stats = {"evaluated": 0, "regenerated": 0, "formatted": 0, "products_linked": 0}
    sources_cache = {}  # Cache sources per research_id to avoid reloading for same row

    for i, answer in enumerate(answers):
        ad = dict(answer)
        aid = ad["id"]
        rid = ad["research_id"]
        brand = ad.get("brand", "")
        html = ad.get("answer_html", "")
        changed = False

        research = conn.execute("SELECT * FROM research WHERE id = ?", (rid,)).fetchone()
        if not research:
            continue
        rd = dict(research)

        print(f"[{i+1}/{len(answers)}] #{aid} ({brand}): {ad.get('title', '')[:50]}...")

        # ── Step 1: Eval (if not skipped) ──
        if not args.skip_eval:
            stats["evaluated"] += 1
            try:
                ev = quick_eval_answer(html, ad.get("title", ""))
                score = ev.get("overall_score", 5)

                conn.execute("UPDATE answers SET eval_score = ? WHERE id = ?", (score, aid))
                conn.commit()

                if score < ANSWER_EVAL_THRESHOLD:
                    print(f"  score {score}/10 - regenerating...", end=" ", flush=True)

                    # Load sources once per research row, cache for reuse
                    if rid not in sources_cache:
                        sources_cache[rid] = research_row_sources(rd, max_sources=10, conn=conn)
                    sources = sources_cache[rid]

                    query_json = ad.get("query_json", "{}")
                    query_obj = json.loads(query_json) if query_json else {}
                    if not query_obj.get("en"):
                        q = conn.execute("SELECT * FROM queries WHERE id = ?", (ad.get("query_id"),)).fetchone()
                        if q:
                            q = dict(q)
                            query_obj = {"en": q["en"], "hinglish": q.get("hinglish", ""),
                                         "brand": q.get("brand", ""), "modifiers": json.loads(q.get("modifiers_json", "[]"))}

                    if query_obj.get("en"):
                        try:
                            result = generate_answer(query_obj, rd, sources, model=args.model)
                            html = result.get("answer", "")
                            conn.execute(
                                """UPDATE answers SET answer_html = ?, title = ?, seo_slug = ?,
                                   verification_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?""",
                                (html, result.get("title", ad["title"]), result.get("seo_slug", ad.get("seo_slug", "")),
                                 json.dumps(result.get("verification", {}), ensure_ascii=False), aid),
                            )
                            conn.commit()
                            stats["regenerated"] += 1
                            changed = True
                            print("OK")
                        except Exception as e:
                            print(f"ERROR: {e}")
                    else:
                        print("no query data, skipping regen")
                else:
                    print(f"  score {score}/10 - PASS", end=" ", flush=True)
                    # Build entity_tags once — used for both EN and Hinglish schemas
                    entity_tags = [rd.get("entity", ""), rd.get("sub_entity", "")]
                    for thing in (rd.get("key_things_mentioned", "") or "").split(","):
                        thing = thing.strip()
                        if thing:
                            entity_tags.append(thing)
                    # Generate EN schema if missing
                    schema_exists = conn.execute(
                        "SELECT 1 FROM schema_documents WHERE answer_id = ? AND language = 'en'", (aid,)
                    ).fetchone()
                    if not schema_exists:
                        try:
                            jsonld = generate_schema(
                                question=ad.get("title", ""),
                                answer_text=html,
                                language="en",
                                entity_tags=entity_tags,
                            )
                            conn.execute(
                                "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', 'en', ?)",
                                (aid, jsonld),
                            )
                            conn.commit()
                            print(f"EN schema OK.", end=" ", flush=True)
                        except Exception as se:
                            print(f"EN schema error: {se}", end=" ", flush=True)
                    # Generate Hinglish if missing
                    hi_exists = conn.execute(
                        "SELECT 1 FROM answers WHERE canonical_answer_id = ? AND language = 'hinglish'", (aid,)
                    ).fetchone()
                    if not hi_exists:
                        try:
                            english_answer = {
                                "title": ad.get("title", ""),
                                "answer": html,
                                "seo_slug": ad.get("seo_slug", ""),
                                "related_articles": json.loads(ad.get("related_articles_json", "[]") or "[]"),
                            }
                            hi_result = generate_hinglish_answer(english_answer, brand, model=args.model)
                            conn.execute(
                                """INSERT INTO answers
                                   (research_id, query_id, language, canonical_answer_id, title,
                                    seo_slug, answer_html, brand, generated_by_model,
                                    review_status, related_articles_json)
                                   VALUES (?, ?, 'hinglish', ?, ?, ?, ?, ?, ?, 'pending_review', ?)""",
                                (
                                    rid, ad.get("query_id"), aid,
                                    hi_result.get("title", ""),
                                    ad.get("seo_slug", ""),
                                    hi_result.get("answer", ""),
                                    brand, args.model,
                                    json.dumps(english_answer.get("related_articles", []), ensure_ascii=False),
                                ),
                            )
                            conn.commit()
                            hi_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
                            print(f"Hinglish OK.", end=" ", flush=True)
                            # Hinglish schema
                            try:
                                hi_jsonld = generate_schema(
                                    question=hi_result.get("title", ad.get("title", "")),
                                    answer_text=hi_result.get("answer", ""),
                                    language="hinglish",
                                    entity_tags=entity_tags,
                                )
                                conn.execute(
                                    "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', 'hinglish', ?)",
                                    (hi_id, hi_jsonld),
                                )
                                conn.commit()
                                print(f"Hinglish schema OK.")
                            except Exception as hse:
                                print(f"Hinglish schema error: {hse}")
                        except Exception as he:
                            print(f"Hinglish error: {he}")
                    else:
                        print()
            except Exception as e:
                print(f"  eval error: {e}")

        # ── Step 2: Add formatting ──
        before_len = len(re.findall(r'<strong>', html))
        html = add_formatting_to_html(html)
        after_len = len(re.findall(r'<strong>', html))
        if after_len > before_len:
            stats["formatted"] += 1
            changed = True

        # ── Step 3: Hyperlink products ──
        before_links = len(re.findall(r'<a\s+[^>]*href=', html))
        html = hyperlink_products_in_html(html, brand)
        after_links = len(re.findall(r'<a\s+[^>]*href=', html))
        if after_links > before_links:
            stats["products_linked"] += 1
            changed = True

        # ── Step 4: Post-process (URL fix + ingredient conflict check) ──
        result_dict = {"answer": html}
        result_dict = post_process_answer(result_dict, brand)
        html = result_dict.get("answer", html)

        if changed:
            conn.execute("UPDATE answers SET answer_html = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (html, aid))
            conn.commit()

        time.sleep(0.3)

    conn.close()

    print(f"\n{'='*50}")
    print(f"DONE")
    print(f"  Evaluated: {stats['evaluated']}")
    print(f"  Regenerated: {stats['regenerated']}")
    print(f"  Formatting added: {stats['formatted']}")
    print(f"  Products linked: {stats['products_linked']}")
    print(f"{'='*50}")


if __name__ == "__main__":
    main()
