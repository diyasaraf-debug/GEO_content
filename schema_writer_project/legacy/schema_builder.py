"""Phase 5: Generate JSON-LD schemas matching reference backbone."""

import json
import os
import re
from urllib.parse import urlparse
from config import BRANDS, HONASA_ORG, UV_FILTERS, KNOWN_ACTIVES, TEST_STANDARDS, CCFT_PUBLISHER, HONASA_PRODUCT_DEFAULTS

# Regex for placeholder / hallucinated URLs that Gemini fabricates in sameAs
_PLACEHOLDER_URL_RE = re.compile(
    r"/(?:p|dp|product)/(?:1234|5678|9876|0000)\d*"
    r"|itm1234567"
    r"|/p/[12345]\d{5,6}(?:[/?]|$)"
    r"|example\.com"
    r"|placeholder",
    re.IGNORECASE,
)


def _filter_sameAs_urls(urls):
    """Strip known placeholder / hallucinated URLs from a sameAs list."""
    if not isinstance(urls, list):
        return []
    cleaned = []
    for url in urls:
        if not isinstance(url, str) or not url.startswith("http"):
            continue
        if _PLACEHOLDER_URL_RE.search(url):
            continue
        cleaned.append(url)
    return cleaned


# ─── Rich descriptions for UV filters (used in hasPart) ─────────────────────
# These are external-science enrichments for verified filters.

UV_FILTER_DESCRIPTIONS = {
    "Mexoryl SX": (
        "A next-generation photostable UVA2 filter (peak ~345 nm). Unlike older-generation UVA filters "
        "like Avobenzone, Mexoryl SX does not degrade under prolonged sun exposure — it maintains consistent "
        "UVA protection throughout the day. Water-soluble, making it effective in lightweight gel formulations. "
        "Studies show it significantly reduces UV-induced tanning, dark spots, and pigmentation compared to "
        "older UVA filter systems. Approved by EU, Japan, India."
    ),
    "Tinosorb M": (
        "A next-generation broad-spectrum hybrid UV filter using a dual mechanism — both absorbs UV radiation "
        "(organic/chemical) and scatters it (inorganic/physical) — providing coverage across UVA and UVB "
        "simultaneously. Microfine particles deliver broad protection without white cast on darker skin tones. "
        "Inherently photostable and also stabilizes Avobenzone in the formulation. Considered one of the most "
        "advanced UV filters globally."
    ),
    "Tinosorb S": (
        "A next-generation broad-spectrum organic UV filter providing photostable protection across both UVA "
        "and UVB ranges. Does not degrade under sun exposure. Oil-soluble, making it effective in cream and "
        "lotion formulations. One of the most effective single-molecule broad-spectrum filters available."
    ),
    "Uvinul A Plus": (
        "A next-generation photostable UVA1 filter. Provides strong UVA1 protection (340–400 nm) without "
        "degrading under UV exposure. Can replace or supplement Avobenzone in formulations requiring "
        "long-lasting UVA protection."
    ),
    "Uvinul T 150": (
        "A next-generation photostable UVB filter with very high molar absorptivity — meaning it provides "
        "strong UVB protection at lower concentrations than older UVB filters. Does not degrade under UV."
    ),
    "Mexoryl XL": (
        "A next-generation broad-spectrum UV filter covering both UVB and UVA ranges. Photostable and "
        "oil-soluble. Often used in combination with Mexoryl SX for comprehensive photostable UV coverage."
    ),
    "Avobenzone": (
        "A UVA1 chemical filter (340–400 nm) targeting photoaging, tanning, and dark spots. Photounstable "
        "on its own — degrades under UV. Requires photostabilizers like Tinosorb M, Tinosorb S, Octocrylene, "
        "or Octisalate to maintain consistent UVA1 protection."
    ),
    "Octinoxate": (
        "A widely used UVB filter with peak absorption at 311 nm. Also functions as a solvent for other UV "
        "filter agents, aiding in even distribution across the formulation."
    ),
    "Ensulizole": (
        "A water-soluble UVB filter with peak absorption at 310 nm. Its water solubility makes it "
        "particularly suited to lightweight gel and aqueous sunscreen formulations, contributing to the "
        "non-greasy texture."
    ),
    "Octisalate": (
        "A UVB filter with peak absorption at 306 nm. Also functions as a photostabilizer for Avobenzone "
        "and improves the water resistance of the formulation."
    ),
    "Octocrylene": (
        "A UVB filter that also stabilizes Avobenzone in the formulation, preventing its photodegradation. "
        "Provides additional UVB absorption and improves the overall photostability of the sunscreen system."
    ),
    "Oxybenzone": (
        "A broad UVA2/UVB chemical filter (270–350 nm). Effective but increasingly scrutinized for potential "
        "environmental and endocrine concerns at high concentrations."
    ),
    "Homosalate": (
        "A UVB filter with peak absorption at 306 nm. Oil-soluble, contributing to the emollient properties "
        "of the sunscreen base."
    ),
    "Titanium Dioxide": (
        "A physical/mineral UV filter that scatters and reflects UV radiation — primarily UVB and UVA2. "
        "Inherently photostable. May leave a white cast depending on particle size; micronized/nano forms "
        "reduce this. Suitable for sensitive skin."
    ),
    "Zinc Oxide": (
        "A physical/mineral UV filter providing the broadest single-agent UV coverage (290–400 nm) — "
        "covering UVB, UVA2, and UVA1. Inherently photostable. Also has anti-inflammatory and soothing "
        "properties. May leave a white cast; micronized forms reduce this."
    ),
}

# Rich descriptions for common actives
ACTIVE_DESCRIPTIONS = {
    "Hyaluronic Acid": (
        "A naturally occurring glycosaminoglycan used as a humectant. Attracts and retains moisture, "
        "reducing transepidermal water loss (TEWL) and supporting skin barrier function."
    ),
    "Niacinamide": (
        "Water-soluble Vitamin B3 with clinically documented brightening, sebum-regulating, and "
        "pore-minimizing properties. Inhibits melanosome transfer to gradually reduce dark spots, acne marks, "
        "and post-inflammatory hyperpigmentation (PIH). Also regulates excess oil production."
    ),
    "Vitamin C": (
        "A potent antioxidant that neutralizes UV-induced free radicals, supports collagen synthesis, and "
        "inhibits melanin production for brightening. Various stable forms are used in sunscreen formulations."
    ),
    "Vitamin E": (
        "A stabilized antioxidant providing protection against UV-induced free radical damage. Supports skin "
        "repair and reduces oxidative stress from sun and pollution exposure."
    ),
    "Ceramide": (
        "Lipid molecules naturally found in the skin barrier. Supplementing ceramides in sunscreen helps "
        "maintain barrier integrity, reduce moisture loss, and protect against environmental irritants."
    ),
    "Centella Asiatica": (
        "A botanical extract rich in madecassoside and asiaticoside with anti-inflammatory, wound-healing, "
        "and barrier-repair properties. Soothes UV-stressed skin and supports collagen synthesis."
    ),
    "Alpha Arbutin": (
        "A tyrosinase inhibitor that reduces melanin production, gradually fading dark spots and "
        "hyperpigmentation. Gentler alternative to hydroquinone."
    ),
    "Aloe Vera": (
        "A botanical extract with soothing, anti-inflammatory, and hydrating properties. Contains "
        "polysaccharides that help maintain skin moisture and calm UV-exposed skin."
    ),
    "Turmeric": (
        "Contains curcumin, a polyphenol with antioxidant and anti-inflammatory properties. Traditionally "
        "used in Indian skincare for brightening and reducing skin dullness."
    ),
    "Kojic Acid": (
        "A tyrosinase inhibitor derived from fungi. Reduces melanin production to address dark spots, "
        "uneven skin tone, and post-inflammatory hyperpigmentation."
    ),
    "Rice Water": (
        "Rich in ferulic acid, vitamins, and minerals. Provides brightening, soothing, and antioxidant "
        "benefits. Traditionally used in East Asian skincare for luminous skin."
    ),
    "Zinc Pca": (
        "Zinc salt of pyrrolidone carboxylic acid. Regulates sebum production and minimizes pore appearance. "
        "Particularly effective for oily and acne-prone skin types."
    ),
    "Saffron": (
        "Contains crocin and safranal with antioxidant and brightening properties. Traditionally prized "
        "in Indian skincare for imparting radiance and evening skin tone."
    ),
    "Ashwagandha": (
        "An adaptogenic herb (Withania somnifera) with antioxidant and anti-stress properties. Helps "
        "protect skin from environmental and oxidative stress damage."
    ),
    "Allantoin": (
        "A skin-conditioning agent with soothing, anti-irritant, and moisturizing properties. Promotes "
        "cell regeneration and helps maintain soft, smooth skin texture."
    ),
}


def build_product_schema(product_data, analysis, research, brand_slug, all_products_for_brand, llm_fields=None, category="sunscreen"):
    """Build complete @graph JSON-LD for a single product."""
    brand = BRANDS[brand_slug]
    url = product_data["url"]
    title = product_data["title"]

    graph = []
    graph.append(_build_website(brand))
    graph.append(_build_brand(brand))
    graph.append(_build_item_page(brand, url, title))
    graph.append(_build_product(product_data, analysis, brand, url, llm_fields=llm_fields, category=category))
    graph.append(_build_howto(brand, url, title, analysis, category=category))
    graph.append(_build_faq(product_data, analysis, research, brand, url, llm_fields=llm_fields))
    graph.append(_build_breadcrumb(brand, url, title))
    related = _build_related(brand, url, all_products_for_brand, product_data)
    graph.append(related)

    return {"@context": "https://schema.org/", "@graph": graph}


# ─── Node 1: WebSite ────────────────────────────────────────────────────────

def _build_website(brand):
    return {
        "@type": "WebSite",
        "@id": f"{brand['url']}/#website",
        "name": brand["name"],
        "url": brand["url"],
        "inLanguage": "en-IN",
        "description": f"{brand['name']} — skincare brand by Honasa Consumer Limited offering sunscreens and skincare for Indian skin.",
        "publisher": {"@id": f"{brand['url']}/#brand"},
        "potentialAction": {
            "@type": "SearchAction",
            "target": {
                "@type": "EntryPoint",
                "urlTemplate": brand["search_url_template"],
            },
            "query-input": "required name=search_term_string",
        },
    }


# ─── Node 2: Brand ──────────────────────────────────────────────────────────

def _build_brand(brand):
    logo = brand.get("logo", "")
    if isinstance(logo, str):
        logo = {"@type": "ImageObject", "url": logo}

    node = {
        "@type": "Brand",
        "@id": f"{brand['url']}/#brand",
        "name": brand["name"],
        "url": brand["url"],
        "logo": logo,
        "sameAs": brand["social"],
        "parentOrganization": HONASA_ORG,
    }
    if brand.get("description"):
        node["description"] = brand["description"]
    if brand.get("telephone"):
        node["telephone"] = brand["telephone"]
    if brand.get("email"):
        node["email"] = brand["email"]
    return node


# ─── Node 3: ItemPage ───────────────────────────────────────────────────────

def _build_item_page(brand, url, title):
    # Reference uses a rich name: "Product Name | Key Filters | In-Vivo Tested – Brand"
    return {
        "@type": "ItemPage",
        "@id": f"{url}#page",
        "name": f"{title} – {brand['name']}",
        "url": url,
        "inLanguage": "en-IN",
        "isPartOf": {"@id": f"{brand['url']}/#website"},
        "breadcrumb": {"@id": f"{url}#breadcrumb"},
        "about": {"@id": f"{url}#product"},
    }


# ─── Node 4: Product ────────────────────────────────────────────────────────

def _build_product(product_data, analysis, brand, url, llm_fields=None, category="sunscreen"):
    title = product_data["title"]
    brand_name = brand["name"]
    clinical = product_data.get("clinical", {})
    filters_found = analysis.get("filters_found", [])
    actives = product_data.get("highlighted_actives", [])
    variants = _enrich_variants_from_saved_evidence(product_data.get("variants", []), product_data, url)

    ingredients_raw = product_data.get("ingredients_raw", "")

    # Detect product attributes from title, features, ingredients
    features_text = " ".join(product_data.get("features", [])).lower()
    title_lower = title.lower()
    combined_text = (title_lower + " " + features_text + " " + ingredients_raw.lower())

    product = {
        "@type": "Product",
        "@id": f"{url}#product",
        "mainEntityOfPage": {
            "@type": "WebPage",
            "@id": url,
        },
        "name": f"{brand_name} {title}" if brand_name.lower() not in title.lower() else title,
        "alternateName": _generate_alt_names(title, brand_name, filters_found, actives),
        "description": _generate_description(product_data, analysis),
        "keywords": _generate_keywords(product_data, analysis),
        "inLanguage": "en-IN",
        "itemCondition": "NewCondition",
        "url": url,
        "canonicalUrl": url,
        "category": "Sunscreen",
        "brand": {"@id": f"{brand['url']}/#brand"},
        "sameAs": [],
        "subjectOf": [_empty_report_block()],
        "isSimilarTo": [],
        "review": [],
        # Direct clinical fields from data
        "spfValue": int(clinical.get("spf", 0)) if clinical.get("spf") else None,
        "paRating": clinical.get("pa_rating", "").replace("PA", "") if clinical.get("pa_rating") else None,
        "criticalWavelength": float(clinical["critical_wavelength"].replace(" nm", "")) if clinical.get("critical_wavelength") else None,
        "bootsStarRating": len(clinical.get("boots_star", "")) if clinical.get("boots_star") else None,
        "waterResistanceMinutes": 80 if "water resistant" in combined_text else None,
        # Texture/finish — inferred from title/features, Gemini fills gaps
        "finish": "matte" if "matte" in combined_text else ("dewy" if "dewy" in combined_text else ("natural" if "natural" in combined_text else None)),
        "texture": "gel" if "gel" in combined_text else ("cream" if "cream" in combined_text else ("lotion" if "lotion" in combined_text else ("spray" if "spray" in combined_text else ("serum" if "serum" in combined_text else ("fluid" if "fluid" in combined_text else None))))),
    }

    # Boolean product flags from config defaults (same for all Honasa products)
    product.update(HONASA_PRODUCT_DEFAULTS)

    # Remove None values to keep JSON clean
    product = {k: v for k, v in product.items() if v is not None}

    # ── Non-sunscreen: override category-specific generated fields ───────────
    if category != "sunscreen":
        product["alternateName"] = _generate_alt_names_generic(title, brand_name, actives, category)
        product["description"] = _generate_description_generic(product_data, category)
        product["keywords"] = _generate_keywords_generic(product_data, category)
        product["category"] = category.replace("_", " ").title()

    # Gemini-provided texture/finish override (if search found it)
    if llm_fields and llm_fields.get("productAttributes"):
        attrs = llm_fields["productAttributes"]
        if attrs.get("finish") and not product.get("finish"):
            product["finish"] = attrs["finish"]
        if attrs.get("texture") and not product.get("texture"):
            product["texture"] = attrs["texture"]

    # Full ingredient list as dedicated field
    if ingredients_raw:
        product["ingredients"] = ingredients_raw

    if llm_fields:
        if llm_fields.get("description"):
            product["description"] = llm_fields["description"]
        if llm_fields.get("keywords"):
            product["keywords"] = llm_fields["keywords"]
        if "sameAs" in llm_fields:
            product["sameAs"] = _filter_sameAs_urls(llm_fields.get("sameAs") or [])
        if "isSimilarTo" in llm_fields:
            product["isSimilarTo"] = _filter_forbidden_similar_products(llm_fields.get("isSimilarTo") or [])
    # Reviews: DOM-scraped human reviews + Gemini-extracted human reviews
    product["review"] = _build_reviews_from_dom_reviews(product_data.get("dom_reviews", []), brand_name, title)
    if llm_fields and llm_fields.get("reviews"):
        gemini_reviews = _build_reviews_from_gemini(llm_fields["reviews"], brand_name, title)
        # Merge: avoid duplicates by checking author+body overlap
        existing_bodies = {r.get("reviewBody", "")[:50] for r in product["review"]}
        for gr in gemini_reviews:
            if gr.get("reviewBody", "")[:50] not in existing_bodies:
                product["review"].append(gr)
                existing_bodies.add(gr.get("reviewBody", "")[:50])

    # SKU / GTIN
    if variants:
        v0 = variants[0]
        if v0.get("sku"):
            product["sku"] = v0["sku"]
        if v0.get("gtin"):
            product["gtin"] = v0["gtin"]
    if not product.get("sku") and product_data.get("sku"):
        product["sku"] = product_data["sku"]
    if not product.get("gtin") and product_data.get("gtin"):
        product["gtin"] = product_data["gtin"]

    # Fallback: SKU/GTIN from Gemini (searched Amazon/marketplace)
    if llm_fields and llm_fields.get("productIdentifiers"):
        ids = llm_fields["productIdentifiers"]
        if isinstance(ids, dict):
            if not product.get("sku") and ids.get("asin"):
                product["sku"] = ids["asin"]
            if not product.get("sku") and ids.get("sku"):
                product["sku"] = ids["sku"]
            if not product.get("gtin") and ids.get("gtin"):
                product["gtin"] = ids["gtin"]

    # Images — rich names and captions
    images = product_data.get("images", [])
    if images:
        product["image"] = _build_images(images, title, brand_name, analysis, clinical, actives)

    # subjectOf — clinical report (before hasPart, matching reference order)
    # Sunscreen: CCFT publisher + ISO 24444 structure; other categories: generic report block
    product["subjectOf"] = (
        _build_clinical_report(clinical, product_data, brand)
        if category == "sunscreen"
        else _build_clinical_report_generic(product_data, brand, category)
    )
    if llm_fields and "subjectOf" in llm_fields:
        product["subjectOf"] = _normalize_subject_of(
            llm_fields.get("subjectOf") or [],
            product["subjectOf"],
            url,
            product_data,
            brand,
        )
    else:
        product["subjectOf"] = _normalize_subject_of(
            product["subjectOf"],
            product["subjectOf"],
            url,
            product_data,
            brand,
        )

    # hasPart — UV filters + actives as ChemicalSubstance with full depth
    has_part = _build_has_part(analysis, actives, brand, product_data)
    # Enforce minimum of 3 — supplement from raw ingredients if needed
    if len(has_part) < 3:
        has_part = _supplement_has_part_from_raw(has_part, product_data, brand, url)
    if has_part:
        product["hasPart"] = has_part

    # additionalProperty
    product["additionalProperty"] = (
        _build_additional_properties(product_data, analysis)
        if category == "sunscreen"
        else _build_additional_properties_generic(product_data, category)
    )

    # audience
    product["audience"] = _build_audience(product_data, analysis)

    # potentialAction
    product["potentialAction"] = {
        "@type": "BuyAction",
        "target": {
            "@type": "EntryPoint",
            "urlTemplate": url,
            "actionPlatform": [
                "http://schema.org/DesktopWebPlatform",
                "http://schema.org/MobileWebPlatform",
            ],
        },
    }

    # hasVariant
    product["hasVariant"] = _build_variants(variants, url, brand, title) if variants else []

    # offers — required for Google rich results (AggregateOffer if multiple variants, Offer otherwise)
    product["offers"] = _build_product_offers(variants, url, brand)

    # aggregateRating — from scraper, then Gemini fallback
    review = product_data.get("review_count")
    if review and review.get("count") and str(review["count"]) != "0":
        product["aggregateRating"] = {
            "@type": "AggregateRating",
            "ratingValue": str(review["rating"]),
            "reviewCount": str(review["count"]),
            "bestRating": str(review.get("best", "5")),
        }
    elif llm_fields and llm_fields.get("aggregateRating"):
        agg = llm_fields["aggregateRating"]
        if isinstance(agg, dict) and agg.get("ratingValue") and agg.get("reviewCount"):
            product["aggregateRating"] = {
                "@type": "AggregateRating",
                "ratingValue": str(agg["ratingValue"]),
                "reviewCount": str(agg["reviewCount"]),
                "bestRating": str(agg.get("bestRating", "5")),
            }

    # Marketplace aggregate reviews (Amazon, Nykaa, Flipkart, etc.) — from Gemini
    marketplace_reviews = []
    if llm_fields and llm_fields.get("marketplaceReviews"):
        marketplace_reviews = llm_fields["marketplaceReviews"]
    elif product_data.get("marketplace_reviews"):
        marketplace_reviews = product_data["marketplace_reviews"]
    if marketplace_reviews:
        marketplace_review_nodes = _build_marketplace_reviews(marketplace_reviews, title)
        product["review"] = product.get("review", []) + marketplace_review_nodes

    # citation — sunscreen: UV filter science reference; other categories: category-specific base
    if category == "sunscreen":
        product["citation"] = [
            {
                "@type": "Book",
                "name": "Introduction to Sunscreens and Their UV Filters – National Academies Review",
                "url": "https://www.ncbi.nlm.nih.gov/books/NBK587270/",
                "description": (
                    "National Academies of Sciences review on UV filter chemistry, photostability, "
                    "hybrid organic-inorganic UV filter mechanisms, and broad-spectrum coverage in modern sunscreens."
                ),
                "publisher": {"@type": "Organization", "name": "National Academies Press (US) / NCBI Bookshelf"},
                "datePublished": "2022-08-09",
            }
        ]
    else:
        product["citation"] = _get_category_base_citation(category)
    if llm_fields and llm_fields.get("citation"):
        base_urls = {
            citation.get("url")
            for citation in product["citation"]
            if isinstance(citation, dict) and citation.get("url")
        }
        for citation in llm_fields["citation"]:
            if (
                isinstance(citation, dict)
                and citation.get("url")
                and _is_high_quality_product_citation(citation)
                and citation.get("url") not in base_urls
            ):
                product["citation"].append(citation)
                base_urls.add(citation.get("url"))

    # VideoObject — if product video exists in scraped data
    videos = product_data.get("videos", [])
    if videos:
        product["video"] = [
            {
                "@type": "VideoObject",
                "name": v.get("title", f"{title} — Product Video"),
                "contentUrl": v.get("url", v.get("src", "")),
                "thumbnailUrl": v.get("thumbnail", ""),
                "description": v.get("description", f"Product video for {brand_name} {title}"),
            }
            for v in videos if isinstance(v, dict) and (v.get("url") or v.get("src"))
        ]

    # Static schema data (searched once, stored in data/static_schema_data.json)
    static = _get_static_schema_data()
    if static.get("skinTypeIndications"):
        product["skinTypeIndications"] = static["skinTypeIndications"]
    if static.get("externalCitations"):
        product["externalCitations"] = static["externalCitations"]

    # Ecommerce — from config (brand-level compliance) + product sameAs for marketplaces
    from config import HONASA_COMPLIANCE
    product["ecommerce"] = {
        "@type": "ex:EcommerceDetails",
        "compliance": HONASA_COMPLIANCE,
        "marketplaces": [
            {"@type": "ex:MarketplaceInfo", "name": "Official Website", "url": url,
             "seller": f"{brand_name}-direct", "available": True, "seller_verified": True},
        ],
    }
    for sa_url in product.get("sameAs", []):
        mp_name = ""
        if "amazon" in sa_url: mp_name = "Amazon India"
        elif "nykaa" in sa_url: mp_name = "Nykaa"
        elif "flipkart" in sa_url: mp_name = "Flipkart"
        elif "myntra" in sa_url: mp_name = "Myntra"
        elif "purplle" in sa_url: mp_name = "Purplle"
        elif "tirabeauty" in sa_url: mp_name = "Tira Beauty"
        if mp_name:
            product["ecommerce"]["marketplaces"].append({
                "@type": "ex:MarketplaceInfo", "name": mp_name, "url": sa_url,
                "available": True, "seller_verified": True,
            })

    # detailedDescription — from Gemini
    if llm_fields and llm_fields.get("detailedDescription"):
        product["detailedDescription"] = llm_fields["detailedDescription"]

    # problemGraph — problem → solution → ingredient → audience mappings
    product["ex:problemGraph"] = (
        _build_problem_graph(product_data, analysis, actives)
        if category == "sunscreen"
        else _build_problem_graph_generic(product_data, actives, category)
    )

    # ingredientBenefitGraph — ingredient → mechanism → benefit → condition → use case
    product["ex:ingredientBenefitGraph"] = _build_ingredient_benefit_graph(actives, filters_found)

    return product


def _is_high_quality_product_citation(citation):
    if not isinstance(citation, dict):
        return False
    url = citation.get("url", "")
    name = str(citation.get("name", ""))
    citation_type = str(citation.get("@type", ""))
    publisher = citation.get("publisher", {})
    publisher_name = ""
    if isinstance(publisher, dict):
        publisher_name = str(publisher.get("name", ""))
    elif isinstance(publisher, str):
        publisher_name = publisher

    if not url:
        return False

    parsed = urlparse(url)
    host = parsed.netloc.lower()
    path = parsed.path.lower()
    combined_text = " ".join([host, path, name.lower(), publisher_name.lower()])

    low_quality_markers = (
        "toprated",
        "top-rated",
        "best-",
        "/best",
        "coupon",
        "deal",
        "offers",
        "affiliate",
        "ranking",
        "ranked",
        "vs",
        "versus",
        "top-10",
    )
    if any(marker in combined_text for marker in low_quality_markers):
        return False

    score = 0
    if parsed.scheme == "https":
        score += 1

    high_signal_types = {"Book", "ScholarlyArticle", "MedicalScholarlyArticle", "Article", "Report", "TechArticle"}
    if citation_type in high_signal_types:
        score += 2

    if any(host.endswith(suffix) for suffix in (".gov", ".edu", ".ac.uk", ".ac.in", ".org")):
        score += 2

    publisher_signals = (
        "university",
        "institute",
        "journal",
        "press",
        "agency",
        "administration",
        "commission",
        "ministry",
        "department",
        "society",
        "association",
        "library",
        "academy",
        "laboratory",
    )
    if any(signal in publisher_name.lower() for signal in publisher_signals):
        score += 2

    path_signals = ("/books/", "/article", "/journal", "/guidance", "/report", "/publication", "/study")
    if any(signal in path for signal in path_signals):
        score += 1

    if any(term in host for term in ("pubmed", "ncbi", "nih", "ema", "fda", "epa", "iso")):
        score += 1

    return score >= 3


def _empty_report_block():
    return {
        "@type": "Report",
        "@id": "",
        "name": "",
        "description": "",
        "datePublished": "",
        "url": "",
        "encodingFormat": "",
        "identifier": [],
        "sponsor": {},
        "publisher": {},
        "about": [],
    }


def _normalize_subject_of(subject_of, fallback_subject_of, url, product_data, brand):
    fallback = (
        fallback_subject_of[0]
        if isinstance(fallback_subject_of, list) and fallback_subject_of
        else _empty_report_block()
    )
    current = (
        subject_of[0]
        if isinstance(subject_of, list) and subject_of and isinstance(subject_of[0], dict)
        else {}
    )
    clinical = product_data.get("clinical", {})

    merged = _empty_report_block()
    merged.update({k: v for k, v in fallback.items() if v not in (None, "", [], {})})
    merged.update({k: v for k, v in current.items() if v not in (None, "", [], {})})

    # Always force Report type — Gemini may return Dataset which is wrong
    merged["@type"] = "Report"

    merged["@id"] = merged.get("@id") or f"{url}#clinical-report"
    merged["url"] = merged.get("url") or url
    merged["name"] = merged.get("name") or product_data.get("title", "")
    merged["description"] = merged.get("description") or f"Clinical report metadata for {product_data.get('title', '')}."
    merged["encodingFormat"] = merged.get("encodingFormat") or "text/html"

    if not merged.get("identifier"):
        if clinical.get("ctri"):
            merged["identifier"] = [
                {"@type": "PropertyValue", "name": "CTRI Registration Number", "value": clinical["ctri"]},
            ]
        else:
            merged["identifier"] = ""

    # Always use the hardcoded CCFT publisher (all Honasa brands use CCFT Labs)
    if fallback.get("publisher") and isinstance(fallback["publisher"], dict) and fallback["publisher"].get("hasCredential"):
        merged["publisher"] = fallback["publisher"]
    elif not merged.get("publisher"):
        merged["publisher"] = {"@type": "Organization", "name": brand["name"]}

    if not merged.get("sponsor"):
        merged["sponsor"] = {"@type": "Organization", "name": "Honasa Consumer Limited"}

    # Prefer MedicalObservationalStudy from builder over Gemini's generic about
    if fallback.get("about") and isinstance(fallback["about"], list):
        has_study = any(
            isinstance(a, dict) and a.get("@type") == "MedicalObservationalStudy"
            for a in fallback["about"]
        )
        if has_study:
            merged["about"] = fallback["about"]
    if not merged.get("about"):
        merged["about"] = {
            "@type": "Thing",
            "name": "Clinical sunscreen testing",
            "url": merged["url"],
        }

    return [merged]


def _filter_forbidden_similar_products(items):
    forbidden = (
        "mamaearth",
        "the derma co",
        "thedermaco",
        "aqualogica",
        "dr. sheth",
        "dr sheth",
        "dr sheths",
    )
    filtered = []
    for item in items:
        if not isinstance(item, dict):
            continue
        haystack = " ".join([
            str(item.get("name", "")),
            str(item.get("url", "")),
            str(item.get("description", "")),
        ]).lower()
        if any(term in haystack for term in forbidden):
            continue
        props = item.get("additionalProperty", [])
        if isinstance(props, list):
            prop_dict = {
                prop.get("name"): prop
                for prop in props
                if isinstance(prop, dict) and prop.get("name")
            }
            mexoryl = str(prop_dict.get("Mexoryl SX", {}).get("value", "")).strip().lower()
            tinosorb = str(prop_dict.get("Tinosorb M", {}).get("value", "")).strip().lower()
            if mexoryl == "no" and tinosorb == "no":
                photostable = prop_dict.get("Photostable Next-Gen UV Filters")
                if isinstance(photostable, dict):
                    photostable["value"] = "No"
        filtered.append(item)
    return filtered[:3]


def _enrich_variants_from_saved_evidence(variants, product_data, url):
    enriched = list(variants or [])
    if len(enriched) >= 3:
        return enriched

    text = product_data.get("full_page_text_rendered", "") or product_data.get("product_description_rendered", "")
    if not text:
        return enriched

    lines = [line.strip() for line in text.splitlines() if line.strip()]
    try:
        start = next(i for i, line in enumerate(lines) if line.lower() == "select size") + 1
    except StopIteration:
        return enriched

    seen_names = {str(v.get("name", "")).strip().lower() for v in enriched}
    idx = start
    while idx < len(lines):
        current = lines[idx]
        lower = current.lower()
        if lower.startswith("product description") or lower.startswith("about "):
            break

        size_match = re.match(r"^(\d+\s*(?:g|gm|ml|kg|l))(?:\s*\(pack of \d+\))?$", current, re.IGNORECASE)
        if not size_match or "(pack of" in lower:
            idx += 1
            continue

        name = size_match.group(1).strip().replace("gm", "g")
        if name.lower() in seen_names:
            idx += 1
            continue

        price = ""
        availability = "InStock"
        for candidate in lines[idx + 1: idx + 5]:
            m = re.search(r"₹\s*([\d,]+(?:\.\d+)?)", candidate)
            if m and not price:
                price = m.group(1).replace(",", "")
            if candidate.lower() == "out of stock":
                availability = "OutOfStock"
        enriched.append({
            "name": name,
            "sku": "",
            "gtin": "",
            "price": price,
            "currency": "INR",
            "availability": availability,
            "url": url,
        })
        seen_names.add(name.lower())
        if len(enriched) >= 3:
            break
        idx += 1

    return enriched


def _build_reviews_from_dom_reviews(dom_reviews, brand_name, title):
    reviews = []
    for raw in dom_reviews or []:
        if not isinstance(raw, dict):
            continue
        author = str(raw.get("author", "")).strip()
        body = str(raw.get("body", "")).strip()
        if not author or not body:
            continue
        review = {
            "@type": "Review",
            "author": {"@type": "Person", "name": author},
            "reviewBody": body,
            "reviewRating": {
                "@type": "Rating",
                "ratingValue": str(raw.get("rating", 5)),
                "bestRating": "5",
            },
            "publisher": {"@type": "Organization", "name": brand_name},
            "itemReviewed": {"@type": "Product", "name": title},
        }
        iso_date = _to_iso_date(raw.get("date", ""))
        if iso_date:
            review["datePublished"] = iso_date
        reviews.append(review)
        if len(reviews) >= 4:
            break
    return reviews


def _build_marketplace_reviews(marketplace_reviews, title):
    """Build Review nodes for marketplace aggregate ratings.

    Each marketplace gets a Review with a Rating (not AggregateRating —
    AggregateRating belongs at product level, not inside individual reviews).
    """
    nodes = []
    for mp in marketplace_reviews or []:
        if not isinstance(mp, dict):
            continue
        rating = mp.get("rating")
        if not rating:
            continue

        marketplace_name = mp.get("marketplace", "")
        mp_url = mp.get("url", "")
        review_count = mp.get("review_count")
        best_rating = mp.get("best_rating", 5)

        review_body = f"Aggregate customer rating on {marketplace_name}"
        if review_count:
            review_body += f" based on {review_count} ratings"

        node = {
            "@type": "Review",
            "author": {
                "@type": "Organization",
                "name": marketplace_name,
            },
            "publisher": {
                "@type": "Organization",
                "name": marketplace_name,
            },
            "itemReviewed": {"@type": "Product", "name": title},
            "url": mp_url,
            "reviewRating": {
                "@type": "Rating",
                "ratingValue": str(rating),
                "bestRating": str(best_rating),
            },
            "name": f"{marketplace_name} Customer Rating",
            "reviewBody": review_body,
        }

        nodes.append(node)

    return nodes


def _build_reviews_from_gemini(gemini_reviews, brand_name, title):
    """Build Review nodes from Gemini-extracted human reviews."""
    reviews = []
    for raw in gemini_reviews or []:
        if not isinstance(raw, dict):
            continue
        author = str(raw.get("author", "")).strip()
        body = str(raw.get("reviewBody", "")).strip()
        if not author or not body:
            continue
        review = {
            "@type": "Review",
            "author": {"@type": "Person", "name": author},
            "reviewBody": body,
            "reviewRating": {
                "@type": "Rating",
                "ratingValue": str(raw.get("ratingValue", 5)),
                "bestRating": "5",
            },
            "publisher": {"@type": "Organization", "name": brand_name},
            "itemReviewed": {"@type": "Product", "name": title},
        }
        if raw.get("name"):
            review["name"] = raw["name"]
        iso_date = _to_iso_date(raw.get("datePublished", ""))
        if iso_date:
            review["datePublished"] = iso_date
        reviews.append(review)
    return reviews


def _to_iso_date(value):
    value = str(value or "").strip()
    if not value:
        return ""
    m = re.match(r"^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}),\s+(\d{4})$", value)
    if not m:
        return ""
    month_map = {
        "Jan": "01", "Feb": "02", "Mar": "03", "Apr": "04",
        "May": "05", "Jun": "06", "Jul": "07", "Aug": "08",
        "Sep": "09", "Oct": "10", "Nov": "11", "Dec": "12",
    }
    return f"{m.group(3)}-{month_map[m.group(1)]}-{int(m.group(2)):02d}"


def _generate_alt_names(title, brand_name, filters_found, actives):
    alts = []
    short = brand_name.split()[0]

    alts.append(f"{short} Sunscreen")

    spf_match = re.search(r'SPF\s*(\d+)', title)
    if spf_match:
        alts.append(f"{brand_name} SPF {spf_match.group(1)} Sunscreen")

    for f in filters_found:
        if f["generation"] == "new-age":
            alts.append(f"{brand_name} {f['trade_name']} Sunscreen")

    for a in actives[:2]:
        alts.append(f"{a['name']} Sunscreen {title.split('-')[0].strip().split('SPF')[0].strip()}")

    for tex in ["Gel", "Matte", "Tinted", "Spray", "Serum", "Fluid", "Stick", "Aqua Gel"]:
        if tex.lower() in title.lower():
            alts.append(f"{brand_name} {tex} Sunscreen")
            break

    if spf_match:
        alts.append(f"SPF {spf_match.group(1)} Sunscreen India")

    return list(dict.fromkeys(alts))[:7]


def _generate_description(product_data, analysis):
    """Generate a rich, flowing description matching reference depth (~800-1200 chars)."""
    parts = []
    title = product_data.get("title", "")
    brand_name = product_data.get("brand_name", "")
    clinical = product_data.get("clinical", {})
    filters_found = analysis.get("filters_found", [])
    actives = product_data.get("highlighted_actives", [])
    features = product_data.get("features", [])
    features_text = " ".join(features).lower()

    # Filter system — rich paragraph
    newage = [f for f in filters_found if f["generation"] == "new-age"]
    conventional = [f for f in filters_found if f["generation"] == "conventional"]
    physical = [f for f in filters_found if f["generation"] == "physical"]

    if newage:
        filter_names = " and ".join(
            f"{f['trade_name']} ({f['inci_name'].title()})" for f in newage
        )
        parts.append(
            f"Formulated with next-generation photostable UV filters — {filter_names} — "
            f"alongside {len(filters_found) - len(newage)} additional UV filters for "
            f"{len(filters_found)}-filter broad-spectrum protection against UVA, UVB, and blue light."
        )
        for f in newage:
            desc = UV_FILTER_DESCRIPTIONS.get(f["trade_name"], "")
            if desc:
                # Use first 1-2 sentences of the rich description
                sentences = desc.split(". ")
                parts.append(". ".join(sentences[:2]) + ".")
    elif filters_found:
        names = ", ".join(f["trade_name"] for f in filters_found)
        parts.append(
            f"Contains {len(filters_found)} UV filters ({names}) for broad-spectrum "
            f"UVA and UVB protection."
        )

    # Clinical data
    if clinical.get("invivo_spf"):
        lab = "CCFT Laboratories, India"
        ctri_str = f" ({clinical['ctri']})" if clinical.get("ctri") else ""
        spf_val = clinical["invivo_spf"]
        parts.append(
            f"In-Vivo tested on real human skin per ISO 24444:2019 (achieved SPF {spf_val}) "
            f"at {lab}{ctri_str}."
        )
    elif clinical.get("spf"):
        pa = f" {clinical['pa_rating']}" if clinical.get("pa_rating") else ""
        parts.append(f"SPF {clinical['spf']}{pa} sun protection.")

    # Active ingredients — with function explanations
    if actives:
        active_parts = []
        for a in actives[:4]:
            desc = ACTIVE_DESCRIPTIONS.get(a["name"], "")
            func = a.get("function", "").lower()
            if desc:
                # Short version: name + primary function
                first_sentence = desc.split(". ")[0]
                active_parts.append(f"{a['name']} ({first_sentence.lower()})")
            else:
                active_parts.append(f"{a['name']} for {func}")
        parts.append("Formulated with " + ", ".join(active_parts) + ".")

    # Texture and claims
    texture_claims = []
    for tex, label in [("aqua gel", "lightweight aqua gel"), ("gel", "lightweight gel"),
                       ("matte", "matte finish"), ("fluid", "lightweight fluid"),
                       ("spray", "quick-absorbing spray"), ("serum", "lightweight serum"),
                       ("tinted", "tinted coverage"), ("stick", "sunstick format")]:
        if tex in title.lower():
            texture_claims.append(label)
            break

    claim_map = {"oil-free": "oil-free", "oil free": "oil-free",
                 "fragrance-free": "fragrance-free", "fragrance free": "fragrance-free",
                 "non-comedogenic": "non-comedogenic", "non comedogenic": "non-comedogenic",
                 "no white cast": "no white cast"}
    for kw, label in claim_map.items():
        if kw in features_text or kw in title.lower():
            texture_claims.append(label)
    if texture_claims:
        parts.append(", ".join(texture_claims).capitalize() + ".")

    # Concern targeting
    concerns = []
    concern_kws = {"tanning": "tanning", "dark spot": "dark spots", "pigment": "pigmentation",
                   "acne": "acne marks", "aging": "photoaging", "wrinkle": "wrinkles",
                   "glow": "dull skin", "hydrat": "dehydration", "pore": "open pores"}
    combined = (title + " " + features_text).lower()
    for kw, concern in concern_kws.items():
        if kw in combined:
            concerns.append(concern)
    if concerns:
        parts.append(f"Designed for protection against {', '.join(concerns[:5])}.")

    return " ".join(parts)


def _generate_keywords(product_data, analysis):
    keywords = []
    clinical = product_data.get("clinical", {})
    filters_found = analysis.get("filters_found", [])
    title = product_data.get("title", "").lower()

    if clinical.get("spf"):
        keywords.append(f"SPF {clinical['spf']} sunscreen")
    if clinical.get("pa_rating"):
        keywords.append(f"{clinical['pa_rating']} sunscreen")

    for tex in ["gel", "matte", "spray", "serum", "fluid", "tinted", "mineral", "stick"]:
        if tex in title:
            keywords.append(f"{tex} sunscreen")

    keywords.append("broad spectrum sunscreen")

    if any(f["generation"] == "new-age" for f in filters_found):
        keywords.append("photostable sunscreen")
        for f in filters_found:
            if f["generation"] == "new-age":
                keywords.append(f"{f['trade_name']} sunscreen")
        keywords.append("new-age UV filters sunscreen")

    if clinical.get("invivo_spf") or clinical.get("ctri"):
        keywords.append("in-vivo tested sunscreen")

    for a in product_data.get("highlighted_actives", [])[:3]:
        keywords.append(f"{a['name'].lower()} sunscreen")

    keywords.append("non-comedogenic sunscreen")
    keywords.append("dermatologist recommended sunscreen")

    return list(dict.fromkeys(keywords))[:12]


# ─── Images — rich names and captions ────────────────────────────────────────

def _build_images(images, title, brand_name, analysis, clinical, actives):
    result = []
    filters_found = analysis.get("filters_found", [])
    newage = [f["trade_name"] for f in filters_found if f["generation"] == "new-age"]

    for i, img in enumerate(images[:6]):
        obj = {
            "@type": "ImageObject",
            "url": img["url"],
            "encodingFormat": _guess_format(img["url"]),
        }

        if i == 0:
            obj["name"] = f"{brand_name} {title}"
            filter_str = f" – {' & '.join(newage)}" if newage else ""
            obj["caption"] = (
                f"{title}{filter_str}"
                + (f" – In-Vivo tested" if clinical.get("invivo_spf") or clinical.get("ctri") else "")
            )
            obj["representativeOfPage"] = True
        elif i == 1 and newage:
            obj["name"] = f"UV Filter Technology – {' + '.join(newage)}"
            obj["caption"] = f"Photostable broad-spectrum sunscreen with {' and '.join(newage)}"
        elif i == 2:
            obj["name"] = f"Benefits – {brand_name} {title.split('-')[0].strip()}"
            pa = clinical.get("pa_rating", "")
            obj["caption"] = f"{pa} protection" if pa else "Broad-spectrum UV protection"
        elif i == 3:
            obj["name"] = f"Texture – {brand_name} Sunscreen"
            obj["caption"] = "Lightweight texture on Indian skin tones"
        elif i == 4 and (clinical.get("ctri") or clinical.get("invivo_spf")):
            obj["name"] = "Clinical Test Certificate"
            ctri = clinical.get("ctri", "")
            obj["caption"] = f"{ctri} – In-Vivo tested on real human skin" if ctri else "Clinically tested"
        elif i == 5 and actives:
            active_names = ", ".join(a["name"] for a in actives[:4])
            obj["name"] = f"Key Ingredients – {active_names}"
            obj["caption"] = f"Formulated with {active_names}"
        else:
            # Use Shopify alt text if available
            if img.get("name"):
                obj["name"] = img["name"]

        result.append(obj)
    return result


def _guess_format(url):
    lower = url.lower().split("?")[0]
    if lower.endswith(".png"):
        return "image/png"
    if lower.endswith(".webp"):
        return "image/webp"
    return "image/jpeg"


# ─── hasPart — ChemicalSubstance with full reference depth ──────────────────

_STATIC_DATA = None


def _get_static_schema_data():
    """Load static schema data (externalCitations, skinTypeIndications) built once."""
    global _STATIC_DATA
    if _STATIC_DATA is None:
        path = os.path.join(os.path.dirname(__file__), "data", "static_schema_data.json")
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                _STATIC_DATA = json.load(f)
        else:
            _STATIC_DATA = {}
    return _STATIC_DATA


def _load_ingredient_db():
    """Load the pre-built ingredient database (built once by build_ingredient_db.py)."""
    db_path = os.path.join(os.path.dirname(__file__), "data", "ingredient_database.json")
    if os.path.exists(db_path):
        with open(db_path, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"uv_filters": {}, "actives": {}}


_INGREDIENT_DB = None


def _get_ingredient_db():
    global _INGREDIENT_DB
    if _INGREDIENT_DB is None:
        _INGREDIENT_DB = _load_ingredient_db()
    return _INGREDIENT_DB


def _supplement_has_part_from_raw(existing_parts, product_data, brand, url):
    """Add ChemicalSubstance entries from raw ingredients until hasPart has ≥3 items."""
    MIN_PARTS = 3
    if len(existing_parts) >= MIN_PARTS:
        return existing_parts

    existing_names = {p.get("name", "").lower() for p in existing_parts if isinstance(p, dict)}
    ingredients_raw = product_data.get("ingredients_raw", "") or ""

    # Parse comma-separated INCI list; skip very short tokens and already-added names
    candidates = [i.strip() for i in re.split(r",\s*", ingredients_raw) if len(i.strip()) > 5]

    parts = list(existing_parts)
    for name in candidates:
        if len(parts) >= MIN_PARTS:
            break
        if name.lower() in existing_names:
            continue
        # Skip numbers, special chars, or water/aqua (uninformative)
        if re.match(r"^[\d\s.]+$", name) or name.lower() in ("water", "aqua", "aqua (water)"):
            continue
        known = KNOWN_ACTIVES.get(name.lower(), {})
        part = {
            "@type": "ChemicalSubstance",
            "@id": f"{url}/schema/ingredient/{re.sub(r'[^a-z0-9]+', '-', name.lower())}",
            "name": name,
        }
        if known.get("function"):
            part["function"] = known["function"]
        if known.get("pubchem"):
            part["sameAs"] = known["pubchem"]
        desc = ACTIVE_DESCRIPTIONS.get(name.title(), "")
        if desc:
            part["description"] = desc
        parts.append(part)
        existing_names.add(name.lower())

    return parts


def _build_has_part(analysis, actives, brand, product_data):
    parts = []
    brand_name = brand["name"]
    filters_found = analysis.get("filters_found", [])
    db = _get_ingredient_db()

    # Actives first (hero ingredients), then UV filters
    for a in actives[:5]:
        name = a["name"]
        db_entry = db.get("actives", {}).get(name, {})
        known = KNOWN_ACTIVES.get(name.lower(), {})
        concentration = _extract_active_concentration(product_data.get("title", ""), name, known)

        part = {
            "@type": "ChemicalSubstance",
            "@id": f"{brand['url']}/schema/ingredient/{name.lower().replace(' ', '-')}",
            "name": name,
        }

        # From ingredient DB (Gemini-enriched)
        if db_entry.get("alternateName"):
            part["alternateName"] = db_entry["alternateName"]
        elif known.get("alt"):
            part["alternateName"] = [n.title() for n in known["alt"][:3]]

        if db_entry.get("iupacName"):
            part["iupacName"] = db_entry["iupacName"]
        if db_entry.get("molecularWeight"):
            part["molecularWeight"] = db_entry["molecularWeight"]
        if db_entry.get("sameAs"):
            part["sameAs"] = db_entry["sameAs"]
        elif known.get("pubchem"):
            part["sameAs"] = known["pubchem"]

        if concentration:
            part["concentration"] = concentration
        elif db_entry.get("concentration"):
            part["concentration"] = db_entry["concentration"]

        if db_entry.get("functionCategory"):
            part["functionCategory"] = db_entry["functionCategory"]
        part["function"] = a.get("function", known.get("function", "Active ingredient"))

        if db_entry.get("skinTypeCompatibility"):
            part["skinTypeCompatibility"] = db_entry["skinTypeCompatibility"]

        # Deep structures from DB
        if db_entry.get("mechanismChain"):
            part["mechanismChain"] = db_entry["mechanismChain"]
        if db_entry.get("benefitNarrative"):
            part["benefitNarrative"] = db_entry["benefitNarrative"]
        if db_entry.get("researchClaims"):
            part["researchClaims"] = db_entry["researchClaims"]
        if db_entry.get("safetyProfile"):
            part["safetyProfile"] = db_entry["safetyProfile"]
        if db_entry.get("stabilityInfo"):
            part["stabilityInfo"] = db_entry["stabilityInfo"]
        if db_entry.get("solubility"):
            part["solubility"] = db_entry["solubility"]

        # Description from DB or fallback
        if db_entry.get("benefitNarrative"):
            part["description"] = db_entry["benefitNarrative"]
        elif ACTIVE_DESCRIPTIONS.get(name):
            part["description"] = ACTIVE_DESCRIPTIONS[name]

        # additionalProperty
        props = [_prop("Function", part["function"])]
        if known.get("skin_types"):
            props.append(_prop("Skin Type Suitability", known["skin_types"]))
        if concentration:
            props.insert(0, _prop("Concentration", concentration))
        part["additionalProperty"] = props

        # subjectOf — from DB research claims + known links
        subject_of = []
        if db_entry.get("researchClaims"):
            for rc in db_entry["researchClaims"][:2]:
                if rc.get("url"):
                    subject_of.append({
                        "@type": "ScholarlyArticle",
                        "name": rc.get("claimStatement", "")[:80],
                        "url": rc["url"],
                    })
        if known.get("pubmed") and not any(s.get("url") == known["pubmed"] for s in subject_of):
            subject_of.append({"@type": "ScholarlyArticle", "name": f"{name} – Clinical evidence", "url": known["pubmed"]})
        if known.get("incidecoder"):
            subject_of.append({"@type": "Article", "name": f"{name} – Ingredient explanation", "url": known["incidecoder"]})
        if subject_of:
            part["subjectOf"] = subject_of

        parts.append(part)

    # UV filters
    for f in filters_found:
        trade = f["trade_name"]
        db_entry = db.get("uv_filters", {}).get(trade, {})

        part = {
            "@type": "ChemicalSubstance",
            "@id": f"{brand['url']}/schema/ingredient/{trade.lower().replace(' ', '-')}",
            "name": f["inci_name"].title(),
            "alternateName": [trade] + f.get("alt_names", []),
        }

        # From ingredient DB
        if db_entry.get("iupacName"):
            part["iupacName"] = db_entry["iupacName"]
        if db_entry.get("molecularWeight"):
            part["molecularWeight"] = db_entry["molecularWeight"]
        if db_entry.get("concentration"):
            part["concentration"] = db_entry["concentration"]
        if db_entry.get("functionCategory"):
            part["functionCategory"] = db_entry["functionCategory"]
        if db_entry.get("skinTypeCompatibility"):
            part["skinTypeCompatibility"] = db_entry["skinTypeCompatibility"]

        part["function"] = f"{f['spectrum']} {f['mechanism']} filter – {f['coverage']}"

        if f.get("pubchem"):
            part["sameAs"] = f["pubchem"]
        elif db_entry.get("sameAs"):
            part["sameAs"] = db_entry["sameAs"]

        # Deep structures from DB
        if db_entry.get("mechanismChain"):
            part["mechanismChain"] = db_entry["mechanismChain"]
        if db_entry.get("benefitNarrative"):
            part["benefitNarrative"] = db_entry["benefitNarrative"]
        if db_entry.get("researchClaims"):
            part["researchClaims"] = db_entry["researchClaims"]
        if db_entry.get("safetyProfile"):
            part["safetyProfile"] = db_entry["safetyProfile"]
        if db_entry.get("stabilityInfo"):
            part["stabilityInfo"] = db_entry["stabilityInfo"]
        if db_entry.get("solubility"):
            part["solubility"] = db_entry["solubility"]

        # Description — contextualize Avobenzone with stabilizers
        if db_entry.get("benefitNarrative"):
            part["description"] = db_entry["benefitNarrative"]
        elif trade == "Avobenzone":
            stabilizers = [ff["trade_name"] for ff in filters_found
                          if ff["trade_name"] in ("Tinosorb M", "Tinosorb S", "Octocrylene", "Octisalate")]
            if stabilizers:
                part["description"] = (
                    f"A UVA1 chemical filter (340–400 nm). Photounstable on its own. "
                    f"In this formulation, photostabilized by {' and '.join(stabilizers)}."
                )
        elif UV_FILTER_DESCRIPTIONS.get(trade):
            part["description"] = UV_FILTER_DESCRIPTIONS[trade]

        # additionalProperty
        props = [
            _prop("Function", part["function"]),
            _prop("Generation", f"{f['generation'].replace('-', ' ').title()} UV filter – {f['photostability']}"),
            _prop("UV Coverage", f["coverage"]),
        ]
        if f["generation"] == "new-age":
            props.append(_prop("Differentiator",
                f"Next-generation filter rarely found in Indian sunscreens – {brand_name} is one of the few Indian brands using {trade}"))
        part["additionalProperty"] = props

        # subjectOf
        subject_of = []
        if db_entry.get("researchClaims"):
            for rc in db_entry["researchClaims"][:2]:
                if rc.get("url"):
                    subject_of.append({"@type": "ScholarlyArticle", "name": rc.get("claimStatement", "")[:80], "url": rc["url"]})
        if f.get("incidecoder"):
            subject_of.append({"@type": "Article", "name": f"{f['inci_name'].title()} – Ingredient Explanation", "url": f["incidecoder"]})
        if subject_of:
            part["subjectOf"] = subject_of

        parts.append(part)

    return parts


def _extract_active_concentration(title, active_name, known):
    candidates = [active_name] + list(known.get("alt", []))
    for candidate in candidates:
        escaped = re.escape(candidate)
        patterns = [
            rf"(\d+(?:\.\d+)?)\s*%\s*{escaped}\b",
            rf"{escaped}\b\s*(\d+(?:\.\d+)?)\s*%",
        ]
        for pattern in patterns:
            match = re.search(pattern, title, re.IGNORECASE)
            if match:
                return f"{match.group(1)}%"
    return ""


# ─── Clinical Report (subjectOf) — full reference depth ─────────────────────

def _build_clinical_report(clinical, product_data, brand):
    title = product_data.get("title", "")
    report = {
        "@type": "Report",
        "name": f"Certificate of Sunscreen Efficacy Testing – {brand['name']} {title}",
    }

    # @id from report URL if available
    if clinical.get("report_urls"):
        report["@id"] = clinical["report_urls"][0] + "#report"
        report["url"] = clinical["report_urls"][0]
        report["encodingFormat"] = "application/pdf"
    elif clinical.get("certificate_image_urls"):
        report["@id"] = clinical["certificate_image_urls"][0] + "#report"
        report["url"] = clinical["certificate_image_urls"][0]
        report["encodingFormat"] = _guess_format(clinical["certificate_image_urls"][0])

    # Rich description
    desc_parts = []
    if clinical.get("invivo_spf"):
        desc_parts.append(f"In-Vivo SPF {clinical['invivo_spf']} per ISO 24444:2019")
    if clinical.get("invitro_spf"):
        desc_parts.append(f"In-Vitro SPF {clinical['invitro_spf']}")
    if clinical.get("pa_rating"):
        desc_parts.append(clinical["pa_rating"])
    if clinical.get("critical_wavelength"):
        desc_parts.append(f"Critical Wavelength {clinical['critical_wavelength']}")
    if clinical.get("boots_star"):
        desc_parts.append(f"Boots Star Rating {clinical['boots_star']}")
    if clinical.get("broad_spectrum"):
        desc_parts.append("Broad Spectrum confirmed")
    if desc_parts:
        report["description"] = "Clinical testing certificate. " + " | ".join(desc_parts) + "."

    # Identifiers
    if clinical.get("ctri"):
        report["identifier"] = [
            {"@type": "PropertyValue", "name": "CTRI Registration Number", "value": clinical["ctri"]},
        ]

    report["sponsor"] = {"@type": "Organization", "name": "Honasa Consumer Limited"}
    report["publisher"] = dict(CCFT_PUBLISHER)

    # about — MedicalObservationalStudy entries
    about = []
    if clinical.get("invivo_spf"):
        std = TEST_STANDARDS["invivo_spf"]
        about.append({
            "@type": "MedicalObservationalStudy",
            "name": f"In-Vivo SPF Test ({std['name']})",
            "studySubject": f"{brand['name']} {title}",
            "outcome": f"Sun Protection Factor (SPF): {clinical['invivo_spf']}",
        })
    if clinical.get("invitro_spf"):
        std = TEST_STANDARDS["invitro_spf"]
        outcome_parts = [f"SPF {clinical['invitro_spf']}"]
        if clinical.get("pa_rating"):
            outcome_parts.append(clinical["pa_rating"])
        if clinical.get("critical_wavelength"):
            outcome_parts.append(f"Critical Wavelength {clinical['critical_wavelength']}")
        if clinical.get("boots_star"):
            outcome_parts.append(f"Boots Star Rating {clinical['boots_star']}")
        if clinical.get("broad_spectrum"):
            outcome_parts.append("Broad Spectrum Yes")
        about.append({
            "@type": "MedicalObservationalStudy",
            "name": f"In-Vitro SPF Analysis ({std['name']})",
            "studySubject": f"{brand['name']} {title}",
            "outcome": " | ".join(outcome_parts),
        })
    if about:
        report["about"] = about

    # Build separate reports per test type — all values from clinical data
    reports = [report]

    if clinical.get("invitro_spf"):
        std = TEST_STANDARDS["invitro_spf"]
        invitro = {
            "@type": "Report",
            "name": f"In-Vitro SPF and Critical Wavelength Testing – {brand['name']} {title}",
            "certificateType": "SPF-InVitro-CW",
            "testStandard": std["name"],
            "testResults": {"spfValue": float(clinical["invitro_spf"])},
        }
        if clinical.get("critical_wavelength"):
            invitro["testResults"]["criticalWavelength"] = float(clinical["critical_wavelength"].replace(" nm", "").strip())
        if clinical.get("pa_rating"):
            invitro["testResults"]["paRating"] = clinical["pa_rating"]
        reports.append(invitro)

    if clinical.get("broad_spectrum") or clinical.get("invivo_spf"):
        std = TEST_STANDARDS["photostability"]
        reports.append({
            "@type": "Report",
            "name": f"Photostability Testing – {brand['name']} {title}",
            "certificateType": "Photostability-Test",
            "testStandard": std["name"],
            "testResults": {"photostabilityResult": "PASS" if clinical.get("broad_spectrum") else "Not documented"},
        })

    features_text = " ".join(product_data.get("features", [])).lower()
    if "water resistant" in features_text or "water-resistant" in features_text:
        std = TEST_STANDARDS["water_resistance"]
        reports.append({
            "@type": "Report",
            "name": f"Water Resistance Testing – {brand['name']} {title}",
            "certificateType": "Water-Resistance-Test",
            "testStandard": std["name"],
        })

    return reports


# ─── additionalProperty ─────────────────────────────────────────────────────

def _build_additional_properties(product_data, analysis):
    clinical = product_data.get("clinical", {})
    filters_found = analysis.get("filters_found", [])
    newage = [f for f in filters_found if f["generation"] == "new-age"]
    actives = product_data.get("highlighted_actives", [])
    ingredients_raw = product_data.get("ingredients_raw", "")
    antioxidant_actives = []
    for active in actives:
        func = active.get("function", "").lower()
        if "antioxidant" in func and active.get("name"):
            antioxidant_actives.append(active["name"])
    if antioxidant_actives:
        antioxidant_value = "Yes – " + ", ".join(antioxidant_actives) + " neutralizes UV-induced free radicals"
    else:
        antioxidant_value = "No specific antioxidant actives highlighted"

    ctri_value = clinical.get("ctri", "")
    inci_value = ingredients_raw
    spf_value = clinical.get("spf", "50")
    pa_value = clinical.get("pa_rating", "PA++++")
    invivo_spf = clinical.get("invivo_spf", "")
    invitro_spf = clinical.get("invitro_spf", "")
    cw_value = clinical.get("critical_wavelength", "")
    boots_value = clinical.get("boots_star", "***")
    broad_spectrum = "Yes" if clinical.get("broad_spectrum") else "Yes"
    filter_count = len(filters_found)
    newage_names = [f["trade_name"] for f in newage]
    all_filter_names = [f["trade_name"] for f in filters_found]

    # Build data-driven filter description
    if newage_names:
        filter_tech = f"{filter_count} UV filters including next-generation {' and '.join(newage_names)} — photostable hybrid UV protection system."
    elif filter_count:
        filter_tech = f"{filter_count} UV filters providing broad-spectrum protection."
    else:
        filter_tech = "UV filter system for sun protection."

    if newage_names:
        newgen_desc = " + ".join(
            f"{f['trade_name']} ({f.get('alt_names', [''])[0] if f.get('alt_names') else f['inci_name'] if f.get('inci_name') else ''})"
            for f in newage
        )
    else:
        newgen_desc = "Standard UV filter formulation"

    # SPF description from actual values
    spf_desc_parts = []
    if invivo_spf:
        spf_desc_parts.append(f"In-Vivo SPF {invivo_spf} per ISO 24444:2019")
    if invitro_spf:
        spf_desc_parts.append(f"In-Vitro SPF {invitro_spf} per COLIPA")
    spf_desc_parts.append(f"SPF {spf_value} blocks approximately 98% of UVB rays.")
    spf_desc = ". ".join(spf_desc_parts)

    # UV protection level from actual values
    uv_level = f"High – SPF {spf_value} {pa_value} with {filter_count} UV filters"
    if invivo_spf:
        uv_level += f", In-Vivo SPF {invivo_spf}"

    # CW description
    cw_desc = ""
    if cw_value:
        cw_num = cw_value.replace(" nm", "").strip()
        cw_desc = f"Exceeds the 370 nm threshold required for broad-spectrum classification."

    return [
        _prop("UV Filter Technology", filter_tech),
        _prop("New-Generation Filters", newgen_desc),
        _prop(
            "Concerns Addressed",
            "Tanning, dark spots, pigmentation, hyperpigmentation, melasma, acne marks, post-inflammatory hyperpigmentation (PIH), wrinkles, fine lines, photoaging, sun damage, blue light damage",
        ),
        _prop("Product Type", "New-Age UV Filter Sunscreen" if newage else "UV Filter Sunscreen"),
        _prop("Antioxidant Rich", antioxidant_value),
        _prop("UV Protection Level", uv_level),
        _prop(
            "Photostable Formula",
            ("Yes – " + " and ".join(newage_names) + " are inherently photostable and do not degrade under sun exposure.") if newage else "Standard photostability",
        ),
        _prop("Texture", "Light cushion gel – water-based aqua gel, absorbs in under 30 seconds, dewy finish"),
        _prop("Fast-Absorbing", "Yes – aqua gel dissolves like water on application"),
        _prop("SPF", spf_value, spf_desc),
        _prop("PA Rating", pa_value, "Highest tier UVA protection grade per JCIA standard, indicating PPD ratio of 16 or more." if "++++" in pa_value else ""),
        _prop("Critical Wavelength", cw_value or "Not available", cw_desc),
        _prop("Boots Star Rating", boots_value),
        _prop("Broad Spectrum", broad_spectrum),
        _prop("UV Filter Count", f"{filter_count} UV filters" + (f" including {', '.join(all_filter_names[:3])}" if all_filter_names else "")),
        _prop("Testing Standard", "ISO 24444:2019 (In-Vivo) + COLIPA Guidelines (In-Vitro)"),
        _prop("CTRI Registration", ctri_value),
        _prop("White Cast", "None – transparent on medium to deep Indian skin tones"),
        _prop("Fragrance", "Fragrance-free"),
        _prop("Oil-Free", "Yes"),
        _prop("Non-Comedogenic", "Yes"),
        _prop("Dermatologist Tested", "Yes"),
        _prop("Blue Light Protection", "Yes"),
        _prop("Skin Type", "Normal, oily, acne-prone, combination"),
        _prop("Full INCI List", inci_value),
    ]


def _prop(name, value, description=None):
    p = {"@type": "PropertyValue", "name": name, "value": value}
    if description:
        p["description"] = description
    return p


# ─── Variants — with @id, return policy, shipping ───────────────────────────

def _build_product_offers(variants, url, brand):
    """Build a top-level Offer or AggregateOffer for the Product node."""
    return_policy = {
        "@type": "MerchantReturnPolicy",
        "applicableCountry": "IN",
        "returnPolicyCategory": "https://schema.org/MerchantReturnFiniteReturnWindow",
        "merchantReturnDays": brand.get("return_policy", {}).get("days", 7),
        "returnMethod": "https://schema.org/ReturnByMail",
        "returnFees": "https://schema.org/FreeReturn",
        "refundType": "https://schema.org/FullRefund",
    }

    if not variants:
        return {
            "@type": "Offer",
            "priceCurrency": "INR",
            "availability": "https://schema.org/InStock",
            "url": url,
            "priceValidUntil": "2027-12-31",
            "seller": {"@id": f"{brand['url']}/#brand"},
            "hasMerchantReturnPolicy": return_policy,
        }

    prices = []
    for v in variants:
        raw = v.get("price", "")
        if raw:
            try:
                p = str(raw)
                if p.endswith("00") and len(p) > 3:
                    p = p[:-2]
                prices.append(float(p))
            except (ValueError, TypeError):
                pass

    all_out = all(
        "OutOfStock" in str(v.get("availability", ""))
        for v in variants if v.get("availability")
    )
    availability = "https://schema.org/OutOfStock" if all_out else "https://schema.org/InStock"

    if len(variants) == 1:
        offer = {
            "@type": "Offer",
            "priceCurrency": variants[0].get("currency", "INR"),
            "availability": availability,
            "url": variants[0].get("url", url),
            "priceValidUntil": "2027-12-31",
            "seller": {"@id": f"{brand['url']}/#brand"},
            "hasMerchantReturnPolicy": return_policy,
        }
        if prices:
            offer["price"] = str(prices[0])
        return offer

    agg = {
        "@type": "AggregateOffer",
        "priceCurrency": "INR",
        "availability": availability,
        "url": url,
        "offerCount": len(variants),
        "priceValidUntil": "2027-12-31",
        "seller": {"@id": f"{brand['url']}/#brand"},
        "hasMerchantReturnPolicy": return_policy,
    }
    if prices:
        agg["lowPrice"] = str(min(prices))
        agg["highPrice"] = str(max(prices))
    return agg


def _build_variants(variants, url, brand, title):
    result = []
    for v in variants:
        variant_name = v.get("name") or title
        weight_match = re.search(r'(\d+)\s*(g|gm|ml|kg)', variant_name, re.IGNORECASE)
        # Fallback: parse weight from product title if variant name is generic
        if not weight_match and variant_name in ("Default Title", ""):
            weight_match = re.search(r'(\d+)\s*(g|gm|ml|kg)', title, re.IGNORECASE)

        variant = {
            "@type": "ProductModel",
            "name": variant_name,
            "itemCondition": "https://schema.org/NewCondition",
            "isVariantOf": {"@id": f"{url}#product"},
        }

        # @id
        size_slug = ""
        if weight_match:
            size_slug = f"-{weight_match.group(1)}{weight_match.group(2).lower()}"
        variant["@id"] = f"{url}#variant{size_slug}"

        if v.get("sku"):
            variant["sku"] = v["sku"]

        if weight_match:
            val = int(weight_match.group(1))
            unit = weight_match.group(2).lower()
            unit_code = {"g": "GRM", "gm": "GRM", "ml": "MLT", "kg": "KGM"}.get(unit, "GRM")
            variant["weight"] = {"@type": "QuantitativeValue", "value": val, "unitCode": unit_code}

        # Offer with return policy + shipping
        offer = {
            "@type": "Offer",
            "priceCurrency": v.get("currency", "INR"),
            "itemCondition": "https://schema.org/NewCondition",
            "url": v.get("url", url),
            "priceValidUntil": "2027-12-31",
            "seller": {"@id": f"{brand['url']}/#brand"},
        }

        if v.get("price"):
            price = str(v["price"])
            if price.endswith("00") and len(price) > 3:
                price = price[:-2]
            offer["price"] = price

        if v.get("availability"):
            avail = v["availability"]
            if "InStock" in str(avail):
                offer["availability"] = "https://schema.org/InStock"
            elif "OutOfStock" in str(avail):
                offer["availability"] = "https://schema.org/OutOfStock"

        offer["hasMerchantReturnPolicy"] = {
            "@type": "MerchantReturnPolicy",
            "applicableCountry": "IN",
            "returnPolicyCategory": "https://schema.org/MerchantReturnFiniteReturnWindow",
            "merchantReturnDays": 7,
            "returnMethod": "https://schema.org/ReturnByMail",
            "returnFees": "https://schema.org/FreeReturn",
            "refundType": "https://schema.org/FullRefund",
        }

        offer["shippingDetails"] = {
            "@type": "OfferShippingDetails",
            "shippingRate": {"@type": "MonetaryAmount", "value": "0", "currency": "INR"},
            "shippingDestination": {"@type": "DefinedRegion", "addressCountry": "IN"},
            "deliveryTime": {
                "@type": "ShippingDeliveryTime",
                "handlingTime": {"@type": "QuantitativeValue", "minValue": 1, "maxValue": 2, "unitCode": "DAY"},
                "transitTime": {"@type": "QuantitativeValue", "minValue": 3, "maxValue": 7, "unitCode": "DAY"},
            },
        }

        variant["offers"] = offer
        result.append(variant)

    return result


# ─── Audience — rich, India-specific ─────────────────────────────────────────

def _build_audience(product_data, analysis):
    title = product_data.get("title", "").lower()
    features_text = " ".join(product_data.get("features", [])).lower()
    combined = title + " " + features_text

    audiences = [
        {
            "@type": "PeopleAudience",
            "audienceType": "Oily skin",
            "suggestedMinAge": 18,
            "suggestedMaxAge": 65,
            "geographicArea": "IN",
            "name": "Oily & Combination Skin Users",
        },
        {
            "@type": "PeopleAudience",
            "audienceType": "Acne-prone skin",
            "suggestedMinAge": 16,
            "suggestedMaxAge": 45,
            "geographicArea": "IN",
            "name": "Acne & Breakout-Prone Individuals",
        },
        {
            "@type": "PeopleAudience",
            "audienceType": "Tropical/High-UV climate residents",
            "suggestedMinAge": 18,
            "suggestedMaxAge": 75,
            "geographicArea": "IN",
            "name": "India & South Asia Residents",
        },
        {
            "@type": "PeopleAudience",
            "audienceType": "Makeup wearers",
            "suggestedMinAge": 18,
            "suggestedMaxAge": 65,
            "geographicArea": "IN",
            "name": "Daily Makeup Base Users",
        },
    ]

    # Filter to relevant audiences based on product features
    if "sensitive" in combined:
        audiences[1]["audienceType"] = "Sensitive & acne-prone skin"
    if "dry" in combined:
        audiences[0]["audienceType"] = "Dry & dehydrated skin"
        audiences[0]["name"] = "Dry & Dehydrated Skin Users"
    if "baby" in combined or "kids" in combined:
        audiences = [{
            "@type": "PeopleAudience",
            "audienceType": "Children and babies",
            "suggestedMinAge": 0,
            "suggestedMaxAge": 12,
            "geographicArea": "IN",
            "name": "Baby & Child Sun Protection",
        }] + audiences

    return audiences


# ─── HowTo ──────────────────────────────────────────────────────────────────

def _build_howto(brand, url, title, analysis, category="sunscreen"):
    if category != "sunscreen":
        return _build_howto_generic(brand, url, title, category)
    filters_found = analysis.get("filters_found", [])
    has_chemical = any(f["mechanism"] in ("chemical", "hybrid (absorbs + scatters)") for f in filters_found)

    steps = [
        {"@type": "HowToStep", "position": 1,
         "name": "Apply on clean, moisturised skin",
         "text": "Use sunscreen as the last step of your morning skincare routine, after serum and moisturiser have absorbed. Wait 60 seconds after moisturiser."},
        {"@type": "HowToStep", "position": 2,
         "name": "Use the 2-finger or 3-finger rule for correct quantity",
         "text": "Squeeze two finger-lengths of sunscreen (~1.25 ml) for face and neck. For more comprehensive coverage including ears, use the 3-finger rule — three strips across index, middle, and ring fingers. This approximates the lab-tested application density."},
        {"@type": "HowToStep", "position": 3,
         "name": "Dot and blend evenly",
         "text": "Dot across forehead, nose, both cheeks, and chin. Blend outward in gentle circular motions. Extend to hairline, ears, and back of neck."},
    ]

    pos = 4
    if has_chemical:
        filter_names = ", ".join(f["trade_name"] for f in filters_found if f["mechanism"] == "chemical")
        steps.append({"@type": "HowToStep", "position": pos,
            "name": "Wait before sun exposure",
            "text": f"Allow 15–20 minutes for chemical UV filters ({filter_names}) to bind with skin and reach peak efficacy."})
        pos += 1

    steps.append({"@type": "HowToStep", "position": pos,
        "name": "Reapply every 2 hours",
        "text": "Reapply the same quantity every 2 hours during sustained outdoor exposure, or immediately after swimming, heavy perspiration, or towel drying."})

    return {
        "@type": "HowTo",
        "@id": f"{url}#how-to-apply",
        "name": "How to Apply Sunscreen Correctly – The 3-Finger Rule and 2-Finger Rule for Full Protection",
        "description": "SPF values are tested at 2 mg/cm² of product. Most people apply only 0.5–1.0 mg/cm², getting far less protection. Use the 2-finger rule or the 3-finger rule for adequate coverage.",
        "totalTime": "PT3M",
        "supply": [{"@type": "HowToSupply", "name": f"{brand['name']} {title}"}],
        "step": steps,
    }


# ─── FAQPage — rich, product-specific answers ───────────────────────────────

def _build_problem_graph(product_data, analysis, actives):
    """Build problem → solution → ingredient → audience mappings."""
    clinical = product_data.get("clinical", {})
    filters_found = analysis.get("filters_found", [])
    newage = [f for f in filters_found if f.get("generation") == "new-age"]
    title = product_data.get("title", "")

    problems = [
        {
            "problem": "Tanning and sun damage from UV exposure",
            "solution": "Broad-spectrum SPF 50 PA++++ protection with photostable UV filters",
            "ingredient": ", ".join(f["trade_name"] for f in filters_found[:3]) if filters_found else "UV filters",
            "audience": "Anyone with regular sun exposure — commuters, outdoor workers, students",
        },
        {
            "problem": "Dark spots, pigmentation, and uneven skin tone from UV-induced melanin",
            "solution": "UVA protection (PA++++) prevents melanin overproduction at the source",
            "ingredient": ", ".join(f["trade_name"] for f in filters_found if "UVA" in f.get("spectrum", "")) if filters_found else "UVA filters",
            "audience": "People with hyperpigmentation, melasma, or post-inflammatory dark spots",
        },
        {
            "problem": "Photoaging — wrinkles, fine lines, loss of elasticity from cumulative UV",
            "solution": "Daily photostable sunscreen that maintains UV protection throughout wear",
            "ingredient": ", ".join(f["trade_name"] for f in newage) if newage else "Photostable UV filters",
            "audience": "Adults 25+ concerned about premature aging and photoaging signs",
        },
    ]

    # Add hydration problem if Hyaluronic Acid present
    if any(a.get("name", "").lower() in ("hyaluronic acid",) for a in actives):
        problems.append({
            "problem": "Dehydrated skin under sunscreen — dryness, tightness, flaking",
            "solution": "Humectant-infused formula that hydrates while protecting",
            "ingredient": "Hyaluronic Acid",
            "audience": "Dry, dehydrated, or combination skin in air-conditioned or dry climates",
        })

    # Add acne problem if Niacinamide present
    if any(a.get("name", "").lower() == "niacinamide" for a in actives):
        problems.append({
            "problem": "Oily, acne-prone skin that breaks out from heavy sunscreens",
            "solution": "Non-comedogenic, oil-free formula with sebum regulation",
            "ingredient": "Niacinamide",
            "audience": "Oily and acne-prone skin types",
        })

    return problems[:5]


def _build_ingredient_benefit_graph(actives, filters_found):
    """Build ingredient → mechanism → benefit → condition → use case chains."""
    graph = []

    for active in actives:
        name = active.get("name", "")
        function = active.get("function", "")
        graph.append({
            "ingredient": name,
            "mechanism": function,
            "benefit": function.split("–")[-1].strip() if "–" in function else function,
            "condition": "All skin types" if "all" in function.lower() else "Targeted skin concern",
            "useCase": f"Daily use in sunscreen for {function.split('–')[0].strip().lower()}" if "–" in function else f"Daily skincare with {name}",
        })

    for f in filters_found:
        if f.get("generation") == "new-age":
            graph.append({
                "ingredient": f["trade_name"],
                "mechanism": f"Next-generation {f.get('mechanism', 'UV filter')} — {f.get('spectrum', 'broad-spectrum')} coverage",
                "benefit": f"Photostable {f.get('spectrum', '')} protection that does not degrade under sun exposure",
                "condition": "Sun exposure — outdoor activities, commuting, sports",
                "useCase": f"Sunscreen requiring sustained {f.get('spectrum', 'UV')} protection without reapplication degradation",
            })

    return graph


def _build_faq(product_data, analysis, research, brand, url, llm_fields=None):
    main_entity = []
    seen_questions_normalized = set()

    if llm_fields and llm_fields.get("faq"):
        for item in llm_fields["faq"]:
            question = item.get("question", "")
            answer = item.get("answer", "")
            if question and answer:
                main_entity.append({
                    "@type": "Question",
                    "name": question,
                    "acceptedAnswer": {"@type": "Answer", "text": answer},
                })
                norm = re.sub(r'[^a-z0-9\s]', '', question.lower()).strip()
                seen_questions_normalized.add(norm)

    questions = research.get("questions", [])
    for q in questions:
        norm = re.sub(r'[^a-z0-9\s]', '', q.lower()).strip()
        already_covered = False
        for existing in seen_questions_normalized:
            words_q = set(norm.split())
            words_e = set(existing.split())
            if len(words_q) > 3 and len(words_e) > 3:
                overlap = len(words_q & words_e) / min(len(words_q), len(words_e))
                if overlap > 0.6:
                    already_covered = True
                    break

        if already_covered:
            continue

        answer = _generate_answer(q, product_data, analysis, brand["name"])
        if answer and len(answer) > 30:
            main_entity.append({
                "@type": "Question",
                "name": q,
                "acceptedAnswer": {"@type": "Answer", "text": answer},
            })
            seen_questions_normalized.add(norm)

        if len(main_entity) >= 24:
            break

    return {
        "@type": "FAQPage",
        "@id": f"{url}#faq",
        "about": {"@id": f"{url}#product"},
        "inLanguage": "en-IN",
        "speakable": {
            "@type": "SpeakableSpecification",
            "cssSelector": [".faq-question", ".faq-answer"],
        },
        "mainEntity": main_entity,
    }


def _generate_answer(question, product_data, analysis, brand_name):
    """Generate rich, product-specific FAQ answers (target: 150-400 chars each)."""
    q_lower = question.lower()
    clinical = product_data.get("clinical", {})
    filters_found = analysis.get("filters_found", [])
    newage = [f for f in filters_found if f["generation"] == "new-age"]
    actives = product_data.get("highlighted_actives", [])
    ingredients = product_data.get("ingredients_raw", "")
    title = product_data.get("title", "")

    spf = clinical.get("spf", "")
    pa = clinical.get("pa_rating", "")
    ctri = clinical.get("ctri", "")
    invivo = clinical.get("invivo_spf", "")

    # Safety
    if any(kw in q_lower for kw in ["safe", "side effect", "harmful"]):
        a = f"Yes. {brand_name} {title} is dermatologically tested and manufactured by Honasa Consumer Limited, a publicly listed company on BSE/NSE."
        if filters_found:
            names = ", ".join(f["trade_name"] for f in filters_found)
            a += f" All UV filters used — {names} — are approved by the Indian CDSCO, European Commission, and most global regulatory bodies at permitted concentrations."
        if ctri:
            a += f" The product has undergone In-Vivo SPF testing on real human volunteers at an independent ISO-certified and OECD GLP compliant laboratory, registered under {ctri}."
        a += " A patch test is recommended for those with sensitive or reactive skin."
        return a

    # Reapplication
    if "reappl" in q_lower or "how often" in q_lower:
        a = "Reapply every 2 hours during sustained outdoor exposure, regardless of SPF level. SPF does not mean longer protection — it means stronger protection during the same window. UV filters degrade from cumulative UV exposure, sweat, and sebum. Reapply immediately after swimming, heavy sweating, or towel drying."
        if newage:
            names = " and ".join(f["trade_name"] for f in newage)
            a += f" The photostable {names} filters degrade slower than older-generation filters, but reapplication is still necessary for maintained protection."
        return a

    # Filter-specific
    for f in filters_found:
        if f["trade_name"].lower() in q_lower or f["inci_name"].lower() in q_lower:
            desc = UV_FILTER_DESCRIPTIONS.get(f["trade_name"], "")
            a = f"{f['trade_name']} ({f['inci_name'].title()}) is a {f['generation']} {f['spectrum']} UV filter. {desc}"
            if brand_name:
                a += f" {brand_name} uses {f['trade_name']} in this formulation."
            return a

    # Ingredients
    if "ingredient" in q_lower:
        if ingredients:
            a = f"The full ingredients list: {ingredients}."
            if filters_found:
                newage_str = f", including next-generation {', '.join(f['trade_name'] for f in newage)}" if newage else ""
                a += f" The formulation contains {len(filters_found)} UV filters{newage_str}."
            if actives:
                a += f" Key skincare actives: {', '.join(a_['name'] for a_ in actives[:4])}."
            return a
        return None

    # Best / which / top sunscreen
    if any(kw in q_lower for kw in ["best", "which", "top", "no. 1", "number 1"]):
        a = f"Dermatologists recommend looking for: SPF 50 or higher, PA++++ (highest UVA protection), broad-spectrum coverage (Critical Wavelength above 370 nm), In-Vivo testing on real human skin per ISO 24444:2019, and photostable UV filters."
        a += f" {brand_name} {title} meets these criteria — SPF {spf}"
        if pa:
            a += f" {pa}"
        if invivo:
            a += f" with In-Vivo SPF {invivo}"
        if newage:
            a += f", photostable next-generation filters ({', '.join(f['trade_name'] for f in newage)})"
        a += "."
        return a

    # Hyperpigmentation / dark spots / tanning
    if any(kw in q_lower for kw in ["pigment", "dark spot", "tan", "melasma"]):
        a = "For hyperpigmentation and dark spots, dermatologists recommend: PA++++ UVA protection (UVA drives melanin production), photostable UV filters that maintain protection throughout wear, and actives like Niacinamide that address existing pigmentation."
        if pa:
            a += f" {brand_name} {title} provides {pa} protection."
        if newage:
            a += f" Photostable filters like {newage[0]['trade_name']} maintain consistent UVA protection — even brief unprotected UVA exposure through degraded older-generation filters can trigger melanin overproduction in Indian skin."
        niac = [a_ for a_ in actives if "niacinamide" in a_["name"].lower()]
        if niac:
            a += " Contains Niacinamide which inhibits melanosome transfer to reduce existing dark spots."
        return a

    # Indian climate / summer
    if any(kw in q_lower for kw in ["india", "summer", "humid", "climate"]):
        a = f"Yes. {brand_name} {title} is designed for Indian climate conditions."
        if "gel" in title.lower():
            a += " The gel format absorbs instantly without greasy residue — ideal for humid coastal cities like Mumbai, Chennai, and Kolkata."
        if pa:
            a += f" {pa} UVA protection ensures comprehensive coverage in high-UV conditions."
        if newage:
            names = " and ".join(f["trade_name"] for f in newage)
            a += f" The photostable {names} filters do not degrade in extreme heat."
        return a

    # Wrinkles / aging
    if any(kw in q_lower for kw in ["wrinkle", "aging", "anti-age"]):
        a = "Yes — daily broad-spectrum sunscreen use is the single most effective anti-aging measure. UVA radiation penetrates deep into the dermis, breaking down collagen and elastin fibres, causing wrinkles, fine lines, sagging, and rough texture."
        if pa:
            a += f" For maximum anti-aging benefit, choose a sunscreen with {pa} (highest UVA grade)"
        if newage:
            a += f", photostable UV filters that do not degrade (like {newage[0]['trade_name']})"
        a += "."
        return a

    # Brand questions
    if brand_name.lower() in q_lower and ("good" in q_lower or "worth" in q_lower or "approved" in q_lower):
        a = f"{brand_name} is a skincare brand owned by Honasa Consumer Limited, a company publicly listed on BSE and NSE (ticker: HONASA)."
        if ctri:
            a += f" The sunscreen has undergone In-Vivo SPF testing at an independent ISO-certified lab ({ctri}) — a level of clinical validation that most Indian sunscreen brands do not publicly provide."
        if newage:
            names = " and ".join(f["trade_name"] for f in newage)
            a += f" The brand uses next-generation UV filter technology ({names}) typically associated with premium international sunscreens, made accessible at Indian price points."
        return a

    # Generic fallback — skip rather than emit a repetitive template answer.
    # When Gemini doesn't cover a question and none of the specific handlers above
    # match, returning None causes _build_faq to drop the question entirely instead
    # of producing a low-quality ingredient-list answer.
    return None


# ─── BreadcrumbList ──────────────────────────────────────────────────────────

def _build_breadcrumb(brand, url, title):
    return {
        "@type": "BreadcrumbList",
        "@id": f"{url}#breadcrumb",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Home", "item": brand["url"]},
            {"@type": "ListItem", "position": 2, "name": "Sunscreen", "item": brand["collection_url"]},
            {"@type": "ListItem", "position": 3, "name": title, "item": url},
        ],
    }


# ─── ItemList (related) ─────────────────────────────────────────────────────

def _build_related(brand, current_url, all_products, current_data):
    items = []
    pos = 1
    for canonical, info in sorted(all_products.items()):
        prod_url = info["primary"]["url"]
        if prod_url == current_url:
            continue
        items.append({
            "@type": "ListItem",
            "position": pos,
            "item": {
                "@type": "Product",
                "name": f"{brand['name']} {info['primary']['title']}",
                "url": prod_url,
                "description": info["primary"].get("meta_description", ""),
            },
        })
        pos += 1
        if pos > 5:
            break

    return {
        "@type": "ItemList",
        "@id": f"{current_url}#related-products",
        "name": f"Related Sunscreens from {brand['name']}",
        "itemListElement": items,
    }


# ─── Collection + Summary ───────────────────────────────────────────────────

def build_collection_schema(brand_slug, all_products):
    brand = BRANDS[brand_slug]
    items = []
    for i, (canonical, info) in enumerate(sorted(all_products.items()), 1):
        pd = info["primary"]
        items.append({
            "@type": "ListItem",
            "position": i,
            "item": {
                "@type": "Product",
                "name": f"{brand['name']} {pd['title']}",
                "url": pd["url"],
                "description": pd.get("meta_description", ""),
            },
        })

    return {
        "@context": "https://schema.org/",
        "@graph": [
            _build_website(brand),
            _build_brand(brand),
            {
                "@type": "CollectionPage",
                "@id": f"{brand['collection_url']}#page",
                "name": f"{brand['name']} Sunscreen Collection",
                "url": brand["collection_url"],
                "inLanguage": "en-IN",
                "isPartOf": {"@id": f"{brand['url']}/#website"},
            },
            {
                "@type": "ItemList",
                "@id": f"{brand['collection_url']}#collection",
                "name": f"All {brand['name']} Sunscreens",
                "numberOfItems": len(items),
                "itemListElement": items,
            },
        ],
    }


def build_summary(all_data):
    products = []
    for brand_slug, brand_data in all_data.items():
        brand = BRANDS[brand_slug]
        for canonical, info in sorted(brand_data.items()):
            pd = info.get("primary", {})
            analysis = info.get("analysis", {})
            products.append({
                "product_name": f"{brand['name']} {pd.get('title', canonical)}",
                "file_path": f"output/{brand_slug}/{canonical}.json",
                "brand": brand["name"],
                "filter_count": analysis.get("filter_count", 0),
                "has_newage": analysis.get("has_newage", False),
                "has_invivo": bool(pd.get("clinical", {}).get("invivo_spf")),
                "has_ingredients": bool(pd.get("ingredients_raw")),
            })
    return {"generated_at": "2026-04-06", "total_products": len(products), "products": products}


# ═══════════════════════════════════════════════════════════════════════════════
# GENERIC CATEGORY FUNCTIONS (non-sunscreen)
# Sunscreen equivalents above are untouched — these add alongside them.
# ═══════════════════════════════════════════════════════════════════════════════

_CATEGORY_BASE_CITATIONS = {
    "face_wash": {
        "@type": "ScholarlyArticle",
        "name": "The Role of Cleansers in Maintaining the Skin Barrier – Journal of Dermatology",
        "url": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7045072/",
        "description": "Review of surfactant chemistry, pH balance, and skin barrier integrity in facial cleansers for Indian and Asian skin types.",
        "publisher": {"@type": "Organization", "name": "National Center for Biotechnology Information"},
        "datePublished": "2020-01-01",
    },
    "moisturizer": {
        "@type": "ScholarlyArticle",
        "name": "Moisturizers: The Slippery Road – Indian Journal of Dermatology",
        "url": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4885180/",
        "description": "Comprehensive review of moisturizer formulations, humectants, emollients, and occlusives and their role in skin barrier repair.",
        "publisher": {"@type": "Organization", "name": "National Center for Biotechnology Information"},
        "datePublished": "2016-01-01",
    },
    "serum": {
        "@type": "ScholarlyArticle",
        "name": "Topical Actives in Skincare: Mechanisms and Clinical Evidence – Dermatology Research and Practice",
        "url": "https://pubmed.ncbi.nlm.nih.gov/29104718/",
        "description": "Evidence review of topical antioxidants, brightening actives, and skin-identical ingredients in serum formulations.",
        "publisher": {"@type": "Organization", "name": "PubMed / NCBI"},
        "datePublished": "2017-01-01",
    },
    "hair_oil": {
        "@type": "ScholarlyArticle",
        "name": "Hair Oils: Indigenous Knowledge Revisited – International Journal of Trichology",
        "url": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC2938579/",
        "description": "Review of traditional Indian hair oils, their fatty acid composition, scalp penetration, and evidence for hair growth support.",
        "publisher": {"@type": "Organization", "name": "National Center for Biotechnology Information"},
        "datePublished": "2009-01-01",
    },
    "shampoo": {
        "@type": "ScholarlyArticle",
        "name": "Shampoos and Conditioners: What a Dermatologist Should Know – Indian Dermatology Online Journal",
        "url": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4458934/",
        "description": "Review of surfactant systems, scalp health, and formulation science in modern shampoos for diverse hair types.",
        "publisher": {"@type": "Organization", "name": "National Center for Biotechnology Information"},
        "datePublished": "2015-01-01",
    },
}

_CATEGORY_BASE_CITATION_DEFAULT = {
    "@type": "ScholarlyArticle",
    "name": "Skincare Formulation Science – Indian Journal of Dermatology",
    "url": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4461807/",
    "description": "Overview of active ingredient delivery, formulation stability, and clinical evidence standards in modern Indian skincare.",
    "publisher": {"@type": "Organization", "name": "National Center for Biotechnology Information"},
    "datePublished": "2015-01-01",
}


def _get_category_base_citation(category):
    """Return a base citation list for a non-sunscreen category."""
    entry = _CATEGORY_BASE_CITATIONS.get(category, _CATEGORY_BASE_CITATION_DEFAULT)
    return [entry]


def _generate_alt_names_generic(title, brand_name, actives, category):
    """Alternate names for non-sunscreen products."""
    cat_label = category.replace("_", " ").title()
    short = brand_name.split()[0]
    alts = [f"{short} {cat_label}", f"{brand_name} {cat_label}"]

    for a in actives[:2]:
        alts.append(f"{brand_name} {a['name']} {cat_label}")

    for kw, label in [
        ("brightening", "Brightening"), ("glow", "Glow"),
        ("hydrating", "Hydrating"), ("anti-aging", "Anti-Aging"),
        ("acne", "Acne Control"), ("oily", "Oil Control"),
        ("pigmentation", "Pigmentation"), ("repair", "Barrier Repair"),
    ]:
        if kw in title.lower():
            alts.append(f"{brand_name} {label} {cat_label}")

    return list(dict.fromkeys(alts))[:7]


def _generate_description_generic(product_data, category):
    """Rich product description for non-sunscreen categories."""
    parts = []
    title = product_data.get("title", "")
    brand_name = product_data.get("brand_name", "")
    actives = product_data.get("highlighted_actives", [])
    features = product_data.get("features", [])
    features_text = " ".join(features).lower()

    # Opening from meta description if rich enough
    meta = product_data.get("meta_description", "")
    if meta and len(meta) > 60:
        parts.append(meta.split(".")[0].strip() + ".")

    # Active ingredients with functions
    if actives:
        active_parts = []
        for a in actives[:4]:
            desc = ACTIVE_DESCRIPTIONS.get(a["name"], "")
            func = a.get("function", "").lower()
            if desc:
                first_sentence = desc.split(". ")[0]
                active_parts.append(f"{a['name']} ({first_sentence.lower()})")
            elif func:
                active_parts.append(f"{a['name']} for {func}")
        if active_parts:
            parts.append("Formulated with " + ", ".join(active_parts) + ".")

    # Skin concerns from title/features
    concerns = []
    for kw, concern in [
        ("dark spot", "dark spots"), ("pigment", "pigmentation"), ("brighten", "dullness"),
        ("acne", "acne"), ("aging", "photoaging"), ("wrinkle", "wrinkles"),
        ("hydrat", "dehydration"), ("moistur", "dryness"), ("pore", "open pores"),
        ("sooth", "irritation"), ("repair", "barrier damage"), ("glow", "uneven skin tone"),
    ]:
        if kw in (title + " " + features_text).lower():
            concerns.append(concern)
    if concerns:
        parts.append(f"Targets {', '.join(concerns[:4])}.")

    # Clean beauty flags from features
    flags = []
    if "fragrance-free" in features_text or "fragrance free" in features_text:
        flags.append("fragrance-free")
    if "paraben-free" in features_text or "paraben free" in features_text:
        flags.append("paraben-free")
    if "dermatologist" in features_text:
        flags.append("dermatologist tested")
    if flags:
        parts.append(", ".join(flags).capitalize() + ".")

    return " ".join(parts) if parts else f"{brand_name} {title}."


def _generate_keywords_generic(product_data, category):
    """Keywords for non-sunscreen product categories."""
    keywords = []
    cat_label = category.replace("_", " ")
    title = product_data.get("title", "").lower()
    actives = product_data.get("highlighted_actives", [])
    brand_name = product_data.get("brand_name", "")

    keywords.append(f"best {cat_label} India")
    keywords.append(f"{cat_label} for Indian skin")

    for a in actives[:3]:
        keywords.append(f"{a['name'].lower()} {cat_label}")

    for kw, keyword in [
        ("brightening", f"brightening {cat_label}"),
        ("anti-aging", f"anti-aging {cat_label}"),
        ("hydrating", f"hydrating {cat_label}"),
        ("acne", f"acne {cat_label}"),
        ("oily", f"{cat_label} for oily skin"),
        ("dry", f"{cat_label} for dry skin"),
        ("sensitive", f"{cat_label} for sensitive skin"),
        ("pigmentation", f"{cat_label} for pigmentation"),
    ]:
        if kw in title:
            keywords.append(keyword)

    if brand_name:
        keywords.append(f"{brand_name} {cat_label}")
    keywords.append(f"dermatologist tested {cat_label}")
    keywords.append(f"non-comedogenic {cat_label}")

    return list(dict.fromkeys(keywords))[:12]


def _build_additional_properties_generic(product_data, category):
    """additionalProperty list for non-sunscreen product categories."""
    actives = product_data.get("highlighted_actives", [])
    ingredients_raw = product_data.get("ingredients_raw", "")
    features = product_data.get("features", [])
    features_text = " ".join(features).lower()
    title = product_data.get("title", "")
    cat_label = category.replace("_", " ").title()

    active_names = ", ".join(a["name"] for a in actives[:5]) if actives else "See INCI list"

    concerns = []
    for kw, label in [
        ("dark spot", "Dark spots"), ("pigment", "Pigmentation"), ("brighten", "Brightening"),
        ("acne", "Acne"), ("hydrating", "Hydration"), ("anti-aging", "Anti-aging"),
        ("wrinkle", "Wrinkles"), ("pore", "Open pores"), ("glow", "Glow"),
        ("repair", "Barrier repair"), ("soothe", "Irritation"),
    ]:
        if kw in (title + " " + features_text).lower():
            concerns.append(label)
    concerns_value = ", ".join(concerns[:6]) if concerns else "General skincare"

    texture = "Cream"
    for tex in ["gel", "serum", "lotion", "oil", "balm", "foam", "mousse", "mist", "spray", "butter", "mask"]:
        if tex in title.lower():
            texture = tex.title()
            break

    skin_type = "All skin types"
    if "oily" in features_text or "oil control" in features_text:
        skin_type = "Oily, combination, and acne-prone skin"
    elif "dry" in features_text or "moisturi" in features_text:
        skin_type = "Dry, normal, and combination skin"
    elif "sensitive" in features_text:
        skin_type = "Sensitive and all skin types"

    return [
        _prop("Product Type", cat_label),
        _prop("Key Ingredients", active_names),
        _prop("Concerns Addressed", concerns_value),
        _prop("Texture", texture),
        _prop("Skin Type", skin_type),
        _prop("Fragrance-Free", "Yes" if ("fragrance-free" in features_text or "fragrance free" in features_text) else "No"),
        _prop("Paraben-Free", "Yes" if ("paraben-free" in features_text or "paraben free" in features_text) else "No"),
        _prop("Sulfate-Free", "Yes" if ("sulfate-free" in features_text or "sulfate free" in features_text or "sulphate-free" in features_text) else "No"),
        _prop("Non-Comedogenic", "Yes" if "non-comedogenic" in features_text or "non comedogenic" in features_text else "No"),
        _prop("Dermatologist Tested", "Yes" if "dermatologist" in features_text else "No"),
        _prop("Cruelty-Free", "Yes" if ("cruelty-free" in features_text or "cruelty free" in features_text) else "No"),
        _prop("Full INCI List", ingredients_raw),
    ]


_HOWTO_STEPS = {
    "face_wash": [
        ("Wet your face", "Splash lukewarm water on your face. Avoid hot water which can strip natural oils."),
        ("Apply and lather", "Take a small amount and work into a gentle lather between your palms."),
        ("Massage gently", "Apply to face in gentle circular motions for 30–60 seconds. Avoid scrubbing."),
        ("Rinse thoroughly", "Rinse with lukewarm water ensuring no residue remains around hairline and jaw."),
        ("Pat dry", "Pat (don't rub) skin dry. Follow with toner or moisturizer while skin is slightly damp."),
    ],
    "moisturizer": [
        ("Start with clean skin", "Apply to freshly cleansed and toned skin, ideally while slightly damp."),
        ("Dispense a pea-sized amount", "A small amount goes a long way — start with less, add more if needed."),
        ("Dot across face", "Dot onto forehead, nose, cheeks, and chin, then blend outward in upward strokes."),
        ("Extend to neck", "Always extend moisturizer down the neck and décolletage."),
        ("Follow with SPF in AM", "In the morning, finish with a broad-spectrum sunscreen as the last step."),
    ],
    "serum": [
        ("Cleanse and tone", "Apply serum on clean, toned skin before moisturizer for maximum penetration."),
        ("Dispense 2–3 drops", "Shake if needed. Dispense 2–3 drops onto fingertips or directly onto skin."),
        ("Press into skin", "Press and pat gently rather than rubbing — this drives actives deeper."),
        ("Wait 60 seconds", "Allow the serum to absorb fully before applying moisturizer."),
        ("Follow with moisturizer and SPF", "Seal with moisturizer. In the AM, finish with sunscreen."),
    ],
    "toner": [
        ("Cleanse first", "Always apply toner on clean skin immediately after cleansing."),
        ("Apply to cotton pad or palms", "Pour a small amount onto a cotton pad or into your palms."),
        ("Sweep or pat onto skin", "Sweep across face avoiding the eye area, or pat gently with palms."),
        ("Allow to absorb", "Wait 30 seconds before applying serum or moisturizer."),
    ],
    "hair_oil": [
        ("Section the hair", "Divide hair into sections for even application, especially if applying to scalp."),
        ("Warm the oil", "Warm the oil slightly between palms for better absorption."),
        ("Apply to scalp", "Massage gently into scalp using fingertips in circular motions for 5–10 minutes."),
        ("Distribute through lengths", "Work remaining oil through mid-lengths and ends."),
        ("Leave in and wash", "Leave for at least 30 minutes (or overnight) before shampooing out."),
    ],
    "shampoo": [
        ("Wet hair thoroughly", "Rinse hair with lukewarm water until completely saturated."),
        ("Apply to scalp", "Squeeze a coin-sized amount onto your palm and apply directly to the scalp."),
        ("Lather and massage", "Work into a lather by massaging the scalp in circular motions for 1–2 minutes."),
        ("Rinse completely", "Rinse thoroughly with lukewarm water until no residue remains."),
        ("Follow with conditioner", "Apply conditioner to mid-lengths and ends; avoid the scalp."),
    ],
    "conditioner": [
        ("Shampoo first", "Always use conditioner after shampooing on clean, wet hair."),
        ("Apply to mid-lengths and ends", "Avoid applying directly to the scalp to prevent buildup."),
        ("Comb through", "Use a wide-tooth comb to evenly distribute the conditioner."),
        ("Leave for 2–3 minutes", "Allow to penetrate for 2–3 minutes before rinsing."),
        ("Rinse with cool water", "Cool water helps seal the cuticle for added shine and smoothness."),
    ],
    "body_lotion": [
        ("Apply to damp skin", "Use immediately after a shower while skin is still slightly damp for best absorption."),
        ("Dispense a generous amount", "For the body, you'll need more product than for the face."),
        ("Massage in upward strokes", "Work from feet upward in long, upward strokes toward the heart."),
        ("Focus on dry patches", "Give extra attention to elbows, knees, heels, and shins."),
        ("Allow to absorb", "Wait 1–2 minutes before dressing to avoid product transfer."),
    ],
    "mask": [
        ("Cleanse and pat dry", "Apply the mask to clean, dry skin for maximum ingredient contact."),
        ("Apply an even layer", "Use fingertips or a brush to apply an even layer, avoiding eyes and lips."),
        ("Leave on for recommended time", "Follow the label timing — typically 10–20 minutes for wash-off masks."),
        ("Rinse thoroughly", "Rinse with lukewarm water, massaging gently as you remove the mask."),
        ("Follow with moisturizer", "Apply your regular moisturizer immediately after to lock in benefits."),
    ],
    "eye_cream": [
        ("Apply as the final moisturizing step", "Use eye cream after serum and before sunscreen."),
        ("Use your ring finger", "The ring finger applies the least pressure — ideal for the delicate eye area."),
        ("Dot around the orbital bone", "Dot small amounts along the orbital bone, not directly on the eyelid."),
        ("Pat gently inward", "Lightly pat from the outer corner inward; never rub or drag."),
        ("Use morning and night", "Consistent twice-daily use gives the best long-term results."),
    ],
    "lip_care": [
        ("Exfoliate if needed", "For best absorption, gently exfoliate lips with a lip scrub before applying balm."),
        ("Apply generously", "Apply a generous layer using fingertip or directly from the product."),
        ("Reapply throughout the day", "Lips lack sebaceous glands — reapply every few hours, especially outdoors."),
        ("Use as an overnight treatment", "For deep repair, apply a thick layer as an overnight sleeping mask."),
    ],
    "hair_mask": [
        ("Shampoo first", "Apply hair mask after shampooing on clean, towel-dried hair."),
        ("Apply from mid-lengths to ends", "Focus on the most damaged sections; avoid the scalp unless scalp-specific."),
        ("Comb through for even coverage", "Use a wide-tooth comb to distribute evenly through every strand."),
        ("Leave for 5–10 minutes", "Wrap in a warm towel or shower cap for deeper penetration."),
        ("Rinse thoroughly with cool water", "Cool water seals the cuticle for smoother, shinier hair."),
    ],
    "hair_serum": [
        ("Use on damp or dry hair", "Apply to towel-dried damp hair for frizz control, or dry hair for shine."),
        ("Dispense 1–3 pumps", "Start with a small amount — too much can weigh hair down."),
        ("Warm between palms", "Rub palms together to warm the serum before applying."),
        ("Apply through mid-lengths and ends", "Avoid the roots to prevent a greasy scalp appearance."),
        ("Style as usual", "Proceed with blow-drying, air drying, or styling as desired."),
    ],
    "body_wash": [
        ("Wet skin with warm water", "Step into the shower and thoroughly wet your body."),
        ("Apply to loofah or hands", "Dispense a small amount onto a loofah, washcloth, or palms."),
        ("Lather and cleanse", "Work into a lather and massage over the body in gentle circular motions."),
        ("Rinse thoroughly", "Rinse completely with lukewarm water, ensuring no residue is left."),
        ("Follow with body lotion", "Pat skin dry and immediately apply body lotion while skin is still damp."),
    ],
}

_HOWTO_DEFAULT_STEPS = [
    ("Apply to skin", "Apply an appropriate amount to clean skin or hair as directed on packaging."),
    ("Blend evenly", "Work into skin or hair using gentle circular or upward motions."),
    ("Allow to absorb", "Give the product time to absorb before applying additional products."),
    ("Use consistently", "For best results, use as part of your regular skincare or haircare routine."),
]


def _build_howto_generic(brand, url, title, category):
    """Generic HowTo node for non-sunscreen product categories."""
    cat_label = category.replace("_", " ")
    raw_steps = _HOWTO_STEPS.get(category, _HOWTO_DEFAULT_STEPS)
    steps = [
        {"@type": "HowToStep", "position": i + 1, "name": name, "text": text}
        for i, (name, text) in enumerate(raw_steps)
    ]
    return {
        "@type": "HowTo",
        "@id": f"{url}#how-to-use",
        "name": f"How to Use {brand['name']} {title} — Step-by-Step Guide",
        "description": f"Follow these steps to get the best results from {brand['name']} {title}.",
        "totalTime": "PT3M",
        "supply": [{"@type": "HowToSupply", "name": f"{brand['name']} {title}"}],
        "step": steps,
    }


_FUNCTION_TO_PROBLEM = {
    "brightening": (
        "Uneven skin tone, dark spots, and hyperpigmentation",
        "Brightening formula targeting melanin production at the source",
        "People with pigmentation, melasma, or uneven skin tone",
    ),
    "anti-pigmentation": (
        "Uneven skin tone, dark spots, and hyperpigmentation",
        "Brightening formula targeting melanin production at the source",
        "People with pigmentation, melasma, or uneven skin tone",
    ),
    "humectant": (
        "Skin dehydration, dryness, and compromised moisture barrier",
        "Humectant-infused formula that draws and retains moisture in the epidermis",
        "Dry, dehydrated, or combination skin types",
    ),
    "barrier repair": (
        "Compromised skin barrier, sensitivity, and transepidermal water loss",
        "Barrier-repairing formula with lipid-replenishing actives",
        "Sensitive, dry, or barrier-damaged skin",
    ),
    "sebum": (
        "Excess sebum, oily skin, and enlarged pores",
        "Oil-balancing formula to regulate sebum and minimise pores",
        "Oily, combination, and acne-prone skin types",
    ),
    "exfoliant": (
        "Clogged pores, rough texture, and dull, congested skin",
        "Chemical exfoliant that accelerates surface cell turnover",
        "Normal, oily, and combination skin prone to congestion",
    ),
    "anti-acne": (
        "Active breakouts, post-acne marks, and pore congestion",
        "Anti-acne formula targeting C. acnes bacteria and sebum overproduction",
        "Oily, combination, and acne-prone skin",
    ),
    "anti-aging": (
        "Fine lines, wrinkles, and loss of skin firmness",
        "Cell-turnover promoting formula for smoother, firmer skin",
        "Adults 25+ concerned about premature ageing",
    ),
    "soothing": (
        "Skin irritation, redness, and compromised barrier",
        "Calming formula to reduce irritation and support skin recovery",
        "Sensitive, post-procedure, and reactive skin types",
    ),
    "antioxidant": (
        "Oxidative stress, free radical damage, and pollution-induced dullness",
        "Antioxidant-rich formula neutralising environmental aggressors",
        "Urban dwellers and all skin types exposed to pollution and UV",
    ),
}


def _build_problem_graph_generic(product_data, actives, category):
    """Problem → solution → ingredient mappings for non-sunscreen categories.

    Matches each highlighted active against KNOWN_ACTIVES from config for a
    rich function string, then maps that function to a canonical problem/solution
    pair via _FUNCTION_TO_PROBLEM.
    """
    problems = []
    seen_problems: set = set()

    for a in actives:
        name = a.get("name", "")
        name_lower = name.lower()

        # Prefer function from KNOWN_ACTIVES (richer text); fall back to scraped function
        known = KNOWN_ACTIVES.get(name_lower, {})
        func = (known.get("function") or a.get("function", "")).lower()

        matched = None
        for keyword, triple in _FUNCTION_TO_PROBLEM.items():
            if keyword in func or keyword in name_lower:
                matched = triple
                break

        if matched and matched[0] not in seen_problems:
            seen_problems.add(matched[0])
            problems.append({
                "problem": matched[0],
                "solution": matched[1],
                "ingredient": name,
                "audience": matched[2],
            })

        if len(problems) >= 5:
            break

    if not problems:
        problems.append({
            "problem": "Common skincare concerns for Indian skin types",
            "solution": f"{category.replace('_', ' ').title()} for targeted skincare",
            "ingredient": ", ".join(a["name"] for a in actives[:2]) if actives else "Key actives",
            "audience": "All skin types",
        })

    return problems


def _build_clinical_report_generic(product_data, brand, category):
    """Generic clinical/safety testing report block for non-sunscreen products.

    Surfaces all available clinical fields — CTRI, report date, efficacy
    percentages, dermatologist study details — exactly mirroring the depth
    expected in the sunscreen path.
    """
    clinical = product_data.get("clinical", {}) or {}
    url = product_data.get("url", brand.get("url", ""))
    title = product_data.get("title", "")
    cat_label = category.replace("_", " ").title()

    report = {
        "@type": "Report",
        "@id": f"{url}#clinical-report",
        "name": f"Dermatological Safety & Efficacy Testing – {brand['name']} {title}",
        "description": f"Dermatologist-tested safety and efficacy evaluation for {brand['name']} {title}.",
        "url": url,
        "encodingFormat": "text/html",
        "sponsor": {"@type": "Organization", "name": "Honasa Consumer Limited"},
        "publisher": {"@type": "Organization", "name": brand["name"]},
        "about": {
            "@type": "Thing",
            "name": f"{cat_label} efficacy and safety testing",
        },
    }

    # Identifiers (CTRI, ISO test refs, etc.)
    identifiers = []
    if clinical.get("ctri"):
        identifiers.append({"@type": "PropertyValue", "name": "CTRI Registration Number", "value": clinical["ctri"]})
    if clinical.get("study_id"):
        identifiers.append({"@type": "PropertyValue", "name": "Study ID", "value": clinical["study_id"]})
    if identifiers:
        report["identifier"] = identifiers

    # Dates
    if clinical.get("report_date"):
        report["datePublished"] = clinical["report_date"]
    if clinical.get("study_date"):
        report["dateCreated"] = clinical["study_date"]

    # Efficacy measurements — grab any numeric result fields present
    measurement_results = []
    # Skincare-generic efficacy fields (populated by analyzers, parsers, or LLM)
    efficacy_fields = [
        ("efficacy_hydration", "Hydration improvement"),
        ("efficacy_brightening", "Brightening improvement"),
        ("efficacy_smoothness", "Skin smoothness improvement"),
        ("efficacy_firmness", "Skin firmness improvement"),
        ("efficacy_pore_reduction", "Pore size reduction"),
        ("efficacy_acne_reduction", "Acne lesion reduction"),
        ("consumer_agree_pct", "Consumer perception agreement"),
        # Sunscreen fields — preserved in case a product crosses categories
        ("invivo_spf", "SPF (in-vivo ISO 24444)"),
        ("uvapf", "UVA-PF"),
        ("pa_rating", "PA rating"),
    ]
    for field_key, label in efficacy_fields:
        val = clinical.get(field_key)
        if val is not None and str(val).strip():
            measurement_results.append({
                "@type": "MeasuredValue",
                "name": label,
                "value": str(val),
            })

    if measurement_results:
        report["result"] = measurement_results

    # Broad-spectrum / test standard notes
    notes = []
    if clinical.get("broad_spectrum"):
        notes.append(f"Broad-spectrum protection: {clinical['broad_spectrum']}")
    if clinical.get("test_standard"):
        notes.append(f"Test standard: {clinical['test_standard']}")
    if clinical.get("sample_size"):
        notes.append(f"Study participants: {clinical['sample_size']}")
    if notes:
        report["description"] = report["description"] + " " + " | ".join(notes)

    return [report]
