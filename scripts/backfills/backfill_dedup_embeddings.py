#!/usr/bin/env python3
"""One-time backfill: compute all-MiniLM-L6-v2 embeddings for every
existing research row that doesn't have one stored. After this runs,
the dedup check has a corpus to compare new questions against.

Also identifies + flags duplicates among already-stored rows (so the
DB starts clean before the cron hook goes live).

Usage:
  python3 backfill_dedup_embeddings.py --dry-run
  python3 backfill_dedup_embeddings.py --apply
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
from pipeline.step3_generate_queries.dedup_queries import (
    compute_embedding, ensure_dedup_schema, find_duplicate,
    mark_duplicate, DEFAULT_THRESHOLD, EMBEDDING_DIM,
)
import numpy as np

DB_PATH = ROOT / "data" / "bpc_pipeline.db"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD)
    ap.add_argument("--db-path", default=str(DB_PATH))
    args = ap.parse_args()
    if args.dry_run and args.apply:
        print("ERROR: pick --dry-run OR --apply", file=sys.stderr)
        return 2
    apply = bool(args.apply)
    print(f"[{'APPLY' if apply else 'DRY-RUN'}] Backfilling embeddings + flagging duplicates")
    print(f"  threshold: {args.threshold}")
    print()

    conn = sqlite3.connect(args.db_path)
    ensure_dedup_schema(conn)

    # Pass 1: compute embeddings for any row missing one.
    rows = conn.execute(
        """SELECT id, exact_user_question
           FROM research
           WHERE embedding_blob IS NULL AND exact_user_question IS NOT NULL
           ORDER BY id"""
    ).fetchall()
    print(f"Pass 1 — computing embeddings: {len(rows)} rows")
    t0 = time.time()
    computed = 0
    for rid, q in rows:
        if not q or not q.strip():
            continue
        vec = compute_embedding(q)
        if apply:
            conn.execute("UPDATE research SET embedding_blob = ? WHERE id = ?",
                         (vec.tobytes(), rid))
        computed += 1
        if computed % 50 == 0:
            print(f"  {computed}/{len(rows)} embeddings computed "
                  f"({(time.time() - t0):.1f}s elapsed)", flush=True)
    if apply:
        conn.commit()
    print(f"  done: {computed} embeddings in {(time.time() - t0):.1f}s")
    print()

    # Pass 2: dedup-flag rows whose embedding is ≥ threshold to an
    # earlier row. Process in id order so the lower id is always the
    # canonical and later dups point back to it.
    rows2 = conn.execute(
        """SELECT id, exact_user_question, embedding_blob, duplicate_of
           FROM research
           WHERE embedding_blob IS NOT NULL
           ORDER BY id"""
    ).fetchall()
    print(f"Pass 2 — flagging duplicates among {len(rows2)} rows")
    flagged = 0
    skipped_already = 0
    samples = []
    seen_ids: list[int] = []
    seen_vecs: list[np.ndarray] = []
    for rid, q, blob, already_dup in rows2:
        vec = np.frombuffer(blob, dtype=np.float32)
        if already_dup:
            skipped_already += 1
            seen_ids.append(rid)
            seen_vecs.append(vec)
            continue
        if seen_ids:
            mat = np.stack(seen_vecs, axis=0)
            sims = mat @ vec
            best_idx = int(np.argmax(sims))
            best_sim = float(sims[best_idx])
            if best_sim >= args.threshold:
                original_id = seen_ids[best_idx]
                if apply:
                    mark_duplicate(conn, rid, original_id)
                flagged += 1
                if len(samples) < 6:
                    samples.append((rid, original_id, best_sim, q[:80]))
                # Don't add this row to seen_vecs — we want subsequent
                # matches to map to the original, not to this dup.
                continue
        seen_ids.append(rid)
        seen_vecs.append(vec)

    print(f"  flagged {flagged} duplicates "
          f"(plus {skipped_already} already flagged before this run)")
    if samples:
        print(f"  samples:")
        for new_id, orig_id, sim, txt in samples:
            print(f"    #{new_id} ↔ #{orig_id}  sim={sim:.3f}  {txt}")

    conn.close()
    if not apply:
        print()
        print("(dry-run — no DB writes. Re-run with --apply to commit.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
