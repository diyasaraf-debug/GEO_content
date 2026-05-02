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

# Cron doesn't inherit the shell's env, so .env must be loaded explicitly or
# jobs that depend on SHOPIFY_*/WP_*/API-key vars silently degrade (e.g. the
# cross-link refresh hitting 'missing_brand_config' on every answer).
try:
    from dotenv import load_dotenv as _load_dotenv
    _load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except Exception:
    pass

os.environ.setdefault("SERPER_API_KEY", "9b3a1c445b4f3315c07933e20613ed716c8b1318")

from pipeline.slot_sheet import classify_row, generate_slot_queries, configure_genai
from pipeline.step4_research_sources.research_sources import research_row_sources
from pipeline.step5_generate_answer.generate_english_answer import generate_answer
from pipeline.step5_generate_answer.generate_faq_schema import generate_schema
from pipeline.step5_generate_answer.generate_hinglish_answer import generate_hinglish_answer
from pipeline.step6_evaluate_quality.evaluate_answer import eval_queries as run_eval_queries, eval_answers as run_eval_answers
import pipeline.shared.languages_db as languages_db
import pipeline.shared.multilang as multilang

QUERY_EVAL_THRESHOLD = 9
ANSWER_EVAL_THRESHOLD = 8
MAX_REGEN_ATTEMPTS = 2

MODEL = "gemini-3.1-pro-preview"


# Cron defaults (override via env vars)
CRON_WEEKLY_LOOKBACK_DAYS = int(os.environ.get("CRON_WEEKLY_LOOKBACK_DAYS", "7"))
CRON_MONTHLY_LOOKBACK_DAYS = int(os.environ.get("CRON_MONTHLY_LOOKBACK_DAYS", "30"))
CRON_WEEKLY_MAX_THREADS = int(os.environ.get("CRON_WEEKLY_MAX_THREADS", "100"))
CRON_MONTHLY_MAX_THREADS = int(os.environ.get("CRON_MONTHLY_MAX_THREADS", "200"))


def parse_args():
    parser = argparse.ArgumentParser(description="Pipeline cron jobs.")
    parser.add_argument("--job", required=True, choices=["scrape", "classify", "queries", "answers", "auto_approve", "top_up_approvals", "hinglish", "publish", "blogs", "recover_eval_failed", "retry_failed_publishes", "refresh_cross_links", "purge_source_cache", "all"])
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--limit", type=int, default=20, help="Max rows to process per job.")
    parser.add_argument("--model", default=MODEL)
    # Hard wall-clock cap. Prevents jobs from hanging indefinitely on Gemini
    # retries or malformed-JSON eval loops (saw 5h26m hang on recover_eval_failed
    # before this was added). Watchdog thread calls os._exit(124) when reached.
    parser.add_argument("--max-runtime-min", type=int, default=90,
                        help="Hard time cap in minutes. Process exits 124 when reached.")
    return parser.parse_args()


def _arm_runtime_watchdog(minutes: int):
    """Daemon thread that hard-exits the process after the deadline.
    SIGALRM-free so it works with libraries that hijack signals."""
    import threading
    deadline_sec = minutes * 60
    def _alarm():
        time.sleep(deadline_sec)
        sys.stderr.write(f"\n[watchdog] Max runtime {minutes} min exceeded — exiting 124.\n")
        sys.stderr.flush()
        os._exit(124)
    t = threading.Thread(target=_alarm, daemon=True, name="cron-watchdog")
    t.start()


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
            stderr = (result.stderr or "").strip()
            # Surface specific common failures visibly in the cron log.
            if "REDDIT" in stderr.upper() and ("API" in stderr.upper() or "KEY" in stderr.upper() or "CLIENT" in stderr.upper()):
                print(f"FAILED — Reddit API creds issue: {stderr[:300]}")
            elif "ECONN" in stderr or "ETIMEDOUT" in stderr or "network" in stderr.lower():
                print(f"FAILED — network: {stderr[:200]}")
            elif "Cannot find module" in stderr or "node:" in stderr:
                print(f"FAILED — Node module: {stderr[:200]}")
            else:
                print(f"FAILED (exit {result.returncode}): {stderr[:300] if stderr else '(no stderr)'}")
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

    # Find posts whose post_id isn't already in research.reddit_post_id.
    # Exact-match dedup (no substring collision risk); ordered by upvotes DESC, newest first.
    posts = conn.execute("""
        SELECT rp.post_id, rp.subreddit, rp.title, rp.description,
               rp.comments_json, rp.post_score, rp.post_created_utc
        FROM reddit_posts rp
        WHERE rp.title IS NOT NULL AND rp.title != ''
        AND NOT EXISTS (
            SELECT 1 FROM research r WHERE r.reddit_post_id = rp.post_id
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
                        can_answer, status, source_row_json, reddit_post_id)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'classified', ?, ?)""",
                    (s["entity"], s["sub_entity"], s["intent_stage"], s["intent_type"],
                     s["exact_user_question"], s["key_things_mentioned"], s["user_expects"],
                     1 if s.get("can_answer") else 0, source_meta, post["post_id"]),
                )
                new_research_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
                conn.commit()

                # Embedding-based dedup. If this exact_user_question is
                # ≥0.95 cosine-similar to an earlier classified question,
                # mark it as a duplicate, bump the original's hit count,
                # and skip query generation. Falls back gracefully if the
                # sentence-transformers model isn't installed yet.
                try:
                    from pipeline.step3_generate_queries.dedup_queries import check_and_dedup_or_store, ensure_dedup_schema
                    ensure_dedup_schema(conn)
                    dup = check_and_dedup_or_store(conn, new_research_id, s["exact_user_question"])
                    if dup is not None:
                        original_id, sim = dup
                        print(f"-> DUPLICATE of #{original_id} (sim={sim:.3f}); skipping query gen")
                        continue
                except Exception as _e:
                    print(f"  [dedup] skipped: {_e}")

                classified += 1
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

        # Research sources. Hard-gate at MIN_SOURCES — skip answer generation
        # if we can't assemble enough citations, rather than shipping a
        # citation-free answer when Serper is down or the topic has no coverage.
        print(f"    Researching sources...", end=" ", flush=True)
        sources = research_row_sources(rd, max_sources=10, conn=conn)
        print(f"{len(sources)} sources")

        MIN_SOURCES = 3
        if len(sources) < MIN_SOURCES:
            print(f"    SKIP: only {len(sources)} sources (< {MIN_SOURCES} required); "
                  f"leaving queries in 'approved' for retry next run")
            continue

        for qi, query_row in enumerate(queries):
            qd = dict(query_row)
            query_obj = {
                "en": qd["en"],
                "hinglish": qd.get("hinglish", ""),
                "brand": qd.get("brand", ""),
                "modifiers": json.loads(qd.get("modifiers_json", "[]")),
            }

            # Per-(query_id, brand) dupe guard. The outer research-level guard
            # is brand-blind; without this we could regenerate an EN that
            # already exists for this exact (query, brand). Skip 'eval_failed'
            # so the recovery cron path can still retry those.
            existing_en = conn.execute(
                "SELECT id FROM answers WHERE query_id=? AND brand=? AND language='en' "
                "AND review_status != 'eval_failed' LIMIT 1",
                (qd["id"], qd.get("brand", "")),
            ).fetchone()
            if existing_en:
                print(f"    [{qi+1}/{len(queries)}] {qd['en'][:50]}... SKIP (exists as #{existing_en[0]})")
                continue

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
                            # Generate translations for every enabled FAQ
                            # language (other than en, which we already wrote
                            # above). Driven by the `languages` table — flip
                            # rows on/off via /api/languages.
                            english_answer = {
                                "title": answer_row["title"],
                                "answer": answer_row["answer_html"],
                                "seo_slug": answer_row.get("seo_slug", ""),
                                "related_articles": json.loads(answer_row.get("related_articles_json", "[]") or "[]"),
                            }
                            for lang in languages_db.enabled_for(conn, "faq"):
                                lang_code = lang["code"]
                                if lang_code == "en":
                                    continue
                                try:
                                    # Hinglish has a richer dedicated prompt;
                                    # other languages use the generic
                                    # locale_hint-driven translator.
                                    if lang_code == "hinglish":
                                        tr = generate_hinglish_answer(
                                            english_answer,
                                            answer_row.get("brand", ""),
                                            model=model,
                                        )
                                    else:
                                        tr = multilang.translate_answer(
                                            english_answer,
                                            lang,
                                            brand=answer_row.get("brand", ""),
                                            model=model,
                                        )
                                    conn.execute(
                                        """INSERT INTO answers
                                           (research_id, query_id, language, canonical_answer_id, title,
                                            seo_slug, answer_html, brand, generated_by_model, author_name,
                                            review_status, related_articles_json)
                                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Dr. Saugata Dutta', 'pending_review', ?)""",
                                        (
                                            rd["id"], qd["id"], lang_code, answer_id,
                                            tr.get("title", ""),
                                            answer_row.get("seo_slug", ""),
                                            tr.get("answer", ""),
                                            answer_row.get("brand", ""),
                                            model,
                                            json.dumps(english_answer.get("related_articles", []), ensure_ascii=False),
                                        ),
                                    )
                                    conn.commit()
                                    tr_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
                                    print(f"{lang['name']} OK.", end=" ", flush=True)
                                    try:
                                        tr_jsonld = generate_schema(
                                            question=tr.get("title", answer_row["title"]),
                                            answer_text=tr.get("answer", ""),
                                            language=lang_code,
                                            entity_tags=entity_tags,
                                        )
                                        conn.execute(
                                            "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', ?, ?)",
                                            (tr_id, lang_code, tr_jsonld),
                                        )
                                        conn.commit()
                                        print(f"{lang['name']} schema OK.", end=" ", flush=True)
                                    except Exception as se:
                                        print(f"{lang['name']} schema error: {se}", end=" ", flush=True)
                                except Exception as te:
                                    print(f"{lang['name']} error: {te}", end=" ", flush=True)
                            print()  # newline after the per-language stream
                            break
                        else:
                            print(f"BELOW {ANSWER_EVAL_THRESHOLD}.")
                            if attempt < MAX_REGEN_ATTEMPTS:
                                # Delete and retry
                                conn.execute("DELETE FROM answers WHERE id = ?", (answer_id,))
                                conn.commit()
                                print(f"      Regenerating...")
                            else:
                                # Max attempts — mark as eval_failed and STOP.
                                # No schema, no hinglish, no autopublish. The recovery
                                # cron ("--job recover_eval_failed") retries these
                                # with fresh generation.
                                conn.execute(
                                    "UPDATE answers SET review_status = 'eval_failed' WHERE id = ?",
                                    (answer_id,),
                                )
                                conn.commit()
                                print(f"      Max attempts at score {score}. Marked eval_failed — recovery cron will retry.")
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


# ── Job 4b: Top-up approvals to hit the daily publish cap ─────────────────

def job_top_up_approvals(conn):
    """If manual approvals today are below the daily cap, auto-approve the
    top-scoring pending items to fill the gap. Each auto-approved item then
    flows through publish (sequential, with PUBLISH_GAP_SECONDS throttle).

    Runs at the cutoff time (default 16:00 IST). Configurable via
    pipeline_config: blog_daily_publish_cap, answer_daily_publish_cap.
    """
    import time as _time
    from pipeline.step7_publish.publish_to_shopify import PUBLISH_GAP_SECONDS
    print(f"\n{'='*50}")
    print(f"JOB: TOP-UP APPROVALS")
    print(f"{'='*50}")

    def _cap(key, default):
        row = conn.execute("SELECT value FROM pipeline_config WHERE key = ?", (key,)).fetchone()
        try:
            return int(row[0]) if row else default
        except (TypeError, ValueError):
            return default

    blog_cap = _cap("blog_daily_publish_cap", 3)
    answer_cap = _cap("answer_daily_publish_cap", 20)
    query_cap = _cap("query_daily_approval_cap", 200)

    # ── Queries ── (approval only; no publish step — queries trigger downstream
    # answer generation which is a separate pipeline, not a Shopify call)
    approved_today_q = conn.execute(
        "SELECT COUNT(*) FROM queries WHERE status = 'approved' "
        "AND date(approved_at) = date('now','localtime')"
    ).fetchone()[0]
    gap = max(query_cap - approved_today_q, 0)
    print(f"  Queries: {approved_today_q}/{query_cap} approved today. Gap = {gap}.")
    if gap > 0:
        pending = conn.execute(
            "SELECT id FROM queries WHERE status = 'pending' "
            "ORDER BY id ASC LIMIT ?",
            (gap,),
        ).fetchall()
        for r in pending:
            qid = r[0]
            conn.execute(
                "UPDATE queries SET status='approved', approval_source='auto', "
                "approved_at=CURRENT_TIMESTAMP WHERE id = ?",
                (qid,),
            )
            conn.commit()
        print(f"    auto-approved {len(pending)} queries")
        # Close the gap identified in the pipeline audit: cron-approved queries
        # used to wait a day for the next `job_answers` manual trigger. Fire it
        # inline so same-run queries turn into answers immediately. Uses the
        # answer-gen cap to avoid overrunning the daily budget in one go.
        try:
            ans_gen_cap = _cap("answer_gen_limit", 20)
            print(f"  → triggering answer generation (limit {ans_gen_cap}) for newly-approved queries")
            job_answers(conn, ans_gen_cap, MODEL)
        except Exception as e:
            print(f"  inline answer gen failed: {e}")

    # ── Blogs ──
    approved_today_blog = conn.execute(
        "SELECT COUNT(*) FROM blog_posts WHERE status IN ('approved','published') "
        "AND date(approved_at) = date('now','localtime')"
    ).fetchone()[0]
    gap = max(blog_cap - approved_today_blog, 0)
    print(f"  Blogs: {approved_today_blog}/{blog_cap} approved today. Gap = {gap}.")
    if gap > 0:
        pending = conn.execute(
            "SELECT id FROM blog_posts WHERE status = 'pending_review' "
            "ORDER BY COALESCE(eval_score, 0) DESC, id DESC LIMIT ?",
            (gap,),
        ).fetchall()
        from blog.step3_publish.publish_to_shopify import publish_one_blog
        for r in pending:
            bid = r[0]
            conn.execute(
                "UPDATE blog_posts SET status='approved', approval_source='auto', "
                "approved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id = ?",
                (bid,),
            )
            conn.commit()
            try:
                publish_one_blog(conn, bid)
                print(f"    auto-approved + published blog {bid}")
            except Exception as e:
                print(f"    auto-approved blog {bid}, publish failed: {e}")
            _time.sleep(PUBLISH_GAP_SECONDS)

    # ── Answers ──
    approved_today_ans = conn.execute(
        "SELECT COUNT(*) FROM answers WHERE review_status IN ('approved','published') "
        "AND date(approved_at) = date('now','localtime')"
    ).fetchone()[0]
    gap = max(answer_cap - approved_today_ans, 0)
    print(f"  Answers: {approved_today_ans}/{answer_cap} approved today. Gap = {gap}.")
    if gap > 0:
        pending = conn.execute(
            "SELECT a.id FROM answers a "
            "LEFT JOIN schema_documents sd ON sd.answer_id = a.id "
            "WHERE a.review_status = 'pending_review' "
            "AND a.eval_score >= ? AND sd.id IS NOT NULL "
            "ORDER BY a.eval_score DESC, a.id ASC LIMIT ?",
            (ANSWER_EVAL_THRESHOLD, gap),
        ).fetchall()
        from pipeline.step7_publish.publish_to_shopify import publish_one_answer
        for r in pending:
            aid = r[0]
            conn.execute(
                "UPDATE answers SET review_status='approved', approval_source='auto', "
                "approved_at=datetime('now'), updated_at=datetime('now') WHERE id = ?",
                (aid,),
            )
            conn.commit()
            try:
                publish_one_answer(conn, aid)
                print(f"    auto-approved + published answer {aid}")
            except Exception as e:
                print(f"    auto-approved answer {aid}, publish failed: {e}")
            _time.sleep(PUBLISH_GAP_SECONDS)


# ── Job: Recover eval_failed items by retrying generation ─────────────────

def _generate_missing_translations(conn, answer_id: int, model: str) -> dict:
    """For an existing EN answer, generate translations for every enabled
    FAQ language that doesn't yet have one. Used when recover_eval_failed
    promotes an answer to pending_review — its EN was generated but the
    translation step never ran (because EN failed eval at the time).

    Returns {added: N, skipped_existing: N}.
    """
    conn.row_factory = sqlite3.Row
    answer_row = dict(conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone())
    if (answer_row.get("language") or "") != "en":
        return {"added": 0, "skipped_existing": 0, "skipped_reason": "not_english"}

    rd = dict(conn.execute("SELECT * FROM research WHERE id = ?", (answer_row["research_id"],)).fetchone())
    entity_tags = [rd.get("entity", ""), rd.get("sub_entity", "")]
    for thing in (rd.get("key_things_mentioned", "") or "").split(","):
        thing = thing.strip()
        if thing:
            entity_tags.append(thing)

    english_answer = {
        "title": answer_row["title"],
        "answer": answer_row["answer_html"],
        "seo_slug": answer_row.get("seo_slug", ""),
        "related_articles": json.loads(answer_row.get("related_articles_json", "[]") or "[]"),
    }

    existing = {r[0] for r in conn.execute(
        "SELECT language FROM answers WHERE canonical_answer_id = ?", (answer_id,)
    ).fetchall()}

    added = 0
    for lang in languages_db.enabled_for(conn, "faq"):
        lang_code = lang["code"]
        if lang_code == "en":
            continue
        if lang_code in existing:
            continue
        try:
            if lang_code == "hinglish":
                tr = generate_hinglish_answer(english_answer, answer_row.get("brand", ""), model=model)
            else:
                tr = multilang.translate_answer(
                    english_answer, lang, brand=answer_row.get("brand", ""), model=model,
                )
            conn.execute(
                """INSERT INTO answers
                   (research_id, query_id, language, canonical_answer_id, title,
                    seo_slug, answer_html, brand, generated_by_model, author_name,
                    review_status, related_articles_json)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Dr. Saugata Dutta', 'pending_review', ?)""",
                (
                    answer_row["research_id"], answer_row.get("query_id"), lang_code, answer_id,
                    tr.get("title", ""),
                    answer_row.get("seo_slug", ""),
                    tr.get("answer", ""),
                    answer_row.get("brand", ""),
                    model,
                    json.dumps(english_answer.get("related_articles", []), ensure_ascii=False),
                ),
            )
            conn.commit()
            tr_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
            try:
                tr_jsonld = generate_schema(
                    question=tr.get("title", answer_row["title"]),
                    answer_text=tr.get("answer", ""),
                    language=lang_code,
                    entity_tags=entity_tags,
                )
                conn.execute(
                    "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', ?, ?)",
                    (tr_id, lang_code, tr_jsonld),
                )
                conn.commit()
            except Exception as se:
                print(f"      {lang['name']} schema error: {se}")
            added += 1
            print(f"      → {lang['name']} translated")
        except Exception as e:
            print(f"      {lang['name']} translation error: {e}")
    return {"added": added, "skipped_existing": len(existing)}


def job_recover_eval_failed(conn):
    """Retry content with review_status/status = 'eval_failed'. Blog retry is
    expensive (image + 3 translations), so we only try once. Answers are cheap
    (eval only). After retry, items that still fail stay eval_failed for human
    review. Auto-approve-after-retry is explicitly NOT done here — a passing
    retry goes back to 'pending_review' so the normal approve flow applies.

    NEW: when an answer recovers, also fill in any missing translations
    (Hinglish + extra languages enabled in the languages table). Without
    this step the answer would be stuck with only the EN body even though
    every other answer in the catalogue has translations."""
    print(f"\n{'='*50}")
    print(f"JOB: RECOVER EVAL_FAILED")
    print(f"{'='*50}")

    # Answers: re-run eval only (no regeneration — content already exists).
    ans_failed = conn.execute(
        "SELECT id, research_id FROM answers WHERE review_status='eval_failed' ORDER BY id"
    ).fetchall()
    print(f"  Answers in eval_failed: {len(ans_failed)}")
    recovered_ans = 0
    for r in ans_failed:
        aid, rid = r[0], r[1]
        try:
            ev_results = run_eval_answers(conn, rid)
            this = next((e for e in ev_results if e.get("answer_id") == aid), None)
            score = (this or {}).get("overall_score", 0)
            conn.execute("UPDATE answers SET eval_score=? WHERE id=?", (score, aid))
            if score >= ANSWER_EVAL_THRESHOLD:
                conn.execute(
                    "UPDATE answers SET review_status='pending_review' WHERE id=?", (aid,)
                )
                conn.commit()
                recovered_ans += 1
                print(f"    answer {aid}: recovered at score {score}")
                # Fill in missing translations now that EN is approved-eligible.
                try:
                    tr_stats = _generate_missing_translations(conn, aid, MODEL)
                    if tr_stats.get("added"):
                        print(f"      added {tr_stats['added']} translation(s)")
                except Exception as te:
                    print(f"      translation step error: {te}")
            else:
                print(f"    answer {aid}: still failing at {score}")
            conn.commit()
        except Exception as e:
            print(f"    answer {aid}: recover error: {e}")

    # Blogs: full regeneration is expensive. Only the LLM quality eval is re-run
    # against existing HTML; regeneration deferred to manual trigger.
    blog_failed = conn.execute(
        "SELECT id, title_cleaned FROM blog_posts WHERE status='eval_failed' ORDER BY id"
    ).fetchall()
    print(f"  Blogs in eval_failed: {len(blog_failed)}")
    # Import lazily so this module still runs if blog deps shift.
    try:
        from blog.step1_generate_blog.generate_blog import eval_blog, BLOG_EVAL_THRESHOLD, MODEL as BLOG_MODEL
    except Exception:
        eval_blog = None
    recovered_blogs = 0
    if eval_blog:
        for r in blog_failed:
            bid, title = r[0], r[1]
            row = conn.execute(
                "SELECT blog_html_en FROM blog_posts WHERE id=?", (bid,)
            ).fetchone()
            if not row or not row[0]:
                continue
            try:
                ev = eval_blog(row[0], title, BLOG_MODEL)
                score = ev.get("overall_score", 0)
                if score >= BLOG_EVAL_THRESHOLD:
                    conn.execute(
                        "UPDATE blog_posts SET status='pending_review', updated_at=CURRENT_TIMESTAMP WHERE id=?",
                        (bid,),
                    )
                    conn.commit()
                    recovered_blogs += 1
                    print(f"    blog {bid}: recovered at score {score}")
                else:
                    print(f"    blog {bid}: still failing at {score}")
            except Exception as e:
                print(f"    blog {bid}: recover error: {e}")

    print(f"  Recovered: {recovered_ans} answers, {recovered_blogs} blogs")


# ── Job: Retry stranded publishes (approved but no published_url) ─────────

def job_retry_failed_publishes(conn):
    """Finds items that were approved but never acquired a published_url
    (Shopify/WP was down at approval time). Only retries items approved
    > 10 min ago so we don't race autopublish-on-approve.

    Runs every 3 hours via cron. Caps retries at 50/item-type/run to avoid
    runaway loops if there's a systemic publish failure.
    """
    import time as _time
    from pipeline.step7_publish.publish_to_shopify import PUBLISH_GAP_SECONDS
    print(f"\n{'='*50}")
    print(f"JOB: RETRY FAILED PUBLISHES")
    print(f"{'='*50}")

    # Answers
    ans_stranded = conn.execute(
        "SELECT id FROM answers WHERE review_status='approved' "
        "AND (published_url IS NULL OR published_url='') "
        "AND datetime(approved_at) < datetime('now','-10 minutes') "
        "ORDER BY approved_at ASC LIMIT 50"
    ).fetchall()
    print(f"  Stranded answers: {len(ans_stranded)}")
    if ans_stranded:
        from pipeline.step7_publish.publish_to_shopify import publish_one_answer
        for r in ans_stranded:
            aid = r[0]
            try:
                publish_one_answer(conn, aid)
                print(f"    retry-published answer {aid}")
            except Exception as e:
                print(f"    answer {aid} still failing: {str(e)[:120]}")
            _time.sleep(PUBLISH_GAP_SECONDS)

    # Blogs
    blog_stranded = conn.execute(
        "SELECT id FROM blog_posts WHERE status='approved' "
        "AND (published_url IS NULL OR published_url='') "
        "AND datetime(approved_at) < datetime('now','-10 minutes') "
        "ORDER BY approved_at ASC LIMIT 50"
    ).fetchall()
    print(f"  Stranded blogs: {len(blog_stranded)}")
    if blog_stranded:
        from blog.step3_publish.publish_to_shopify import publish_one_blog
        for r in blog_stranded:
            bid = r[0]
            try:
                publish_one_blog(conn, bid)
                print(f"    retry-published blog {bid}")
            except Exception as e:
                print(f"    blog {bid} still failing: {str(e)[:120]}")
            _time.sleep(PUBLISH_GAP_SECONDS)


# ── Job: Refresh cross-language alternate links ───────────────────────────

def job_refresh_cross_links(conn):
    """For every published FAQ answer that has (or should have) an alternate-
    language sibling link in its body, compare live Shopify body vs what we'd
    generate from current DB state. Re-PUT when divergent.

    Handles three drift scenarios:
      1. Sibling was published AFTER this answer → link wasn't there at publish
         time; this pass adds it.
      2. Canonical sibling was deleted/renamed → stale URL in body; this pass
         replaces it with the current URL (or drops the link if no sibling).
      3. Sibling's slug changed → similar stale URL fix.

    Mamaearth (WP) is skipped here — the WP publisher has its own path that
    can be extended similarly when we need it.
    """
    print(f"\n{'='*50}")
    print(f"JOB: REFRESH CROSS-LANGUAGE LINKS")
    print(f"{'='*50}")
    from pipeline.step7_publish.publish_to_shopify import refresh_cross_links, MAMAEARTH_NOT_ON_SHOPIFY

    rows = conn.execute(
        "SELECT id, brand FROM answers "
        "WHERE review_status = 'published' "
        "AND published_url IS NOT NULL AND published_url != '' "
        "ORDER BY id"
    ).fetchall()
    print(f"  Scanning {len(rows)} published answers")

    updated = skipped_in_sync = skipped_other = 0
    for r in rows:
        if r["brand"] in MAMAEARTH_NOT_ON_SHOPIFY:
            skipped_other += 1
            continue
        try:
            res = refresh_cross_links(conn, r["id"])
        except Exception as e:
            skipped_other += 1
            print(f"    answer {r['id']}: error {str(e)[:120]}")
            continue
        if res.get("updated"):
            updated += 1
            print(f"    answer {r['id']}: REFRESHED ({res.get('reason')})")
        elif res.get("reason") == "already_in_sync":
            skipped_in_sync += 1
        else:
            skipped_other += 1
            print(f"    answer {r['id']}: skipped ({res.get('reason')})")
    print(f"  updated={updated}  in_sync={skipped_in_sync}  skipped_other={skipped_other}")


# ── Job: Generate blogs from Blog.csv (cron wrapper) ──────────────────────

def job_blogs(conn, limit):
    """Run the blog generator on top-frequency Blog.csv rows. Thin wrapper
    around blog/generate_blog.py's main() so the cron path is unified.

    Streams the child's stdout/stderr live to our own stdout — `capture_output=True`
    buffers everything until the child exits, which hides progress for the
    full 5-15 minutes per blog and makes a stuck run indistinguishable from
    a healthy one. Inheriting stdout fixes that."""
    print(f"\n{'='*50}")
    print(f"JOB: GENERATE BLOGS (limit {limit})")
    print(f"{'='*50}", flush=True)
    import subprocess
    res = subprocess.run(
        [sys.executable, "-m", "blog.step1_generate_blog.generate_blog", "--limit", str(limit)],
        cwd=str(Path(__file__).resolve().parent.parent),
        # No capture_output — child writes to our stdout/stderr in real time.
    )
    if res.returncode != 0:
        print(f"  blog generation exited {res.returncode}")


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
                    seo_slug, answer_html, brand, generated_by_model, author_name,
                    review_status, related_articles_json)
                   VALUES (?, ?, 'hinglish', ?, ?, ?, ?, ?, ?, 'Dr. Saugata Dutta', 'pending_review', ?)""",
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
    """Auto-approve answers with eval_score >= threshold, then publish to Shopify
    (FAQ blog) or WordPress (Mamaearth). Delegates to publish_one_answer so brand
    routing, FAQ-blog-handle, lang-tag, and SEO meta stay in one place."""
    from pipeline.step7_publish.publish_to_shopify import (
        fetch_approved_answers, publish_one_answer, PUBLISH_GAP_SECONDS,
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
        try:
            result = publish_one_answer(conn, answer["id"])
            print(f"  Published [{brand}] #{answer['id']} -> {result.get('url', '')}")
            published_count += 1

            if i < len(answers) - 1:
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
    _arm_runtime_watchdog(args.max_runtime_min)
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

    if args.job in ("top_up_approvals", "all"):
        job_top_up_approvals(conn)

    if args.job in ("purge_source_cache", "all"):
        deleted = conn.execute(
            "DELETE FROM source_cache WHERE cached_at < datetime('now', '-90 days')"
        ).rowcount
        conn.commit()
        print(f"\nJOB: PURGE SOURCE CACHE — deleted {deleted} expired rows")

    if args.job in ("answers", "all"):
        limit = _get_config_limit(conn, "answer_gen_limit", args.limit)
        job_answers(conn, limit, args.model)

    if args.job in ("hinglish", "all"):
        limit = _get_config_limit(conn, "hinglish_limit", args.limit)
        job_hinglish(conn, limit, args.model)

    if args.job in ("publish", "all"):
        limit = _get_config_limit(conn, "publish_limit", args.limit)
        job_publish(conn, limit)

    if args.job in ("blogs", "all"):
        limit = _get_config_limit(conn, "blog_gen_limit", args.limit)
        job_blogs(conn, limit)

    if args.job in ("recover_eval_failed", "all"):
        job_recover_eval_failed(conn)

    if args.job in ("retry_failed_publishes", "all"):
        job_retry_failed_publishes(conn)

    if args.job in ("refresh_cross_links", "all"):
        job_refresh_cross_links(conn)

    conn.close()
    print("\nDone.")


if __name__ == "__main__":
    main()
