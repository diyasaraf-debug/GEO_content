#!/usr/bin/env python3
"""
Automated pipeline cron jobs.

Jobs:
  1. classify  — Classify new Reddit posts into research rows
  2. queries   — Generate queries for top N classified research rows (daily 7am)
  3. answers   — Generate answers for approved queries

Usage:
  python3 cron_pipeline.py --job classify
  python3 cron_pipeline.py --job queries --limit 20
  python3 cron_pipeline.py --job answers --limit 10
  python3 cron_pipeline.py --job all --limit 20
"""

import argparse
import json
import os
import sqlite3
import sys
import time
from pathlib import Path

os.environ.setdefault("SERPER_API_KEY", "9b3a1c445b4f3315c07933e20613ed716c8b1318")

from pipeline.slot_sheet import classify_row, generate_slot_queries, configure_genai
from pipeline.step4_research_sources.research_sources import research_row_sources
from pipeline.step5_generate_answer.generate_english_answer import generate_answer
from pipeline.step5_generate_answer.generate_faq_schema import generate_schema
from pipeline.step5_generate_answer.generate_hinglish_answer import generate_hinglish_answer
from pipeline.step6_evaluate_quality.evaluate_answer import eval_queries as run_eval_queries, eval_answers as run_eval_answers

QUERY_EVAL_THRESHOLD = 9
ANSWER_EVAL_THRESHOLD = 7
MAX_REGEN_ATTEMPTS = 2

MODEL = "gemini-3.1-pro-preview"


# Cron defaults (override via env vars)
CRON_WEEKLY_LOOKBACK_DAYS = int(os.environ.get("CRON_WEEKLY_LOOKBACK_DAYS", "7"))
CRON_MONTHLY_LOOKBACK_DAYS = int(os.environ.get("CRON_MONTHLY_LOOKBACK_DAYS", "30"))
CRON_WEEKLY_MAX_THREADS = int(os.environ.get("CRON_WEEKLY_MAX_THREADS", "100"))
CRON_MONTHLY_MAX_THREADS = int(os.environ.get("CRON_MONTHLY_MAX_THREADS", "200"))


def parse_args():
    parser = argparse.ArgumentParser(description="Pipeline cron jobs.")
    parser.add_argument("--job", required=True, choices=["scrape", "classify", "queries", "answers", "auto_approve", "hinglish", "publish", "all"])
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--limit", type=int, default=20, help="Max rows to process per job.")
    parser.add_argument("--model", default=MODEL)
    return parser.parse_args()


# ── Job 0: Scrape Reddit (checks last_scraped_at + interval) ──────────────

def job_scrape(conn, limit):
    """Scrape subreddits that are due based on mode + last_scraped_at."""
    import subprocess
    from datetime import datetime, timedelta

    print(f"\n{'='*50}")
    print(f"JOB: SCRAPE REDDIT")
    print(f"{'='*50}")

    rows = conn.execute(
        "SELECT name, mode, last_scraped_at, max_posts FROM subreddits WHERE is_active = 1 AND mode != 'none'"
    ).fetchall()

    now = datetime.now()
    due = []

    for r in rows:
        mode = r["mode"]
        last = r["last_scraped_at"]
        name = r["name"]

        if not last:
            # Never scraped - always due
            due.append(dict(r))
            continue

        try:
            last_dt = datetime.fromisoformat(last)
        except (ValueError, TypeError):
            due.append(dict(r))
            continue

        interval = timedelta(days=7) if mode == "weekly" else timedelta(days=30)
        if last_dt + interval <= now:
            due.append(dict(r))

    if not due:
        print("  No subreddits due for scraping.")
        return 0

    print(f"  {len(due)} subreddits due (of {len(rows)} active)")

    total_inserted = 0
    for i, sub in enumerate(due[:limit]):
        name = sub["name"]
        mode = sub["mode"]
        lookback = CRON_WEEKLY_LOOKBACK_DAYS if mode == "weekly" else CRON_MONTHLY_LOOKBACK_DAYS
        max_posts = CRON_WEEKLY_MAX_THREADS if mode == "weekly" else CRON_MONTHLY_MAX_THREADS
        last_scraped = sub.get("last_scraped_at")

        print(f"  [{i+1}/{min(len(due), limit)}] r/{name} ({mode}, last: {last_scraped or 'never'})...", end=" ", flush=True)

        cmd = [
            "node", "src/reddit_scrape.js",
            "--mode", mode,
            "--output-format", "json",
            "--subreddits", name,
            "--max-posts", str(max_posts),
            "--lookback-days", str(lookback),
        ]
        if last_scraped:
            cmd.extend(["--cutoff-date", last_scraped])

        result = subprocess.run(cmd, capture_output=True, text=True, cwd=str(Path(__file__).resolve().parent))
        if result.returncode != 0:
            print(f"FAILED")
            continue

        try:
            from pipeline.step1_ingest_reddit.import_reddit_posts import group_posts, upsert_posts
            raw_rows = json.loads(result.stdout)
            posts = group_posts(raw_rows, f"cron_{now.isoformat()}")
            inserted, _ = upsert_posts(conn, posts)
            total_inserted += inserted

            scrape_time = now.isoformat()
            conn.execute(
                """UPDATE subreddits SET last_scraped_at = ?, post_count = (
                     SELECT COUNT(*) FROM reddit_posts WHERE subreddit = ?
                   ) WHERE name = ?""",
                (scrape_time, name, name),
            )
            conn.commit()
            print(f"{inserted} new posts")
        except Exception as e:
            print(f"ERROR: {e}")

    print(f"  Total: {total_inserted} new posts from {min(len(due), limit)} subs")
    return total_inserted


# ── Job 1: Classify unclassified Reddit posts ─────────────────────────────

def job_classify(conn, limit, model):
    """Classify Reddit posts not yet in research. One post → one research row.
    Stores post metadata in source_row_json. Orders by score + recency."""
    print(f"\n{'='*50}")
    print(f"JOB: CLASSIFY (limit {limit})")
    print(f"{'='*50}")

    # Find posts whose post_id doesn't appear in any source_row_json
    # Order by upvotes DESC, then newest first
    posts = conn.execute("""
        SELECT rp.post_id, rp.subreddit, rp.title, rp.description,
               rp.comments_json, rp.post_score, rp.post_created_utc
        FROM reddit_posts rp
        WHERE rp.title IS NOT NULL AND rp.title != ''
        AND NOT EXISTS (
            SELECT 1 FROM research r
            WHERE r.source_row_json LIKE '%"post_id": "' || rp.post_id || '"%'
        )
        ORDER BY rp.post_score DESC, rp.post_created_utc DESC
        LIMIT ?
    """, (limit,)).fetchall()

    if not posts:
        print("  No new posts to classify.")
        return 0

    print(f"  {len(posts)} posts to classify")
    classified = 0

    for i, post in enumerate(posts):
        post = dict(post)
        title = post["title"]
        print(f"  [{i+1}/{len(posts)}] (score={post.get('post_score', 0)}) {title[:50]}...", end=" ", flush=True)

        row = {
            "title": title,
            "description": post.get("description", ""),
            "subreddit": post.get("subreddit", ""),
        }

        # Build source metadata
        source_meta = json.dumps({
            "source": "reddit",
            "post_id": post["post_id"],
            "post_score": post.get("post_score", 0),
            "post_created_utc": post.get("post_created_utc", ""),
        }, ensure_ascii=False)

        try:
            # One post → one research row (primary intent only)
            slots = classify_row(row, i, model, 0.2, 3)
            if slots:
                s = slots[0]  # Take primary intent only
                conn.execute(
                    """INSERT INTO research
                       (entity, sub_entity, intent_stage, intent_type,
                        exact_user_question, key_things_mentioned, user_expects,
                        can_answer, status, source_row_json)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'classified', ?)""",
                    (s["entity"], s["sub_entity"], s["intent_stage"], s["intent_type"],
                     s["exact_user_question"], s["key_things_mentioned"], s["user_expects"],
                     1 if s.get("can_answer") else 0, source_meta),
                )
                classified += 1
                conn.commit()
                print(f"-> {s['entity']}/{s['sub_entity'][:20]}")
            else:
                print(f"-> no classification")
        except Exception as e:
            print(f"ERROR: {e}")

        time.sleep(0.5)

    print(f"  Classified {classified} new research rows")
    return classified


# ── Job 2: Generate queries for classified research rows ───────────────────

def job_queries(conn, limit, model):
    """Generate queries for research rows with status='classified' (not yet query-generated)."""
    print(f"\n{'='*50}")
    print(f"JOB: GENERATE QUERIES (limit {limit})")
    print(f"{'='*50}")

    # Fetch classified rows that don't have queries yet
    # Priority: post_score >= 2 first, then by score DESC, then newest first
    rows = conn.execute("""
        SELECT r.* FROM research r
        WHERE r.can_answer = 1
        AND r.status = 'classified'
        AND NOT EXISTS (SELECT 1 FROM queries q WHERE q.research_id = r.id)
        ORDER BY
            CASE WHEN JSON_EXTRACT(r.source_row_json, '$.post_score') >= 2 THEN 0 ELSE 1 END,
            JSON_EXTRACT(r.source_row_json, '$.post_score') DESC,
            JSON_EXTRACT(r.source_row_json, '$.post_created_utc') DESC
        LIMIT ?
    """, (limit,)).fetchall()

    if not rows:
        print("  No research rows needing queries.")
        return 0

    print(f"  {len(rows)} research rows to process")
    total_queries = 0

    for i, row in enumerate(rows):
        rd = dict(row)
        rid = rd["id"]
        print(f"  [{i+1}/{len(rows)}] id={rid} {rd['exact_user_question'][:50]}...")

        for attempt in range(1, MAX_REGEN_ATTEMPTS + 1):
            print(f"    Attempt {attempt}: generating...", end=" ", flush=True)

            try:
                # Delete previous attempt's queries if regenerating
                if attempt > 1:
                    conn.execute("DELETE FROM queries WHERE research_id = ?", (rid,))
                    conn.commit()

                queries = generate_slot_queries(
                    slot=rd, row={}, model=model, temperature=0.7, max_retries=3,
                )

                count = 0
                main = queries.get("main_query", {})
                if main.get("en"):
                    conn.execute(
                        "INSERT INTO queries (research_id, query_type, en, hinglish, brand, status) VALUES (?, ?, ?, ?, ?, 'evaluating')",
                        (rid, "main", main["en"], main.get("hinglish", ""), main.get("brand", "")),
                    )
                    count += 1

                for qt in ["personalized_queries", "comparison_queries", "freshness_queries", "follow_up_queries"]:
                    qtype = qt.replace("_queries", "")
                    for q in queries.get(qt, []):
                        conn.execute(
                            "INSERT INTO queries (research_id, query_type, en, hinglish, brand, modifiers_json, status) VALUES (?, ?, ?, ?, ?, ?, 'evaluating')",
                            (rid, qtype, q["en"], q.get("hinglish", ""), q.get("brand", ""),
                             json.dumps(q.get("modifiers", []), ensure_ascii=False)),
                        )
                        count += 1
                conn.commit()
                print(f"{count} queries.", end=" ", flush=True)

                # ── Eval gate ──
                print(f"Evaluating...", end=" ", flush=True)
                try:
                    qeval = run_eval_queries(conn, rid)
                    score = qeval.get("overall_score", 0)
                    print(f"Score: {score}/10.", end=" ", flush=True)

                    if score >= QUERY_EVAL_THRESHOLD:
                        # Pass - make visible to users
                        conn.execute("UPDATE queries SET status = 'pending' WHERE research_id = ? AND status = 'evaluating'", (rid,))
                        conn.execute("UPDATE research SET status = 'queries_generated', updated_at = CURRENT_TIMESTAMP WHERE id = ?", (rid,))
                        conn.commit()
                        total_queries += count
                        print(f"PASSED. Visible in UI.")
                        break
                    else:
                        issues = "\n".join(f"- {i['issue']}" for i in qeval.get("issues", [])[:5])
                        print(f"BELOW {QUERY_EVAL_THRESHOLD}.")
                        if attempt < MAX_REGEN_ATTEMPTS:
                            print(f"    Regenerating with fixes...")
                        else:
                            # Final attempt failed - still make visible but flag
                            conn.execute("UPDATE queries SET status = 'pending' WHERE research_id = ? AND status = 'evaluating'", (rid,))
                            conn.execute("UPDATE research SET status = 'queries_generated', updated_at = CURRENT_TIMESTAMP WHERE id = ?", (rid,))
                            conn.commit()
                            total_queries += count
                            print(f"    Max attempts reached. Publishing at score {score}.")
                except Exception as e:
                    # Eval failed - make visible anyway
                    conn.execute("UPDATE queries SET status = 'pending' WHERE research_id = ? AND status = 'evaluating'", (rid,))
                    conn.execute("UPDATE research SET status = 'queries_generated', updated_at = CURRENT_TIMESTAMP WHERE id = ?", (rid,))
                    conn.commit()
                    total_queries += count
                    print(f"Eval error: {e}. Publishing anyway.")
                    break

            except Exception as e:
                print(f"ERROR: {e}")
                break

            time.sleep(0.5)

    print(f"  Generated {total_queries} queries across {len(rows)} research rows")
    return total_queries


# ── Job 3: Generate answers for approved queries ──────────────────────────

def job_answers(conn, limit, model):
    """Generate answers for research rows with approved queries that don't have answers yet."""
    print(f"\n{'='*50}")
    print(f"JOB: GENERATE ANSWERS (limit {limit})")
    print(f"{'='*50}")

    # Find research rows with approved queries but no answers
    rows = conn.execute("""
        SELECT DISTINCT r.* FROM research r
        JOIN queries q ON q.research_id = r.id AND q.status = 'approved'
        WHERE NOT EXISTS (
            SELECT 1 FROM answers a WHERE a.research_id = r.id
        )
        ORDER BY r.id
        LIMIT ?
    """, (limit,)).fetchall()

    if not rows:
        print("  No research rows with approved queries needing answers.")
        return 0

    print(f"  {len(rows)} research rows to answer")
    total_answers = 0

    for i, row in enumerate(rows):
        rd = dict(row)
        rid = rd["id"]
        print(f"\n  [{i+1}/{len(rows)}] Research #{rid}: {rd['exact_user_question'][:45]}...")

        # Get approved queries
        queries = conn.execute(
            "SELECT * FROM queries WHERE research_id = ? AND status = 'approved' ORDER BY id",
            (rid,),
        ).fetchall()

        if not queries:
            continue

        # Research sources
        print(f"    Researching sources...", end=" ", flush=True)
        sources = research_row_sources(rd, max_sources=10, conn=conn)
        print(f"{len(sources)} sources")

        for qi, query_row in enumerate(queries):
            qd = dict(query_row)
            query_obj = {
                "en": qd["en"],
                "hinglish": qd.get("hinglish", ""),
                "brand": qd.get("brand", ""),
                "modifiers": json.loads(qd.get("modifiers_json", "[]")),
            }

            print(f"    [{qi+1}/{len(queries)}] {qd['en'][:50]}...")

            for attempt in range(1, MAX_REGEN_ATTEMPTS + 1):
                print(f"      Attempt {attempt}: generating...", end=" ", flush=True)
                try:
                    result = generate_answer(query_obj, rd, sources, model=model)

                    # Insert with evaluating status
                    conn.execute(
                        """INSERT INTO answers
                           (research_id, query_id, language, title, seo_slug,
                            answer_html, brand, query_json, verification_json,
                            related_articles_json, generated_by_model, author_name,
                            review_status)
                           VALUES (?, ?, 'en', ?, ?, ?, ?, ?, ?, ?, ?, 'Dr. Saugata Dutta', 'evaluating')""",
                        (
                            rid, qd["id"],
                            result.get("title", ""),
                            result.get("seo_slug", ""),
                            result.get("answer", ""),
                            qd.get("brand", ""),
                            json.dumps(query_obj, ensure_ascii=False),
                            json.dumps(result.get("verification", {}), ensure_ascii=False),
                            json.dumps(result.get("related_articles", []), ensure_ascii=False),
                            model,
                        ),
                    )
                    conn.commit()
                    answer_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
                    print(f"OK.", end=" ", flush=True)

                    # ── Eval gate ──
                    print(f"Evaluating...", end=" ", flush=True)
                    try:
                        # Eval this single answer
                        aevals = run_eval_answers(conn, rid)
                        # Find eval for this specific answer
                        this_eval = next((e for e in aevals if e.get("answer_id") == answer_id), None)
                        score = this_eval.get("overall_score", 0) if this_eval else 0
                        print(f"Score: {score}/10.", end=" ", flush=True)

                        # Always persist the eval score
                        conn.execute("UPDATE answers SET eval_score = ? WHERE id = ?", (score, answer_id))
                        conn.commit()

                        if score >= ANSWER_EVAL_THRESHOLD:
                            conn.execute("UPDATE answers SET review_status = 'pending_review' WHERE id = ?", (answer_id,))
                            conn.commit()
                            total_answers += 1
                            print(f"PASSED.")
                            answer_row = dict(conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone())
                            entity_tags = [rd.get("entity", ""), rd.get("sub_entity", "")]
                            for thing in (rd.get("key_things_mentioned", "") or "").split(","):
                                thing = thing.strip()
                                if thing:
                                    entity_tags.append(thing)
                            # Generate EN schema
                            try:
                                jsonld = generate_schema(
                                    question=answer_row["title"],
                                    answer_text=answer_row["answer_html"],
                                    language="en",
                                    entity_tags=entity_tags,
                                )
                                conn.execute(
                                    "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', 'en', ?)",
                                    (answer_id, jsonld),
                                )
                                conn.commit()
                                print(f"EN schema OK.", end=" ", flush=True)
                            except Exception as se:
                                print(f"EN schema error: {se}")
                            # Generate Hinglish answer
                            try:
                                english_answer = {
                                    "title": answer_row["title"],
                                    "answer": answer_row["answer_html"],
                                    "seo_slug": answer_row.get("seo_slug", ""),
                                    "related_articles": json.loads(answer_row.get("related_articles_json", "[]") or "[]"),
                                }
                                hi_result = generate_hinglish_answer(english_answer, answer_row.get("brand", ""), model=model)
                                conn.execute(
                                    """INSERT INTO answers
                                       (research_id, query_id, language, canonical_answer_id, title,
                                        seo_slug, answer_html, brand, generated_by_model,
                                        review_status, related_articles_json)
                                       VALUES (?, ?, 'hinglish', ?, ?, ?, ?, ?, ?, 'pending_review', ?)""",
                                    (
                                        rd["id"], qd["id"], answer_id,
                                        hi_result.get("title", ""),
                                        answer_row.get("seo_slug", ""),
                                        hi_result.get("answer", ""),
                                        answer_row.get("brand", ""),
                                        model,
                                        json.dumps(english_answer.get("related_articles", []), ensure_ascii=False),
                                    ),
                                )
                                conn.commit()
                                hi_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
                                print(f"Hinglish OK.", end=" ", flush=True)
                                # Generate Hinglish schema
                                try:
                                    hi_jsonld = generate_schema(
                                        question=hi_result.get("title", answer_row["title"]),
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
                            break
                        else:
                            print(f"BELOW {ANSWER_EVAL_THRESHOLD}.")
                            if attempt < MAX_REGEN_ATTEMPTS:
                                # Delete and retry
                                conn.execute("DELETE FROM answers WHERE id = ?", (answer_id,))
                                conn.commit()
                                print(f"      Regenerating...")
                            else:
                                # Max attempts - publish anyway
                                conn.execute("UPDATE answers SET review_status = 'pending_review' WHERE id = ?", (answer_id,))
                                conn.commit()
                                total_answers += 1
                                print(f"      Max attempts. Publishing at score {score}.")
                                # Still generate EN schema even if below threshold
                                try:
                                    answer_row = dict(conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone())
                                    entity_tags = [rd.get("entity", ""), rd.get("sub_entity", "")]
                                    for thing in (rd.get("key_things_mentioned", "") or "").split(","):
                                        thing = thing.strip()
                                        if thing:
                                            entity_tags.append(thing)
                                    jsonld = generate_schema(
                                        question=answer_row["title"],
                                        answer_text=answer_row["answer_html"],
                                        language="en",
                                        entity_tags=entity_tags,
                                    )
                                    conn.execute(
                                        "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', 'en', ?)",
                                        (answer_id, jsonld),
                                    )
                                    conn.commit()
                                except Exception as se:
                                    print(f"Schema error: {se}")
                    except Exception as e:
                        # Eval failed - publish anyway
                        conn.execute("UPDATE answers SET review_status = 'pending_review' WHERE id = ?", (answer_id,))
                        conn.commit()
                        total_answers += 1
                        print(f"Eval error: {e}. Publishing anyway.")
                        # Generate EN schema even when eval fails
                        try:
                            answer_row = dict(conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone())
                            entity_tags = [rd.get("entity", ""), rd.get("sub_entity", "")]
                            for thing in (rd.get("key_things_mentioned", "") or "").split(","):
                                thing = thing.strip()
                                if thing:
                                    entity_tags.append(thing)
                            jsonld = generate_schema(
                                question=answer_row["title"],
                                answer_text=answer_row["answer_html"],
                                language="en",
                                entity_tags=entity_tags,
                            )
                            conn.execute(
                                "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', 'en', ?)",
                                (answer_id, jsonld),
                            )
                            conn.commit()
                        except Exception as se:
                            print(f"Schema error: {se}")
                        break

                except Exception as e:
                    print(f"ERROR: {e}")
                    break

                time.sleep(0.5)

        # Mark research as answers_generated
        conn.execute(
            "UPDATE research SET status = 'answers_generated', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (rid,),
        )
        conn.commit()

    print(f"  Generated {total_answers} answers")
    return total_answers


# ── Job 4: Auto-approve queries if none approved today ─────────────────────

def job_auto_approve(conn):
    """If no queries were approved today, auto-approve yesterday's batch."""
    from datetime import datetime, timedelta

    print(f"\n{'='*50}")
    print(f"JOB: AUTO-APPROVE QUERIES")
    print(f"{'='*50}")

    today = datetime.now().strftime("%Y-%m-%d")
    yesterday = (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")

    # Check if any queries were manually approved today
    approved_today = conn.execute("""
        SELECT COUNT(*) FROM queries
        WHERE status = 'approved'
        AND created_at >= ?
    """, (today,)).fetchone()[0]

    if approved_today > 0:
        print(f"  {approved_today} queries already approved today. Skipping.")
        return 0

    # Auto-approve yesterday's pending queries
    result = conn.execute("""
        UPDATE queries SET status = 'approved'
        WHERE status = 'pending'
        AND created_at >= ? AND created_at < ?
    """, (yesterday, today))
    auto_approved = result.rowcount
    conn.commit()

    print(f"  Auto-approved {auto_approved} queries from yesterday")
    return auto_approved


# ── Job 5: Generate Hinglish answers + schema for both EN and Hinglish ────

def job_hinglish(conn, limit, model):
    """Generate Hinglish answers (for EN answers with eval_score >= 7) and
    JSON-LD schema for any answer (EN or Hinglish) that doesn't have one yet."""
    print(f"\n{'='*50}")
    print(f"JOB: HINGLISH + SCHEMA (limit {limit})")
    print(f"{'='*50}")

    # EN answers that passed eval and don't have a Hinglish version yet
    hi_query = """
        SELECT a.*, r.entity, r.sub_entity, r.key_things_mentioned
        FROM answers a
        JOIN research r ON r.id = a.research_id
        WHERE a.language = 'en' AND a.answer_html IS NOT NULL AND a.answer_html != ''
        AND a.eval_score >= ?
        AND NOT EXISTS (
            SELECT 1 FROM answers h
            WHERE h.canonical_answer_id = a.id AND h.language = 'hinglish'
        )
        ORDER BY a.id
        LIMIT ?
    """
    en_answers = conn.execute(hi_query, (ANSWER_EVAL_THRESHOLD, limit)).fetchall()
    print(f"EN answers needing Hinglish: {len(en_answers)}")

    hinglish_ok = 0
    hinglish_err = 0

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
            hi_result = generate_hinglish_answer(english_answer, en.get("brand", ""), model=model)

            conn.execute(
                """INSERT INTO answers
                   (research_id, query_id, language, canonical_answer_id, title,
                    seo_slug, answer_html, brand, generated_by_model,
                    review_status, related_articles_json)
                   VALUES (?, ?, 'hinglish', ?, ?, ?, ?, ?, ?, 'pending_review', ?)""",
                (
                    en["research_id"], en.get("query_id"), en["id"],
                    hi_result.get("title", ""),
                    en.get("seo_slug", ""),
                    hi_result.get("answer", ""),
                    en.get("brand", ""),
                    model,
                    json.dumps(english_answer.get("related_articles", []), ensure_ascii=False),
                ),
            )
            conn.commit()
            hinglish_ok += 1
            print("OK")
        except Exception as e:
            hinglish_err += 1
            print(f"ERROR: {e}")
        time.sleep(0.3)

    print(f"Hinglish: {hinglish_ok} generated, {hinglish_err} errors")

    # Schema for any answer (EN or Hinglish) missing one
    schema_query = """
        SELECT a.*, r.entity, r.sub_entity, r.key_things_mentioned,
               q.en as query_en
        FROM answers a
        JOIN research r ON r.id = a.research_id
        LEFT JOIN queries q ON q.id = a.query_id
        WHERE a.answer_html IS NOT NULL AND a.answer_html != ''
        AND NOT EXISTS (SELECT 1 FROM schema_documents sd WHERE sd.answer_id = a.id)
        ORDER BY a.id
        LIMIT ?
    """
    answers_needing_schema = conn.execute(schema_query, (limit * 2,)).fetchall()
    print(f"\nAnswers needing schema: {len(answers_needing_schema)}")

    schema_ok = 0
    schema_err = 0

    for i, answer in enumerate(answers_needing_schema):
        answer = dict(answer)
        lang = answer["language"]
        print(f"  [{i+1}/{len(answers_needing_schema)}] [{lang}] {answer['title'][:50]}...", end=" ", flush=True)
        try:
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
                canonical_url=answer.get("published_url"),
                date_created=answer.get("created_at", ""),
                date_modified=answer.get("updated_at", ""),
            )
            conn.execute(
                "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', ?, ?)",
                (answer["id"], lang, jsonld),
            )
            conn.commit()
            schema_ok += 1
            print("OK")
        except Exception as e:
            schema_err += 1
            print(f"ERROR: {e}")

    print(f"Schema: {schema_ok} generated, {schema_err} errors")
    return hinglish_ok, schema_ok


# ── Job 6: Auto-approve + publish with 10-min gap ─────────────────────────

def job_publish(conn, limit):
    """Auto-approve answers with eval_score >= threshold, then publish to Shopify."""
    from pipeline.step7_publish.publish_to_shopify import (
        fetch_approved_answers, get_brand_config, publish_article,
        update_published_answer, maybe_append_alternate_link, markdown_to_html,
        PUBLISH_GAP_SECONDS, MAMAEARTH_NOT_ON_SHOPIFY,
    )

    print(f"\n{'='*50}")
    print(f"JOB: PUBLISH (limit {limit})")
    print(f"{'='*50}")

    # Auto-approve passing answers that are still pending_review
    auto_approve = conn.execute(
        "SELECT value FROM pipeline_config WHERE key = 'auto_approve_enabled'"
    ).fetchone()
    if auto_approve and auto_approve[0] == "true":
        result = conn.execute("""
            UPDATE answers
            SET review_status = 'approved', updated_at = CURRENT_TIMESTAMP
            WHERE review_status = 'pending_review'
            AND eval_score >= ?
        """, (ANSWER_EVAL_THRESHOLD,))
        conn.commit()
        if result.rowcount:
            print(f"  Auto-approved {result.rowcount} answers (eval_score >= {ANSWER_EVAL_THRESHOLD})")

    answers = fetch_approved_answers(conn, None, limit)
    if not answers:
        print("  No approved unpublished answers.")
        return 0

    print(f"  {len(answers)} answers to publish")
    published_count = 0

    for i, answer in enumerate(answers):
        brand = answer["brand"] or ""

        if brand in MAMAEARTH_NOT_ON_SHOPIFY:
            print(f"  Skipping #{answer['id']} (Mamaearth): not on Shopify")
            continue

        config = get_brand_config(brand, conn)
        if not config["domain"] or not config["token"] or not config["blog_id"]:
            print(f"  Skipping #{answer['id']} ({brand}): no Shopify config")
            continue

        body_html = answer["answer_html"] or markdown_to_html(answer.get("answer_markdown", "") or "")
        body_html = maybe_append_alternate_link(conn, answer, body_html)

        try:
            article = publish_article(
                store_domain=config["domain"],
                token=config["token"],
                blog_id=config["blog_id"],
                title=answer["title"],
                body_html=body_html,
                handle=answer["seo_slug"] or "",
                schema_jsonld=answer["schema_jsonld"] or "",
                author_name=answer["author_name"] or "",
            )
            update_published_answer(conn, answer["id"], article)
            print(f"  Published [{brand}] #{answer['id']} -> {article.get('onlineStoreUrl', '')}")
            published_count += 1

            if i < len(answers) - 1:
                print(f"  Waiting {PUBLISH_GAP_SECONDS // 60} min...")
                time.sleep(PUBLISH_GAP_SECONDS)

        except Exception as e:
            print(f"  Failed [{brand}] #{answer['id']}: {e}")

    print(f"  Published {published_count} articles")
    return published_count


# ── Main ──────────────────────────────────────────────────────────────────

def _get_config_limit(conn, key, cli_limit, default=20):
    """Read limit from pipeline_config table, CLI overrides DB."""
    if cli_limit != 20:  # CLI explicitly set
        return cli_limit
    try:
        row = conn.execute("SELECT value FROM pipeline_config WHERE key = ?", (key,)).fetchone()
        if row:
            return int(row[0])
    except Exception:
        pass
    return default


def main():
    args = parse_args()
    configure_genai()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    if args.job in ("scrape", "all"):
        new_posts = job_scrape(conn, args.limit)
        if new_posts > 0:
            job_classify(conn, new_posts, args.model)

    if args.job in ("classify", "all"):
        job_classify(conn, args.limit, args.model)

    if args.job in ("queries", "all"):
        limit = _get_config_limit(conn, "query_gen_limit", args.limit)
        job_queries(conn, limit, args.model)

    if args.job in ("auto_approve", "all"):
        job_auto_approve(conn)

    if args.job in ("answers", "all"):
        limit = _get_config_limit(conn, "answer_gen_limit", args.limit)
        job_answers(conn, limit, args.model)

    if args.job in ("hinglish", "all"):
        limit = _get_config_limit(conn, "hinglish_limit", args.limit)
        job_hinglish(conn, limit, args.model)

    if args.job in ("publish", "all"):
        limit = _get_config_limit(conn, "publish_limit", args.limit)
        job_publish(conn, limit)

    conn.close()
    print("\nDone.")


if __name__ == "__main__":
    main()
