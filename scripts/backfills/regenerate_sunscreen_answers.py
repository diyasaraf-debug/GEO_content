"""Regenerate sunscreen-related EN answers under the new modern-filter policy.

What changed (see seo_link_policy.apply_modern_filter_links + the SUNSCREEN
INGREDIENT GUIDANCE block in generate_english_answer.py prompt):
  - The generator now leads with Tinosorb S/M, Mexoryl SX/XL etc.
  - Older-gen filters (avobenzone, octocrylene, oxybenzone, octinoxate,
    homosalate, octisalate) get demoted to "older-generation" framing
  - First mention of any modern filter auto-links to the brand's flagship
    sunscreen URL via apply_modern_filter_links.

Selection: any EN answer where the body OR query mentions sunscreen / SPF /
UV filter, OR explicitly mentions an older-gen filter ingredient.

Per-row flow (mirrors scripts/ops/regenerate_eval_failed.py):
  1. Pull research + query + sources
  2. generate_answer() under the new prompt
  3. post_process_answer() — applies modern-filter hyperlink + referral policy
  4. UPDATE answer in place (preserves answer_id; schema FK intact)
  5. Re-eval; if pass, regen schema + fill missing translations
  6. Clear published_url so the publish job picks the row up for re-push

Usage:
  /usr/bin/python3 scripts/backfills/regenerate_sunscreen_answers.py --dry-run
  /usr/bin/python3 scripts/backfills/regenerate_sunscreen_answers.py --limit 5
  /usr/bin/python3 scripts/backfills/regenerate_sunscreen_answers.py --all
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
load_dotenv(ROOT / ".env")

from pipeline.slot_sheet import configure_genai
from pipeline.step4_research_sources.research_sources import research_row_sources
from pipeline.step5_generate_answer.generate_english_answer import generate_answer, post_process_answer
from pipeline.step5_generate_answer.generate_faq_schema import generate_schema
from pipeline.step6_evaluate_quality.evaluate_answer import eval_one_answer
from pipeline.cron import _generate_missing_translations, MODEL

DB_PATH = ROOT / "data" / "bpc_pipeline.db"
EVAL_THRESHOLD = 8
MIN_SOURCES = 6

# SQL pattern matched against query.en + answer_html. Catches both the
# topic ("sunscreen", "SPF") and the legacy ingredients we want to phase out.
MATCH_TERMS = [
    "sunscreen", "SPF", "UV filter", "UV protection", "broad spectrum",
    "avobenzone", "octocrylene", "oxybenzone", "octinoxate",
    "homosalate", "octisalate",
]


def find_target_answer_ids(conn: sqlite3.Connection, explicit_old: bool = False) -> list[int]:
    """EN answers (any review_status, including published) whose body or
    associated query mentions sunscreen-related terms.

    --explicit-old: narrow to bodies that name a specific older-gen filter
    (avobenzone, octocrylene, oxybenzone, octinoxate, homosalate, octisalate)
    AND don't already mention a modern filter. This is the highest-impact
    subset for the modern-filter rework."""
    if explicit_old:
        old_terms = ["avobenzone", "octocrylene", "oxybenzone",
                     "octinoxate", "homosalate", "octisalate"]
        where = " OR ".join(["LOWER(a.answer_html) LIKE ?"] * len(old_terms))
        params = [f"%{t}%" for t in old_terms]
        sql = f"""
            SELECT a.id FROM answers a
             WHERE a.language = 'en'
               AND a.answer_html IS NOT NULL AND a.answer_html != ''
               AND ({where})
               AND LOWER(a.answer_html) NOT LIKE '%tinosorb%'
               AND LOWER(a.answer_html) NOT LIKE '%mexoryl%'
             ORDER BY a.id
        """
        return [r[0] for r in conn.execute(sql, params).fetchall()]

    where = " OR ".join(
        ["LOWER(a.answer_html) LIKE ?"] * len(MATCH_TERMS)
        + ["LOWER(q.en) LIKE ?"] * len(MATCH_TERMS)
    )
    params = [f"%{t.lower()}%" for t in MATCH_TERMS] * 2
    sql = f"""
        SELECT DISTINCT a.id FROM answers a
          LEFT JOIN queries q ON q.id = a.query_id
         WHERE a.language = 'en'
           AND a.answer_html IS NOT NULL AND a.answer_html != ''
           AND ({where})
         ORDER BY a.id
    """
    return [r[0] for r in conn.execute(sql, params).fetchall()]


def _load_row(conn: sqlite3.Connection, answer_id: int):
    conn.row_factory = sqlite3.Row
    answer = conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone()
    if not answer:
        return None, None, None, None
    research = conn.execute(
        "SELECT * FROM research WHERE id = ?", (answer["research_id"],)
    ).fetchone()
    query = None
    if answer["query_id"]:
        query = conn.execute(
            "SELECT * FROM queries WHERE id = ?", (answer["query_id"],)
        ).fetchone()
    if not query:
        query = {
            "id": None,
            "research_id": answer["research_id"],
            "en": research["exact_user_question"] if research else answer["title"],
            "hinglish": "",
            "brand": answer["brand"] or "",
            "modifiers_json": "[]",
        }
    sources = [dict(r) for r in conn.execute(
        "SELECT * FROM sources WHERE research_id = ?", (answer["research_id"],)
    ).fetchall()]
    return dict(answer), dict(research) if research else {}, dict(query) if hasattr(query, "keys") else query, sources


def _ensure_sources(conn, research_row, sources):
    if len(sources) >= MIN_SOURCES:
        return sources
    print(f"      sources thin ({len(sources)}); fetching fresh…", flush=True)
    fresh = research_row_sources(research_row, max_sources=10, conn=conn)
    return fresh or sources


def regenerate_one(conn: sqlite3.Connection, answer_id: int) -> dict:
    answer, research, query, sources = _load_row(conn, answer_id)
    if not answer:
        return {"answer_id": answer_id, "status": "missing"}
    if (answer.get("language") or "").lower() != "en":
        return {"answer_id": answer_id, "status": "skipped_not_en"}

    title_preview = (answer.get("title") or "")[:60]
    print(f"  regen #{answer_id} [{answer.get('brand', '')}] {title_preview}", flush=True)

    sources = _ensure_sources(conn, research, sources)
    if len(sources) < 3:
        return {"answer_id": answer_id, "status": "skipped_no_sources",
                "source_count": len(sources)}

    try:
        result = generate_answer(query, research, sources, model=MODEL)
    except Exception as e:
        return {"answer_id": answer_id, "status": "generate_error", "error": str(e)[:200]}

    try:
        result = post_process_answer(result, answer.get("brand", ""),
                                     research_id=research.get("id"))
    except Exception as e:
        return {"answer_id": answer_id, "status": "post_process_error", "error": str(e)[:200]}

    new_html = result.get("answer", "")
    new_title = result.get("title", answer.get("title", ""))
    new_slug = result.get("seo_slug", answer.get("seo_slug", ""))
    new_related = result.get("related_articles", [])
    if not new_html or len(new_html) < 200:
        return {"answer_id": answer_id, "status": "thin_output", "char_count": len(new_html)}

    # In-place update + clear published_url so publish picks it up for re-push.
    # Hinglish twin's published_url is also cleared because content changed.
    # NOTE: keep the original title — it's the user's query text and the
    # uniq_active_answer_per_query_brand_lang_title partial index will reject
    # a title that collides with a sibling answer under the same query_id.
    conn.execute(
        """UPDATE answers SET
              seo_slug = ?, answer_html = ?,
              related_articles_json = ?, generated_by_model = ?,
              review_status = 'evaluating',
              published_url = NULL, shopify_article_id = NULL,
              updated_at = CURRENT_TIMESTAMP
           WHERE id = ?""",
        (new_slug, new_html,
         json.dumps(new_related, ensure_ascii=False), MODEL, answer_id),
    )
    # Clear Hinglish twin's published_url too — translation will be regenerated below
    conn.execute(
        """UPDATE answers SET
              published_url = NULL, shopify_article_id = NULL,
              updated_at = CURRENT_TIMESTAMP
           WHERE canonical_answer_id = ? AND language IN ('hinglish','hindi')""",
        (answer_id,),
    )
    conn.commit()

    # Re-eval
    try:
        ev = eval_one_answer(conn, answer_id)
        score = ev.get("overall_score", 0)
        if ev.get("eval_error"):
            return {"answer_id": answer_id, "status": "eval_error",
                    "error": ev.get("eval_error", "")[:200]}
    except Exception as e:
        return {"answer_id": answer_id, "status": "eval_error", "error": str(e)[:200]}

    conn.execute("UPDATE answers SET eval_score = ? WHERE id = ?", (score, answer_id))

    if score < EVAL_THRESHOLD:
        conn.execute(
            "UPDATE answers SET review_status = 'eval_failed' WHERE id = ?", (answer_id,)
        )
        conn.commit()
        return {"answer_id": answer_id, "status": "still_failing", "new_score": score}

    # Pass — promote to approved (this is a regen of already-approved content)
    conn.execute(
        "UPDATE answers SET review_status = 'approved' WHERE id = ?", (answer_id,)
    )
    conn.commit()

    # Schema (regen against new HTML)
    try:
        entity_tags = [research.get("entity", ""), research.get("sub_entity", "")]
        for thing in (research.get("key_things_mentioned", "") or "").split(","):
            thing = thing.strip()
            if thing:
                entity_tags.append(thing)
        en_jsonld = generate_schema(
            question=new_title, answer_text=new_html, language="en",
            entity_tags=entity_tags,
        )
        conn.execute(
            "DELETE FROM schema_documents WHERE answer_id = ? AND language = 'en'",
            (answer_id,),
        )
        conn.execute(
            "INSERT INTO schema_documents (answer_id, schema_type, language, jsonld) VALUES (?, 'FAQPage', 'en', ?)",
            (answer_id, en_jsonld),
        )
        conn.commit()
    except Exception as e:
        print(f"      [schema] {e}", flush=True)

    # Translations — regenerate Hinglish/Hindi against new EN body
    try:
        # Force regen by deleting existing translations first
        conn.execute(
            "DELETE FROM answers WHERE canonical_answer_id = ? AND language IN ('hinglish','hindi')",
            (answer_id,),
        )
        conn.commit()
        _generate_missing_translations(conn, answer_id, MODEL)
    except Exception as e:
        print(f"      [translations] {e}", flush=True)

    return {"answer_id": answer_id, "status": "ok", "new_score": score}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--answer-id", type=int)
    ap.add_argument("--explicit-old", action="store_true",
                    help="narrow to answers naming an older-gen filter and not yet a modern one")
    args = ap.parse_args()

    configure_genai()
    conn = sqlite3.connect(str(DB_PATH))

    if args.answer_id:
        ids = [args.answer_id]
    else:
        ids = find_target_answer_ids(conn, explicit_old=args.explicit_old)
        if not args.all:
            ids = ids[: args.limit]
    print(f"Target answers: {len(ids)}")

    if args.dry_run:
        for aid in ids[:30]:
            r = conn.execute(
                "SELECT brand, title FROM answers WHERE id = ?", (aid,)
            ).fetchone()
            print(f"  #{aid} [{r[0]}] {(r[1] or '')[:80]}")
        if len(ids) > 30:
            print(f"  … and {len(ids)-30} more")
        return 0

    ok = fail = 0
    t0 = time.time()
    for i, aid in enumerate(ids, 1):
        res = regenerate_one(conn, aid)
        status = res.get("status", "?")
        if status == "ok":
            ok += 1
        else:
            fail += 1
        elapsed = time.time() - t0
        eta = elapsed / i * (len(ids) - i)
        print(f"  [{i}/{len(ids)}] #{aid} → {status} (ok={ok} fail={fail}, eta {eta/60:.0f}m)", flush=True)

    print(f"\nDone in {(time.time()-t0)/60:.1f}m. ok={ok}, fail={fail}")
    conn.close()
    return 0 if fail == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
