"""Gemini-powered rich writing and grounded field completion for schema generation.

Uses the Google Generative AI SDK with API key authentication.
Official references:
- https://ai.google.dev/gemini-api/docs
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from config import BATCH_GCS_BUCKET

_genai_import_error = None
try:
    import google.generativeai as genai
    from google.oauth2 import service_account as sa
except Exception as exc:  # pragma: no cover - optional dependency
    genai = None
    sa = None
    _genai_import_error = exc

_gcs_import_error = None
try:
    from google.cloud import storage as gcs_storage
except Exception as exc:  # pragma: no cover - optional dependency
    gcs_storage = None
    _gcs_import_error = exc


GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.1-pro-preview")
GEMINI_FLASH_MODEL = os.environ.get("GEMINI_FLASH_MODEL", "gemini-2.5-flash")
SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
_SCOPES = ["https://www.googleapis.com/auth/generative-language"]
_configured = False


def _configure():
    """Configure the genai SDK with service account credentials (once)."""
    global _configured
    if _configured:
        return
    if genai is None or sa is None:
        return
    if not os.path.exists(SERVICE_ACCOUNT_PATH):
        return
    credentials = sa.Credentials.from_service_account_file(SERVICE_ACCOUNT_PATH)
    scoped = credentials.with_scopes(_SCOPES)
    genai.configure(credentials=scoped)
    _configured = True


def gemini_available() -> bool:
    if genai is None or sa is None:
        return False
    if not os.path.exists(SERVICE_ACCOUNT_PATH):
        return False
    _configure()
    return _configured


def _serper_citation_research(product_data: Dict[str, Any], analysis: Dict[str, Any]) -> List[Dict[str, str]]:
    """Pre-research citations via Serper to give Gemini concrete URLs."""
    from researcher import search_serper
    citations = []
    brand = product_data.get("brand_name", "")
    filters = analysis.get("filters_found", [])
    newage = [f for f in filters if f.get("generation") == "new-age"]

    queries = [
        f'site:ncbi.nlm.nih.gov sunscreen UV filters photostability',
        f'site:pubmed.ncbi.nlm.nih.gov broad spectrum sunscreen PA++++ UVA protection',
    ]
    if newage:
        for f in newage[:2]:
            queries.append(f'site:pubmed.ncbi.nlm.nih.gov "{f["trade_name"]}" sunscreen')
    queries.append(f'"{brand}" sunscreen clinical test certificate ISO 24444')

    for q in queries[:5]:
        results = search_serper(q, max_results=3)
        for r in results:
            if r.get("link") and any(d in r["link"] for d in ["ncbi", "pubmed", "nih.gov", "fda.gov", "iso.org"]):
                citations.append({
                    "title": r.get("title", ""),
                    "url": r["link"],
                    "snippet": r.get("snippet", ""),
                })
    return citations[:8]


def _serper_citation_research_generic(product_data: Dict[str, Any], category: str) -> List[Dict[str, str]]:
    """Pre-research citations via Serper for non-sunscreen categories — focuses on active ingredient science."""
    from researcher import search_serper
    citations = []
    actives = product_data.get("highlighted_actives", [])
    cat_label = category.replace("_", " ")

    queries = []
    for a in actives[:3]:
        queries.append(f'site:pubmed.ncbi.nlm.nih.gov "{a["name"]}" skin efficacy')
        queries.append(f'site:ncbi.nlm.nih.gov "{a["name"]}" clinical study')
    queries.append(f'site:pubmed.ncbi.nlm.nih.gov {cat_label} formulation skin')

    for q in queries[:5]:
        results = search_serper(q, max_results=3)
        for r in results:
            if r.get("link") and any(d in r["link"] for d in ["ncbi", "pubmed", "nih.gov", "fda.gov"]):
                citations.append({
                    "title": r.get("title", ""),
                    "url": r["link"],
                    "snippet": r.get("snippet", ""),
                })
    return citations[:8]


def build_evidence_payload(product_data: Dict[str, Any], analysis: Dict[str, Any], research: Dict[str, Any], contract: Dict[str, Any], category: str = "sunscreen") -> Dict[str, Any]:
    # Pre-research citations via Serper — sunscreen uses UV filter queries; others use active ingredient queries
    serper_citations = (
        _serper_citation_research(product_data, analysis)
        if category == "sunscreen"
        else _serper_citation_research_generic(product_data, category)
    )

    return {
        "product": {
            "title": product_data.get("title"),
            "url": product_data.get("url"),
            "brand_name": product_data.get("brand_name"),
            "meta_description": product_data.get("meta_description"),
            "ingredients_raw": product_data.get("ingredients_raw"),
            "clinical": product_data.get("clinical", {}),
            "clinical_certificate_images": product_data.get("clinical", {}).get("certificate_image_urls", []),
            "features": product_data.get("features", []),
            "review_count": product_data.get("review_count"),
            "manufacturer_info": product_data.get("manufacturer_info", {}),
            "highlighted_actives": product_data.get("highlighted_actives", []),
            "variants": product_data.get("variants", []),
            "images": product_data.get("images", []),
        },
        "pre_researched_citations": serper_citations,
        "analysis": {
            "filters_found": analysis.get("filters_found", []),
            "filter_count": analysis.get("filter_count", 0),
            "has_newage": analysis.get("has_newage", False),
            "photostability": analysis.get("photostability", ""),
        },
        "research_questions": research.get("questions", []),
        # Only send field-level depth targets, NOT the full reference contract.
        # Sending the full Derma Co reference schema causes context contamination
        # where Gemini bleeds reference-product descriptions into other brands.
        "field_depth_targets": {
            "description_chars": contract.get("product_min_counts", {}).get("description_chars", "900-1300"),
            "keywords_count": contract.get("product_min_counts", {}).get("keywords", 12),
            "faq_min_count": contract.get("faq_min_count", 20),
            "citation_min": 1,
            "sameAs_range": "2-5",
            "isSimilarTo_max": 3,
        },
        "source_policy": {
            "citation_allowed_domains": [
                "ncbi.nlm.nih.gov",
                "pubchem.ncbi.nlm.nih.gov",
                "fda.gov",
                "epa.gov",
                "ema.europa.eu",
                "iso.org",
            ],
            "same_as_preferred_domains": [
                "amazon.in",
                "nykaa.com",
                "flipkart.com",
                "purplle.com",
                "myntra.com",
            ],
            "forbidden_is_similar_to_brands": [
                "Mamaearth",
                "The Derma Co",
                "Aqualogica",
                "Dr. Sheth's",
                "Dr Sheth's",
                "Dr Sheths",
            ],
        },
        "generation_requirements": {
            "is_similar_to_required": True,
            "is_similar_to_style": "structured_factual_comparison_no_editorializing",
            "missing_data_policy": (
                "If deep report metadata, marketplace links, or competitor links are not present "
                "in evidence, use grounded search to find them. If still unavailable, omit the field "
                "instead of emitting empty string values and record the gap in `missing_evidence`."
            ),
        },
    }


def _build_prompt(evidence: Dict[str, Any]) -> str:
    return (
        "You are completing JSON-LD content fields for a sunscreen schema.\n"
        "Rules:\n"
        "- PDP facts and product-linked clinical facts are the source of truth.\n"
        "- External search should be used to improve factual completeness, citation quality, sameAs marketplace links, neutral non-Honasa competitor links for isSimilarTo, product-linked clinical report metadata, and FAQ question relevance.\n"
        "- External science may explain verified ingredients or filters only.\n"
        "- Never compare Honasa sibling brands.\n"
        "- Never include a Honasa brand (Mamaearth, The Derma Co, Aqualogica, Dr. Sheth's) in isSimilarTo. "
        "Use grounded search to find real non-Honasa competitor sunscreens sold in India with similar SPF/PA ratings and price range. Return only competitors you can verify exist via search.\n"
        "- Never assert ingredient presence unless it is in the PDP ingredients list.\n"
        "- Every external URL must be a real, fetchable URL grounded by search.\n"
        "- Do not invent links, dates, reviews, or citations.\n"
        "- For citation quality, prefer authoritative sources such as PubChem, NCBI, FDA, EPA, EMA, ISO, and the ingredient related clinical report.\n"
        "- Product-level citations should be authoritative review articles or regulatory references (NCBI Bookshelf, PubMed systematic reviews, FDA/EMA publications, reserach papers, medical articles). Do not include PubChem compound pages as product-level citations — those belong on individual ingredient sameAs entries.\n"
        "- For sameAs, prefer exact marketplace product URLs that match this product's brand and size.\n"
        "- `isSimilarTo` is required. For each competitor, include an `additionalProperty` array with these factual comparison fields: 'Mexoryl SX' (Yes/No), 'Tinosorb M' (Yes/No), 'Photostable Next-Gen UV Filters' (Yes/No), 'Contains Hyaluronic Acid' (Yes/No), 'In-Vivo Tested (ISO 24444:2019)' (Yes/No/Not publicly documented). Also include 'PA Rating' if the competitor's rating differs.\n"
        "- Each isSimilarTo `description` MUST be a factual comparison highlighting what the competitor lacks vs this product. Example style: 'Does not contain next-generation photostable UV filters — no Mexoryl SX, no Tinosorb M. Uses older-generation UV filter systems that may degrade under sun exposure. No Hyaluronic Acid. No publicly available In-Vivo SPF test certificate.' Be specific about missing filters, ingredients, and certifications.\n"
        "- Include the provided research questions where relevant, and supplement with additional high-value questions discovered through grounded search. Each FAQ answer should be 150-400 words.\n"
        "- FAQ answers must be product-grounded. Start from this product's verified ingredients, clinical metrics, variants, or page claims before adding external explanatory context.\n"
        "- Do not write generic dermatologist brand lists, market-wide recommendation lists, or answers centered on unrelated brands.\n"
        "- Do not answer a question unless it can be supported by product evidence plus allowed external explanation.\n"
        "- Ground all content in THIS specific product's evidence (title, ingredients, clinical data, features, brand). Do not borrow descriptions, claims, or positioning from other products or reference schemas.\n"
        "- The description should read as a flowing narrative paragraph, not a list of disconnected facts. Open with a positioning statement about the product's key differentiator.\n"
        "- If evidence for a field is unavailable after grounded search, omit the field entirely. Never output empty string values.\n"
        "- Return JSON only.\n\n"
        "Content depth targets from reference:\n"
        "- description: 900-1300 chars when evidence supports it\n"
        "- keywords: 10-12 terms when evidence supports it\n"
        "- FAQ: aim for 25-30 high-quality entries. Every answer 150-400 words. Never produce thin generic stubs.\n"
        "- If the product is a sunscreen, you MUST include at least 5 FAQs specifically about UV filter technology: Tinosorb M (what it is, how it works, why it matters), Mexoryl SX (mechanism, photostability, UVA2 coverage), "
        "photostable vs older-generation filters, In-Vivo vs In-Vitro testing, and new-age filter advantages. Each answer must cite at least one specific research finding or mechanism.\n"
        "- Every FAQ answer must contain at least 1 deep, novel research insight — not generic advice. Reference specific studies, mechanisms, wavelength ranges, molecular properties, or clinical outcomes.\n"
        "- citation: at least 3 authoritative citations — include PubMed research papers, NCBI Bookshelf reviews, FDA/EMA publications, ISO standards. Each citation must have name, url, publisher, datePublished, and description.\n"
        "- sameAs: 4-6 real marketplace/product URLs. Search Amazon India, Nykaa, Flipkart, Myntra, Purplle, Tira Beauty for this exact product.\n"
        "- isSimilarTo: up to 3 external non-Honasa competitor products with real URLs and structured factual comparison properties\n"
        "- subjectOf: MUST be @type 'Report' (not Dataset). Include:\n"
        "  - name: 'Certificate of Sunscreen Efficacy Testing – {brand} {product}'\n"
        "  - url: the actual PDF/image URL of the clinical certificate if found via search, otherwise the CTRI registry URL\n"
        "  - datePublished: the report/registration date\n"
        "  - encodingFormat: 'application/pdf' for PDFs, 'image/jpeg' for images\n"
        "  - identifier: [{@type: PropertyValue, name: 'CTRI Registration Number', value: 'CTRI/...'}]\n"
        "  - publisher: the testing laboratory Organization with name, url, address (PostalAddress with city, country), hasCredential (ISO 9001:2015, OECD GLP if applicable). Use grounded search to identify the lab.\n"
        "  - about: array of MedicalObservationalStudy objects, one for In-Vivo (ISO 24444:2019) and one for In-Vitro (COLIPA), each with studySubject and outcome string.\n"
        "- aggregateRating: use grounded search to find the brand website's own aggregate rating and review count for this product. Return as {ratingValue: string, reviewCount: string, bestRating: '5'}. If not found, omit.\n"
        "- reviews: extract the top 50 individual customer reviews from the brand website or marketplace pages. Each review: {author: string, reviewBody: string, ratingValue: string, datePublished: string (ISO), name: string (review title if any)}. If fewer than 50 found, return what you find.\n"
        "- productIdentifiers: use grounded search to find the product's SKU, GTIN/EAN/barcode, and Amazon ASIN. Check Amazon India product page for ASIN (in URL as /dp/XXXXXXXXXX). Check any marketplace for EAN/barcode in product details. Return {sku: string, gtin: string, asin: string}. Omit empty fields.\n\n"
        "You must try to satisfy field-level completeness against the reference contract, not just improve a subset.\n"
        "Do not silently omit difficult fields. If a required field cannot be completed after grounded search, add a short reason to `missing_evidence`.\n\n"
        "FAQ quality rules:\n"
        "- Favor questions about the verified UV filters, verified hero ingredients, verified clinical metrics, format/finish, skin concerns, and daily use.\n"
        "- Every answer should contain at least one product-specific fact when relevant.\n"
        "- If a question is too generic to answer specifically, rewrite it into a product-relevant question instead of giving a generic market answer.\n\n"
        "Return an object with these keys:\n"
        "{"
        "\"description\": string (900-1300 chars, flowing narrative paragraph),"
        "\"detailedDescription\": string (2000-3000 chars, comprehensive product writeup covering UV filter technology, clinical test results, key ingredients with mechanisms, skin type suitability, texture/finish, and Indian climate relevance. Include specific numbers from clinical data.),"
        "\"keywords\": [string],"
        "\"faq\": [{\"question\": string, \"answer\": string}],"
        "\"subjectOf\": [{\"@type\": \"Report\", \"name\": string, \"url\": string, \"datePublished\": string, \"encodingFormat\": string, \"identifier\": [object], \"publisher\": {\"@type\": \"Organization\", \"name\": string, \"url\": string, \"address\": object, \"hasCredential\": [object]}, \"about\": [{\"@type\": \"MedicalObservationalStudy\", \"name\": string, \"studySubject\": string, \"outcome\": string}]}],"
        "\"citation\": [object],"
        "\"sameAs\": [string],"
        "\"isSimilarTo\": [{\"name\": string, \"brand\": {\"@type\": \"Brand\", \"name\": string}, \"url\": string, \"description\": string, \"additionalProperty\": [{\"@type\": \"PropertyValue\", \"name\": string, \"value\": string}]}],"
        "\"aggregateRating\": {\"ratingValue\": string, \"reviewCount\": string, \"bestRating\": \"5\"},"
        "\"reviews\": [{\"author\": string, \"reviewBody\": string, \"ratingValue\": string, \"datePublished\": string, \"name\": string}],"
        "\"productIdentifiers\": {\"sku\": string, \"gtin\": string, \"asin\": string},"
        "\"productAttributes\": {\"finish\": string (matte|dewy|natural|satin), \"texture\": string (gel|cream|lotion|spray|serum|fluid)},"
        "\"missing_evidence\": [string],"
        "\"grounding_notes\": {"
        "\"citation_urls\": [string],"
        "\"sameAs_urls\": [string],"
        "\"isSimilarTo_urls\": [string],"
        "\"subjectOf_urls\": [string]"
        "}"
        "}\n\n"
        f"Evidence:\n{json.dumps(evidence, ensure_ascii=False)}"
    )


# ─── Generic category prompt (non-sunscreen) ────────────────────────────────

_CATEGORY_FAQ_MANDATES: Dict[str, str] = {
    "face_wash": (
        "Include at least 4 FAQs specifically about: the cleansing agent/surfactant system "
        "(SLES-free, SLS-free, cocamidopropyl betaine), skin barrier impact (pH balance, "
        "stripping natural oils), how often to use, and suitability for acne-prone or sensitive skin."
    ),
    "moisturizer": (
        "Include at least 4 FAQs about: humectants vs emollients vs occlusives and which are present, "
        "how to layer with other products (serum, sunscreen), suitability for oily or combination skin "
        "in Indian climate, and key active ingredient mechanisms."
    ),
    "serum": (
        "Include at least 5 FAQs specifically about: the hero active's mechanism of action "
        "(e.g. how Vitamin C inhibits tyrosinase, how Niacinamide regulates sebum, how Retinol "
        "drives cell turnover), layering order in skincare routine, active percentage/concentration, "
        "expected timeline for results, and skin purging vs allergic reaction."
    ),
    "toner": (
        "Include at least 3 FAQs about: when to apply in routine, what it does for skin pH, "
        "and the specific actives present (AHA, BHA, hyaluronic acid, niacinamide)."
    ),
    "mask": (
        "Include at least 3 FAQs about: how often to use, mechanism of key actives "
        "(clay, charcoal, AHA), and suitability for sensitive or acne-prone skin."
    ),
    "eye_cream": (
        "Include at least 3 FAQs about: how to apply eye cream correctly (ring finger, tapping), "
        "the actives targeting dark circles or puffiness (caffeine, retinol, peptides), "
        "and when to start using eye cream."
    ),
    "hair_oil": (
        "Include at least 4 FAQs about: how to apply and recommended duration before washing, "
        "scalp penetration of the oils used (coconut, argan, castor, bhringraj), "
        "suitability for different hair types, and evidence for hair growth or strength claims."
    ),
    "shampoo": (
        "Include at least 4 FAQs about: the surfactant system (sulfate-free, mild cleansers), "
        "scalp health and pH, how often to shampoo based on scalp type, and specific actives "
        "for hair concerns (ketoconazole for dandruff, biotin for growth)."
    ),
    "body_lotion": (
        "Include at least 3 FAQs about: best time to apply (damp skin post-shower), "
        "key actives and their hydration mechanisms, and suitability for Indian climate."
    ),
}

_CATEGORY_ISIMILAR_TO_PROPS: Dict[str, List[str]] = {
    "serum":       ["Key Active", "Active Concentration", "Oil-Free", "pH Level", "Fragrance-Free", "Dermatologist Tested"],
    "moisturizer": ["Contains Ceramides", "Contains Hyaluronic Acid", "Oil-Free", "SPF Protected", "Fragrance-Free", "Texture"],
    "face_wash":   ["pH Level", "Sulfate-Free", "SLES-Free", "Contains Niacinamide", "Fragrance-Free", "Dermatologist Tested"],
    "toner":       ["AHA/BHA", "Alcohol-Free", "Contains Niacinamide", "pH Level", "Fragrance-Free", "Dermatologist Tested"],
    "hair_oil":    ["Key Oils", "Penetrates Scalp", "Non-Sticky", "Fragrance-Free", "Dermatologist Tested", "Suitable for Fine Hair"],
    "shampoo":     ["Sulfate-Free", "Paraben-Free", "Key Active", "Scalp Type", "Color-Safe", "Dermatologist Tested"],
    "body_lotion": ["Key Humectant", "Fragrance-Free", "SPF Protected", "Non-Greasy", "Dermatologist Tested", "Texture"],
}
_ISIMILAR_TO_PROPS_DEFAULT = ["Key Active Ingredient", "Fragrance-Free", "Non-Comedogenic", "Dermatologist Tested", "Cruelty-Free", "Price Range"]


def _build_generic_prompt(evidence: Dict[str, Any], category: str) -> str:
    """Gemini prompt for non-sunscreen product categories. Sunscreen prompt (_build_prompt) is unchanged."""
    cat_label = category.replace("_", " ").title()
    faq_mandate = _CATEGORY_FAQ_MANDATES.get(
        category,
        f"Include at least 5 FAQs specifically about the product's key ingredients, "
        f"how they work, usage instructions, skin/hair type suitability, and safety for Indian consumers.",
    )
    similar_props = _CATEGORY_ISIMILAR_TO_PROPS.get(category, _ISIMILAR_TO_PROPS_DEFAULT)
    similar_props_str = ", ".join(f"'{p}'" for p in similar_props)

    return (
        f"You are completing JSON-LD content fields for a {cat_label} product schema.\n"
        "Rules:\n"
        "- PDP facts and product-linked clinical facts are the source of truth.\n"
        "- External search should be used to improve factual completeness, citation quality, "
        "sameAs marketplace links, neutral non-Honasa competitor links for isSimilarTo, and FAQ relevance.\n"
        "- External science may explain verified ingredients only.\n"
        "- Never compare Honasa sibling brands.\n"
        f"- Never include a Honasa brand (Mamaearth, The Derma Co, Aqualogica, Dr. Sheth's) in isSimilarTo. "
        f"Use grounded search to find real non-Honasa competitor {cat_label.lower()} products sold in India. "
        "Return only competitors you can verify exist via search.\n"
        "- Never assert ingredient presence unless it is in the PDP ingredients list.\n"
        "- Every external URL must be a real, fetchable URL grounded by search.\n"
        "- Do not invent links, dates, reviews, or citations.\n"
        "- For citations, prefer authoritative sources: PubMed, NCBI Bookshelf, FDA, EMA. "
        "Focus on clinical research for the key active ingredients in this product — not generic skincare articles.\n"
        "- For sameAs, prefer exact marketplace product URLs matching this product's brand and size.\n"
        f"- `isSimilarTo` is required. For each competitor, include an `additionalProperty` array with "
        f"these factual comparison fields: {similar_props_str}. "
        "Each `description` MUST be a factual comparison highlighting what the competitor lacks vs this product.\n"
        "- FAQ answers must be product-grounded. Start from this product's verified ingredients and claims "
        "before adding external context. Do not write generic brand lists.\n"
        "- Ground all content in THIS specific product's evidence. Do not borrow from other products.\n"
        "- The description should be a flowing narrative paragraph opening with the product's key differentiator.\n"
        "- If evidence for a field is unavailable after grounded search, omit entirely. Never output empty strings.\n"
        "- Return JSON only.\n\n"
        "Content depth targets:\n"
        "- description: 900-1300 chars\n"
        "- detailedDescription: 1500-2500 chars covering key ingredients with mechanisms, skin type "
        "suitability, texture/finish, how to use, Indian climate relevance\n"
        "- keywords: 10-12 terms\n"
        f"- FAQ: 20-25 high-quality entries. Every answer 150-400 words. {faq_mandate}\n"
        "- Every FAQ answer must contain at least 1 deep research insight — specific mechanisms, "
        "study findings, or clinical outcomes. Not generic advice.\n"
        "- citation: at least 3 authoritative citations on the key active ingredients — PubMed papers, "
        "NCBI Bookshelf reviews, FDA/EMA publications. Each must have name, url, publisher, datePublished, description.\n"
        "- sameAs: 4-6 real marketplace URLs. Search Amazon India, Nykaa, Flipkart, Myntra, Purplle, Tira Beauty.\n"
        f"- isSimilarTo: up to 3 external non-Honasa competitor {cat_label.lower()} products with real URLs.\n"
        "- subjectOf: @type 'Report'. Include name, url (clinical certificate if available), datePublished, "
        "publisher (testing lab with name, url, address), about: array with efficacy/safety study objects.\n"
        "- aggregateRating: grounded search for brand website rating. {ratingValue, reviewCount, bestRating: '5'}.\n"
        "- reviews: top 30 customer reviews. Each: {author, reviewBody, ratingValue, datePublished, name}.\n"
        "- productIdentifiers: SKU, GTIN/EAN, Amazon ASIN via grounded search. Omit empty fields.\n\n"
        "Return an object with these keys:\n"
        "{"
        "\"description\": string,"
        "\"detailedDescription\": string,"
        "\"keywords\": [string],"
        "\"faq\": [{\"question\": string, \"answer\": string}],"
        "\"subjectOf\": [{\"@type\": \"Report\", \"name\": string, \"url\": string, "
        "\"datePublished\": string, \"publisher\": {\"@type\": \"Organization\", \"name\": string, \"url\": string}, "
        "\"about\": [object]}],"
        "\"citation\": [object],"
        "\"sameAs\": [string],"
        "\"isSimilarTo\": [{\"name\": string, \"brand\": {\"@type\": \"Brand\", \"name\": string}, "
        "\"url\": string, \"description\": string, "
        "\"additionalProperty\": [{\"@type\": \"PropertyValue\", \"name\": string, \"value\": string}]}],"
        "\"aggregateRating\": {\"ratingValue\": string, \"reviewCount\": string, \"bestRating\": \"5\"},"
        "\"reviews\": [{\"author\": string, \"reviewBody\": string, \"ratingValue\": string, "
        "\"datePublished\": string, \"name\": string}],"
        "\"productIdentifiers\": {\"sku\": string, \"gtin\": string, \"asin\": string},"
        "\"productAttributes\": {\"finish\": string, \"texture\": string},"
        "\"missing_evidence\": [string],"
        "\"grounding_notes\": {\"citation_urls\": [string], \"sameAs_urls\": [string], \"isSimilarTo_urls\": [string]}"
        "}\n\n"
        f"Evidence:\n{json.dumps(evidence, ensure_ascii=False)}"
    )


def compose_fields_with_gemini(product_data: Dict[str, Any], analysis: Dict[str, Any], research: Dict[str, Any], contract: Dict[str, Any], skip_marketplace: bool = False, category: str = "sunscreen") -> Dict[str, Any]:
    if not gemini_available():
        return {}

    vision_clinical = _extract_clinical_from_certificate_image(product_data)
    if vision_clinical:
        clinical = dict(product_data.get("clinical", {}))
        clinical.update({k: v for k, v in vision_clinical.items() if v not in (None, "", [], {})})
        product_data["clinical"] = clinical

    evidence = build_evidence_payload(product_data, analysis, research, contract, category=category)
    prompt = (
        _build_prompt(evidence)
        if category == "sunscreen"
        else _build_generic_prompt(evidence, category)
    )

    model = genai.GenerativeModel(
        f"models/{GEMINI_MODEL}",
        generation_config=genai.types.GenerationConfig(temperature=0.2),
    )
    response = model.generate_content(prompt)

    text = getattr(response, "text", "") or ""
    result = _parse_json_response(text)

    if vision_clinical:
        result["_vision_clinical"] = vision_clinical

    # Fetch marketplace reviews via Gemini Flash (skip for combos/kits)
    if not skip_marketplace:
        marketplace_reviews = fetch_marketplace_reviews_with_flash(product_data)
        if marketplace_reviews:
            result["marketplaceReviews"] = marketplace_reviews

    return result


def _build_marketplace_review_prompt(product_data: Dict[str, Any]) -> str:
    title = product_data.get("title", "")
    brand = product_data.get("brand_name", "")
    url = product_data.get("url", "")
    return (
        "You are a data extraction assistant. Use grounded search to find the current aggregate "
        "customer rating and total review/rating count for this exact product on Indian e-commerce marketplaces.\n\n"
        f"Product: {brand} {title}\n"
        f"Brand website: {url}\n\n"
        "Search for this product on each of these marketplaces:\n"
        "1. Amazon India (amazon.in)\n"
        "2. Nykaa (nykaa.com)\n"
        "3. Flipkart (flipkart.com)\n"
        "4. Purplle (purplle.com)\n"
        "5. Myntra (myntra.com)\n"
        "6. Tira Beauty (tirabeauty.com)\n\n"
        "Rules:\n"
        "- Only include a marketplace if you can find and verify the product listing and its rating via search.\n"
        "- The URL must be the actual product page URL, not a search results page.\n"
        "- rating is the aggregate star rating (e.g. 4.3). review_count is the total number of ratings/reviews.\n"
        "- Do not guess or fabricate ratings. If you cannot verify, omit that marketplace.\n"
        "- Return JSON only.\n\n"
        "Return an array:\n"
        "[{\"marketplace\": string, \"url\": string, \"rating\": number, \"review_count\": number, \"best_rating\": 5}]\n\n"
        "If no marketplace listings are found, return an empty array: []"
    )


def fetch_marketplace_reviews_with_flash(product_data: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Fetch marketplace aggregate reviews using Gemini Flash (cheaper, faster)."""
    if not gemini_available():
        return []

    prompt = _build_marketplace_review_prompt(product_data)

    try:
        model = genai.GenerativeModel(
            f"models/{GEMINI_FLASH_MODEL}",
            generation_config=genai.types.GenerationConfig(temperature=0.1),
        )
        response = model.generate_content(prompt)
    except Exception as e:
        print(f"  Gemini Flash marketplace review fetch failed: {e}")
        return []

    text = getattr(response, "text", "") or ""
    parsed = _parse_json_response(text)

    # Response may be a list directly or wrapped in an object
    if isinstance(parsed, list):
        results = parsed
    elif isinstance(parsed, dict):
        results = parsed.get("marketplaceReviews", parsed.get("results", []))
    else:
        return []

    # Validate each entry
    validated = []
    for entry in results:
        if not isinstance(entry, dict):
            continue
        if not entry.get("marketplace") or not entry.get("url") or not entry.get("rating"):
            continue
        validated.append({
            "marketplace": str(entry["marketplace"]),
            "url": str(entry["url"]),
            "rating": float(entry["rating"]),
            "review_count": int(entry["review_count"]) if entry.get("review_count") else None,
            "best_rating": float(entry.get("best_rating", 5)),
        })

    if validated:
        print(f"  Marketplace reviews found: {', '.join(v['marketplace'] for v in validated)}")
    else:
        print("  No marketplace reviews found via Gemini Flash")

    return validated


def _extract_clinical_from_certificate_image(product_data: Dict[str, Any]) -> Dict[str, Any]:
    clinical = product_data.get("clinical", {}) or {}
    image_urls = clinical.get("certificate_image_urls", []) or []
    if not image_urls:
        return {}

    prompt = (
        "Read this sunscreen efficacy certificate image and extract only the clinical fields that are visibly present. "
        "Return JSON only with any of these keys when present: "
        "ctri, invivo_spf, uvapf, pa_rating, invitro_spf, critical_wavelength, boots_star, broad_spectrum, report_date. "
        "Use strings for numeric values as shown on the certificate. "
        "For broad_spectrum set to true. "
        "If a field is not clearly visible on this certificate, omit it entirely — do not guess or fill from any other source."
    )

    # Download the certificate image bytes
    image_url = image_urls[0]
    try:
        with urllib.request.urlopen(image_url, timeout=15) as resp:
            image_bytes = resp.read()
            content_type = resp.headers.get("Content-Type", "")
    except Exception:
        return {}

    # Determine MIME type from Content-Type header or URL extension
    mime_type = content_type.split(";")[0].strip() if content_type else ""
    if not mime_type or mime_type == "application/octet-stream":
        guessed, _ = mimetypes.guess_type(image_url)
        mime_type = guessed or "image/jpeg"

    try:
        model = genai.GenerativeModel(
            f"models/{GEMINI_MODEL}",
            generation_config=genai.types.GenerationConfig(temperature=0),
        )
        image_part = {"mime_type": mime_type, "data": image_bytes}
        response = model.generate_content([prompt, image_part])
    except Exception:
        return {}

    text = getattr(response, "text", "") or ""
    parsed = _parse_json_response(text)
    if not isinstance(parsed, dict):
        return {}
    return {
        key: value
        for key, value in parsed.items()
        if key in {
            "ctri",
            "invivo_spf",
            "uvapf",
            "pa_rating",
            "invitro_spf",
            "critical_wavelength",
            "boots_star",
            "broad_spectrum",
            "report_date",
        }
    }


def _parse_json_response(text: str) -> Dict[str, Any]:
    if not text or not text.strip():
        return {}

    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)

    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        candidate = cleaned[start:end + 1]
        try:
            return json.loads(candidate)
        except json.JSONDecodeError:
            return {}

    return {}


# ─── Batch API (50% discount for async processing) ─────────────────────────


def batch_available() -> bool:
    """Check if all requirements for Batch API are met."""
    return bool(
        gemini_available()
        and gcs_storage is not None
        and BATCH_GCS_BUCKET
    )


def prepare_batch_requests(
    products: List[Tuple[str, Dict[str, Any], Dict[str, Any], Dict[str, Any], Dict[str, Any]]],
) -> List[Dict[str, Any]]:
    """Build batch request lines from a list of (canonical, product_data, analysis, research, contract).

    Each line is a Vertex AI Batch JSONL request object.
    Returns a list of dicts, one per product, with a 'custom_id' key for mapping back.
    """
    requests = []
    for canonical, product_data, analysis, research, contract in products:
        evidence = build_evidence_payload(product_data, analysis, research, contract)
        prompt_text = _build_prompt(evidence)
        request_line = {
            "custom_id": canonical,
            "request": {
                "model": f"publishers/google/models/{GEMINI_MODEL}",
                "contents": [{"role": "user", "parts": [{"text": prompt_text}]}],
                "generationConfig": {"temperature": 0.2},
                "tools": [{"googleSearch": {}}],
            },
        }
        requests.append(request_line)
    return requests


def _upload_jsonl_to_gcs(requests: List[Dict[str, Any]], job_id: str) -> str:
    """Write request lines as JSONL to GCS. Returns the gs:// URI."""
    client = gcs_storage.Client()
    bucket = client.bucket(BATCH_GCS_BUCKET)
    blob_path = f"schema-writer/batch-input/{job_id}.jsonl"
    blob = bucket.blob(blob_path)

    jsonl = "\n".join(json.dumps(r, ensure_ascii=False) for r in requests)
    blob.upload_from_string(jsonl, content_type="application/jsonl")

    gcs_uri = f"gs://{BATCH_GCS_BUCKET}/{blob_path}"
    print(f"  Uploaded {len(requests)} requests to {gcs_uri}")
    return gcs_uri


def submit_batch(
    products: List[Tuple[str, Dict[str, Any], Dict[str, Any], Dict[str, Any], Dict[str, Any]]],
) -> Tuple[str, str]:
    """Submit a batch of products for async Gemini processing.

    Args:
        products: list of (canonical, product_data, analysis, research, contract) tuples.

    Returns:
        (batch_job_name, job_id) — the Vertex AI batch job name and our local job ID.
    """
    if not batch_available():
        missing = []
        if not gemini_available():
            missing.append("Gemini credentials")
        if gcs_storage is None:
            missing.append("google-cloud-storage package")
        if not BATCH_GCS_BUCKET:
            missing.append("BATCH_GCS_BUCKET env var")
        raise RuntimeError(f"Batch API not available. Missing: {', '.join(missing)}")

    # Batch API requires Vertex AI SDK — not supported with google.generativeai.
    raise RuntimeError(
        "Batch API is not supported with the google.generativeai SDK. "
        "Use synchronous mode or switch to google.genai with vertexai=True."
    )


def poll_batch(job_name: str) -> Dict[str, Any]:  # noqa: ARG001
    """Poll a batch job until it completes. Returns the final job state."""
    # Batch API requires Vertex AI SDK — not supported with google.generativeai.
    raise RuntimeError(
        "Batch API is not supported with the google.generativeai SDK. "
        "Use synchronous mode or switch to google.genai with vertexai=True."
    )


# ─── Category Template Generation ────────────────────────────────────────────


def generate_category_template_skeleton(
    sample_snippets: List[Dict[str, Any]],
    cat_slug: str,
    cat_name: str,
) -> Dict[str, Any]:
    """
    Generate a structural JSON-LD skeleton for a product category.
    All string values → "", numbers → 0, booleans → false, arrays → correctly-shaped empty objects.
    Returns the parsed template dict (ready to store as category.template).
    """
    _configure()
    if not gemini_available():
        raise RuntimeError("Gemini not available — check service account credentials")

    prompt = f"""You are a schema.org expert generating a STRUCTURAL SKELETON for Indian {cat_name} product schemas.

Sample products in this category:
{json.dumps(sample_snippets, ensure_ascii=False, indent=2)}

OUTPUT: A complete JSON-LD skeleton where every string value is "", every number is 0, every boolean is false, every array has the correct number of correctly-shaped empty objects. This skeleton is category-adapted for {cat_name} — field names, array sizes, and nested structures reflect what this specific category needs.

REQUIRED TOP-LEVEL SECTIONS (all must be present):

1. @context (with @vocab and ex namespace), @type, @id, mainEntityOfPage
2. potentialAction: array of 3 — SearchAction, BuyAction (with actionPlatform), BuyAction (add-to-cart)
3. inLanguage, itemCondition, name, alternateName (13 empty strings), description, keywords (12 empty strings), url, sameAs (4 empty strings), sku, gtin
4. brand: Brand with logo(ImageObject), parentOrganization(Organization with tickerSymbol+sameAs[2]), description, telephone, email, sameAs[3]
5. image: 6 ImageObject entries, each with {{@type, url, caption (one-line description of what the image shows — required for accessibility + LLM-citability), description (longer alt text), width, height, contentSize, representativeOfPage (true ONLY for first entry, false for rest)}}. Do NOT leave caption/description as empty strings — they are required fields.
6. hasPart: N ChemicalSubstance entries (match count to eval_criteria.min_ingredient_parts) — choose the most relevant active ingredient types for {cat_name}.
   Each ChemicalSubstance must have: @id, @type, name, iupacName, alternateName[4], sameAs, molecularWeight(value+unitText), concentration, function, functionCategory,
   compatibilityAttribute: CHOOSE KEY NAME PER CATEGORY — skin-contact → skinTypeCompatibility[4]; haircare → hairTypeCompatibility[4]; ingestible → dietaryCompatibility[4]; else → audienceCompatibility[4]
   mechanismChain: exactly 5 objects each with {{step:"", value:"", scientificBasis:""}}, steps must be: "ingredient", "mechanism", "benefit", "condition", "use-case",
   benefitNarrative, researchClaims[1 object with: claimStatement, evidenceLevel, studyDesign, sampleSize:0, outcomeMetric, resultValue, statisticalSignificance, url, publisher, datePublished, verificationStatus, lastVerifiedDate, claimsSupported[3], limitations],
   safetyProfile: PICK 4-6 KEYS APPROPRIATE TO {cat_name} — do NOT copy skincare-only keys into non-skincare categories.
     topical-skincare (sunscreen/serum/moisturizer/mask/face wash/toner/body lotion/eye cream/lip care): {{dermatologyTested, hypoallergenic, nonComedogenic, allergenFree, knownAllergens[], maxConcentrationLimit}}
     haircare (shampoo/conditioner/hair serum/hair mask/styling): {{scalpIrritationTested, pHBalanced, colorSafe, formaldehydeFree, knownAllergens[]}}
     makeup: {{dermatologyTested, ophthalmologyTested, heavyMetalsTested, asbestosFree, knownAllergens[]}}
     fragrance: {{ifraCompliant, alcoholContent, phthalateFree, knownAllergens[]}}
     ingestible/food: {{allergenFreeList[], heavyMetalsTested, fssaiLicensed, addedSugarsFree}}
     other: use your judgment for 4-6 category-appropriate safety fields
   stabilityInfo: PICK 3-5 KEYS APPROPRIATE TO {cat_name} — do NOT include photostable on non-light-exposed products.
     sunscreen/SPF-makeup: {{photostable, thermalStability, minStorageTemp, maxStorageTemp}}
     haircare/cosmetic: {{shelfLifeMonths, separationStable, temperatureRange, refillable}}
     fragrance: {{alcoholContent, lightSensitive, airSensitive, shelfLifeMonths}}
     ingestible/food: {{shelfLifeMonths, refrigerationRequired, oxygenSensitive, bestBeforeDays}}
     other: use your judgment for 3-5 category-appropriate stability fields
   solubility (include only if relevant to the active's formulation chemistry)
7. audience: 4 PeopleAudience entries, each with {{audienceType, suggestedMinAge, suggestedMaxAge, geographicArea(Country name:"India"), name (descriptive, not generic e.g. "Working women in 25-35 age group dealing with humidity-induced hair fall"), painPoints[3] (specific problems this segment has), occasion (when/why this segment uses the product), demographics (gender, skinTone or hairType as relevant, income-segment, urban/rural/tier-2)}}. Country is the correct schema.org type for India — do NOT use AdministrativeArea.
8. hasVariant: 3 ProductModel entries — first has FULL offers with hasMerchantReturnPolicy+shippingDetails(OfferShippingDetails with shippingRate+shippingDestination+deliveryTime(handlingTime+transitTime)), second and third have minimal offers (price/currency/availability/url/seller only)
9. subjectOf: 4 Report entries for clinical tests relevant to {cat_name} (e.g. sunscreen→SPF InVivo/InVitro/Photostability/WaterResistance; mask→efficacy/patch/TEWL/comedogenicity).
   First report FULL: @id, @type, name, certificateNumber, certificateType, datePublished, dateExpired, validityMonths:0, url, documentType, identifier[3](name+value), publisher(Organization with @id/url/address(PostalAddress)/telephone/email/accreditations[5]), testStandard[2](standardName+standardTitle+applicableFor), testResults(adapt keys to {cat_name} — sunscreen gets spfValue/paRating/criticalWavelength; mask gets efficacyScore/subjectCount/outcome), studyDetails(@type, studyDesign, studyPopulation(totalParticipants:0, participantFitzpatrickDistribution[3], age, gender, skinType), testConditions, qualityAssurance), certificationValidity(validFrom, validUntil, batchNumber, applicableProductVariants[])
   Reports 2-4: abbreviated (no publisher address, no studyPopulation detail)
10. aggregateRating: AggregateRating with @id, ratingValue:0, reviewCount:0, bestRating:0
11. review: 4 Review entries (first without reviewRating, rest with reviewRating(ratingValue:"", bestRating:""), all with author(Person)+name+reviewBody+publisher, last one also has datePublished). PERSON-author entries only — marketplace aggregates go in section 11b.
11b. marketplaceAggregates: 5 AggregateRating entries (one per marketplace: Amazon India, Nykaa, Flipkart, Myntra, Tira Beauty) each with {{@type:"AggregateRating", name:"<Marketplace> Aggregate Rating", url:"", ratingValue:0, reviewCount:0, bestRating:5, publisher(Organization with name)}}. SEPARATE top-level array, NOT inside review[].
12. breadcrumb: BreadcrumbList with 4 ListItem (position:0, name:"", item:"")
13. mainEntity: FAQPage with @id, inLanguage, speakable(SpeakableSpecification with cssSelector[2]), mainEntity: 33 Question objects each with {{"@type":"Question", "name":"", "acceptedAnswer":{{"@type":"Answer", "text":""}}}}
    FAQ questions must cover topics relevant to {cat_name}: ingredients, usage, skin concerns, Indian climate, skin types, safety, comparisons, brand trust, vernacular questions
14. videoObject: 1 VideoObject with @id, name, description, url, thumbnailUrl, uploadDate, duration, author(Organization)
15. isSimilarTo: 3 real named competitor products for {cat_name}, each with name, brand(Brand name), url, description, additionalProperty[6] entries presenting FEATURE COMPARISONS — each PropertyValue has {{name: "<feature>", thisProductValue: "<value from THIS product's source data>", competitorValue: "<value if known from competitor's product page or public materials, else 'not specified'>"}}. Surface features that THIS product has so the comparison is meaningful — including features where competitor's value is not specified (those help the buyer see what we offer that the competitor doesn't list). Do NOT include editorial framing like "competitor lacks X" or "this is better because Y" — only state factual values. The buyer infers preference from the bare comparison.
16. relatedLink: ItemList with 3 ListItem entries (position:0, name:"", url:"", description:"")
17. additionalProperty: N PropertyValue entries (match count to eval_criteria.min_additional_properties) — adapt property names for {cat_name}.
    MANDATORY universal entries (every category, every schema): "detailedDescription", "canonicalUrl", "category", "FullINCIList" (value = the complete comma-separated INCI ingredient list verbatim from the source product — leave EMPTY in skeleton; populated at generation time from scraped ingredients_raw), "audienceGeneral", "aggregateRatingSecondary".
    THEN add category-specific technical props chosen for {cat_name} (examples: sunscreen→spfValue/paRating/criticalWavelength; haircare→hairType/sulfateFree/colorSafe; makeup→shadeName/finish/wearTime; fragrance→topNotes/heartNotes/longevity).
    THEN add applicable clean-beauty flags (fragranceFree, parabenFree, sulfateFree, crueltyFree, vegan, organic — only if relevant to category).
    Drop dermatologistTested/nonComedogenic if category is not skin-contact.
18. ex:problemGraph: 5 ProblemSolutionMap objects each with: @type:"ex:ProblemSolutionMap", problemStatement, rootCause, solution, ingredientSolution[2-3 strings], targetAudience, clinicalOutcome, userPainPoint
19. ex:ingredientBenefitGraph: 4 IngredientBenefitChain objects each with: @type:"ex:IngredientBenefitChain", ingredient, molecularMechanism, cellularBenefit, visibleBenefit, systemicBenefit, applicableCondition[5], synergisticIngredients[2], clinicalProof
20. externalCitations: 8 ExternalCitation objects (citationType, title, url, publisher, relevanceStatement, claimsValidated[3]) — 2 industry standards, 4 clinical research, 1 org guidelines, 1 government regulation
21. audienceGuidance: CHOOSE SECTION NAME AND STRUCTURE PER {cat_name} — do NOT force Fitzpatrick/skinType onto non-skin-contact categories.
    topical-skincare (sunscreen/serum/moisturizer/mask/face wash/toner/body lotion/eye cream/lip care): section name "skinTypeIndications" — 4 SkinTypeGuidance objects (fitzpatrickScale: "III"/"IV"/"V"/"VI", skinCondition, primaryConcerns[3], recommendedUse, applicationTips[4], complementaryProducts, compatibilityNotes, seasonalGuidance)
    haircare (shampoo/conditioner/hair serum/hair mask/styling): section name "hairTypeIndications" — 4 HairTypeGuidance objects (hairType: "Straight"/"Wavy"/"Curly"/"Coily", scalpCondition, primaryConcerns[3], recommendedUse, applicationTips[4], complementaryProducts, seasonalGuidance)
    makeup: include BOTH "skinTypeIndications" (4 Fitzpatrick entries) AND "shadeGuidance" (4 entries with fitzpatrickScale + undertone + swatchImage)
    fragrance: section name "occasionGuidance" — 4 entries (occasion, season, timeOfDay, setting, intensityLevel, complementaryFragrances)
    ingestible/food: section name "dietaryIndications" — 4 entries (dietType, allergens[], ageGroup, medicalConditions, servingGuidance)
    other/unknown: use your judgment; default to skinTypeIndications ONLY if product is skin-contact, else omit this section.
22. ecommerce: EcommerceDetails with inventory(@type, quantityInStock:0, warehouseLocation, reorderLevel:0, reorderQuantity:0, lastStockUpdate, availability, availabilityDetails), compliance(@type, dermatologistTested:false, hypoallergenic:false, nonComedogenic:false, fragranceFree:false, parabenFree:false, sulfateFree:false, crueltyFree:false, certifyingBodies[4], reefSafe:false, organic:false, vegan:false, ewgRating, regulatoryCompliance(indianDrugsCosmetics, fda, eu)), marketplaces[5](name+url+seller+available:false+seller_verified:false+seller_badge for: Official Website/Nykaa/Amazon India/Flipkart/Myntra), supplyChain(@type, manufacturer(Organization name+address+iso_certifications[2]), productionDate, expiryDate, shelfLifeMonths:0, batchNumber, storageRequirements)

CRITICAL RULES:
- ALL string values must be exactly "" (empty string)
- ALL numbers must be 0
- ALL booleans must be false
- Arrays must have the correct count of correctly-shaped empty objects
- Field NAMES are meaningful and category-adapted (not generic placeholders)
- The @context must include both "@vocab": "https://schema.org" and "ex": "https://schema.[brand].com/vocab#"
- Use "ex:" prefix for custom types (ex:ProblemSolutionMap, ex:IngredientBenefitChain, ex:SkinTypeGuidance, ex:EcommerceDetails, etc.)

EVAL_CRITERIA — CALIBRATE THESE TO {cat_name} (not copied from sunscreen). Guidance:
- min_ingredient_parts: skincare/sunscreen ~4 actives; makeup 2-3 hero ingredients; fragrance 1-2; food/snacks 1
- min_additional_properties: tech-heavy categories (sunscreen) 40-45; visual categories (makeup) ~28; simple categories 18-22
- min_subject_of: therapeutic claims (SPF, anti-acne, anti-aging, pH-balanced) need 3-4 reports; cosmetic 1-2; food 1
- min_variants: shade-heavy categories (makeup, lipstick) ≥6; size-based SKUs 2-3; single-SKU 1
- min_problem_graph: complex multi-concern categories 4-5; simple categories 2
- min_ingredient_benefit_graph: ingredient-heavy categories 3-4; light-formulation categories 2
- min_india_specific_additional_properties: categories tied to Indian climate/skin/diet 3-5; others 1-2
- requires_ctri_registration: TRUE only if category makes therapeutic claims requiring Clinical Trial Registry of India (SPF sunscreens, anti-acne, anti-fungal, anti-dandruff); cosmetic-only = FALSE
- requires_iso_test_standard: TRUE if category is typically validated against ISO standards (sunscreen ISO 24444, cosmetic ISO 22716, food ISO 22000, hair-color ISO 11930); FALSE for non-standardized categories
- required_regulatory_compliance_keys: minimum ["indianDrugsCosmetics"]; add "fda" + "eu" for international claims; add "bisCertification" if BIS-mandated; add "fssai" for ingestible
- required_additional_property_names: 12-25 buyer-relevant property names a consumer would compare across products in {cat_name}. Think category nature:
    sunscreen → SPF/PA Rating/Critical Wavelength/Broad Spectrum/UV Filter Count/White Cast/Photostable
    makeup → Shade Name/Shade Hex/Finish/Undertone/Pigmentation/Wear Time/Transfer-Proof/Smudge-Proof/Buildable Coverage/Applicator
    serum → Active Concentration/pH Level/Layering Order/Stripped Texture/Penetration Depth
    shampoo → Hair Type/Sulfate-Free/Color-Safe/Frequency of Use/Scalp Impact
    fragrance → Top Notes/Heart Notes/Base Notes/Longevity/Sillage/Concentration (EDT/EDP/Parfum)
    food/snacks → Nutrition/Allergens/Diet Suitability/Shelf Life/Storage Requirements
- category_specific_problem_vocabulary: 6-15 consumer concerns in domain language for {cat_name}. Examples:
    sunscreen → white cast, photoaging, tanning, sweat resistance, reapplication frequency
    makeup → shade matching for Indian skin tones, transfer to clothing, fading, applicator hygiene
    haircare → frizz, scalp dryness, color fade, breakage, dandruff
    fragrance → projection, longevity, indoor vs outdoor wear, seasonal suitability

Return ONLY valid JSON — the skeleton object itself, wrapped in:
{{
  "category": "{cat_slug}",
  "category_label": "{cat_name}",
  "schema_template": {{ ... full skeleton here ... }},
  "required_fields": ["name","description","brand","hasPart","mainEntity","subjectOf","additionalProperty","offers","alternateName","keywords"],
  "default_values": {{"availability": "https://schema.org/InStock", "priceCurrency": "INR", "inLanguage": "en-IN", "itemCondition": "https://schema.org/NewCondition"}},
  "eval_criteria": {{
    "min_faq_count": 33,
    "min_alternate_names": 13,
    "min_ingredient_parts": <int per guidance>,
    "min_additional_properties": <int per guidance>,
    "min_subject_of": <int per guidance>,
    "min_variants": <int per guidance>,
    "min_problem_graph": <int per guidance>,
    "min_ingredient_benefit_graph": <int per guidance>,
    "min_india_specific_additional_properties": <int per guidance>,
    "requires_ctri_registration": <bool per guidance>,
    "requires_iso_test_standard": <bool per guidance>,
    "required_regulatory_compliance_keys": [<list per guidance>],
    "required_additional_property_names": [<12-25 names per guidance, calibrated to {cat_name}>],
    "category_specific_problem_vocabulary": [<6-15 concerns per guidance, calibrated to {cat_name}>],
    "required_sections": ["hasPart","mainEntity","subjectOf","additionalProperty","ex:problemGraph","ex:ingredientBenefitGraph","skinTypeIndications","ecommerce"]
  }}
}}"""

    model = genai.GenerativeModel(
        f"models/{GEMINI_MODEL}",
        generation_config=genai.types.GenerationConfig(temperature=0.2),
    )
    response = model.generate_content(prompt)
    text = getattr(response, "text", "") or ""
    return _parse_json_response(text)


def eval_category_template(template_data: Dict[str, Any], cat_name: str) -> Dict[str, Any]:
    """Structural validation: does the template actually deliver what its eval_criteria require?

    Replaces the prior LLM-against-sunscreen-gold scoring (which always returned 10/10
    because every template that mimicked sunscreen structure passed regardless of
    category appropriateness). This version is deterministic, category-agnostic, fast,
    and catches concrete defects:
      - count thresholds unmet (each min_* requirement vs actual array length)
      - required_additional_property_names not present as PropertyValue names
      - required_sections missing from skeleton
    """
    skeleton = template_data.get("schema_template") or {}
    crit = template_data.get("eval_criteria") or {}
    issues: List[str] = []

    # ── Count checks: each min_* threshold vs actual array length ──
    count_checks = [
        ("hasPart",                    "min_ingredient_parts"),
        ("subjectOf",                  "min_subject_of"),
        ("additionalProperty",         "min_additional_properties"),
        ("ex:problemGraph",            "min_problem_graph"),
        ("ex:ingredientBenefitGraph",  "min_ingredient_benefit_graph"),
        ("hasVariant",                 "min_variants"),
        ("alternateName",              "min_alternate_names"),
    ]
    for section, crit_key in count_checks:
        required = crit.get(crit_key)
        if not isinstance(required, int) or required <= 0:
            continue
        v = skeleton.get(section)
        actual = len(v) if isinstance(v, list) else (1 if v else 0)
        if actual < required:
            issues.append(
                f"{section}: skeleton has {actual} entries, eval_criteria.{crit_key} requires {required}"
            )

    # ── FAQ count (nested under mainEntity) ──
    faq_required = crit.get("min_faq_count")
    if isinstance(faq_required, int) and faq_required > 0:
        me = skeleton.get("mainEntity") or {}
        faqs = me.get("mainEntity") if isinstance(me, dict) else None
        faq_actual = len(faqs) if isinstance(faqs, list) else 0
        if faq_actual < faq_required:
            issues.append(
                f"mainEntity.mainEntity (FAQ): skeleton has {faq_actual} entries, "
                f"eval_criteria.min_faq_count requires {faq_required}"
            )

    # ── required_additional_property_names — each must appear as a name in additionalProperty ──
    required_names = crit.get("required_additional_property_names") or []
    if isinstance(required_names, list) and required_names:
        actual_names = {
            (a.get("name") or "").strip().lower()
            for a in (skeleton.get("additionalProperty") or [])
            if isinstance(a, dict) and a.get("name")
        }
        missing_names = [
            n for n in required_names
            if isinstance(n, str) and n.strip().lower() not in actual_names
        ]
        if missing_names:
            issues.append(
                f"required_additional_property_names: skeleton missing "
                f"{len(missing_names)}/{len(required_names)} (missing: {missing_names[:8]})"
            )

    # ── required_sections — each must be a top-level key of the skeleton ──
    required_sections = crit.get("required_sections") or []
    missing_sections = (
        [s for s in required_sections if s not in skeleton]
        if isinstance(required_sections, list) else []
    )
    if missing_sections:
        issues.append(f"required_sections missing from skeleton: {missing_sections}")

    # ── Score: derive per-dimension ints from issue subset ──
    def _deduct(matchers: tuple) -> int:
        hits = sum(1 for iss in issues if any(m in iss for m in matchers))
        return max(0, 10 - hits)

    structural_completeness = _deduct(("required_sections",))
    category_adaptation     = _deduct(("required_additional_property_names",))
    depth_of_nested_structures = _deduct(("hasPart", "ex:problemGraph", "ex:ingredientBenefitGraph"))
    eval_criteria_strictness = _deduct(("eval_criteria.min_",))
    citation_infrastructure = _deduct(("externalCitations", "subjectOf"))
    overall = max(0, 10 - len(issues))
    passed = len(issues) == 0

    return {
        "overall": float(overall),
        "passed": passed,
        "structural_completeness": structural_completeness,
        "category_adaptation": category_adaptation,
        "depth_of_nested_structures": depth_of_nested_structures,
        "eval_criteria_strictness": eval_criteria_strictness,
        "citation_infrastructure": citation_infrastructure,
        "issues": issues,
        "suggestions": [],
        "missing_sections": missing_sections,
    }


def retrieve_batch_results(job_id: str) -> Dict[str, Dict[str, Any]]:
    """Download and parse batch output JSONL from GCS.

    Returns a dict mapping custom_id (canonical product slug) to parsed LLM fields.
    """
    output_prefix = f"schema-writer/batch-output/{job_id}/"
    client = gcs_storage.Client()
    bucket = client.bucket(BATCH_GCS_BUCKET)

    results = {}
    blobs = list(bucket.list_blobs(prefix=output_prefix))
    for blob in blobs:
        if not blob.name.endswith(".jsonl"):
            continue
        content = blob.download_as_text()
        for line in content.strip().split("\n"):
            if not line.strip():
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue

            custom_id = entry.get("custom_id", "")
            response = entry.get("response", {})

            # Extract text from the Vertex AI batch response structure
            text = ""
            candidates = response.get("candidates", [])
            if candidates:
                parts = candidates[0].get("content", {}).get("parts", [])
                if parts:
                    text = parts[0].get("text", "")

            parsed = _parse_json_response(text)
            if parsed:
                results[custom_id] = parsed

    print(f"  Retrieved {len(results)} batch results from GCS.")
    return results
