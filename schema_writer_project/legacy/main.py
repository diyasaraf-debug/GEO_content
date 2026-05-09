#!/usr/bin/env python3
"""
Schema Generator for Honasa Sunscreen Brands
=============================================
Orchestrates 4 phases with checkpoints between each. UV filter classification
is an inline helper (see uv_analyzer.py), not a separate phase.

Usage:
    python main.py                    # Run all phases interactively
    python main.py --phase 1          # Run only Phase 1 (crawl)
    python main.py --phase 2          # Run Phase 2 (scrape) using saved crawl data
    python main.py --phase 3          # Run Phase 3 (research) using saved scrape data
    python main.py --phase 4          # Run Phase 4 (generate) using all saved data
    python main.py --brand thedermaco # Run only for one brand
    python main.py --auto             # Skip checkpoints, run all phases
"""

import argparse
import json
import os
import sys

from config import BRANDS

try:
    from crawler import crawl_brand
    _crawler_available = True
except ImportError:
    _crawler_available = False

try:
    from scraper import scrape_brand_products
    _scraper_available = True
except ImportError:
    _scraper_available = False

try:
    from update_data_dbs import run as update_data_dbs
    _update_dbs_available = True
except ImportError:
    _update_dbs_available = False

from uv_analyzer import analyze_product

from researcher import research_brand_products, _infer_category
from schema_builder import build_product_schema, build_collection_schema, build_summary
from reference_contract import load_contract
from schema_validator import validate_schema
from gemini_writer import (
    compose_fields_with_gemini,
    gemini_available,
    batch_available,
    submit_batch,
    poll_batch,
    retrieve_batch_results,
)


DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "output")
VALIDATION_DIR = os.path.join(os.path.dirname(__file__), "validation")
CRAWL_RESULTS_PATH = os.path.join(DATA_DIR, "crawl_results.json")
SCRAPE_RESULTS_PATH = os.path.join(DATA_DIR, "scrape_results.json")
RESEARCH_RESULTS_PATH = os.path.join(DATA_DIR, "research_results.json")
ARTIFACTS_DIR = os.path.join(DATA_DIR, "artifacts")


def ensure_dirs():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    os.makedirs(VALIDATION_DIR, exist_ok=True)
    os.makedirs(ARTIFACTS_DIR, exist_ok=True)


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    print(f"  Saved: {path}")


def load_json(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def checkpoint(message, auto=False):
    """Pause for user confirmation."""
    if auto:
        print(f"\n[AUTO] {message}")
        return True
    print(f"\n{'='*60}")
    print(f"CHECKPOINT: {message}")
    print(f"{'='*60}")
    resp = input("Continue? [Y/n/q] ").strip().lower()
    if resp in ("q", "quit", "exit"):
        print("Exiting.")
        sys.exit(0)
    return resp != "n"


# ─── Phase 1: CRAWL ─────────────────────────────────────────────────────────

def phase1_crawl(brands_to_run):
    """Crawl collection pages, return product URL groups per brand."""
    if not _crawler_available:
        print("ERROR: crawler.py not found. Phase 1 is unavailable.")
        print("Use the Node.js scraper instead: cd scraper-js && node crawl.js <brand>")
        sys.exit(1)
    print("\n" + "=" * 60)
    print("PHASE 1 — CRAWL")
    print("=" * 60)

    all_crawl = {}
    for slug in brands_to_run:
        groups = crawl_brand(slug)
        all_crawl[slug] = groups

    # Print summary
    print("\n" + "-" * 60)
    print("CRAWL RESULTS:")
    for slug, groups in all_crawl.items():
        brand = BRANDS[slug]
        print(f"\n{brand['name']} — {len(groups)} unique products:")
        for i, (canonical, urls) in enumerate(sorted(groups.items()), 1):
            variants = f" (+{len(urls)-1} variants)" if len(urls) > 1 else ""
            print(f"  {i}. {canonical}{variants}")
            for u in urls:
                print(f"     → {u}")

    # Save
    save_path = os.path.join(DATA_DIR, "crawl_results.json")
    # Convert sets to lists for JSON
    serializable = {}
    for slug, groups in all_crawl.items():
        serializable[slug] = {k: list(v) if isinstance(v, set) else v for k, v in groups.items()}
    save_json(save_path, serializable)

    return all_crawl


# ─── Phase 2: SCRAPE ────────────────────────────────────────────────────────

def phase2_scrape(crawl_data, brands_to_run):
    """Scrape all product pages."""
    if not _scraper_available:
        print("ERROR: scraper.py not found. Phase 2 is unavailable.")
        print("Use the Node.js scraper instead: cd scraper-js && node scrape.js <brand>")
        sys.exit(1)
    print("\n" + "=" * 60)
    print("PHASE 2 — SCRAPE")
    print("=" * 60)

    all_scraped = {}
    for slug in brands_to_run:
        if slug not in crawl_data:
            continue
        print(f"\nScraping {BRANDS[slug]['name']}...")
        scraped = scrape_brand_products(slug, crawl_data[slug])
        all_scraped[slug] = scraped

        # Print sample
        sample_keys = list(scraped.keys())[:2]
        for key in sample_keys:
            pd = scraped[key]["primary"]
            print(f"\n  Sample — {key}:")
            print(f"    Title: {pd['title']}")
            print(f"    Ingredients: {pd['ingredients_raw'][:120]}..." if pd.get("ingredients_raw") else "    Ingredients: NOT FOUND")
            print(f"    Clinical: {pd['clinical']}")
            print(f"    Variants: {len(pd['variants'])}")
            print(f"    Images: {len(pd['images'])}")
            print(f"    Features: {len(pd['features'])}")
            print(f"    Actives: {[a['name'] for a in pd['highlighted_actives']]}")

    # Save
    save_json(SCRAPE_RESULTS_PATH, all_scraped)

    # Phase 2.5 — sync data DBs from freshly scraped data
    if _update_dbs_available:
        print("\n" + "-" * 40)
        print("PHASE 2.5 — UPDATING DATA DBs")
        print("-" * 40)
        update_data_dbs(list(brands_to_run))
    else:
        print("\n[skip] update_data_dbs.py not found — data DBs not refreshed")

    return all_scraped


# UV filter classification is an inline deterministic lookup against
# data/ingredient_database.json["uv_filters"] — see uv_analyzer.analyze_product.
# No separate phase: it runs per-product during Phase 3 (research) and Phase 4 (generate).


def _analysis_map(scraped_data: dict, brands_to_run) -> dict:
    """Build {slug: {canonical: analysis_dict}} by running analyze_product inline."""
    out = {}
    for slug in brands_to_run:
        if slug not in scraped_data:
            continue
        out[slug] = {
            canonical: analyze_product(info["primary"])
            for canonical, info in scraped_data[slug].items()
        }
    return out


# ─── Phase 3: RESEARCH ──────────────────────────────────────────────────────

def phase3_research(scraped_data, brands_to_run):
    """Research FAQ questions for all products."""
    print("\n" + "=" * 60)
    print("PHASE 3 — RESEARCH")
    print("=" * 60)

    analysis_data = _analysis_map(scraped_data, brands_to_run)

    all_research = {}
    for slug in brands_to_run:
        if slug not in scraped_data:
            continue
        print(f"\nResearching {BRANDS[slug]['name']}...")
        brand_products = scraped_data[slug]
        brand_categories = {
            canonical: _infer_category(info["primary"].get("title", ""))
            for canonical, info in brand_products.items()
        }
        brand_research = research_brand_products(
            slug, brand_products, analysis_data.get(slug, {}), categories=brand_categories
        )
        all_research[slug] = brand_research

        # Print sample
        sample_keys = list(brand_research.keys())[:2]
        for key in sample_keys:
            r = brand_research[key]
            print(f"\n  Sample — {key}:")
            print(f"    Queries run: {len(r['queries_run'])}")
            print(f"    Questions found: {len(r['questions'])}")
            for q in r["questions"][:5]:
                print(f"      - {q}")

    # Save
    save_json(RESEARCH_RESULTS_PATH, all_research)

    return all_research


# ─── Phase 4: GENERATE ──────────────────────────────────────────────────────

def phase4_generate(scraped_data, research_data, brands_to_run, use_batch=False):
    """Generate JSON-LD schemas for all products."""
    print("\n" + "=" * 60)
    print("PHASE 4 — GENERATE")
    print("=" * 60)

    analysis_data = _analysis_map(scraped_data, brands_to_run)

    all_data_for_summary = {}
    validation_summary = {}
    contract = load_contract()

    # ── Collect all products across brands for batch submission ──
    all_product_tuples = []  # (slug, canonical, info, analysis, research)
    for slug in brands_to_run:
        if slug not in scraped_data:
            continue
        brand_scraped = scraped_data[slug]
        brand_analysis = analysis_data.get(slug, {})
        brand_research = research_data.get(slug, {})
        for canonical, info in sorted(brand_scraped.items()):
            pd = info["primary"]
            analysis = brand_analysis.get(canonical, {})
            research = brand_research.get(canonical, {})
            all_product_tuples.append((slug, canonical, info, analysis, research))

    # ── Get LLM fields: batch or synchronous ──
    llm_results = {}  # keyed by canonical
    if use_batch and batch_available():
        print("\nUsing Gemini Batch API (50% discount, async processing)...")
        batch_input = [
            (canonical, info["primary"], analysis, research, contract)
            for slug, canonical, info, analysis, research in all_product_tuples
        ]
        try:
            job_name, job_id = submit_batch(batch_input)
            result = poll_batch(job_name)
            if "SUCCEEDED" in result.get("state", ""):
                llm_results = retrieve_batch_results(job_id)
            else:
                print(f"  Batch job did not succeed: {result.get('state')}. Falling back to sync.")
        except Exception as e:
            print(f"  Batch submission failed: {e}. Falling back to synchronous mode.")
    elif use_batch and not batch_available():
        print("\nBatch API not available (check BATCH_GCS_BUCKET env var and google-cloud-storage package).")
        print("Falling back to synchronous Gemini calls.")

    # ── Build schemas ──
    for slug, canonical, info, analysis, research in all_product_tuples:
        brand = BRANDS[slug]
        brand_dir = os.path.join(OUTPUT_DIR, slug)
        os.makedirs(brand_dir, exist_ok=True)

        if slug not in all_data_for_summary:
            all_data_for_summary[slug] = {}
            validation_summary[slug] = {}
            print(f"\nGenerating {brand['name']} schemas...")

        pd = info["primary"]
        category = _infer_category(pd.get("title", ""))

        # Use batch result if available, otherwise fall back to sync
        llm_fields = llm_results.get(canonical, {})
        if not llm_fields and gemini_available() and not use_batch:
            try:
                llm_fields = compose_fields_with_gemini(pd, analysis, research, contract, category=category)
            except Exception as e:
                print(f"  Gemini enrichment failed for {canonical}: {e}")

        brand_scraped = scraped_data[slug]
        schema = build_product_schema(pd, analysis, research, slug, brand_scraped, llm_fields=llm_fields, category=category)
        validation_summary[slug][canonical] = validate_schema(schema, contract)
        out_path = os.path.join(brand_dir, f"{canonical}.json")
        save_json(out_path, schema)

        all_data_for_summary[slug][canonical] = {
            "primary": pd,
            "analysis": analysis,
        }

    # ── Collection schemas ──
    for slug in brands_to_run:
        if slug not in scraped_data:
            continue
        brand_scraped = scraped_data[slug]
        collection_schema = build_collection_schema(slug, brand_scraped)
        save_json(os.path.join(OUTPUT_DIR, slug, "_collection.json"), collection_schema)

    # Summary
    summary = build_summary(all_data_for_summary)
    save_json(os.path.join(OUTPUT_DIR, "summary.json"), summary)
    save_json(os.path.join(VALIDATION_DIR, "schema_validation.json"), validation_summary)

    print(f"\nGeneration complete. {summary['total_products']} product schemas written.")
    return summary


def ensure_research_data(scraped_data, brands_to_run, existing=None):
    """Load research from disk or derive it from scrape_results.json when missing."""
    if existing is not None:
        return existing
    if os.path.exists(RESEARCH_RESULTS_PATH):
        return load_json(RESEARCH_RESULTS_PATH)

    print("\nNo saved research results found. Deriving research from data/scrape_results.json...")
    return phase3_research(scraped_data, brands_to_run)


# ─── MAIN ────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="Honasa Sunscreen Schema Generator")
    parser.add_argument("--phase", type=int, choices=[1, 2, 3, 4],
                        help="Run a specific phase only (1=crawl, 2=scrape, 3=research, 4=generate)")
    parser.add_argument("--brand", type=str, choices=list(BRANDS.keys()),
                        help="Run for a single brand only")
    parser.add_argument("--auto", action="store_true",
                        help="Skip interactive checkpoints")
    parser.add_argument("--batch", action="store_true",
                        help="Use Gemini Batch API (50%% discount, async). Requires BATCH_GCS_BUCKET env var.")
    args = parser.parse_args()

    if args.batch:
        print("ERROR: --batch is not functional. The Gemini Batch API requires the Vertex AI SDK")
        print("(google.cloud.aiplatform), which is incompatible with the google.generativeai SDK")
        print("used here. Remove --batch to run in synchronous mode.")
        sys.exit(1)

    ensure_dirs()
    brands_to_run = [args.brand] if args.brand else list(BRANDS.keys())
    auto = args.auto

    # Determine which phase(s) to run
    if args.phase:
        phases = [args.phase]
    else:
        phases = [1, 2, 3, 4]

    crawl_data = None
    scraped_data = None
    research_data = None

    # Load any existing data needed
    for phase in phases:
        if phase == 1:
            crawl_data = phase1_crawl(brands_to_run)
            if not checkpoint("Crawl complete. Review URLs above. Proceed to scraping?", auto):
                break

        elif phase == 2:
            if crawl_data is None:
                if os.path.exists(CRAWL_RESULTS_PATH):
                    crawl_data = load_json(CRAWL_RESULTS_PATH)
                else:
                    print("No crawl data found. Run Phase 1 first.")
                    break
            scraped_data = phase2_scrape(crawl_data, brands_to_run)
            if not checkpoint("Scraping complete. Review samples above. Proceed to research?", auto):
                break

        elif phase == 3:
            if scraped_data is None:
                if os.path.exists(SCRAPE_RESULTS_PATH):
                    print(f"Using saved scrape data from {SCRAPE_RESULTS_PATH}")
                    scraped_data = load_json(SCRAPE_RESULTS_PATH)
                else:
                    print(f"No scrape data found at {SCRAPE_RESULTS_PATH}. Run Phase 2 first.")
                    break
            research_data = phase3_research(scraped_data, brands_to_run)
            if not checkpoint("Research complete. Review questions above. Proceed to generation?", auto):
                break

        elif phase == 4:
            if scraped_data is None:
                if os.path.exists(SCRAPE_RESULTS_PATH):
                    print(f"Using saved scrape data from {SCRAPE_RESULTS_PATH}")
                    scraped_data = load_json(SCRAPE_RESULTS_PATH)
                else:
                    print(f"No scrape data found at {SCRAPE_RESULTS_PATH}. Run Phase 2 first.")
                    break
            research_data = ensure_research_data(scraped_data, brands_to_run, existing=research_data)
            summary = phase4_generate(scraped_data, research_data, brands_to_run, use_batch=args.batch)
            print("\nDone!")
            print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
