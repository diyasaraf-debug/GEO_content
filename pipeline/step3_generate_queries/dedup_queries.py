"""Embedding-based dedup for new research rows (main queries).

Before generating sub-fan queries (the 8-12 personalized variants per
research row), check whether the new exact_user_question is ≥0.95
cosine similarity to any existing research row's question. If so, mark
it as a duplicate, increment the original's dup_hit_count, and skip
query generation. This avoids re-processing semantically identical
questions and inflates the signal on questions that get asked repeatedly.

Model: all-MiniLM-L6-v2 (sentence-transformers, ~80MB, CPU, ~50ms/call,
384-dim float32 vectors). Loaded lazily on first call.

Schema additions on `research` table (one-time migration via
ensure_dedup_schema):
  - embedding_blob BLOB        — 384 float32s = 1536 bytes
  - duplicate_of  INTEGER       — points to original research_id (NULL if not a dup)
  - dup_hit_count INTEGER NOT NULL DEFAULT 0  — bumped on every dup hit

Usage:
    from pipeline.step3_generate_queries.dedup_queries import is_duplicate_query, store_embedding

    dup_id = is_duplicate_query(conn, exact_user_question)
    if dup_id is not None:
        # mark new row as duplicate, increment original's hit count
        ...
    else:
        store_embedding(conn, new_research_id, exact_user_question)
"""

from __future__ import annotations

import sqlite3
from typing import Optional

import numpy as np

DEFAULT_THRESHOLD = 0.95
EMBEDDING_DIM = 384  # all-MiniLM-L6-v2

_MODEL = None


def _model():
    """Lazy-load the sentence-transformers model. First call downloads
    ~80MB; subsequent calls are in-memory."""
    global _MODEL
    if _MODEL is None:
        from sentence_transformers import SentenceTransformer
        _MODEL = SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2")
    return _MODEL


def compute_embedding(text: str) -> np.ndarray:
    """Return a 384-dim float32 unit vector for `text`."""
    if not text or not text.strip():
        return np.zeros(EMBEDDING_DIM, dtype=np.float32)
    vec = _model().encode([text], normalize_embeddings=True)[0]
    return vec.astype(np.float32)


def ensure_dedup_schema(conn: sqlite3.Connection) -> None:
    """Idempotent migration. Add embedding_blob, duplicate_of,
    dup_hit_count columns if missing."""
    cols = {row[1] for row in conn.execute("PRAGMA table_info(research)").fetchall()}
    if "embedding_blob" not in cols:
        conn.execute("ALTER TABLE research ADD COLUMN embedding_blob BLOB")
    if "duplicate_of" not in cols:
        conn.execute("ALTER TABLE research ADD COLUMN duplicate_of INTEGER")
    if "dup_hit_count" not in cols:
        conn.execute("ALTER TABLE research ADD COLUMN dup_hit_count INTEGER NOT NULL DEFAULT 0")
    conn.commit()


def store_embedding(conn: sqlite3.Connection, research_id: int, text: str) -> np.ndarray:
    """Compute + store the embedding for a research row. Returns the vector."""
    vec = compute_embedding(text)
    conn.execute(
        "UPDATE research SET embedding_blob = ? WHERE id = ?",
        (vec.tobytes(), research_id),
    )
    conn.commit()
    return vec


def _load_corpus(conn: sqlite3.Connection, exclude_id: Optional[int] = None) -> tuple:
    """Return (ids: np.ndarray, vectors: np.ndarray[N,384]) for all
    research rows that already have an embedding stored. Excludes
    research rows already flagged as duplicates (so duplicates of
    duplicates collapse to the original)."""
    q = """SELECT id, embedding_blob FROM research
           WHERE embedding_blob IS NOT NULL
             AND (duplicate_of IS NULL)"""
    params: tuple = ()
    if exclude_id is not None:
        q += " AND id != ?"
        params = (exclude_id,)
    rows = conn.execute(q, params).fetchall()
    if not rows:
        return np.array([], dtype=np.int64), np.zeros((0, EMBEDDING_DIM), dtype=np.float32)
    ids = np.array([r[0] for r in rows], dtype=np.int64)
    mat = np.stack([np.frombuffer(r[1], dtype=np.float32) for r in rows], axis=0)
    return ids, mat


def find_duplicate(
    conn: sqlite3.Connection,
    vec: np.ndarray,
    threshold: float = DEFAULT_THRESHOLD,
    exclude_id: Optional[int] = None,
) -> Optional[tuple[int, float]]:
    """Return (research_id, similarity) of the highest-similarity match
    above threshold, or None. Vectors are pre-normalized so cosine =
    dot product.
    """
    ids, mat = _load_corpus(conn, exclude_id=exclude_id)
    if ids.size == 0:
        return None
    sims = mat @ vec.astype(np.float32)
    best_idx = int(np.argmax(sims))
    best_sim = float(sims[best_idx])
    if best_sim >= threshold:
        return int(ids[best_idx]), best_sim
    return None


def is_duplicate_query(
    conn: sqlite3.Connection,
    exact_question: str,
    threshold: float = DEFAULT_THRESHOLD,
    exclude_id: Optional[int] = None,
) -> Optional[tuple[int, float]]:
    """Convenience: compute embedding of `exact_question` and look up
    a duplicate. Does NOT mutate the DB. Returns (research_id, sim) or None."""
    vec = compute_embedding(exact_question)
    return find_duplicate(conn, vec, threshold=threshold, exclude_id=exclude_id)


def mark_duplicate(
    conn: sqlite3.Connection, new_research_id: int, original_research_id: int,
) -> None:
    """Mark new_research_id as a duplicate and bump the original's hit count."""
    conn.execute(
        "UPDATE research SET duplicate_of = ?, status = 'duplicate', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        (original_research_id, new_research_id),
    )
    conn.execute(
        "UPDATE research SET dup_hit_count = dup_hit_count + 1 WHERE id = ?",
        (original_research_id,),
    )
    conn.commit()


def check_and_dedup_or_store(
    conn: sqlite3.Connection,
    new_research_id: int,
    exact_question: str,
    threshold: float = DEFAULT_THRESHOLD,
) -> Optional[tuple[int, float]]:
    """End-to-end helper for the cron classify hook.

    Computes the embedding for `exact_question`. If a duplicate exists
    above threshold, marks the new row as duplicate, increments the
    original's hit count, returns (original_id, similarity).

    Otherwise stores the embedding on the new row and returns None.
    """
    vec = compute_embedding(exact_question)
    match = find_duplicate(conn, vec, threshold=threshold, exclude_id=new_research_id)
    if match:
        original_id, sim = match
        mark_duplicate(conn, new_research_id, original_id)
        return original_id, sim
    # No duplicate — persist embedding so future queries can match against this one
    conn.execute(
        "UPDATE research SET embedding_blob = ? WHERE id = ?",
        (vec.tobytes(), new_research_id),
    )
    conn.commit()
    return None
