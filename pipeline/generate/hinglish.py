#!/usr/bin/env python3
"""
Generate linked Hinglish answers from approved English answers.

Can be used as a library (generate_hinglish_answer) or via CLI.
"""

from __future__ import annotations

import json
import os
import sys
from typing import Any, Dict, Optional

import google.generativeai as genai
from google.oauth2 import service_account as sa

SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
_SCOPES = ["https://www.googleapis.com/auth/generative-language"]
_configured = False


def configure_genai(sa_path: Optional[str] = None):
    global _configured
    if _configured:
        return
    path = sa_path or SERVICE_ACCOUNT_PATH
    credentials = sa.Credentials.from_service_account_file(path, scopes=_SCOPES)
    genai.configure(credentials=credentials)
    _configured = True


HINGLISH_INSTRUCTIONS = """
You are creating a Hinglish version of an approved English FAQ answer.

==========================================
CORE RULES
==========================================

- Hinglish must be in Roman script only. No Devanagari.
- Keep the meaning and all guardrails of the English answer intact.
- Do not introduce new claims, citations, or products not in the original.
- Do not become more promotional than the original.
- Preserve ALL structure: markdown tables, numbered lists, comparison grids,
  sub-headings, bullet points. Do not flatten tables into prose.

==========================================
NATURAL HINGLISH — NOT FORMAL HINDI
==========================================

Hinglish = natural EN+HI mix like someone explaining on WhatsApp.
NOT formal Hindi translated to Roman script.

✅ Natural Hinglish:
  "Garmi mein sunscreen chipchipa kyun feel hota hai?"
  "Oily skin pe moisturiser lagana zaroori hai kya?"
  "2-step routine maintain easier hai ya 5-step?"
  "Niacinamide 4 weeks mein sebum 34% kam karta hai"

❌ Bad Hinglish (stiff/formal):
  "Sunscreen ko garm mausam mein comfortable kaise banate hain?"
  "Kya aap routine consistently follow kar sakte hain?"
  "Niacinamide chaalis pratisat tak tvacha ki tel niyantrit karta hai"

Common HI words to USE: kaise, kaunsa, kyun, kya, toh, hai, hota hai, zyada,
  asaan, lagana, wala, chipchipa, safed, theek, zaroorat, pehle, baad mein
Common EN words to KEEP as-is (never translate): routine, product, acne, oily,
  SPF, breakout, actives, sunscreen, moisturiser, budget, sensitive, damage,
  combination, barrier, serum, cleanser, dermatologist, clinical trial

==========================================
PRESERVE NUMBERS & SPECIFICS EXACTLY
==========================================

Never translate, round, or localize quantitative data:
  ✅ Keep exactly: "₹599", "10%", "SPF 50+ PA++++", "4–6 weeks", "34%",
     "2 fingers' length", "n=120", "pH 4.5–5.5"
  ❌ Do not change to: "lagbhag chhe sau rupaye", "das pratishat"

==========================================
PRESERVE AUTHORITY REFERENCES IN ENGLISH
==========================================

Keep these in English exactly as written — do not transliterate:
- Doctor names + credentials: "Dr. Jaishree Sharad (Mumbai dermatologist)"
- Journal references: "J. Cosmetic Dermatology 2023"
- Clinical terms: "peer-reviewed study", "clinical trial (n=120)"
- Brand+product names: "Aqualogica Radiance+ Dewy Sunscreen SPF 50+ PA++++"
- Schema/entity terms: "FAQPage", "schema.org"

==========================================
OUTPUT FORMAT
==========================================

Return JSON only:
{
  "title": "Hinglish FAQ title — natural, not formal",
  "answer": "full Hinglish answer preserving all tables/lists/structure",
  "citation_notes": "same sources as English, phrasing in Hinglish"
}
"""


# ── Primary API — called by the pipeline ───────────────────────────────────

def generate_hinglish_answer(
    english_answer: Dict[str, Any],
    brand: str,
    model: str = "gemini-2.5-flash",
) -> Dict[str, Any]:
    """Generate a Hinglish version of an English answer.

    Args:
        english_answer: {title, answer, seo_slug, related_articles, ...}
            as returned by generate_answer()
        brand: brand name for tone matching
        model: Gemini model name

    Returns:
        {title, answer, citation_notes}
    """
    configure_genai()
    payload = {
        "english_answer": {
            "title": english_answer.get("title", ""),
            "answer": english_answer.get("answer", ""),
            "brand": brand,
        }
    }

    m = genai.GenerativeModel(model, system_instruction=HINGLISH_INSTRUCTIONS)
    response = m.generate_content(
        json.dumps(payload, ensure_ascii=False, indent=2),
        generation_config=genai.GenerationConfig(
            temperature=0.4,
            response_mime_type="application/json",
        ),
    )
    text = (response.text or "").strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return json.loads(text)


def main() -> int:
    print("Use generate_hinglish_answer() from the pipeline.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
