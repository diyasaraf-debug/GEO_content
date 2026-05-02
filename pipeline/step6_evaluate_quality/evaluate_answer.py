#!/usr/bin/env python3
"""
Quality evaluation layer for the FAQ content pipeline.

Two evaluators:
  1. eval_queries — checks query naturalness, modifier coverage, brand fit
  2. eval_answers — checks depth, source usage, reasoning, Indian context

Uses Gemini to evaluate (rule-based can't judge naturalness or depth).
Returns scores + specific issues for each item.

Usage:
  python3 eval_pipeline.py --phase queries --research-id 1
  python3 eval_pipeline.py --phase answers --research-id 1
  python3 eval_pipeline.py --phase both --limit 5
"""

import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

import google.generativeai as genai
from google.oauth2 import service_account as sa

SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
_SCOPES = ["https://www.googleapis.com/auth/generative-language"]
_configured = False
GEMINI_MODEL = "gemini-3.1-pro-preview"


def configure_genai(sa_path=None):
    global _configured
    if _configured:
        return
    path = sa_path or SERVICE_ACCOUNT_PATH
    credentials = sa.Credentials.from_service_account_file(path, scopes=_SCOPES)
    genai.configure(credentials=credentials)
    _configured = True


# ── Query Evaluation Prompt ────────────────────────────────────────────────

QUERY_EVAL_PROMPT = """You are evaluating generated FAQ queries for an Indian
skincare/haircare brand pipeline. You must be harsh and specific.

For each research row and its generated queries, evaluate:

1. NATURALNESS (Indian English en-IN):
   Queries must sound like a real Indian person typing into Google or
   asking a store clerk. NOT clinical, NOT American English, NOT vague.

   RULES:
   - British spelling: moisturiser, colour, favourite (never z spellings)
   - Indian words: cream, pimples, dark spots, fairness, oily face
   - Specific and non-ambiguous: name the exact product/ingredient/concern
   - No "Indian brown skin", "Fitzpatrick III-V", "sebum production"
   - No "this product", "these issues", "my skin tone" without specifics

   ✅ Natural: "Will retinol reduce my dark spots and fine lines or do I need separate serums?"
   ✅ Natural: "Which sunscreen won't leave white patches on my face?"
   ✅ Natural: "I started retinol 2 weeks ago and my skin is peeling badly, is this normal?"
   ❌ Clinical: "Can one active treat both hyperpigmentation and early wrinkles on Indian brown skin?"
   ❌ Vague: "Does this help with my skin concerns in humid weather?"
   ❌ American: "Which moisturizer works for acne-prone skin?"

2. MODIFIER DIVERSITY:
   All 6 modifier categories must be covered across the 8-12 personalized queries:
   Persona/Life Stage, Climate/Environment, Routine, Expectation,
   Skin Type/Hair Type/Medical, Product.

   Check: would the clerk recommend something DIFFERENT for each modifier combo?
   If two queries would get the same answer, one is redundant.

3. BRAND ASSIGNMENT:
   Mamaearth: beginner, simple, family-safe, toxin-free, budget, natural ingredients
   Dr. Sheth's: Indian-skin-aware, melanin, barrier, climate-nuanced, dermatology
   The Derma Co: actives, concentration, mechanism, efficacy, clinical protocols
   Aqualogica: texture, feel, hydration, climate comfort, lightweight

   CRITICAL: Brand follows the QUERY'S angle, not the user's identity.
   "Beginner asking about retinol concentration" → The Derma Co, NOT Mamaearth.

4. COMPARISON/FRESHNESS/FOLLOW-UP:
   - Comparisons must be grounded in the core concern (not random)
   - Freshness must reference actual current trends (not generic)
   - Follow-ups must be what someone would Google IMMEDIATELY after reading the answer

Return JSON:
{
  "overall_score": 1-10,
  "naturalness_score": 1-10,
  "modifier_coverage_score": 1-10,
  "brand_assignment_score": 1-10,
  "issues": [
    {"query_id": N, "issue": "specific problem", "severity": "high|medium|low", "fix": "what it should say"}
  ],
  "strengths": ["what's working well"],
  "modifier_categories_covered": ["list of covered categories"],
  "modifier_categories_missing": ["list of missing categories"]
}

Be specific in issues. Don't say "query feels clinical" — say which query, what's wrong,
and what the natural Indian English version should be.
"""


# ── Answer Evaluation Prompt ───────────────────────────────────────────────

ANSWER_EVAL_PROMPT = """You are evaluating a generated FAQ answer for an Indian
skincare/haircare brand. Be harsh and specific.

Evaluate:

1. DEPTH & REASONING:
   Every sentence must earn its place. Check:
   - Does each chunk (40-70 words) have a specific claim + proof?
   - Is there mechanism/reasoning (WHY something works, not just WHAT)?
   - Are numbers, percentages, timelines, concentrations present?
   - Would a dermatologist find this answer accurate and useful?

   ❌ Shallow: "Retinol helps with anti-aging and reduces wrinkles."
   ✅ Deep: "Retinol at 0.1% concentration binds to retinoic acid receptors,
      accelerating cell turnover from 28 days to 14-21 days. Visible texture
      improvement appears by week 8, but collagen remodeling for wrinkle
      reduction requires 12-24 weeks of consistent use."

2. SOURCE QUALITY:
   - Are sources real and credible? (not invented)
   - Are Indian dermatologists/experts cited by name?
   - Are data points specific (not "studies show", "experts say")?
   - Is the tier1/tier2 distinction respected?

3. INDIAN CONTEXT:
   - Climate references (monsoon, Delhi winter, humidity)?
   - Indian pricing/availability?
   - Indian skin behaviour (pigmentation prominence, melanin)?
   - Indian lifestyle (hard water, pollution, oiling habits)?

4. LANGUAGE (Indian English en-IN):
   - British spelling throughout?
   - No clinical jargon where simple words work?
   - No first-person brand voice?
   - Clear, specific, non-ambiguous?

5. ACTIONABILITY:
   - Does the ending give specific steps (quantities, timing)?
   - Not a lazy "consult a dermatologist" close?
   - Would the reader know exactly what to do tonight?

Return JSON:
{
  "overall_score": 1-10,
  "depth_score": 1-10,
  "source_quality_score": 1-10,
  "indian_context_score": 1-10,
  "language_score": 1-10,
  "actionability_score": 1-10,
  "issues": [
    {"location": "paragraph N or section name", "issue": "specific problem", "severity": "high|medium|low", "fix": "what it should say"}
  ],
  "strengths": ["what's working well"],
  "shallow_sentences": ["list of sentences that lack proof or reasoning"],
  "invented_claims": ["any claims that appear fabricated or unsourced"]
}
"""


# ── Robust JSON parse ──────────────────────────────────────────────────────
# Gemini-as-judge sometimes returns malformed JSON (truncated, embedded
# markdown, list-vs-object swap, trailing prose). The cron logs showed
# hundreds of "Expecting ',' delimiter" + "list indices must be integers
# not str" errors — each one previously aborted an eval. This helper:
#   1. Strips ```json fences
#   2. Tries direct parse
#   3. On failure, extracts the largest balanced {...} or [...] substring
#   4. Coerces single-element lists to their first object (common Gemini bug)
# Returns None on permanent failure; callers treat None as "eval unavailable".

def _safe_parse_eval_json(text: str) -> Any:
    if not text:
        return None
    s = text.strip()
    if s.startswith("```"):
        s = s.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        pass
    # Try to extract the largest balanced object or array.
    for opener, closer in (("{", "}"), ("[", "]")):
        start = s.find(opener)
        end = s.rfind(closer)
        if start >= 0 and end > start:
            candidate = s[start:end + 1]
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                continue
    return None


def _coerce_eval_object(parsed: Any) -> Optional[Dict[str, Any]]:
    """Gemini occasionally wraps the eval object in a single-element list.
    Unwrap it; reject empty / non-dict shapes."""
    if isinstance(parsed, list):
        if len(parsed) == 0:
            return None
        parsed = parsed[0]
    if not isinstance(parsed, dict):
        return None
    return parsed


# ── Evaluate Queries ───────────────────────────────────────────────────────

def eval_queries(conn: sqlite3.Connection, research_id: int) -> Dict[str, Any]:
    """Evaluate all queries for a research row."""
    conn.row_factory = sqlite3.Row
    research = dict(conn.execute("SELECT * FROM research WHERE id = ?", (research_id,)).fetchone())
    queries = [dict(q) for q in conn.execute(
        "SELECT * FROM queries WHERE research_id = ? ORDER BY id", (research_id,)
    ).fetchall()]

    for q in queries:
        q["modifiers_json"] = json.loads(q.get("modifiers_json", "[]"))

    payload = json.dumps({
        "research": research,
        "queries": queries,
    }, ensure_ascii=False, indent=2, default=str)

    m = genai.GenerativeModel(GEMINI_MODEL, system_instruction=QUERY_EVAL_PROMPT)
    response = m.generate_content(
        payload,
        generation_config=genai.GenerationConfig(
            temperature=0.1,
            response_mime_type="application/json",
        ),
    )
    parsed = _safe_parse_eval_json(response.text or "")
    result = _coerce_eval_object(parsed)
    if result is None:
        # Eval instrument failed — return a structured "unknown" result so
        # the caller can record the failure without crashing the pipeline.
        # Score 0 keeps content out of auto-publish; review_status decides next step.
        result = {
            "overall_score": 0,
            "eval_error": "malformed_eval_response",
            "raw_text": (response.text or "")[:200],
        }
    result["research_id"] = research_id
    result["research_question"] = research["exact_user_question"]
    result["query_count"] = len(queries)
    return result


# ── Evaluate Answers ───────────────────────────────────────────────────────

def _score_one(research: Dict[str, Any], answer: Dict[str, Any], retries: int = 2) -> Dict[str, Any]:
    """Run the eval prompt once for a single (research, answer) pair.
    Retries on transient errors (504, malformed JSON) up to `retries`
    times with linear backoff. Returns the result dict — always shaped
    with overall_score; sets eval_error on permanent failure."""
    payload = json.dumps({
        "research": research,
        "answer": {
            "title": answer["title"],
            "brand": answer["brand"],
            "seo_slug": answer["seo_slug"],
            "answer_html": answer["answer_html"],
            "verification": json.loads(answer.get("verification_json", "{}") or "{}"),
        },
    }, ensure_ascii=False, indent=2, default=str)

    last_err = None
    for attempt in range(retries + 1):
        try:
            m = genai.GenerativeModel(GEMINI_MODEL, system_instruction=ANSWER_EVAL_PROMPT)
            response = m.generate_content(
                payload,
                generation_config=genai.GenerationConfig(
                    temperature=0.1,
                    response_mime_type="application/json",
                ),
            )
            parsed = _safe_parse_eval_json(response.text or "")
            result = _coerce_eval_object(parsed)
            if result is None:
                last_err = "malformed_eval_response"
                continue
            return result
        except Exception as e:
            last_err = f"{type(e).__name__}: {str(e)[:200]}"
            # Gentle backoff between retries (1s, 2s)
            import time as _time
            _time.sleep(attempt + 1)
    return {
        "overall_score": 0,
        "eval_error": last_err or "unknown",
    }


def eval_one_answer(conn: sqlite3.Connection, answer_id: int) -> Dict[str, Any]:
    """Evaluate a SINGLE answer row by id. Returns the eval result dict
    (with overall_score, dimension scores, issues, etc.).

    Use this for targeted recovery / regeneration flows where only one
    answer's score matters — avoids the wasted 3-4× Gemini calls of the
    cluster-wide `eval_answers(research_id)` method.
    """
    conn.row_factory = sqlite3.Row
    answer = conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone()
    if not answer:
        return {"overall_score": 0, "eval_error": "answer_not_found"}
    answer = dict(answer)
    research = conn.execute("SELECT * FROM research WHERE id = ?", (answer["research_id"],)).fetchone()
    if not research:
        return {"overall_score": 0, "eval_error": "research_not_found"}
    research = dict(research)
    result = _score_one(research, answer)
    result["answer_id"] = answer_id
    result["answer_title"] = answer["title"]
    result["brand"] = answer["brand"]
    return result


def eval_answers(conn: sqlite3.Connection, research_id: int) -> List[Dict[str, Any]]:
    """Evaluate all answers for a research row (the cluster — EN +
    every translation). Use eval_one_answer when you only need a
    single row's score."""
    conn.row_factory = sqlite3.Row
    research = dict(conn.execute("SELECT * FROM research WHERE id = ?", (research_id,)).fetchone())
    answers = [dict(a) for a in conn.execute(
        "SELECT * FROM answers WHERE research_id = ? ORDER BY id", (research_id,)
    ).fetchall()]

    results = []
    for answer in answers:
        result = _score_one(research, answer)
        result["answer_id"] = answer["id"]
        result["answer_title"] = answer["title"]
        result["brand"] = answer["brand"]
        results.append(result)
    return results


# ── CLI ────────────────────────────────────────────────────────────────────

def parse_args():
    parser = argparse.ArgumentParser(description="Evaluate pipeline output quality.")
    parser.add_argument("--phase", required=True, choices=["queries", "answers", "both"])
    parser.add_argument("--research-id", type=int, default=None)
    parser.add_argument("--limit", type=int, default=5)
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--output", default=None, help="Save results to JSON file")
    return parser.parse_args()


def main():
    args = parse_args()
    configure_genai()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    if args.research_id:
        research_ids = [args.research_id]
    else:
        rows = conn.execute(
            "SELECT DISTINCT research_id FROM queries ORDER BY research_id LIMIT ?",
            (args.limit,),
        ).fetchall()
        research_ids = [r[0] for r in rows]

    all_results = {"query_evals": [], "answer_evals": []}

    for rid in research_ids:
        research = conn.execute("SELECT exact_user_question FROM research WHERE id = ?", (rid,)).fetchone()
        print(f"\n{'='*60}")
        print(f"Research #{rid}: {research[0][:60]}...")
        print(f"{'='*60}")

        if args.phase in ("queries", "both"):
            print(f"  Evaluating queries...", end=" ", flush=True)
            try:
                qeval = eval_queries(conn, rid)
                all_results["query_evals"].append(qeval)
                print(f"Score: {qeval['overall_score']}/10")
                print(f"    Naturalness: {qeval.get('naturalness_score', '?')}/10")
                print(f"    Modifiers:   {qeval.get('modifier_coverage_score', '?')}/10")
                print(f"    Brand:       {qeval.get('brand_assignment_score', '?')}/10")
                if qeval.get("issues"):
                    print(f"    Issues ({len(qeval['issues'])}):")
                    for issue in qeval["issues"][:5]:
                        print(f"      [{issue.get('severity', '?')}] {issue['issue'][:80]}")
                        if issue.get("fix"):
                            print(f"        Fix: {issue['fix'][:80]}")
                if qeval.get("modifier_categories_missing"):
                    print(f"    Missing categories: {qeval['modifier_categories_missing']}")
            except Exception as e:
                print(f"ERROR: {e}")

        if args.phase in ("answers", "both"):
            answer_count = conn.execute(
                "SELECT COUNT(*) FROM answers WHERE research_id = ?", (rid,)
            ).fetchone()[0]
            if answer_count == 0:
                print(f"  No answers to evaluate.")
                continue

            print(f"  Evaluating {answer_count} answers...", flush=True)
            try:
                aevals = eval_answers(conn, rid)
                all_results["answer_evals"].extend(aevals)
                for ae in aevals[:3]:  # Show first 3
                    print(f"    [{ae.get('brand', '?'):15}] Score: {ae['overall_score']}/10 "
                          f"depth={ae.get('depth_score', '?')} src={ae.get('source_quality_score', '?')} "
                          f"indian={ae.get('indian_context_score', '?')} action={ae.get('actionability_score', '?')}")
                    if ae.get("issues"):
                        for issue in ae["issues"][:2]:
                            print(f"      [{issue.get('severity', '?')}] {issue['issue'][:80]}")
                if len(aevals) > 3:
                    avg = sum(a["overall_score"] for a in aevals) / len(aevals)
                    print(f"    ... {len(aevals) - 3} more. Average score: {avg:.1f}/10")
            except Exception as e:
                print(f"  Answer eval ERROR: {e}")

    conn.close()

    # Summary
    if all_results["query_evals"]:
        avg_q = sum(q["overall_score"] for q in all_results["query_evals"]) / len(all_results["query_evals"])
        print(f"\n{'='*60}")
        print(f"QUERY EVAL AVERAGE: {avg_q:.1f}/10 across {len(all_results['query_evals'])} research rows")

    if all_results["answer_evals"]:
        avg_a = sum(a["overall_score"] for a in all_results["answer_evals"]) / len(all_results["answer_evals"])
        print(f"ANSWER EVAL AVERAGE: {avg_a:.1f}/10 across {len(all_results['answer_evals'])} answers")
    print(f"{'='*60}")

    # Save
    if args.output:
        with open(args.output, "w", encoding="utf-8") as f:
            json.dump(all_results, f, indent=2, ensure_ascii=False)
        print(f"Saved to {args.output}")


if __name__ == "__main__":
    main()
