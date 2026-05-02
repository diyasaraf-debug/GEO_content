"""Direct-loop publisher that bypasses pipeline.cron's job_publish wrapper.

The cron wrapper kept stalling at startup (16+ min before reaching `JOB:
PUBLISH`). Likely cause: it imports the entire pipeline.cron module which
loads slot_sheet → google.generativeai → heavy auth chain, and something
in that import hangs intermittently.

This script imports ONLY publish_one_answer + its deps. Loops over
approved+unpublished rows. 10s gap between articles. Full progress log to
stdout (no subprocess capture).
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

from pipeline.step7_publish.publish_to_shopify import (
    fetch_approved_answers, publish_one_answer,
)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=1000)
    ap.add_argument("--gap-seconds", type=int, default=10)
    args = ap.parse_args()

    conn = sqlite3.connect(str(ROOT / "data" / "bpc_pipeline.db"), timeout=30)
    rows = fetch_approved_answers(conn, None, args.limit)
    if not rows:
        print("Nothing approved+unpublished. Done.")
        return 0
    print(f"Draining {len(rows)} approved answers (gap={args.gap_seconds}s)", flush=True)

    ok = err = 0
    t0 = time.time()
    for i, r in enumerate(rows, 1):
        aid = r["id"]
        brand = r["brand"] or ""
        try:
            res = publish_one_answer(conn, aid)
            ok += 1
            elapsed = time.time() - t0
            eta = (elapsed / i) * (len(rows) - i) / 60
            print(
                f"  [{i}/{len(rows)}] [{brand}] #{aid} → {res.get('url','')} "
                f"(ok={ok} err={err}, eta {eta:.0f}m)",
                flush=True,
            )
        except Exception as e:
            err += 1
            print(f"  [{i}/{len(rows)}] [{brand}] #{aid} FAILED: {str(e)[:140]}", flush=True)
        if i < len(rows):
            time.sleep(args.gap_seconds)

    print(f"\nDone. ok={ok}, err={err}, total={len(rows)}", flush=True)
    conn.close()
    return 0 if err == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
