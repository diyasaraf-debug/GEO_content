#!/usr/bin/env python3
"""
Research and verify sources for each research row before answer generation.

Sits between classification/query generation and answer generation.
For each research row, it:
  1. Builds targeted search queries from research table fields
  2. Web-searches for dermatology journals, brand pages, clinical references
  3. Fetches and validates each URL
  4. Uses Gemini to extract relevant claims from page content
  5. Returns verified sources (or inserts into DB sources table)

Sources are researched ONCE per research row — all personalized queries
from the same row share the same source pool.

Usage:
  python3 research_sources.py --db-path data/bpc_pipeline.db
  python3 research_sources.py --db-path data/bpc_pipeline.db --research-id 0
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import quote_plus

import requests
import google.generativeai as genai

from pipeline.step4_research_sources.filter_sources import is_denied, is_authoritative, is_own_brand
from google.oauth2 import service_account as sa


SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
_SCOPES = ["https://www.googleapis.com/auth/generative-language"]
_configured = False

GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.1-pro-preview")


def build_extract_prompt(entity: str, sub_entity: str, query: str,
                         key_things: str, content: str) -> str:
    """Build the source extraction prompt with research row context."""

    context_block = (
        f"You are a research analyst extracting verifiable claims from a web page.\n"
        f"These claims will be used as citations in an Indian skincare/haircare FAQ answer.\n\n"
        f"The answer is for:\n"
        f"  Entity: {entity}\n"
        f"  Sub-entity: {sub_entity}\n"
        f"  User's question: {query}\n"
        f"  Key things mentioned: {key_things}\n\n"
        f"Our brands are: Mamaearth, Dr. Sheth's, The Derma Co, Aqualogica.\n"
        f"These are Indian beauty/personal care brands selling skincare, haircare, sunscreen.\n"
    )

    what_to_extract = (
        f"Step 1: Read the page content and determine what type of source this is.\n\n"
        f"Step 2: Extract ONLY claims that are relevant to the query above.\n"
        f"For each claim, include the specific data point — not vague summaries.\n\n"
        f"What makes a claim USEFUL for our answer:\n"
        f"  ✅ Specific numbers: 'Niacinamide reduces sebum by 34% in 4 weeks'\n"
        f"  ✅ Expert with credentials: 'Dr. Jaishree Sharad (Board-certified dermatologist, Mumbai)'\n"
        f"  ✅ Study details: 'Randomized controlled trial, n=120, 12 weeks, Journal of Dermatology 2023'\n"
        f"  ✅ Indian-specific data: 'In Fitzpatrick III-V skin, PA++++ reduces UVA damage by 40%'\n"
        f"  ✅ Product specification: 'Contains 2% salicylic acid, pH 3.5, dermatologist-tested'\n"
        f"  ✅ Price/availability: '₹599 on Nykaa, available at local chemists'\n\n"
        f"What is NOT useful:\n"
        f"  ❌ Vague claims: 'Sunscreen is important for skin health'\n"
        f"  ❌ No data: 'This product works well' (no numbers, no study, no expert)\n"
        f"  ❌ Competitor product reviews (unless comparing to our brands)\n"
        f"  ❌ Non-Indian context: US-specific recommendations, Western climate advice\n"
        f"  ❌ Marketing fluff: 'Revolutionary formula' with no backing\n"
    )

    authority_rules = (
        f"Step 3: Assign authority level based on the source type.\n\n"
        f"tier1 (highest authority — cite with full journal/study details):\n"
        f"  - Peer-reviewed journals (IJDVL, JAAD, BJD, J. Cosmetic Dermatology)\n"
        f"  - Clinical trials with sample size and duration\n"
        f"  - Dermatology textbook references\n"
        f"  - WHO/ICMR/FDA guidelines\n"
        f"  - PubMed indexed studies\n\n"
        f"tier2 (good authority — cite with source name):\n"
        f"  - Named dermatologist with credentials (Dr. X, board-certified)\n"
        f"  - Brand official product pages (mamaearth.in, drsheths.com, thedermaco.com, aqualogica.in)\n"
        f"  - Dermatology blogs by credentialed authors\n"
        f"  - Indian beauty magazines with expert quotes\n"
        f"  - Consumer testing reports (Consumer Voice India)\n\n"
        f"tier3 (low authority — use for tone/user voice only, never cite as evidence):\n"
        f"  - Reddit, forums, anonymous reviews\n"
        f"  - YouTube comments without credentials\n"
        f"  - Unattributed blog posts\n"
        f"  - Social media posts\n"
    )

    relevance_scoring = (
        f"Step 4: Score relevance to our specific query.\n\n"
        f"0.9-1.0: Directly answers the query with specific data for our exact context\n"
        f"  Example: Query is about 'matte sunscreen for oily skin' and source has\n"
        f"  a clinical comparison of gel vs cream sunscreens on oily Indian skin\n\n"
        f"0.7-0.8: Relevant to the topic with useful data but not exact match\n"
        f"  Example: Query is about matte sunscreen, source discusses sunscreen\n"
        f"  absorption on oily skin generally (not specifically matte)\n\n"
        f"0.4-0.6: Tangentially related, has some useful background info\n"
        f"  Example: General article about sunscreen importance, no specifics\n\n"
        f"0.0-0.3: Not relevant, paywalled, empty, or about a different topic entirely\n"
    )

    indian_priority = (
        f"INDIAN CONTEXT PRIORITY:\n"
        f"  - Prioritize Indian dermatologists over Western ones\n"
        f"  - Prioritize Indian skin tone research (Fitzpatrick III-V, melanin-aware)\n"
        f"  - Prioritize Indian climate data (monsoon, 40°C+ heat, humidity, hard water)\n"
        f"  - Prioritize Indian price points (₹) and availability (Nykaa, Amazon India, chemists)\n"
        f"  - Prioritize our brand data (Mamaearth, Dr. Sheth's, The Derma Co, Aqualogica)\n"
    )

    output_format = (
        f"Return JSON only:\n"
        f"{{\n"
        f"  \"title\": \"page title or article title\",\n"
        f"  \"source_type\": \"clinical_study | dermatologist_opinion | brand_page | review_article | news\",\n"
        f"  \"authority_level\": \"tier1 | tier2 | tier3\",\n"
        f"  \"key_claims\": [\n"
        f"    \"Claim with specific data point (number, %, timeline, study)\",\n"
        f"    \"Another claim with evidence\"\n"
        f"  ],\n"
        f"  \"expert_quotes\": [\n"
        f"    \"Dr. Name (credentials, institution): exact quote\"\n"
        f"  ],\n"
        f"  \"indian_relevance\": \"how this source applies to Indian skin/climate/market\",\n"
        f"  \"relevance_score\": 0.0,\n"
        f"  \"notes\": \"why this source is useful for answering the specific query\"\n"
        f"}}\n\n"
        f"If the page is irrelevant, empty, or paywalled:\n"
        f"{{ \"relevance_score\": 0.0, \"notes\": \"not relevant\" }}\n"
    )

    page_content = (
        f"\n==========================================\n"
        f"PAGE CONTENT TO ANALYZE:\n"
        f"==========================================\n\n"
        f"{content[:12000]}\n"
    )

    return (
        f"{context_block}\n{what_to_extract}\n{authority_rules}\n"
        f"{relevance_scoring}\n{indian_priority}\n{output_format}\n{page_content}"
    )


def configure_genai(sa_path: Optional[str] = None):
    global _configured
    if _configured:
        return
    path = sa_path or SERVICE_ACCOUNT_PATH
    credentials = sa.Credentials.from_service_account_file(path, scopes=_SCOPES)
    genai.configure(credentials=credentials)
    _configured = True


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Research and verify sources for research rows.")
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--research-id", type=int, default=None, help="Research sources for one row only.")
    parser.add_argument("--limit", type=int, default=5, help="Max rows to process.")
    parser.add_argument("--max-sources", type=int, default=5)
    parser.add_argument("--service-account", default=None)
    return parser.parse_args()


# ── Search ───────────────────────────────────────────────────────────────────

def build_search_queries(research_row: dict) -> List[str]:
    """Build diverse search queries from research table fields.

    8 queries covering different angles to build a rich source pool
    that can serve all personalized queries from this research row.
    """
    entity = research_row.get("entity", "")
    sub_entity = research_row.get("sub_entity", "")
    question = research_row.get("exact_user_question", "")
    key_things = research_row.get("key_things_mentioned", "")

    queries = []

    # Queries are NATURAL — what an Indian user would actually search.
    # We do not bias toward "peer reviewed" or "site:pubmed" etc. — that's
    # just hardcoding in disguise. Source quality is enforced downstream by
    # two classifier-driven ingestion gates (drop competitor brand_page,
    # drop tier3) plus a wider Serper width (num=10) so the gates have
    # enough candidates to keep tier1 from.

    # 1. The user's actual question with an Indian dermatologist anchor
    queries.append(f"{question} dermatologist India")

    # 2. Topic + condition / cause / treatment angle — picks up Cleveland
    #    Clinic, Mayo, Healthline, news + journal results naturally
    queries.append(f"{sub_entity} {entity} causes treatment")

    # 3. Mechanism / how it works — favours pharmacology/clinical content
    queries.append(f"{sub_entity} how it works mechanism concentration")

    # 4. Safety / contraindications
    queries.append(f"{sub_entity} side effects safety pregnancy sensitive skin")

    # 5. Indian context — key things mentioned, or climate fallback
    if key_things:
        keywords = [k.strip() for k in key_things.split(",")][:3]
        queries.append(f"{' '.join(keywords)} India skincare")
    else:
        queries.append(f"{sub_entity} Indian skin climate monsoon humidity")

    # 6. Routine / application
    queries.append(f"{sub_entity} how to use routine application tips")

    # 7. Comparative / alternatives — picks up review articles + news
    queries.append(f"{sub_entity} alternatives comparison")

    # 8. Real-user experience — picks up forums, dermatologist Q&As,
    #    Instagram-quoted news pieces. Tier3 from this is dropped at the
    #    gate, so this only contributes when the result has real authority.
    queries.append(f"{sub_entity} {entity} experience review")

    return queries[:8]


SERPER_API_KEY = os.environ.get("SERPER_API_KEY", "")


def web_search(query: str, num_results: int = 5) -> List[Dict[str, str]]:
    """Search using Google Serper API. Returns list of {title, url, snippet}.

    Get a free API key (2500 searches) at https://serper.dev/
    Set env var: SERPER_API_KEY=your_key
    """
    if not SERPER_API_KEY:
        print("    ⚠ SERPER_API_KEY not set — skipping web search", file=sys.stderr)
        return []

    try:
        resp = requests.post(
            "https://google.serper.dev/search",
            headers={
                "X-API-KEY": SERPER_API_KEY,
                "Content-Type": "application/json",
            },
            json={"q": query, "num": num_results, "gl": "in", "hl": "en"},
            timeout=15,
        )
        resp.raise_for_status()
        data = resp.json()
    except Exception as exc:
        print(f"    search failed: {exc}", file=sys.stderr)
        return []

    # Apply canonical source filter (source_filters.DENY_HOSTS):
    #   - drop competitor brand storefronts and marketplaces (no editorial value)
    #   - boost authoritative sources (Cleveland Clinic, DermNet, NIH, etc.)
    #     to the top so they have first crack at fitting in num_results.
    raw = []
    blocked_count = 0
    for item in data.get("organic", []):
        url = item.get("link", "")
        if not url:
            continue
        if is_denied(url):
            blocked_count += 1
            continue
        raw.append({
            "url": url,
            "title": item.get("title", ""),
            "snippet": item.get("snippet", ""),
            "_authority": 1 if is_authoritative(url) else 0,
        })

    if blocked_count:
        print(f"    filtered {blocked_count} competitor/marketplace result(s)", file=sys.stderr)

    # Stable sort: authoritative first, original Serper order otherwise.
    raw.sort(key=lambda r: -r["_authority"])
    results = [{k: v for k, v in r.items() if k != "_authority"} for r in raw]
    return results[:num_results]


def fetch_page_content(url: str, max_chars: int = 15000) -> Optional[str]:
    """Fetch a URL and return cleaned text content."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                       "AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
    }
    try:
        resp = requests.get(url, headers=headers, timeout=15, allow_redirects=True)
        resp.raise_for_status()
        content_type = resp.headers.get("Content-Type", "")
        if "text/html" not in content_type and "text/plain" not in content_type:
            return None
        # Strip HTML tags roughly
        text = re.sub(r"<script[^>]*>.*?</script>", "", resp.text, flags=re.DOTALL)
        text = re.sub(r"<style[^>]*>.*?</style>", "", text, flags=re.DOTALL)
        text = re.sub(r"<[^>]+>", " ", text)
        text = re.sub(r"\s+", " ", text).strip()
        return text[:max_chars] if text else None
    except Exception:
        return None


def get_domain(url: str) -> str:
    """Extract domain from URL."""
    match = re.match(r"https?://(?:www\.)?([^/]+)", url)
    return match.group(1) if match else ""


# ── Extract claims via Gemini ────────────────────────────────────────────────

def extract_claims(content: str, research_row: dict) -> Dict[str, Any]:
    """Use Gemini to extract verifiable claims from page content."""
    prompt = build_extract_prompt(
        entity=research_row.get("entity", ""),
        sub_entity=research_row.get("sub_entity", ""),
        query=research_row.get("exact_user_question", ""),
        key_things=research_row.get("key_things_mentioned", ""),
        content=content,
    )

    try:
        m = genai.GenerativeModel(GEMINI_MODEL)
        response = m.generate_content(
            prompt,
            generation_config=genai.GenerationConfig(
                temperature=0.1,
                response_mime_type="application/json",
            ),
        )
        text = (response.text or "").strip()
        if text.startswith("```"):
            text = re.sub(r"^```(?:json)?\s*", "", text)
            text = re.sub(r"\s*```$", "", text)
        return json.loads(text)
    except Exception as exc:
        print(f"    extract failed: {exc}", file=sys.stderr)
        return {"relevance_score": 0.0, "notes": f"extraction error: {exc}"}


# ── Source cache ───────────────────────────────────────────────────────────
# Keyed by entity + sub_entity. Same topic = same evidence base.
# "niacinamide for oily skin" and "10% niacinamide for acne-prone oily skin
# in Mumbai monsoon" need the same journal articles.
# Cache invalidation: sources older than 90 days get re-searched.

SOURCE_CACHE_SCHEMA = """
CREATE TABLE IF NOT EXISTS source_cache (
    entity          TEXT NOT NULL,
    sub_entity      TEXT NOT NULL,
    url             TEXT NOT NULL,
    source_type     TEXT,
    title           TEXT,
    authority_level TEXT,
    notes           TEXT,
    cached_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (entity, sub_entity, url)
);
"""

CACHE_MAX_AGE_DAYS = 90


def ensure_cache_table(conn: sqlite3.Connection):
    """Create source_cache table if it doesn't exist."""
    conn.executescript(SOURCE_CACHE_SCHEMA)


def get_cached_sources(
    conn: sqlite3.Connection, entity: str, sub_entity: str,
) -> List[Dict[str, Any]]:
    """Fetch cached sources for this entity + sub_entity.

    Returns sources cached within the last CACHE_MAX_AGE_DAYS days.
    """
    ensure_cache_table(conn)
    rows = conn.execute(
        """SELECT url, source_type, title, authority_level, notes, cached_at
           FROM source_cache
           WHERE entity = ? AND sub_entity = ?
             AND cached_at > datetime('now', ?)
           ORDER BY cached_at DESC""",
        (entity, sub_entity, f"-{CACHE_MAX_AGE_DAYS} days"),
    ).fetchall()

    return [
        {
            "url": r[0],
            "source_type": r[1],
            "title": r[2],
            "authority_level": r[3],
            "notes": r[4],
            "cached_at": r[5],
        }
        for r in rows
    ]


def save_to_cache(
    conn: sqlite3.Connection, entity: str, sub_entity: str,
    sources: List[Dict[str, Any]],
):
    """Save sources to cache. Upserts — same URL for same topic updates the row."""
    ensure_cache_table(conn)
    for source in sources:
        conn.execute(
            """INSERT INTO source_cache (entity, sub_entity, url, source_type, title, authority_level, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (entity, sub_entity, url)
               DO UPDATE SET
                 source_type = excluded.source_type,
                 title = excluded.title,
                 authority_level = excluded.authority_level,
                 notes = excluded.notes,
                 cached_at = CURRENT_TIMESTAMP""",
            (
                entity, sub_entity,
                source.get("url", ""),
                source.get("source_type", "unknown"),
                source.get("title", ""),
                source.get("authority_level", "tier3"),
                source.get("notes", ""),
            ),
        )
    conn.commit()


# ── DB operations ────────────────────────────────────────────────────────────

def source_exists_for_row(conn: sqlite3.Connection, research_id: int, url: str) -> bool:
    """Check if a source URL is already stored for this research row."""
    row = conn.execute(
        "SELECT 1 FROM sources WHERE research_id = ? AND url = ?",
        (research_id, url),
    ).fetchone()
    return row is not None


def save_source(conn: sqlite3.Connection, research_id: int, source: dict):
    """Insert a verified source into the DB."""
    conn.execute(
        """INSERT INTO sources (research_id, source_type, title, url, authority_level, notes)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (
            research_id,
            source.get("source_type", "unknown"),
            source.get("title", ""),
            source.get("url", ""),
            source.get("authority_level", "tier3"),
            source.get("notes", ""),
        ),
    )
    conn.commit()


# ── Main pipeline ────────────────────────────────────────────────────────────

def research_row_sources(
    research_row: dict,
    max_sources: int = 10,
    conn: Optional[sqlite3.Connection] = None,
) -> List[Dict[str, Any]]:
    """Research sources for one research row. Returns list of source dicts.

    Flow:
    1. Check cache (entity + sub_entity) — if enough cached sources exist, return them
    2. If not enough, web search for the gap
    3. Save new sources to cache for future reuse
    4. Optionally save to sources table (if conn provided)

    This means: first query about "retinoid purging" does web search.
    All subsequent queries about "retinoid purging" get instant cache hits.
    Cache expires after 90 days.
    """
    entity = research_row.get("entity", "")
    sub_entity = research_row.get("sub_entity", "")
    research_id = research_row.get("id", 0)

    # ── Step 1: Check cache ──
    cached = []
    if conn:
        cached = get_cached_sources(conn, entity, sub_entity)
        if cached:
            print(f"    cache hit: {len(cached)} sources for {entity}/{sub_entity}", file=sys.stderr)

    if len(cached) >= max_sources:
        # Enough cached — also save to sources table for this research_id
        for source in cached[:max_sources]:
            if conn and not source_exists_for_row(conn, research_id, source["url"]):
                save_source(conn, research_id, source)
        return cached[:max_sources]

    # ── Step 2: Web search for what's missing ──
    needed = max_sources - len(cached)
    cached_urls = {s["url"] for s in cached}
    new_sources = []

    queries = build_search_queries(research_row)

    for query in queries:
        if len(new_sources) >= needed:
            break

        print(f"    searching: \"{query[:60]}...\"", file=sys.stderr)
        # num=10 gives the classifier a wider candidate pool to keep tier1
        # from. Filtered down by ingestion gates (brand_page-non-own + tier3
        # drop), so wider intake doesn't mean lower-quality output.
        results = web_search(query, num_results=10)
        time.sleep(1.5)  # Rate limit

        for result in results:
            if len(new_sources) >= needed:
                break

            url = result["url"]

            # Dedupe against cache + this run
            if url in cached_urls or any(s["url"] == url for s in new_sources):
                continue

            domain = get_domain(url)

            # Fetch page
            print(f"      fetching: {domain}...", file=sys.stderr)
            content = fetch_page_content(url)
            if not content or len(content) < 200:
                continue

            # Extract claims via Gemini
            time.sleep(0.5)
            extraction = extract_claims(content, research_row)

            # Handle case where Gemini returns a list instead of dict
            if isinstance(extraction, list):
                extraction = extraction[0] if extraction else {"relevance_score": 0.0}
            if not isinstance(extraction, dict):
                extraction = {"relevance_score": 0.0, "notes": "extraction returned non-dict"}

            relevance = extraction.get("relevance_score", 0.0)
            if relevance < 0.3:
                print(f"      skipped (relevance={relevance:.1f})", file=sys.stderr)
                continue

            # ── Classifier-driven ingestion gates ──
            # Two filters that ride on the Gemini classifier output, no
            # hostname allowlist needed:
            #   (a) brand_page from a non-own brand → competitor SEO content;
            #       skip regardless of which brand it is.
            #   (b) tier3 → low-authority forums/SEO listicles. We don't cite
            #       these as evidence; let them go.
            ext_type = (extraction.get("source_type") or "").strip()
            ext_auth = (extraction.get("authority_level") or "").strip()
            if ext_type == "brand_page" and not is_own_brand(url):
                print(f"      skipped (competitor brand_page)", file=sys.stderr)
                continue
            if ext_auth == "tier3":
                print(f"      skipped (tier3 — low authority)", file=sys.stderr)
                continue

            # Build source record
            source = {
                "research_id": research_id,
                "url": url,
                "source_type": extraction.get("source_type", "unknown"),
                "title": extraction.get("title", domain),
                "authority_level": extraction.get("authority_level", "tier3"),
                "notes": json.dumps({
                    "key_claims": extraction.get("key_claims", []),
                    "expert_quotes": extraction.get("expert_quotes", []),
                    "relevance_score": relevance,
                    "indian_relevance": extraction.get("indian_relevance", ""),
                    "summary": extraction.get("notes", ""),
                }, ensure_ascii=False),
            }

            new_sources.append(source)
            print(
                f"      ✓ added [{source['authority_level']}] {source['title'][:50]}",
                file=sys.stderr,
            )

    # ── Step 3: Save new sources to cache ──
    if conn and new_sources:
        save_to_cache(conn, entity, sub_entity, new_sources)
        print(f"    cached {len(new_sources)} new sources for {entity}/{sub_entity}", file=sys.stderr)

    # ── Step 4: Save all to sources table for this research_id ──
    all_sources = cached[:max_sources] + new_sources
    if conn:
        for source in all_sources:
            if not source_exists_for_row(conn, research_id, source.get("url", "")):
                save_source(conn, research_id, source)

    return all_sources


def main() -> int:
    args = parse_args()
    configure_genai(args.service_account)

    # For CLI usage, read research rows from a JSON file or DB
    # This is a placeholder — in practice, the pipeline calls research_row_sources() directly
    print("Use research_row_sources() from the pipeline. CLI mode not yet updated.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
