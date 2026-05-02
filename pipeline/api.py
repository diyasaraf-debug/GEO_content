#!/usr/bin/env python3
"""
FastAPI server for the FAQ content pipeline UI.

Reads/writes from the SQLite pipeline DB. Serves JSON endpoints
for research rows, queries, answers, sources, schemas, and stats.

Usage:
  pip install fastapi uvicorn
  python3 api.py
  # or: uvicorn api:app --reload --port 8000
"""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path
from typing import List, Optional

# Must load .env BEFORE importing publish_shopify, which builds
# BRAND_SHOPIFY_CONFIG from os.environ at module-load time.
from dotenv import load_dotenv as _load_dotenv
_load_dotenv(Path(__file__).resolve().parent / ".env")

from fastapi import BackgroundTasks, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

DB_PATH = Path(os.environ.get("PIPELINE_DB", "data/bpc_pipeline.db"))

app = FastAPI(title="FAQ Pipeline API", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@app.get("/api/health")
def health():
    """Liveness + readiness in one. Returns 200 only when every critical
    precondition holds. Mirror of WebOps /api/health — same hygiene contract.
    """
    issues = []
    # 1. DB file exists and is queryable
    try:
        conn = get_db()
        conn.execute("SELECT count(*) FROM answers LIMIT 1").fetchone()
        conn.close()
    except Exception as e:
        issues.append(f"db_unreachable: {str(e)[:120]}")
    # 2. Required env vars for publishing
    required_envs = []
    for brand in ["AQUALOGICA", "DRSHETHS", "THEDERMACO", "MAMAEARTH"]:
        for key in ["DOMAIN"]:  # token/client are optional in pipeline.api
            name = f"SHOPIFY_{brand}_{key}" if brand != "MAMAEARTH" else "WP_MAMAEARTH_URL"
            if brand == "MAMAEARTH" and key != "DOMAIN":
                continue
            if not os.environ.get(name):
                required_envs.append(name)
    if required_envs:
        issues.append(f"missing_env: {required_envs}")
    return {
        "status": "ok" if not issues else "degraded",
        "issues": issues,
        "db": str(DB_PATH),
    }


def row_to_dict(row: sqlite3.Row) -> dict:
    d = dict(row)
    for key in ["modifiers_json", "query_json", "verification_json",
                "related_articles_json", "source_row_json"]:
        if key in d and isinstance(d[key], str):
            try:
                d[key] = json.loads(d[key])
            except (json.JSONDecodeError, TypeError):
                pass
    # Strip any bytes values — fastapi's default encoder chokes on raw
    # bytes ('utf-8 codec can't decode byte 0xb5'). Affects answers.image_base64
    # (image data) and research.embedding_blob (numpy embeddings). The UI
    # doesn't need either of these payloads.
    for k, v in list(d.items()):
        if isinstance(v, (bytes, bytearray, memoryview)):
            d.pop(k, None)
    return d


# ── Research Rows ──────────────────────────────────────────────────────────

@app.get("/api/research")
def list_research(
    status: Optional[str] = None,
    entity: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
):
    conn = get_db()
    query = "SELECT * FROM research WHERE 1=1"
    count_query = "SELECT COUNT(*) FROM research WHERE 1=1"
    params: list = []
    if status:
        query += " AND status = ?"
        count_query += " AND status = ?"
        params.append(status)
    if entity:
        query += " AND entity = ?"
        count_query += " AND entity = ?"
        params.append(entity)
    if date_from:
        query += " AND created_at >= ?"
        count_query += " AND created_at >= ?"
        params.append(date_from)
    if date_to:
        query += " AND created_at <= ?"
        count_query += " AND created_at <= ?"
        params.append(date_to + " 23:59:59")
    total = conn.execute(count_query, params).fetchone()[0]
    query += " ORDER BY id ASC LIMIT ? OFFSET ?"
    rows = conn.execute(query, params + [limit, offset]).fetchall()
    conn.close()
    return {"total": total, "rows": [row_to_dict(r) for r in rows]}


@app.get("/api/research/brand-matrix")
def research_brand_matrix():
    """Entity → intent_stage → sub_entity with brand counts from queries table."""
    conn = get_db()
    rows = conn.execute("""
        SELECT r.entity, r.intent_stage, r.sub_entity, q.brand, COUNT(*) as cnt
        FROM research r
        JOIN queries q ON q.research_id = r.id
        WHERE r.can_answer = 1 AND q.brand IS NOT NULL AND q.brand != ''
        GROUP BY r.entity, r.intent_stage, r.sub_entity, q.brand
        ORDER BY r.entity, r.intent_stage, r.sub_entity
    """).fetchall()
    conn.close()
    return [{"entity": r[0], "intent_stage": r[1], "sub_entity": r[2], "brand": r[3], "count": r[4]} for r in rows]


@app.get("/api/research/entities")
def list_research_entities():
    """Get distinct entity values for filter dropdown."""
    conn = get_db()
    rows = conn.execute("SELECT DISTINCT entity FROM research ORDER BY entity").fetchall()
    conn.close()
    return [r[0] for r in rows]


@app.get("/api/research/{research_id}")
def get_research(research_id: int):
    conn = get_db()
    row = conn.execute("SELECT * FROM research WHERE id = ?", (research_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "Research row not found")
    return row_to_dict(row)


class ResearchUpdate(BaseModel):
    entity: Optional[str] = None
    sub_entity: Optional[str] = None
    intent_stage: Optional[str] = None
    intent_type: Optional[str] = None
    exact_user_question: Optional[str] = None
    key_things_mentioned: Optional[str] = None
    user_expects: Optional[str] = None
    can_answer: Optional[bool] = None
    status: Optional[str] = None


@app.patch("/api/research/{research_id}")
def update_research(research_id: int, body: ResearchUpdate):
    conn = get_db()
    updates = {k: v for k, v in body.dict().items() if v is not None}
    if not updates:
        raise HTTPException(400, "No fields to update")
    set_clause = ", ".join(f"{k} = ?" for k in updates)
    set_clause += ", updated_at = CURRENT_TIMESTAMP"
    values = list(updates.values())
    conn.execute(f"UPDATE research SET {set_clause} WHERE id = ?", (*values, research_id))
    conn.commit()
    row = conn.execute("SELECT * FROM research WHERE id = ?", (research_id,)).fetchone()
    conn.close()
    return row_to_dict(row)


@app.post("/api/research/{research_id}/approve")
def approve_research(research_id: int):
    conn = get_db()
    conn.execute(
        "UPDATE research SET status = 'approved', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        (research_id,),
    )
    conn.commit()
    conn.close()
    return {"status": "approved", "id": research_id}


@app.post("/api/research/{research_id}/reject")
def reject_research(research_id: int):
    conn = get_db()
    conn.execute(
        "UPDATE research SET status = 'rejected', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        (research_id,),
    )
    conn.commit()
    conn.close()
    return {"status": "rejected", "id": research_id}


# ── Queries ────────────────────────────────────────────────────────────────

@app.get("/api/queries")
def list_all_queries(limit: int = 100, offset: int = 0):
    """List queries with their research row context, paginated."""
    conn = get_db()
    total = conn.execute("SELECT COUNT(*) FROM queries WHERE status != 'evaluating'").fetchone()[0]
    rows = conn.execute(
        """SELECT q.*, r.entity, r.sub_entity, r.exact_user_question,
                  r.intent_stage, r.intent_type
           FROM queries q
           JOIN research r ON r.id = q.research_id
           WHERE q.status != 'evaluating'
           ORDER BY q.research_id, q.id
           LIMIT ? OFFSET ?""",
        (limit, offset),
    ).fetchall()
    conn.close()
    return {"total": total, "rows": [row_to_dict(r) for r in rows]}


@app.get("/api/research-with-queries")
def list_research_with_queries(
    entity: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
):
    """Research rows with queries. One row per research row."""
    conn = get_db()
    where = "WHERE can_answer = 1"
    params: list = []
    if entity:
        where += " AND entity = ?"
        params.append(entity)
    if date_from:
        where += " AND created_at >= ?"
        params.append(date_from)
    if date_to:
        where += " AND created_at <= ?"
        params.append(date_to + " 23:59:59")
    total = conn.execute(f"SELECT COUNT(*) FROM research {where}", params).fetchone()[0]
    research_rows = conn.execute(
        f"SELECT * FROM research {where} ORDER BY id ASC LIMIT ? OFFSET ?",
        params + [limit, offset],
    ).fetchall()

    # Fetch all queries for this page in one query instead of N separate queries
    research_ids = [r["id"] for r in research_rows]
    queries_by_rid: dict = {r["id"]: [] for r in research_rows}
    if research_ids:
        placeholders = ",".join("?" * len(research_ids))
        for q in conn.execute(
            f"SELECT * FROM queries WHERE research_id IN ({placeholders}) AND status != 'evaluating' ORDER BY research_id, id",
            research_ids,
        ).fetchall():
            qd = row_to_dict(q)
            queries_by_rid.setdefault(qd["research_id"], []).append(qd)

    result = []
    for r in research_rows:
        rd = row_to_dict(r)
        rd["queries"] = queries_by_rid.get(r["id"], [])
        rd["query_count"] = len(rd["queries"])
        result.append(rd)

    conn.close()
    return {"total": total, "rows": result}


@app.get("/api/queries/{research_id}")
def list_queries(research_id: int):
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM queries WHERE research_id = ? ORDER BY id", (research_id,)
    ).fetchall()
    conn.close()
    return [row_to_dict(r) for r in rows]


class QueryUpdate(BaseModel):
    en: Optional[str] = None
    hinglish: Optional[str] = None
    brand: Optional[str] = None


@app.patch("/api/queries/{query_id}")
def update_query(query_id: int, body: QueryUpdate):
    conn = get_db()
    updates = {k: v for k, v in body.dict().items() if v is not None}
    if updates:
        set_clause = ", ".join(f"{k} = ?" for k in updates)
        conn.execute(f"UPDATE queries SET {set_clause} WHERE id = ?", (*updates.values(), query_id))
        conn.commit()
    row = conn.execute("SELECT * FROM queries WHERE id = ?", (query_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "Query not found")
    return row_to_dict(row)


@app.post("/api/queries/{query_id}/approve")
def approve_query(query_id: int, background_tasks: BackgroundTasks = None):
    conn = get_db()
    existing = conn.execute(
        "SELECT status, approval_source FROM queries WHERE id = ?", (query_id,)
    ).fetchone()
    if not existing:
        conn.close(); raise HTTPException(404, "Query not found")

    already_approved = existing["status"] == "approved" and existing["approval_source"]
    if already_approved:
        conn.close()
        return {
            "status": "approved", "id": query_id,
            "already_approved": True,
            "approval_source": existing["approval_source"],
            "answer_triggered": False,
        }

    conn.execute(
        "UPDATE queries SET status='approved', approval_source='manual', "
        "approved_at=CURRENT_TIMESTAMP WHERE id = ?",
        (query_id,),
    )
    conn.commit()

    # Check if this query already has an answer for the same brand. The
    # query-only check used to allow dupes when a query was reused across
    # brands; the (query_id, brand) check matches the cron guard.
    query_row_for_brand = conn.execute(
        "SELECT brand FROM queries WHERE id = ?", (query_id,)
    ).fetchone()
    brand_for_check = (query_row_for_brand["brand"] if query_row_for_brand else "") or ""
    has_answer = conn.execute(
        "SELECT 1 FROM answers WHERE query_id=? AND brand=? AND language='en' "
        "AND review_status != 'eval_failed'",
        (query_id, brand_for_check),
    ).fetchone()

    if not has_answer:
        query_row = conn.execute("SELECT * FROM queries WHERE id = ?", (query_id,)).fetchone()
        if query_row:
            research_row = conn.execute(
                "SELECT * FROM research WHERE id = ?", (query_row["research_id"],)
            ).fetchone()
            if research_row:
                conn.close()
                _trigger_answer_generation(dict(query_row), dict(research_row))
                return {
                    "status": "approved", "id": query_id,
                    "already_approved": False,
                    "approval_source": "manual",
                    "answer_triggered": True,
                }

    conn.close()
    return {
        "status": "approved", "id": query_id,
        "already_approved": False,
        "approval_source": "manual",
        "answer_triggered": False,
    }


def _trigger_answer_generation(query_row: dict, research_row: dict):
    """Generate answer in background thread with eval gate. Max 2 attempts."""
    import threading

    ANSWER_EVAL_THRESHOLD = 7
    MAX_ATTEMPTS = 2

    def _generate():
        try:
            import os, json as _json, sqlite3 as _sqlite3
            os.environ.setdefault("SERPER_API_KEY", "9b3a1c445b4f3315c07933e20613ed716c8b1318")
            from pipeline.step5_generate_answer.generate_english_answer import generate_answer as _gen_answer, configure_genai as _configure
            from pipeline.step4_research_sources.research_sources import research_row_sources as _research_sources
            from pipeline.step6_evaluate_quality.evaluate_answer import eval_answers as _eval_answers

            _configure()
            db_conn = _sqlite3.connect("data/bpc_pipeline.db")
            db_conn.row_factory = _sqlite3.Row

            sources = _research_sources(research_row, max_sources=10, conn=db_conn)
            query_obj = {
                "en": query_row["en"],
                "hinglish": query_row.get("hinglish", ""),
                "brand": query_row.get("brand", ""),
                "modifiers": _json.loads(query_row.get("modifiers_json", "[]")),
            }

            for attempt in range(1, MAX_ATTEMPTS + 1):
                result = _gen_answer(query_obj, research_row, sources)

                # Insert with evaluating status
                db_conn.execute(
                    """INSERT INTO answers
                       (research_id, query_id, language, title, seo_slug,
                        answer_html, brand, query_json, verification_json,
                        related_articles_json, generated_by_model, author_name, review_status)
                       VALUES (?, ?, 'en', ?, ?, ?, ?, ?, ?, ?, ?, 'Dr. Saugata Dutta', 'evaluating')""",
                    (
                        research_row["id"], query_row["id"],
                        result.get("title", ""),
                        result.get("seo_slug", ""),
                        result.get("answer", ""),
                        query_row.get("brand", ""),
                        _json.dumps(query_obj, ensure_ascii=False),
                        _json.dumps(result.get("verification", {}), ensure_ascii=False),
                        _json.dumps(result.get("related_articles", []), ensure_ascii=False),
                        "gemini-3.1-pro-preview",
                    ),
                )
                db_conn.commit()
                answer_id = db_conn.execute("SELECT last_insert_rowid()").fetchone()[0]

                # Eval gate
                try:
                    aevals = _eval_answers(db_conn, research_row["id"])
                    this_eval = next((e for e in aevals if e.get("answer_id") == answer_id), None)
                    score = this_eval.get("overall_score", 0) if this_eval else 0

                    if score >= ANSWER_EVAL_THRESHOLD:
                        db_conn.execute("UPDATE answers SET review_status = 'pending_review' WHERE id = ?", (answer_id,))
                        db_conn.commit()
                        print(f"  Answer #{answer_id} for query #{query_row['id']}: score {score}/10 PASSED", flush=True)
                        break
                    else:
                        if attempt < MAX_ATTEMPTS:
                            db_conn.execute("DELETE FROM answers WHERE id = ?", (answer_id,))
                            db_conn.commit()
                            print(f"  Answer #{answer_id} score {score}/10 - regenerating...", flush=True)
                        else:
                            db_conn.execute("UPDATE answers SET review_status = 'pending_review' WHERE id = ?", (answer_id,))
                            db_conn.commit()
                            print(f"  Answer #{answer_id} score {score}/10 - max attempts, publishing.", flush=True)
                except Exception:
                    db_conn.execute("UPDATE answers SET review_status = 'pending_review' WHERE id = ?", (answer_id,))
                    db_conn.commit()
                    print(f"  Answer #{answer_id} eval failed - publishing anyway.", flush=True)
                    break

            db_conn.close()
        except Exception as e:
            print(f"  Auto-answer failed for query #{query_row['id']}: {e}", flush=True)

    thread = threading.Thread(target=_generate, daemon=True)
    thread.start()


@app.post("/api/queries/{query_id}/reject")
def reject_query(query_id: int):
    conn = get_db()
    conn.execute("UPDATE queries SET status = 'rejected' WHERE id = ?", (query_id,))
    conn.commit()
    conn.close()
    return {"status": "rejected", "id": query_id}


# ── Answers ────────────────────────────────────────────────────────────────

@app.get("/api/answers")
def list_answers(
    research_id: Optional[int] = None,
    language: Optional[str] = None,
    status: Optional[str] = None,
):
    conn = get_db()
    query = """SELECT a.*, r.exact_user_question, r.entity, r.sub_entity,
                      q.query_type, q.en as query_en
               FROM answers a
               JOIN research r ON r.id = a.research_id
               LEFT JOIN queries q ON q.id = a.query_id
               WHERE a.review_status != 'evaluating'"""
    params = []
    if research_id:
        query += " AND a.research_id = ?"
        params.append(research_id)
    if language:
        query += " AND a.language = ?"
        params.append(language)
    if status:
        query += " AND a.review_status = ?"
        params.append(status)
    query += " ORDER BY a.created_at DESC"
    rows = conn.execute(query, params).fetchall()
    conn.close()
    return [row_to_dict(r) for r in rows]


@app.get("/api/answers/{answer_id}")
def get_answer(answer_id: int):
    conn = get_db()
    row = conn.execute(
        """SELECT a.*, r.exact_user_question, r.entity, r.sub_entity
           FROM answers a
           JOIN research r ON r.id = a.research_id
           WHERE a.id = ?""",
        (answer_id,),
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "Answer not found")
    return row_to_dict(row)


@app.get("/api/answers/pair/{research_id}")
def get_answer_pair(research_id: int):
    """Get EN + Hinglish answers for a research row side by side."""
    conn = get_db()
    rows = conn.execute(
        """SELECT a.*, r.exact_user_question, r.entity, r.sub_entity
           FROM answers a
           JOIN research r ON r.id = a.research_id
           WHERE a.research_id = ?
           ORDER BY a.language""",
        (research_id,),
    ).fetchall()
    conn.close()
    result = {"en": None, "hinglish": None}
    for r in rows:
        d = row_to_dict(r)
        result[d["language"]] = d
    return result


class AnswerUpdate(BaseModel):
    title: Optional[str] = None
    seo_slug: Optional[str] = None
    answer_html: Optional[str] = None
    review_status: Optional[str] = None
    review_notes: Optional[str] = None


@app.patch("/api/answers/{answer_id}")
def update_answer(answer_id: int, body: AnswerUpdate):
    conn = get_db()
    updates = {k: v for k, v in body.dict().items() if v is not None}
    if not updates:
        raise HTTPException(400, "No fields to update")
    set_clause = ", ".join(f"{k} = ?" for k in updates)
    set_clause += ", updated_at = datetime('now')"
    values = list(updates.values())
    conn.execute(f"UPDATE answers SET {set_clause} WHERE id = ?", (*values, answer_id))
    conn.commit()
    row = conn.execute(
        """SELECT a.*, r.exact_user_question, r.entity, r.sub_entity
           FROM answers a
           JOIN research r ON r.id = a.research_id
           WHERE a.id = ?""",
        (answer_id,),
    ).fetchone()
    conn.close()
    return row_to_dict(row)


def _trigger_answer_publish(answer_id: int):
    """Autopublish fires the whole language cluster (EN + translations) so
    cross-language alternate links are correct from minute 1. Skips siblings
    that aren't yet approved — they'll be picked up on their own approve."""
    import threading
    def _run():
        import sqlite3 as _sq
        from pipeline.step7_publish.publish_to_shopify import publish_answer_cluster
        c = _sq.connect(DB_PATH)
        c.row_factory = _sq.Row
        try:
            publish_answer_cluster(c, answer_id)
        except Exception as e:
            print(f"[autopublish answer {answer_id}] failed: {e}", flush=True)
        finally:
            c.close()
    threading.Thread(target=_run, daemon=True).start()


@app.post("/api/answers/{answer_id}/approve")
def approve_answer(answer_id: int):
    conn = get_db()
    row = conn.execute(
        "SELECT review_status, approval_source, published_url FROM answers WHERE id = ?",
        (answer_id,),
    ).fetchone()
    if not row:
        conn.close(); raise HTTPException(404, "Answer not found")

    already_approved = row["review_status"] in ("approved", "published") and row["approval_source"]
    already_published = bool((row["published_url"] or "").strip())

    if already_approved:
        conn.close()
        return {
            "status": row["review_status"], "id": answer_id,
            "already_approved": True,
            "approval_source": row["approval_source"],
            "already_published": already_published,
            "publish_triggered": False,
        }

    conn.execute(
        "UPDATE answers SET review_status='approved', approval_source='manual', "
        "approved_at=datetime('now'), updated_at=datetime('now') WHERE id = ?",
        (answer_id,),
    )
    conn.commit(); conn.close()
    publish_triggered = False
    if not already_published and _config_flag("answer_autopublish_on_approve", default=True):
        _trigger_answer_publish(answer_id)
        publish_triggered = True
    return {
        "status": "approved", "id": answer_id,
        "already_approved": False,
        "approval_source": "manual",
        "already_published": already_published,
        "publish_triggered": publish_triggered,
    }


@app.post("/api/answers/{answer_id}/reject")
def reject_answer(answer_id: int):
    conn = get_db()
    conn.execute(
        "UPDATE answers SET review_status = 'needs_revision', updated_at = datetime('now') WHERE id = ?",
        (answer_id,),
    )
    conn.commit()
    conn.close()
    return {"status": "needs_revision", "id": answer_id}


# ── Sources ────────────────────────────────────────────────────────────────

@app.get("/api/sources")
def list_all_sources(limit: int = 100, offset: int = 0):
    """List all sources with research row context, paginated."""
    conn = get_db()
    total = conn.execute("SELECT COUNT(*) FROM sources").fetchone()[0]
    rows = conn.execute(
        """SELECT s.*, r.entity, r.sub_entity, r.exact_user_question
           FROM sources s
           LEFT JOIN research r ON r.id = s.research_id
           ORDER BY s.id DESC
           LIMIT ? OFFSET ?""",
        (limit, offset),
    ).fetchall()
    conn.close()
    from pipeline.step4_research_sources.filter_sources import should_link as _should_link
    results = []
    for r in rows:
        d = dict(r)
        if isinstance(d.get("notes"), str):
            try:
                d["notes"] = json.loads(d["notes"])
            except (json.JSONDecodeError, TypeError):
                pass
        d["display_as_link"] = _should_link(d.get("url", "") or "", d.get("source_type", "") or "")
        results.append(d)
    return {"total": total, "rows": results}


@app.get("/api/sources/{research_id}")
def list_sources(research_id: int):
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM sources WHERE research_id = ? ORDER BY id", (research_id,)
    ).fetchall()
    conn.close()
    from pipeline.step4_research_sources.filter_sources import should_link as _should_link
    results = []
    for r in rows:
        d = dict(r)
        if isinstance(d.get("notes"), str):
            try:
                d["notes"] = json.loads(d["notes"])
            except (json.JSONDecodeError, TypeError):
                pass
        d["display_as_link"] = _should_link(d.get("url", "") or "", d.get("source_type", "") or "")
        results.append(d)
    return results


# ── Schema Documents ───────────────────────────────────────────���───────────

@app.get("/api/schemas/{answer_id}")
def get_schema(answer_id: int):
    conn = get_db()
    row = conn.execute(
        "SELECT * FROM schema_documents WHERE answer_id = ?", (answer_id,)
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "Schema not found")
    d = dict(row)
    if isinstance(d.get("jsonld"), str):
        try:
            d["jsonld"] = json.loads(d["jsonld"])
        except (json.JSONDecodeError, TypeError):
            pass
    return d


class SchemaUpdate(BaseModel):
    jsonld: Optional[str] = None


@app.patch("/api/schemas/{schema_id}")
def update_schema(schema_id: int, body: SchemaUpdate):
    conn = get_db()
    if body.jsonld:
        try:
            json.loads(body.jsonld)
        except json.JSONDecodeError as e:
            raise HTTPException(400, f"Invalid JSON: {e}")
        conn.execute(
            "UPDATE schema_documents SET jsonld = ?, updated_at = datetime('now') WHERE id = ?",
            (body.jsonld, schema_id),
        )
        conn.commit()
    row = conn.execute("SELECT * FROM schema_documents WHERE id = ?", (schema_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "Schema not found")
    d = dict(row)
    if isinstance(d.get("jsonld"), str):
        try:
            d["jsonld"] = json.loads(d["jsonld"])
        except (json.JSONDecodeError, TypeError):
            pass
    return d


# ── Languages ──────────────────────────────────────────────────────────────
# Per-surface enable flags drive which translations the cron generates.
# Seeded with 22 languages; user can add more via POST or edit existing
# rows via PATCH. Seed rows can be toggled but not deleted.

import pipeline.shared.languages_db as _languages_db


class LanguageUpsertBody(BaseModel):
    code: str
    name: str
    locale_hint: str
    enabled_faq: bool = False
    enabled_blog: bool = False


class LanguageToggleBody(BaseModel):
    enabled_faq: Optional[bool] = None
    enabled_blog: Optional[bool] = None
    name: Optional[str] = None
    locale_hint: Optional[str] = None


@app.get("/api/languages")
def list_languages():
    conn = get_db()
    try:
        return _languages_db.list_all(conn)
    finally:
        conn.close()


@app.get("/api/languages/{code}")
def get_language(code: str):
    conn = get_db()
    try:
        row = _languages_db.get(conn, code)
        if not row:
            raise HTTPException(status_code=404, detail="Language not found")
        return row
    finally:
        conn.close()


@app.post("/api/languages")
def create_language(body: LanguageUpsertBody):
    conn = get_db()
    try:
        return _languages_db.upsert(
            conn,
            code=body.code,
            name=body.name,
            locale_hint=body.locale_hint,
            enabled_faq=body.enabled_faq,
            enabled_blog=body.enabled_blog,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        conn.close()


@app.patch("/api/languages/{code}")
def update_language(code: str, body: LanguageToggleBody):
    conn = get_db()
    try:
        existing = _languages_db.get(conn, code)
        if not existing:
            raise HTTPException(status_code=404, detail="Language not found")
        return _languages_db.upsert(
            conn,
            code=code,
            name=body.name if body.name is not None else existing["name"],
            locale_hint=body.locale_hint if body.locale_hint is not None else existing["locale_hint"],
            enabled_faq=body.enabled_faq if body.enabled_faq is not None else bool(existing["enabled_faq"]),
            enabled_blog=body.enabled_blog if body.enabled_blog is not None else bool(existing["enabled_blog"]),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        conn.close()


@app.delete("/api/languages/{code}")
def delete_language(code: str):
    conn = get_db()
    try:
        ok = _languages_db.delete(conn, code)
        if not ok:
            raise HTTPException(status_code=404, detail="Language not found")
        return {"ok": True, "code": code}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        conn.close()


# ── Products ───────────────────────────────────────────────────────────────

@app.get("/api/products")
def list_products(brand: Optional[str] = None, limit: int = 200):
    conn = get_db()
    if brand:
        rows = conn.execute(
            "SELECT name, url, price, shopify_id FROM products WHERE brand = ? ORDER BY name LIMIT ?",
            (brand, limit),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT name, url, price, shopify_id, brand FROM products ORDER BY brand, name LIMIT ?",
            (limit,),
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


# ── Blog Posts ─────────────────────────────────────────────────────────────

@app.get("/api/blog-posts")
def list_blog_posts(
    status: Optional[str] = None,
    brand: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
):
    conn = get_db()
    query = "SELECT * FROM blog_posts WHERE 1=1"
    params: list = []
    if status:
        query += " AND status = ?"
        params.append(status)
    if brand:
        query += " AND brand = ?"
        params.append(brand)
    count_query = query.replace("SELECT *", "SELECT COUNT(*)")
    total = conn.execute(count_query, params).fetchone()[0]
    query += " ORDER BY frequency DESC, id DESC LIMIT ? OFFSET ?"
    rows = conn.execute(query, params + [limit, offset]).fetchall()
    conn.close()
    result = []
    for r in rows:
        d = dict(r)
        for k in ["faqs_json", "products_json"]:
            if k in d and isinstance(d[k], str):
                try:
                    d[k] = json.loads(d[k])
                except (json.JSONDecodeError, TypeError):
                    pass
        result.append(d)
    return {"total": total, "rows": result}


@app.get("/api/blog-posts/{blog_id}")
def get_blog_post(blog_id: int):
    conn = get_db()
    row = conn.execute("SELECT * FROM blog_posts WHERE id = ?", (blog_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "Blog post not found")
    d = dict(row)
    for k in ["faqs_json", "products_json"]:
        if k in d and isinstance(d[k], str):
            try:
                d[k] = json.loads(d[k])
            except (json.JSONDecodeError, TypeError):
                pass
    if isinstance(d.get("schema_jsonld"), str):
        try:
            d["schema_jsonld"] = json.loads(d["schema_jsonld"])
        except (json.JSONDecodeError, TypeError):
            pass
    return d


class BlogUpdate(BaseModel):
    blog_html_en: Optional[str] = None
    meta_title: Optional[str] = None
    meta_description: Optional[str] = None
    seo_slug: Optional[str] = None
    products_json: Optional[str] = None


@app.patch("/api/blog-posts/{blog_id}")
def update_blog_post(blog_id: int, body: BlogUpdate):
    """Update blog EN content."""
    conn = get_db()
    updates = {k: v for k, v in body.dict().items() if v is not None}
    if updates:
        set_clause = ", ".join(f"{k} = ?" for k in updates)
        set_clause += ", updated_at = CURRENT_TIMESTAMP"
        conn.execute(f"UPDATE blog_posts SET {set_clause} WHERE id = ?", (*updates.values(), blog_id))
        conn.commit()
    row = conn.execute("SELECT * FROM blog_posts WHERE id = ?", (blog_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "Blog not found")
    return dict(row)


@app.post("/api/blog-posts/{blog_id}/sync")
def sync_blog_translations(blog_id: int):
    """Regenerate Hinglish, Hindi, and all 3 schemas from current EN content. Async."""
    import threading

    conn = get_db()
    blog = conn.execute("SELECT * FROM blog_posts WHERE id = ?", (blog_id,)).fetchone()
    conn.close()
    if not blog:
        raise HTTPException(404, "Blog not found")

    def _sync():
        import sqlite3 as _sql
        _conn = _sql.connect("data/bpc_pipeline.db")
        _conn.row_factory = _sql.Row
        _blog = dict(_conn.execute("SELECT * FROM blog_posts WHERE id = ?", (blog_id,)).fetchone())
        en_html = _blog.get("blog_html_en", "")

        if not en_html:
            _conn.close()
            return

        try:
            import sys as _sys
            _sys.path.insert(0, str(Path(".")))
            from blog.step1_generate_blog.generate_blog import generate_hinglish_blog, generate_hindi_blog, generate_blog_schema

            # Hinglish
            try:
                hi_result = generate_hinglish_blog(en_html)
                hinglish_html = hi_result.get("answer", hi_result.get("blog_html", ""))
                _conn.execute("UPDATE blog_posts SET blog_html_hinglish = ? WHERE id = ?", (hinglish_html, blog_id))
                _conn.commit()
                print(f"  Blog #{blog_id}: Hinglish synced", flush=True)
            except Exception as e:
                print(f"  Blog #{blog_id}: Hinglish sync failed: {e}", flush=True)
                hinglish_html = ""

            # Hindi
            try:
                hindi_result = generate_hindi_blog(en_html)
                hindi_html = hindi_result.get("blog_html", "")
                _conn.execute("UPDATE blog_posts SET blog_html_hindi = ? WHERE id = ?", (hindi_html, blog_id))
                _conn.commit()
                print(f"  Blog #{blog_id}: Hindi synced", flush=True)
            except Exception as e:
                print(f"  Blog #{blog_id}: Hindi sync failed: {e}", flush=True)
                hindi_html = ""

            # Schemas for all 3 languages
            import json as _json
            faqs = _json.loads(_blog.get("faqs_json", "[]") or "[]")
            meta_desc = _blog.get("meta_description", "")
            slug = _blog.get("seo_slug", "")
            title = _blog.get("title_cleaned", "")

            for lang, html, col in [
                ("en", en_html, "schema_jsonld_en"),
                ("hinglish", hinglish_html, "schema_jsonld_hinglish"),
                ("hi", hindi_html, "schema_jsonld_hindi"),
            ]:
                if html:
                    schema = generate_blog_schema(title, html, faqs, meta_desc, slug, language=lang)
                    _conn.execute(f"UPDATE blog_posts SET {col} = ? WHERE id = ?", (schema, blog_id))

            _conn.execute("UPDATE blog_posts SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (blog_id,))
            _conn.commit()
            print(f"  Blog #{blog_id}: All synced", flush=True)
        except Exception as e:
            print(f"  Blog #{blog_id}: Sync failed: {e}", flush=True)
        finally:
            _conn.close()

    threading.Thread(target=_sync, daemon=True).start()
    return {"status": "syncing", "id": blog_id}


def _config_flag(key: str, default: bool = True) -> bool:
    conn = get_db()
    row = conn.execute("SELECT value FROM pipeline_config WHERE key = ?", (key,)).fetchone()
    conn.close()
    if row is None:
        return default
    return str(row["value"]).strip().lower() in ("true", "1", "yes", "on")


def _config_int(key: str, default: int) -> int:
    conn = get_db()
    row = conn.execute("SELECT value FROM pipeline_config WHERE key = ?", (key,)).fetchone()
    conn.close()
    if row is None:
        return default
    try:
        return int(str(row["value"]).strip())
    except ValueError:
        return default


def _config_str(key: str, default: str) -> str:
    conn = get_db()
    row = conn.execute("SELECT value FROM pipeline_config WHERE key = ?", (key,)).fetchone()
    conn.close()
    return str(row["value"]).strip() if row else default


def _trigger_blog_publish(blog_id: int):
    import threading
    def _run():
        import sqlite3 as _sq
        from blog.step3_publish.publish_to_shopify import publish_one_blog
        c = _sq.connect(DB_PATH)
        c.row_factory = _sq.Row
        try:
            publish_one_blog(c, blog_id)
        except Exception as e:
            print(f"[autopublish blog {blog_id}] failed: {e}", flush=True)
        finally:
            c.close()
    threading.Thread(target=_run, daemon=True).start()


@app.post("/api/blog-posts/{blog_id}/approve")
def approve_blog_post(blog_id: int):
    conn = get_db()
    row = conn.execute(
        "SELECT status, approval_source, published_url FROM blog_posts WHERE id = ?",
        (blog_id,),
    ).fetchone()
    if not row:
        conn.close(); raise HTTPException(404, "Blog post not found")

    already_approved = row["status"] in ("approved", "published") and row["approval_source"]
    already_published = bool((row["published_url"] or "").strip())

    if already_approved:
        conn.close()
        return {
            "status": row["status"], "id": blog_id,
            "already_approved": True,
            "approval_source": row["approval_source"],
            "already_published": already_published,
            "publish_triggered": False,
        }

    conn.execute(
        "UPDATE blog_posts SET status='approved', approval_source='manual', "
        "approved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id = ?",
        (blog_id,),
    )
    conn.commit(); conn.close()
    publish_triggered = False
    if not already_published and _config_flag("blog_autopublish_on_approve", default=True):
        _trigger_blog_publish(blog_id)
        publish_triggered = True
    return {
        "status": "approved", "id": blog_id,
        "already_approved": False,
        "approval_source": "manual",
        "already_published": already_published,
        "publish_triggered": publish_triggered,
    }


@app.post("/api/blog-posts/{blog_id}/reject")
def reject_blog_post(blog_id: int):
    conn = get_db()
    conn.execute("UPDATE blog_posts SET status = 'rejected', updated_at = CURRENT_TIMESTAMP WHERE id = ?", (blog_id,))
    conn.commit()
    conn.close()
    return {"status": "rejected", "id": blog_id}


# ── Pipeline Config (UI-configurable limits) ──────────────────────────────

@app.get("/api/config")
def get_config():
    conn = get_db()
    rows = conn.execute("SELECT key, value FROM pipeline_config").fetchall()
    conn.close()
    return {r["key"]: r["value"] for r in rows}


class ConfigUpdate(BaseModel):
    key: str
    value: str


@app.patch("/api/config")
def update_config(body: ConfigUpdate):
    conn = get_db()
    conn.execute(
        "INSERT INTO pipeline_config (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
        (body.key, body.value),
    )
    conn.commit()
    conn.close()
    return {"status": "updated", "key": body.key, "value": body.value}


# ── Stats ──────────────────────────────────────────────────────────────────

@app.get("/api/stats")
def get_stats():
    conn = get_db()
    stats = {}
    for key, query in [
        ("total_research", "SELECT COUNT(*) FROM research"),
        ("total_queries", "SELECT COUNT(*) FROM queries"),
        ("total_answers", "SELECT COUNT(*) FROM answers"),
        ("answers_en", "SELECT COUNT(*) FROM answers WHERE language='en'"),
        ("answers_hinglish", "SELECT COUNT(*) FROM answers WHERE language='hinglish'"),
        ("pending_review", "SELECT COUNT(*) FROM answers WHERE review_status='pending_review'"),
        ("approved", "SELECT COUNT(*) FROM answers WHERE review_status='approved'"),
        ("published", "SELECT COUNT(*) FROM answers WHERE published_url IS NOT NULL"),
        ("total_sources", "SELECT COUNT(*) FROM sources"),
        ("total_schemas", "SELECT COUNT(*) FROM schema_documents"),
    ]:
        try:
            stats[key] = conn.execute(query).fetchone()[0]
        except Exception:
            stats[key] = 0
    conn.close()
    return stats


# ── Entity Graph ───────────────────────────────────────────────────────────

@app.get("/api/entity-graph")
def get_entity_graph():
    """Return nodes and edges for force graph visualization."""
    conn = get_db()
    research_rows = conn.execute("SELECT * FROM research ORDER BY created_at").fetchall()
    answers = conn.execute(
        "SELECT id, research_id, language, title, review_status FROM answers ORDER BY id"
    ).fetchall()
    conn.close()

    nodes = []
    edges = []
    seen_entities = set()

    for r in research_rows:
        d = row_to_dict(r)
        entity = d["entity"]
        sub_entity = d["sub_entity"]
        rid = d["id"]

        # Entity parent node
        if entity not in seen_entities:
            nodes.append({
                "id": f"entity:{entity}",
                "label": entity,
                "type": "entity",
                "group": "entity",
            })
            seen_entities.add(entity)

        # Research node
        nodes.append({
            "id": f"research:{rid}",
            "label": sub_entity or f"research-{rid}",
            "type": "research",
            "group": d.get("intent_stage", ""),
            "query": d.get("exact_user_question", ""),
        })

        # Entity -> Research edge
        edges.append({
            "source": f"entity:{entity}",
            "target": f"research:{rid}",
            "type": "contains",
        })

    # Answer nodes
    for a in answers:
        ad = dict(a)
        rid = ad["research_id"]
        lang = ad["language"]
        nodes.append({
            "id": f"answer:{ad['id']}",
            "label": f"{lang.upper()}: {ad['title'][:30]}..." if ad["title"] else f"Answer {ad['id']}",
            "type": "answer",
            "group": lang,
            "status": ad["review_status"],
        })
        edges.append({
            "source": f"research:{rid}",
            "target": f"answer:{ad['id']}",
            "type": "answered_by",
        })

    return {"nodes": nodes, "edges": edges}


# ── Subreddits (DB-backed, single source of truth) ────────────────────────

DEFAULT_SUBREDDITS = {
    "weekly": [
        "IndianSkincareAddicts", "Haircare", "HaircareScience", "indianhaircareaddicts",
        "IndianHaircare", "skincareaddictsindia", "30PlusSkinCare", "45PlusSkinCare",
        "DermatologyQuestions", "DesiSkincareTalk", "IndianSkinCareHub",
        "BrownSkinCareAddicts", "IndianDermTalk", "SkinCareIndia",
        "AcneCareIndia", "IndianRoutineAddicts",
    ],
    "monthly": [
        "SkinCareDesi", "GlowIndia", "IndianSkinSecrets", "DesiSkinClinic",
        "BudgetSkinCareIndia", "DesiDermatology", "IndianBeautyRoutine",
        "SkinCareUnder500", "IndianAcneHelp", "DesiSkincareReviews",
        "DesiSkinProblems", "IndianSkinSolutions", "HairCareIndia",
        "IndianBeautyAddicts", "DesiRoutineHelp", "DesiBeautyScience",
        "dandruff", "SebDerm", "SkincareAddiction", "Skincare_Addiction",
        "SkincareAddictionUK", "IndianBeautyTalks", "IndiaSkincare",
        "DesiGlowUp", "IndianBeautyLab", "BabyBumps", "moderatelygranolamoms",
        "beauty", "Sephora", "bitcheswithtaste", "BeautyUnlocked", "beautyph",
        "HairSystem", "curlyhair", "finehair", "Naturalhair", "TwentiesIndia",
        "indiasocial", "india", "hyderabad", "AsianBeauty", "KoreanBeauty",
        "EuroSkincare", "CanSkincare", "AusSkincare", "Skinthusiast",
        "Vitamincserum", "bangalore", "delhi", "DesiHairAndSkin",
    ],
}


def _seed_subreddits(conn: sqlite3.Connection):
    """Seed default subreddits if table is empty."""
    count = conn.execute("SELECT COUNT(*) FROM subreddits").fetchone()[0]
    if count > 0:
        return
    for mode, names in DEFAULT_SUBREDDITS.items():
        days = 7 if mode == "weekly" else 31
        for name in names:
            conn.execute(
                "INSERT OR IGNORE INTO subreddits (name, mode, lookback_days) VALUES (?, ?, ?)",
                (name, mode, days),
            )
    conn.commit()


def _sync_db_counts(conn: sqlite3.Connection):
    """Update subreddits.post_count from reddit_posts table."""
    try:
        conn.execute("""
            UPDATE subreddits SET post_count = (
                SELECT COUNT(*) FROM reddit_posts WHERE reddit_posts.subreddit = subreddits.name
            )
        """)
        # Set last_scraped_at from latest post if not already set
        conn.execute("""
            UPDATE subreddits SET last_scraped_at = COALESCE(
                subreddits.last_scraped_at,
                (SELECT MAX(created_at) FROM reddit_posts WHERE reddit_posts.subreddit = subreddits.name)
            )
        """)
        conn.commit()
    except Exception:
        pass


@app.get("/api/subreddits")
def list_subreddits():
    """List all subreddits from DB with post counts, latest scraped first."""
    conn = get_db()
    try:
        _seed_subreddits(conn)
        _sync_db_counts(conn)
    except Exception:
        pass
    rows = conn.execute(
        """SELECT * FROM subreddits WHERE is_active = 1
           ORDER BY last_scraped_at DESC NULLS LAST, post_count DESC, name"""
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


class SubredditCreate(BaseModel):
    name: str
    mode: str = "weekly"


@app.post("/api/subreddits")
def add_subreddit(body: SubredditCreate):
    """Add a new subreddit. Validates it exists on Reddit."""
    import requests as req

    name = body.name.strip().replace("r/", "").replace("/", "")
    if not name:
        raise HTTPException(400, "Subreddit name is required")

    # Validate subreddit exists (only reject clear 404s)
    try:
        resp = req.get(
            f"https://www.reddit.com/r/{name}.json?limit=1",
            headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"},
            timeout=10,
        )
        if resp.status_code == 404:
            raise HTTPException(404, f"r/{name} does not exist on Reddit")
        # 403/429 = Reddit rate limiting or auth wall, subreddit likely exists
    except HTTPException:
        raise
    except Exception:
        pass  # Network error - allow adding anyway

    conn = get_db()
    try:
        conn.execute(
            "INSERT INTO subreddits (name, mode) VALUES (?, ?)",
            (name, body.mode),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        raise HTTPException(409, f"r/{name} already exists")
    row = conn.execute("SELECT * FROM subreddits WHERE name = ?", (name,)).fetchone()
    conn.close()
    return dict(row)


@app.delete("/api/subreddits/{name}")
def remove_subreddit(name: str):
    """Soft-delete a subreddit (set is_active = 0)."""
    conn = get_db()
    conn.execute("UPDATE subreddits SET is_active = 0 WHERE name = ?", (name,))
    conn.commit()
    conn.close()
    return {"status": "removed", "name": name}


class SubredditUpdate(BaseModel):
    mode: Optional[str] = None


@app.patch("/api/subreddits/{name}")
def update_subreddit(name: str, body: SubredditUpdate):
    """Update subreddit mode only. Other settings are session-only in UI."""
    conn = get_db()
    if body.mode and body.mode in ("weekly", "monthly", "none"):
        conn.execute("UPDATE subreddits SET mode = ? WHERE name = ?", (body.mode, name))
        conn.commit()
    row = conn.execute("SELECT * FROM subreddits WHERE name = ?", (name,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "Subreddit not found")
    return dict(row)




class ScrapeSubredditRequest(BaseModel):
    name: str
    lookback_days: int = 7
    max_posts: int = 100


class ScrapeRequest(BaseModel):
    subreddits: Optional[List[ScrapeSubredditRequest]] = None
    scrape_all: bool = False
    global_lookback_days: int = 7
    global_max_posts: int = 100


@app.post("/api/scrape")
def trigger_scrape(body: ScrapeRequest):
    """Trigger Reddit scrape using session values from UI (not DB).

    Uses last_scraped_at as cutoff to avoid re-fetching existing posts.
    After scrape: updates last_scraped_at + post_count, auto-triggers classification.
    """
    import subprocess
    from datetime import datetime

    conn = get_db()

    # Build scrape list from request
    if body.subreddits:
        scrape_list = [
            {"name": s.name, "lookback_days": s.lookback_days, "max_posts": s.max_posts}
            for s in body.subreddits
        ]
    elif body.scrape_all:
        rows = conn.execute(
            "SELECT name, mode, last_scraped_at FROM subreddits WHERE is_active = 1 AND mode != 'none'"
        ).fetchall()
        scrape_list = [
            {"name": r["name"], "lookback_days": body.global_lookback_days, "max_posts": body.global_max_posts}
            for r in rows
        ]
    else:
        conn.close()
        raise HTTPException(400, "No subreddits to scrape")

    conn.close()
    scrape_time = datetime.now().isoformat()
    total_inserted = 0

    for sub in scrape_list:
        name = sub["name"]

        # Get last_scraped_at for cutoff optimisation
        conn = get_db()
        row = conn.execute("SELECT last_scraped_at FROM subreddits WHERE name = ?", (name,)).fetchone()
        last_scraped = row["last_scraped_at"] if row else None
        conn.close()

        cmd = [
            "node", "src/reddit_scrape.js",
            "--mode", "weekly",
            "--output-format", "json",
            "--subreddits", name,
            "--max-posts", str(sub["max_posts"]),
            "--lookback-days", str(sub["lookback_days"]),
        ]
        # Pass cutoff date if sub was previously scraped
        if last_scraped:
            cmd.extend(["--cutoff-date", last_scraped])

        result = subprocess.run(cmd, capture_output=True, text=True, cwd=str(Path(".")))
        if result.returncode != 0:
            continue  # Skip failed sub, continue to next

        try:
            from pipeline.step1_ingest_reddit.import_reddit_posts import group_posts, upsert_posts
            raw_rows = json.loads(result.stdout)
            posts = group_posts(raw_rows, f"scrape_{scrape_time}")
            conn = get_db()
            inserted, _ = upsert_posts(conn, posts)
            total_inserted += inserted

            conn.execute(
                """UPDATE subreddits SET last_scraped_at = ?, post_count = (
                     SELECT COUNT(*) FROM reddit_posts WHERE subreddit = ?
                   ) WHERE name = ?""",
                (scrape_time, name, name),
            )
            conn.commit()
            conn.close()
        except Exception:
            continue

    # Auto-trigger classification in background (non-blocking)
    if total_inserted > 0:
        import threading
        def _classify_bg():
            try:
                from pipeline.cron import job_classify, configure_genai as cron_configure
                cron_configure()
                bg_conn = sqlite3.connect("data/bpc_pipeline.db")
                bg_conn.row_factory = sqlite3.Row
                job_classify(bg_conn, limit=total_inserted, model="gemini-3.1-pro-preview")
                bg_conn.close()
            except Exception as e:
                print(f"Background classification failed: {e}", flush=True)
        threading.Thread(target=_classify_bg, daemon=True).start()

    return {
        "status": "ok",
        "posts_imported": total_inserted,
        "classification_triggered": total_inserted > 0,
        "scraped_at": scrape_time,
        "output": f"Scraped {len(scrape_list)} sub(s), {total_inserted} posts. Classification running in background.",
    }


@app.get("/api/subreddits/{name}/posts")
def get_subreddit_posts(name: str, limit: int = 20, offset: int = 0):
    """Get posts for a specific subreddit from DB, latest first."""
    conn = get_db()
    total = conn.execute(
        "SELECT COUNT(*) FROM reddit_posts WHERE subreddit = ?", (name,)
    ).fetchone()[0]
    rows = conn.execute(
        """SELECT post_id, subreddit, title, description, author, post_score,
                  permalink, post_url, comments_json, comment_count, created_at
           FROM reddit_posts WHERE subreddit = ?
           ORDER BY created_at DESC
           LIMIT ? OFFSET ?""",
        (name, limit, offset),
    ).fetchall()
    conn.close()

    posts = []
    for r in rows:
        d = dict(r)
        try:
            d["comments"] = json.loads(d.pop("comments_json", "[]"))
        except (json.JSONDecodeError, TypeError):
            d["comments"] = []
        posts.append(d)

    return {"subreddit": name, "total": total, "posts": posts}


# ── Publish actions (FAQ + Blog → Shopify) ────────────────────────────────

@app.post("/api/answers/{answer_id}/publish")
def publish_answer(answer_id: int):
    """Publish one approved FAQ answer to the brand's Shopify store."""
    from pipeline.step7_publish.publish_to_shopify import publish_one_answer
    conn = get_db()
    try:
        result = publish_one_answer(conn, answer_id)
        conn.close()
        return result
    except ValueError as e:
        conn.close(); raise HTTPException(404, str(e))
    except Exception as e:
        conn.close(); raise HTTPException(500, str(e))


@app.post("/api/blog-posts/{blog_id}/publish")
def publish_blog(blog_id: int):
    """Publish one approved blog post (3 language articles) to Shopify."""
    from blog.step3_publish.publish_to_shopify import publish_one_blog
    conn = get_db()
    try:
        result = publish_one_blog(conn, blog_id)
        conn.close()
        return result
    except ValueError as e:
        conn.close(); raise HTTPException(404, str(e))
    except Exception as e:
        conn.close(); raise HTTPException(500, str(e))


class BulkPublishRequest(BaseModel):
    ids: Optional[List[int]] = None  # explicit ids to publish; if None → all approved unpublished
    limit: Optional[int] = None       # cap when ids is None


@app.post("/api/answers/publish-bulk")
def publish_answers_bulk(body: BulkPublishRequest):
    """Publish N approved FAQ answers. Stops on first 500-tier error; reports per-item status."""
    from pipeline.step7_publish.publish_to_shopify import publish_one_answer
    conn = get_db()
    if body.ids:
        target_ids = body.ids
    else:
        q = "SELECT id FROM answers WHERE review_status = 'approved' AND (published_url IS NULL OR published_url = '')"
        params: list = []
        if body.limit:
            q += " LIMIT ?"; params.append(body.limit)
        target_ids = [r[0] for r in conn.execute(q, params).fetchall()]
    results = []
    for aid in target_ids:
        try:
            results.append({"ok": True, **publish_one_answer(conn, aid)})
        except Exception as e:
            results.append({"ok": False, "id": aid, "error": str(e)})
    conn.close()
    return {"count": len(results), "succeeded": sum(1 for r in results if r["ok"]), "results": results}


@app.post("/api/blog-posts/publish-bulk")
def publish_blogs_bulk(body: BulkPublishRequest):
    """Publish N approved blog posts (up to 3 articles each). Per-item status."""
    from blog.step3_publish.publish_to_shopify import publish_one_blog
    conn = get_db()
    if body.ids:
        target_ids = body.ids
    else:
        q = "SELECT id FROM blog_posts WHERE status = 'approved' AND (published_url IS NULL OR published_url = '') ORDER BY frequency DESC"
        params: list = []
        if body.limit:
            q += " LIMIT ?"; params.append(body.limit)
        target_ids = [r[0] for r in conn.execute(q, params).fetchall()]
    results = []
    for bid in target_ids:
        try:
            results.append({"ok": True, **publish_one_blog(conn, bid)})
        except Exception as e:
            results.append({"ok": False, "id": bid, "error": str(e)})
    conn.close()
    return {"count": len(results), "succeeded": sum(1 for r in results if r["ok"]), "results": results}


# ── Daily approval status (UI header bar) ─────────────────────────────────

@app.get("/api/approval-status")
def approval_status():
    """Per-content-type daily quota snapshot. Drives the UI progress bar
    and disables the Approve button for already-approved items.

    Counts today by approved_at (local date). Remaining = max(cap - approved_today, 0).
    """
    conn = get_db()
    today = conn.execute("SELECT date('now','localtime') AS d").fetchone()["d"]

    def _bucket(table: str, status_col: str) -> dict:
        rows = conn.execute(
            f"SELECT approval_source, COUNT(*) AS c FROM {table} "
            f"WHERE {status_col} IN ('approved','published') "
            f"AND date(approved_at) = ? GROUP BY approval_source",
            (today,),
        ).fetchall()
        counts = {r["approval_source"] or "unknown": r["c"] for r in rows}
        return {
            "manual": counts.get("manual", 0),
            "auto": counts.get("auto", 0),
            "total": sum(counts.values()),
        }

    blog_cap = _config_int("blog_daily_publish_cap", 3)
    answer_cap = _config_int("answer_daily_publish_cap", 20)
    query_cap = _config_int("query_daily_approval_cap", 200)
    cutoff = _config_str("daily_approval_cutoff_hhmm", "16:00")

    blog_today = _bucket("blog_posts", "status")
    ans_today = _bucket("answers", "review_status")
    # Queries use status='approved' directly (no 'published' layer).
    q_rows = conn.execute(
        "SELECT approval_source, COUNT(*) AS c FROM queries "
        "WHERE status = 'approved' AND date(approved_at) = ? GROUP BY approval_source",
        (today,),
    ).fetchall()
    q_counts = {r["approval_source"] or "unknown": r["c"] for r in q_rows}
    q_today = {
        "manual": q_counts.get("manual", 0),
        "auto": q_counts.get("auto", 0),
        "total": sum(q_counts.values()),
    }
    conn.close()

    return {
        "date": today,
        "cutoff_hhmm": cutoff,
        "query": {
            "cap": query_cap,
            **q_today,
            "remaining": max(query_cap - q_today["total"], 0),
        },
        "blog": {
            "cap": blog_cap,
            **blog_today,
            "remaining": max(blog_cap - blog_today["total"], 0),
        },
        "answer": {
            "cap": answer_cap,
            **ans_today,
            "remaining": max(answer_cap - ans_today["total"], 0),
        },
    }


# ── Blog Topics (Blog.csv) ─────────────────────────────────────────────────

import csv as _csv
from blog.shared.clean_title import clean_title, should_skip

BLOG_CSV_PATH = Path(os.environ.get("BLOG_CSV_PATH", "data-sources/Blog.csv"))


@app.get("/api/blog-topics")
def get_blog_topics(
    brand: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    """Return cleaned, generation-ready blog topics from Blog.csv.

    Applies the same cleaning contract as generate_blog.py: skip non-Indian
    languages, strip competitor brand names / marketplace refs / promo phrases,
    drop titles that collapse to <10 chars after cleaning, and deduplicate.
    """
    if not BLOG_CSV_PATH.exists():
        raise HTTPException(status_code=404, detail="Blog.csv not found")
    rows = []
    seen = set()
    with open(BLOG_CSV_PATH, newline="", encoding="utf-8") as f:
        reader = _csv.DictReader(f)
        for row in reader:
            row_brand = row.get("Brand", "").strip()
            if brand and row_brand.lower() != brand.strip().lower():
                continue
            title_raw = row.get("Title", "").strip()
            if not title_raw or should_skip(title_raw):
                continue
            title_cleaned = clean_title(title_raw)
            if not title_cleaned or len(title_cleaned) < 10:
                continue
            dedup_key = (title_cleaned.lower(), row_brand.lower())
            if dedup_key in seen:
                continue
            seen.add(dedup_key)
            try:
                freq = int(row.get("Frequency", 0))
            except ValueError:
                freq = 0
            rows.append({
                "title": title_cleaned,
                "title_original": title_raw,
                "url": row.get("url", "").strip(),
                "brand": row_brand,
                "frequency": freq,
            })
    rows.sort(key=lambda r: r["frequency"], reverse=True)
    brands = sorted({r["brand"] for r in rows if r["brand"]})
    total = len(rows)
    return {"total": total, "brands": brands, "rows": rows[offset: offset + limit]}


# ── Run ────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    print(f"DB: {DB_PATH}")
    print(f"Starting API at http://localhost:8000")
    print(f"Docs at http://localhost:8000/docs")
    uvicorn.run(app, host="0.0.0.0", port=8000)
