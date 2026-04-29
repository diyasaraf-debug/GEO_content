"""Generic locale translator driven by `languages` table rows.

Existing per-language modules (`generate_hinglish_answers.py`,
`generate_hindi_answers.py`, `blog/generate_*_blog`) embed their
locale rules in the prompt. This module accepts the locale rules as
data — `lang_row['locale_hint']` — and produces a translation for any
language without a dedicated module.

Used by the cron answers + blog generation loops once a non-seed
language is enabled. Falls through to the existing legacy modules
for `hi` and `hinglish` because those have richer prompt scaffolding
that's been tuned over time.
"""

from __future__ import annotations

import json
import os
from typing import Any, Dict, Optional

import google.generativeai as genai
from google.oauth2 import service_account as sa


SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
_SCOPES = ["https://www.googleapis.com/auth/generative-language"]
_configured = False


def _configure(sa_path: Optional[str] = None) -> None:
    global _configured
    if _configured:
        return
    path = sa_path or SERVICE_ACCOUNT_PATH
    credentials = sa.Credentials.from_service_account_file(path, scopes=_SCOPES)
    genai.configure(credentials=credentials)
    _configured = True


_ANSWER_TEMPLATE = """You are translating an approved English FAQ answer into
{language_name} for an Indian skincare/haircare brand.

LOCALE RULES (follow exactly):
{locale_hint}

CORE RULES:
- Preserve meaning, structure, and ALL guardrails of the English original.
- Do NOT introduce new claims, citations, products, or links.
- Do NOT become more promotional than the original.
- Preserve ALL structure: tables, numbered lists, sub-headings, bullets.
- Keep these in English exactly: doctor names + credentials, journal refs,
  clinical terms (n=120, peer-reviewed), brand + product names, schema terms.
- Preserve ALL numbers, percentages, prices (₹599), units (SPF 50+),
  timelines (4–6 weeks) exactly. Never round or localize.

Return JSON only:
{{
  "title": "FAQ title in {language_name}",
  "answer": "full {language_name} answer preserving all tables/lists/structure"
}}
"""


_BLOG_TEMPLATE = """You are translating an approved English blog post into
{language_name} for an Indian skincare/haircare brand.

LOCALE RULES (follow exactly):
{locale_hint}

CORE RULES:
- Preserve meaning, structure, and ALL guardrails of the English original.
- Do NOT introduce new claims, citations, products, or links.
- Do NOT become more promotional than the original.
- Preserve ALL HTML structure: <h2>/<h3> hierarchy, <table>/<tr>/<td>,
  <ul>/<ol>/<li>, <strong>, <em>, <a href>. Translate visible text only.
- Keep these in English exactly: doctor names + credentials, journal refs,
  clinical terms, brand + product names, anchor text inside Buy buttons.
- Preserve ALL numbers, percentages, prices (₹599), units (SPF 50+),
  timelines (4–6 weeks) exactly. Never round or localize.

Return JSON only:
{{
  "blog_html": "<h2>...</h2>... full translated HTML preserving structure",
  "meta_title": "page title in {language_name} (≤60 chars)",
  "meta_description": "meta description in {language_name} (≤155 chars)",
  "faqs": [
    {{"question": "...", "answer": "..."}}
  ]
}}

Translate the FAQ blocks too — same JSON shape, same number of items.
"""


def _strip_fence(text: str) -> str:
    s = (text or "").strip()
    if s.startswith("```"):
        s = s.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return s


def translate_answer(
    english_answer: Dict[str, Any],
    lang_row: Dict[str, Any],
    brand: str = "",
    model: str = "gemini-2.5-flash",
) -> Dict[str, Any]:
    """Translate an English FAQ answer to the language described by lang_row.

    Args:
        english_answer: {title, answer, seo_slug, related_articles, ...}
        lang_row: row from the languages table — must include
            {code, name, locale_hint}
        brand: brand name for tone matching (passed through to the model)
        model: Gemini model id

    Returns:
        {title, answer} in the target language. Caller writes to the
        answers table with language=lang_row['code'].
    """
    _configure()
    system = _ANSWER_TEMPLATE.format(
        language_name=lang_row["name"],
        locale_hint=lang_row["locale_hint"],
    )
    payload = {
        "english_answer": {
            "title": english_answer.get("title", ""),
            "answer": english_answer.get("answer", ""),
            "brand": brand,
        }
    }
    m = genai.GenerativeModel(model, system_instruction=system)
    response = m.generate_content(
        json.dumps(payload, ensure_ascii=False, indent=2),
        generation_config=genai.GenerationConfig(
            temperature=0.4,
            response_mime_type="application/json",
        ),
    )
    return json.loads(_strip_fence(response.text or ""))


def translate_blog(
    blog_html: str,
    lang_row: Dict[str, Any],
    model: str = "gemini-2.5-flash",
) -> Dict[str, Any]:
    """Translate a full English blog HTML to the target language.

    Returns:
        {blog_html, meta_title, meta_description, faqs}
    """
    _configure()
    system = _BLOG_TEMPLATE.format(
        language_name=lang_row["name"],
        locale_hint=lang_row["locale_hint"],
    )
    m = genai.GenerativeModel(model, system_instruction=system)
    response = m.generate_content(
        blog_html,
        generation_config=genai.GenerationConfig(
            temperature=0.4,
            response_mime_type="application/json",
        ),
    )
    return json.loads(_strip_fence(response.text or ""))
