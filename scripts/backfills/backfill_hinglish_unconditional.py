"""One-off: generate Hinglish for ALL approved EN answers missing it,
ignoring the eval_score gate. Used to backfill the 158 rows the user
flipped from eval_failed → approved.
"""
import json
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from pipeline.slot_sheet import configure_genai
from pipeline.step5_generate_answer.generate_hinglish_answer import generate_hinglish_answer


def main():
    configure_genai()
    con = sqlite3.connect(str(ROOT / "data" / "bpc_pipeline.db"))
    con.row_factory = sqlite3.Row

    rows = con.execute(
        """
        SELECT a.*, r.entity, r.sub_entity, r.key_things_mentioned
        FROM answers a
        JOIN research r ON r.id = a.research_id
        WHERE a.language = 'en' AND a.review_status = 'approved'
        AND a.answer_html IS NOT NULL AND a.answer_html != ''
        AND NOT EXISTS (
            SELECT 1 FROM answers h
            WHERE h.canonical_answer_id = a.id AND h.language = 'hinglish'
        )
        ORDER BY a.id
        """
    ).fetchall()
    total = len(rows)
    print(f"EN answers needing Hinglish (no eval gate): {total}")

    ok = err = 0
    for i, en in enumerate(rows, 1):
        en = dict(en)
        print(f"  [{i}/{total}] {en['title'][:60]}...", end=" ", flush=True)
        try:
            english_answer = {
                "title": en["title"],
                "answer": en["answer_html"],
                "seo_slug": en.get("seo_slug", ""),
                "related_articles": json.loads(en.get("related_articles_json", "[]") or "[]"),
            }
            hi = generate_hinglish_answer(english_answer, en.get("brand", ""), model="gemini-2.5-flash")
            con.execute(
                """INSERT INTO answers
                   (research_id, query_id, language, canonical_answer_id, title,
                    seo_slug, answer_html, brand, generated_by_model, author_name,
                    review_status, related_articles_json)
                   VALUES (?, ?, 'hinglish', ?, ?, ?, ?, ?, ?, 'Dr. Saugata Dutta', 'pending_review', ?)""",
                (
                    en["research_id"], en.get("query_id"), en["id"],
                    hi.get("title", ""),
                    en.get("seo_slug", ""),
                    hi.get("answer", ""),
                    en.get("brand", ""),
                    "gemini-2.5-flash",
                    json.dumps(english_answer.get("related_articles", []), ensure_ascii=False),
                ),
            )
            con.commit()
            ok += 1
            print("OK")
        except Exception as e:
            err += 1
            print(f"ERROR: {e}")
        time.sleep(0.3)

    print(f"\nDone. ok={ok}, errors={err}")
    return 0 if err == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
