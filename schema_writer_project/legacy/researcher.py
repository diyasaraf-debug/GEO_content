"""Phase 4: Research FAQ questions via web search."""

import os
import re
import time
import requests


HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
}

SERPER_API_KEY = os.environ.get("SERPER_API_KEY", "")

# SearXNG instances as fallback
SEARXNG_INSTANCES = [
    "https://search.sapti.me",
    "https://searx.be",
    "https://search.bus-hit.me",
]


def search_serper(query, max_results=10):
    """Search using Google Serper API (fast, reliable)."""
    if not SERPER_API_KEY:
        return []
    try:
        resp = requests.post(
            "https://google.serper.dev/search",
            json={"q": query, "num": max_results},
            headers={"X-API-KEY": SERPER_API_KEY, "Content-Type": "application/json"},
            timeout=10,
        )
        if resp.status_code == 200:
            data = resp.json()
            results = []
            for r in data.get("organic", [])[:max_results]:
                results.append({
                    "title": r.get("title", ""),
                    "snippet": r.get("snippet", ""),
                    "link": r.get("link", ""),
                })
            return results
    except Exception:
        pass
    return []


def search_searxng(query, max_results=10):
    """Try SearXNG instances (fallback)."""
    for instance in SEARXNG_INSTANCES:
        try:
            resp = requests.get(
                f"{instance}/search",
                params={"q": query, "format": "json", "language": "en"},
                headers=HEADERS,
                timeout=10,
            )
            if resp.status_code == 200:
                data = resp.json()
                results = []
                for r in data.get("results", [])[:max_results]:
                    results.append({
                        "title": r.get("title", ""),
                        "snippet": r.get("content", ""),
                        "link": r.get("url", ""),
                    })
                return results
        except Exception:
            continue
    return []


def search(query, max_results=10):
    """Search using Serper first, SearXNG as fallback."""
    results = search_serper(query, max_results)
    if results:
        return results
    return search_searxng(query, max_results)


def extract_questions(search_results):
    """Extract question-like text from search results."""
    questions = set()

    for r in search_results:
        text = f"{r['title']} {r['snippet']}"

        # Find sentences ending with ?
        for match in re.finditer(r'[A-Z][^.!?]*\?', text):
            q = match.group(0).strip()
            if 10 < len(q) < 200:
                questions.add(q)

        # Find "How to...", "What is...", "Is ... safe" patterns even without ?
        for pattern in [
            r'(?:How|What|Which|Why|When|Does|Is|Can|Should|Are)\s+[^.!?]{10,80}',
        ]:
            for match in re.finditer(pattern, text):
                q = match.group(0).strip()
                if not q.endswith("?"):
                    q += "?"
                if 10 < len(q) < 200:
                    questions.add(q)

    return list(questions)


def research_product(product_data, analysis_data, category="sunscreen"):
    """Run all search queries for a product, return deduplicated questions.

    Args:
        product_data: scraped product dict
        analysis_data: analyzer output dict
        category: product category slug (default "sunscreen" preserves existing behaviour)
    """
    brand_name = product_data.get("brand_name", "")
    title = product_data.get("title", "")
    features = product_data.get("features", [])
    filters_found = analysis_data.get("filters_found", [])
    has_newage = analysis_data.get("has_newage", False)
    clinical = product_data.get("clinical", {})
    has_invivo = bool(clinical.get("invivo_spf") or clinical.get("ctri"))
    actives = product_data.get("highlighted_actives", [])

    all_questions = set()
    queries_run = []

    # Non-sunscreen categories use the generic path — sunscreen logic below is unchanged
    if category != "sunscreen":
        for query in _build_category_queries(category, brand_name, title, actives, features):
            queries_run.append(query)
            results = search(query)
            all_questions.update(extract_questions(results))
            time.sleep(1)
        all_questions.update(_get_category_standard_questions(category, brand_name, title, actives))
        questions = _deduplicate_questions(list(all_questions))
        return {"questions": questions[:35], "queries_run": queries_run, "total_raw": len(all_questions)}

    # 1. Each verified new-age filter
    for f in filters_found:
        if f["generation"] == "new-age":
            query = f'"{f["trade_name"]}" sunscreen skin'
            queries_run.append(query)
            results = search(query)
            all_questions.update(extract_questions(results))
            time.sleep(1)

    # 2. Brand FAQ
    query = f'"{brand_name}" sunscreen FAQ'
    queries_run.append(query)
    results = search(query)
    all_questions.update(extract_questions(results))
    time.sleep(1)

    # 3. Concern from title/features
    concerns = _extract_concerns(title, features)
    for concern in concerns[:3]:
        query = f'best sunscreen for {concern} India'
        queries_run.append(query)
        results = search(query)
        all_questions.update(extract_questions(results))
        time.sleep(1)

    # 4. If new-age filters present
    if has_newage:
        query = "photostable sunscreen new generation filters"
        queries_run.append(query)
        results = search(query)
        all_questions.update(extract_questions(results))
        time.sleep(1)

    # 5. If In-Vivo data present
    if has_invivo:
        query = "in-vivo tested sunscreen ISO 24444"
        queries_run.append(query)
        results = search(query)
        all_questions.update(extract_questions(results))
        time.sleep(1)

    # Additional general sunscreen questions
    general_queries = [
        "how often reapply sunscreen SPF 50",
        "best sunscreen for Indian skin type",
    ]
    for query in general_queries:
        queries_run.append(query)
        results = search(query)
        all_questions.update(extract_questions(results))
        time.sleep(1)

    # Brand-specific safety & efficacy
    safety_queries = [
        f'"Is {brand_name} sunscreen safe"',
        f'"{brand_name} sunscreen side effects"',
        f'"{brand_name} sunscreen review dermatologist"',
        f'"{brand_name} sunscreen vs"',
    ]
    for query in safety_queries:
        queries_run.append(query)
        results = search(query)
        all_questions.update(extract_questions(results))
        time.sleep(1)

    # Theme-specific discovery queries to supplement standard FAQ questions
    themed_queries = [
        "best sunscreen India 2026",
        "top sunscreen India dermatologist recommended",
        "sunscreen for Mumbai humidity summer",
        "sunscreen for Delhi hot dry weather",
        "Tinosorb M vs avobenzone sunscreen",
        "Mexoryl SX vs zinc oxide",
        "Korean sunscreen vs Indian sunscreen",
        "what sunscreen do Koreans use for pigmentation",
    ]
    for query in themed_queries:
        queries_run.append(query)
        results = search(query)
        all_questions.update(extract_questions(results))
        time.sleep(1)

    concern_theme_queries = {
        "dark spots": [
            "sunscreen for pigmentation Indian skin",
            "sunscreen for melasma dark spots",
        ],
        "acne": [
            "sunscreen for acne prone skin India",
        ],
        "oily and acne-prone skin": [
            "sunscreen for acne prone skin India",
        ],
        "aging": [
            "sunscreen prevent wrinkles anti aging",
        ],
    }
    for concern in concerns:
        for query in concern_theme_queries.get(concern, []):
            queries_run.append(query)
            results = search(query)
            all_questions.update(extract_questions(results))
            time.sleep(1)

    # Add standard FAQ questions (from reference schema patterns — same across brands)
    standard_qs = _get_standard_questions(brand_name, title, filters_found, actives, has_invivo, clinical)
    all_questions.update(standard_qs)

    # Deduplicate — ensure at least 15
    questions = _deduplicate_questions(list(all_questions))
    questions = questions[:35]

    return {
        "questions": questions,
        "queries_run": queries_run,
        "total_raw": len(all_questions),
    }


def _get_standard_questions(brand_name, title, filters_found, actives, has_invivo, clinical):
    """Standard FAQ questions matching reference schema patterns — consistent across brands."""
    qs = set()

    # Reapplication
    qs.add("How often should I reapply sunscreen? What is the reapplication frequency for SPF 50?")

    # Best sunscreen
    qs.add("Which sunscreen is best in India?")
    qs.add("Which sunscreen works best in Indian summers? Is this sunscreen suitable for hot and humid Indian cities like Mumbai, Delhi, and Chennai?")
    qs.add("Which sunscreen is best according to dermatologists in India? What do dermatologists recommend?")

    # Hyperpigmentation
    qs.add("What type of sunscreen is best for hyperpigmentation?")

    # Brand safety
    qs.add(f"Is {brand_name} sunscreen safe? {brand_name} sunscreen safe or not?")
    qs.add(f"Does {brand_name} sunscreen have any side effects?")
    qs.add(f"Is {brand_name} sunscreen good for sensitive skin?")
    qs.add(f"Is {brand_name} a good brand? Is {brand_name} dermatologist approved?")

    # Ingredients
    qs.add(f"What are the ingredients in {brand_name} sunscreen? {brand_name} sunscreen ingredients list")

    # Filter-specific questions (for each new-age filter found)
    for f in filters_found:
        if f["generation"] == "new-age":
            tn = f["trade_name"]
            qs.add(f"What is {tn} used for? What is {tn} and what is it used for in sunscreen?")
            qs.add(f"Is {tn} safe? Is {tn} safe for skin?")

    # New-age filters general
    if any(f["generation"] == "new-age" for f in filters_found):
        qs.add("What are new generation sunscreen filters? Which sunscreens in India have new-age UV filters?")
        qs.add(f"How long does a photostable sunscreen last? How long do photostable filters remain effective?")

    # In-Vivo
    if has_invivo:
        qs.add("What does In-Vivo tested mean for sunscreen?")

    return qs


def _extract_concerns(title, features):
    """Extract skin concerns from title and features."""
    concern_keywords = {
        "oily skin": ["oily", "oil control", "oil-free", "matte"],
        "dry skin": ["dry", "hydrating", "moisture"],
        "acne": ["acne", "non-comedogenic", "pore", "breakout"],
        "dark spots": ["dark spot", "pigmentation", "brightening", "glow"],
        "tanning": ["tan", "detan", "de-tan"],
        "sensitive skin": ["sensitive", "gentle", "calming", "soothing"],
        "aging": ["anti-aging", "wrinkle", "fine line"],
        "oily and acne-prone skin": ["oil control", "matte", "sebum"],
    }

    text = (title + " " + " ".join(features)).lower()
    found = []
    for concern, keywords in concern_keywords.items():
        if any(kw in text for kw in keywords):
            found.append(concern)
    return found


# ─── Generic category query banks (non-sunscreen) ───────────────────────────

_CATEGORY_QUERY_BANKS = {
    "face_wash": [
        '"{brand}" face wash review India',
        '"{brand}" face wash ingredients INCI',
        "best face wash {concern} India dermatologist 2026",
        "SLES-free SLS-free face wash India",
        "pH balanced face wash Indian skin",
    ],
    "moisturizer": [
        '"{brand}" moisturizer review India',
        '"{brand}" moisturizer ingredients',
        "best moisturizer {concern} Indian skin dermatologist",
        "ceramide moisturizer skin barrier India",
        "lightweight moisturizer oily skin India summer",
    ],
    "serum": [
        '"{brand}" serum review India',
        '"{brand}" serum ingredients',
        "best serum {concern} Indian skin",
        "vitamin C niacinamide serum benefits India",
        "serum for hyperpigmentation melasma India",
    ],
    "toner": [
        '"{brand}" toner review India',
        "best toner {concern} Indian skin",
        "alcohol-free hydrating toner India",
        "AHA BHA toner exfoliating benefits skin",
    ],
    "mask": [
        '"{brand}" face mask review India',
        "best clay mask {concern} India",
        "kaolin bentonite face mask benefits oily skin",
        "face pack for {concern} India 2026",
    ],
    "eye_cream": [
        '"{brand}" eye cream review India',
        "best eye cream dark circles puffiness India",
        "caffeine retinol peptide eye cream benefits",
        "under eye cream for Indian skin",
    ],
    "lip_care": [
        '"{brand}" lip balm review India',
        "best lip balm dry chapped lips India",
        "hyaluronic acid shea butter lip care benefits",
    ],
    "body_lotion": [
        '"{brand}" body lotion review India',
        "best body lotion {concern} Indian skin",
        "lightweight body lotion summer India",
        "ceramide body lotion dry skin India dermatologist",
    ],
    "shampoo": [
        '"{brand}" shampoo review India',
        "best shampoo {concern} hair India",
        "sulfate-free shampoo Indian hair type",
        "shampoo for oily scalp dandruff India",
    ],
    "conditioner": [
        '"{brand}" conditioner review India',
        "best conditioner dry frizzy hair India",
        "deep conditioning treatment Indian hair",
    ],
    "hair_mask": [
        '"{brand}" hair mask review India',
        "best hair mask damaged hair India",
        "protein keratin hair mask benefits",
    ],
    "hair_oil": [
        '"{brand}" hair oil review India',
        "best hair oil hair growth scalp India",
        "hair oil for hair fall India dermatologist",
        "bhringraj brahmi amla oil benefits India",
    ],
    "hair_serum": [
        '"{brand}" hair serum review India',
        "best hair serum frizz control heat protection India",
        "hair serum benefits Indian hair types",
    ],
    "body_wash": [
        '"{brand}" body wash review India',
        "best body wash gentle moisturizing India",
        "soap-free body wash sensitive skin India",
    ],
}

_CATEGORY_STANDARD_QUESTIONS = {
    "face_wash": [
        "How many times should I wash my face daily?",
        "What is the best face wash for oily skin in India?",
        "Is {brand} face wash SLES-free and SLS-free?",
        "Does {brand} face wash strip the skin's natural moisture barrier?",
        "Can I use {brand} face wash twice a day?",
        "What is the correct face washing technique?",
        "Is {brand} face wash suitable for acne-prone skin?",
        "What pH should a face wash have for healthy skin?",
    ],
    "moisturizer": [
        "When should I apply moisturizer in my skincare routine?",
        "Is {brand} moisturizer suitable for oily skin?",
        "What is the best moisturizer for Indian skin in summer?",
        "Does {brand} moisturizer clog pores?",
        "Can I use {brand} moisturizer under sunscreen?",
        "What ingredients make a good moisturizer for Indian skin?",
        "How much moisturizer should I apply?",
        "Is {brand} moisturizer good for combination skin?",
    ],
    "serum": [
        "When should I apply {brand} serum in my skincare routine?",
        "How long does {brand} serum take to show results?",
        "Can I use {brand} serum every day?",
        "What is the best serum for hyperpigmentation in India?",
        "Can I layer {brand} serum with a moisturizer?",
        "Is {brand} serum suitable for sensitive skin?",
        "How many drops of serum should I use?",
        "Can I use vitamin C serum and niacinamide together?",
    ],
    "toner": [
        "What does a toner do for skin?",
        "When should I apply toner in my skincare routine?",
        "Is {brand} toner alcohol-free?",
        "Can I use {brand} toner every day?",
        "What is the best toner for oily skin in India?",
        "Do I need a toner in my skincare routine?",
    ],
    "mask": [
        "How often should I use a face mask?",
        "How long should I leave {brand} face mask on?",
        "What is the best face mask for oily skin in India?",
        "Can I use {brand} face mask every day?",
        "Is {brand} face mask suitable for sensitive skin?",
    ],
    "eye_cream": [
        "When should I start using eye cream?",
        "How do I apply eye cream correctly?",
        "Is {brand} eye cream suitable for dark circles?",
        "Can I use {brand} eye cream morning and night?",
        "What is the best eye cream for dark circles in India?",
    ],
    "lip_care": [
        "How do I get rid of dry chapped lips?",
        "Is {brand} lip balm suitable for daily use?",
        "What ingredients should I look for in a lip balm?",
        "Can I use {brand} lip balm at night?",
        "Is {brand} lip care SPF protected?",
    ],
    "body_lotion": [
        "When is the best time to apply body lotion?",
        "Is {brand} body lotion suitable for oily skin?",
        "What is the best body lotion for Indian skin?",
        "How much body lotion should I apply?",
        "Can {brand} body lotion be used on the face?",
    ],
    "shampoo": [
        "How often should I wash my hair?",
        "Is {brand} shampoo sulfate-free?",
        "Is {brand} shampoo suitable for color-treated hair?",
        "What is the best shampoo for hair fall in India?",
        "Can {brand} shampoo help with dandruff?",
        "Is {brand} shampoo safe for daily use?",
    ],
    "conditioner": [
        "How long should I leave conditioner in my hair?",
        "Should I condition my scalp or just the hair lengths?",
        "Is {brand} conditioner suitable for oily hair?",
        "What is the best conditioner for dry damaged hair in India?",
        "Can I use {brand} conditioner as a leave-in treatment?",
    ],
    "hair_mask": [
        "How often should I use a hair mask?",
        "How long should I leave {brand} hair mask on?",
        "Is {brand} hair mask good for damaged hair?",
        "What is the best hair mask for dry hair in India?",
        "Can I use {brand} hair mask every week?",
    ],
    "hair_oil": [
        "How often should I oil my hair?",
        "How long should I leave hair oil in before washing?",
        "Is {brand} hair oil good for hair growth?",
        "What is the best hair oil for hair fall in India?",
        "Can I use {brand} hair oil daily?",
        "Should I apply hair oil on the scalp or hair lengths?",
    ],
    "hair_serum": [
        "When should I apply hair serum in my hair care routine?",
        "Is {brand} hair serum suitable for all hair types?",
        "Can I use {brand} hair serum as a heat protectant?",
        "How much hair serum should I apply?",
        "Can I use {brand} hair serum on wet or dry hair?",
    ],
    "body_wash": [
        "Is {brand} body wash suitable for daily use?",
        "What is the best body wash for dry skin in India?",
        "Is {brand} body wash soap-free?",
        "Can I use {brand} body wash on sensitive skin?",
        "What is the difference between body wash and shower gel?",
    ],
}

# Title keyword → category mapping.  Checked in order; first match wins.
_CATEGORY_TITLE_KEYWORDS = [
    # Hair — check before generic "serum/oil" to avoid misclassifying
    ("hair mask",   "hair_mask"),
    ("hair serum",  "hair_serum"),
    ("hair oil",    "hair_oil"),
    ("hair",        "shampoo"),          # fallback for "hair xyz" that isn't serum/mask/oil
    ("shampoo",     "shampoo"),
    ("conditioner", "conditioner"),
    # Face / body wash
    ("face wash",   "face_wash"),
    ("face scrub",  "face_wash"),
    ("body wash",   "body_wash"),
    ("shower gel",  "body_wash"),
    ("body scrub",  "body_wash"),
    # Suncare
    ("sunscreen",   "sunscreen"),
    ("spf",         "sunscreen"),
    ("sunblock",    "sunscreen"),
    ("sun screen",  "sunscreen"),
    # Moisturisers / body care
    ("body lotion", "body_lotion"),
    ("body cream",  "body_lotion"),
    ("moisturiser", "moisturizer"),
    ("moisturizer", "moisturizer"),
    ("day cream",   "moisturizer"),
    ("night cream", "moisturizer"),
    # Eye / lip
    ("eye cream",   "eye_cream"),
    ("eye gel",     "eye_cream"),
    ("lip balm",    "lip_care"),
    ("lip care",    "lip_care"),
    ("lip butter",  "lip_care"),
    # Masks
    ("face mask",   "mask"),
    ("sheet mask",  "mask"),
    ("clay mask",   "mask"),
    ("sleeping mask","mask"),
    ("sleeping pack","mask"),
    # Toner
    ("toner",       "toner"),
    ("essence",     "toner"),
    # Serum
    ("serum",       "serum"),
    ("ampoule",     "serum"),
    ("concentrate", "serum"),
]


def _infer_category(title: str) -> str:
    """Return the most likely product category from a product title.

    Falls back to ``"sunscreen"`` so existing sunscreen products are unaffected
    when the pipeline is run without explicit category overrides.
    """
    t = (title or "").lower()
    for keyword, cat in _CATEGORY_TITLE_KEYWORDS:
        if keyword in t:
            return cat
    return "sunscreen"


def _build_category_queries(category, brand_name, title, actives, features):
    """Build search queries for non-sunscreen product categories."""
    concerns = _extract_concerns(title, features)
    templates = _CATEGORY_QUERY_BANKS.get(category, [
        '"{brand}" {cat} review India',
        "best {cat} Indian skin dermatologist",
        '"{brand}" skincare ingredients',
    ])
    queries = []
    for tmpl in templates:
        q = (tmpl
             .replace("{brand}", brand_name)
             .replace("{cat}", category.replace("_", " "))
             .replace("{concern}", concerns[0] if concerns else "skin"))
        queries.append(q)

    cat_label = category.replace("_", " ")
    queries.append(f'Is {brand_name} {cat_label} safe')
    queries.append(f'"{brand_name}" {cat_label} side effects India')

    for a in actives[:2]:
        queries.append(f'"{a["name"]}" skin benefits research')

    return queries


def _get_category_standard_questions(category, brand_name, title, actives):
    """Standard FAQ questions for non-sunscreen product categories."""
    qs = set()
    cat_label = category.replace("_", " ")

    # Universal brand/product questions
    qs.add(f"Is {brand_name} {cat_label} good?")
    qs.add(f"Is {brand_name} {cat_label} safe?")
    qs.add(f"What are the ingredients in {title}?")
    qs.add(f"Is {brand_name} {title} suitable for sensitive skin?")
    qs.add(f"Is {brand_name} a good brand? Is {brand_name} dermatologist approved?")
    qs.add(f"How to use {brand_name} {title}?")
    qs.add(f"Does {brand_name} {title} have any side effects?")
    qs.add(f"Is {brand_name} cruelty-free and dermatologist tested?")

    # Active ingredient questions
    for a in actives[:2]:
        qs.add(f"What does {a['name']} do for skin?")
        qs.add(f"Is {a['name']} safe for daily use?")

    # Category-specific standard questions
    for q_tmpl in _CATEGORY_STANDARD_QUESTIONS.get(category, []):
        qs.add(q_tmpl.replace("{brand}", brand_name))

    return qs


def _deduplicate_questions(questions):
    """Remove near-duplicate questions."""
    unique = []
    seen_normalized = set()

    for q in sorted(questions, key=len, reverse=True):
        # Normalize for comparison
        norm = re.sub(r'[^a-z0-9\s]', '', q.lower())
        norm = re.sub(r'\s+', ' ', norm).strip()

        # Check if similar already exists
        is_dup = False
        for existing in seen_normalized:
            if norm in existing or existing in norm:
                is_dup = True
                break
            # Simple word overlap check
            words_q = set(norm.split())
            words_e = set(existing.split())
            if len(words_q) > 3 and len(words_e) > 3:
                overlap = len(words_q & words_e) / min(len(words_q), len(words_e))
                if overlap > 0.8:
                    is_dup = True
                    break

        if not is_dup:
            unique.append(q)
            seen_normalized.add(norm)

    return unique


def research_brand_products(brand_slug, scraped_products, analysis_results, categories=None):
    """Research questions for all products of a brand.

    Args:
        brand_slug: brand identifier
        scraped_products: dict of canonical → product_info
        analysis_results: dict of canonical → analysis (UV filter analysis for sunscreens)
        categories: optional dict of canonical → category_slug; defaults to "sunscreen" for all
    """
    results = {}
    total = len(scraped_products)

    for i, (canonical, product_info) in enumerate(sorted(scraped_products.items()), 1):
        print(f"  [{i}/{total}] Researching {canonical}...")
        product_data = product_info["primary"]
        analysis = analysis_results.get(canonical, {})
        category = (categories or {}).get(canonical, "sunscreen")
        results[canonical] = research_product(product_data, analysis, category=category)
        print(f"    Found {len(results[canonical]['questions'])} questions from {len(results[canonical]['queries_run'])} queries")

    return results
