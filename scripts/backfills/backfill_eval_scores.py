"""Backfill eval_score for EN answers stuck at NULL or in 'evaluating' status.

Iterates sequentially (one Gemini call at a time). Writes overall_score and
flips review_status to 'eval_failed' if below threshold, 'pending_review' if
at/above. Skips rows that already have a score.
"""
import sqlite3
import sys
import time

from pipeline.step6_evaluate_quality.evaluate_answer import eval_one_answer, configure_genai

ANSWER_EVAL_THRESHOLD = 8


def main():
    configure_genai()
    con = sqlite3.connect("data/bpc_pipeline.db")
    con.row_factory = sqlite3.Row

    rows = con.execute(
        """SELECT id, brand, length(answer_html) AS body_len
             FROM answers
            WHERE language='en'
              AND answer_html IS NOT NULL AND answer_html != ''
              AND (eval_score IS NULL OR review_status='evaluating')
         ORDER BY id"""
    ).fetchall()
    total = len(rows)
    print(f"Backfilling {total} answers")

    ok = err = below = passed = 0
    t0 = time.time()
    for i, r in enumerate(rows, 1):
        aid = r["id"]
        try:
            res = eval_one_answer(con, aid)
            score = res.get("overall_score", 0) or 0
            new_status = "pending_review" if score >= ANSWER_EVAL_THRESHOLD else "eval_failed"
            con.execute(
                "UPDATE answers SET eval_score=?, review_status=? WHERE id=?",
                (score, new_status, aid),
            )
            con.commit()
            ok += 1
            if score >= ANSWER_EVAL_THRESHOLD:
                passed += 1
            else:
                below += 1
            elapsed = time.time() - t0
            avg = elapsed / i
            eta = (total - i) * avg
            print(
                f"[{i}/{total}] id={aid:>5} {r['brand']:<14} score={score} → {new_status}  "
                f"(elapsed {elapsed:.0f}s, eta {eta:.0f}s)",
                flush=True,
            )
        except Exception as e:
            err += 1
            print(f"[{i}/{total}] id={aid:>5} ERROR: {e}", flush=True)

    print(
        f"\nDone in {time.time()-t0:.0f}s. ok={ok} (passed≥{ANSWER_EVAL_THRESHOLD}: {passed}, below: {below}), errors={err}"
    )
    con.close()
    return 0 if err == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
