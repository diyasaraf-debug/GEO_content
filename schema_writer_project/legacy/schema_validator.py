"""Validation helpers to keep generated schemas aligned to the reference contract."""

from __future__ import annotations

import re
from typing import Any, Dict, List

_PLACEHOLDER_URL_RE = re.compile(
    r"/(?:p|dp|product)/(?:1234|5678|9876|0000)\d*"
    r"|itm1234567"
    r"|/p/[12345]\d{5,6}(?:[/?]|$)"
    r"|example\.com"
    r"|placeholder",
    re.IGNORECASE,
)


def _node_map(schema: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    return {
        node.get("@type"): node
        for node in schema.get("@graph", [])
        if isinstance(node, dict) and node.get("@type")
    }


def validate_schema(schema: Dict[str, Any], contract: Dict[str, Any]) -> Dict[str, List[str]]:
    issues: Dict[str, List[str]] = {"errors": [], "warnings": []}
    nodes = _node_map(schema)
    actual_order = [node.get("@type") for node in schema.get("@graph", [])]
    expected_order = contract.get("graph_order", [])

    if actual_order != expected_order:
        issues["errors"].append(f"Graph order mismatch. Expected {expected_order}, got {actual_order}")

    for node_type in contract.get("required_node_types", []):
        if node_type not in nodes:
            issues["errors"].append(f"Missing required node: {node_type}")

    product = nodes.get("Product")
    if not product:
        return issues

    for key in contract.get("product_required_keys", []):
        if key not in product:
            issues["errors"].append(f"Missing Product field: {key}")

    for key, minimum in contract.get("product_min_counts", {}).items():
        value = product.get(key, [])
        actual = len(value) if isinstance(value, list) else (1 if value else 0)
        if actual < minimum:
            issues["warnings"].append(f"Product field '{key}' is shallower than reference ({actual} < {minimum})")

    prop_names = {
        item.get("name")
        for item in product.get("additionalProperty", [])
        if isinstance(item, dict) and item.get("name")
    }
    for name in contract.get("additional_property_names", []):
        if name not in prop_names:
            issues["warnings"].append(f"Missing additionalProperty name: {name}")

    faq = nodes.get("FAQPage", {})
    faq_count = len(faq.get("mainEntity", [])) if faq else 0
    if faq_count < contract.get("faq_min_count", 0):
        issues["warnings"].append(
            f"FAQ count is shallower than reference ({faq_count} < {contract.get('faq_min_count', 0)})"
        )

    subject_of = product.get("subjectOf", [])
    report = subject_of[0] if isinstance(subject_of, list) and subject_of else {}
    for key in contract.get("subjectof_required_keys", []):
        if key not in report:
            issues["warnings"].append(f"Missing subjectOf field: {key}")

    forbidden_brands = {
        "mamaearth",
        "the derma co",
        "thedermaco",
        "aqualogica",
        "dr. sheth",
        "dr sheth",
        "dr sheths",
    }
    for item in product.get("isSimilarTo", []) if isinstance(product.get("isSimilarTo"), list) else []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name", "")).lower()
        if any(brand in name for brand in forbidden_brands):
            issues["warnings"].append(f"isSimilarTo includes a forbidden sibling or house brand: {item.get('name', '')}")

    # offers — required for Google rich results
    if "offers" not in product:
        issues["errors"].append("Missing Product field: offers (required for Google rich results)")

    # sameAs — flag placeholder / hallucinated URLs
    sameAs = product.get("sameAs", [])
    if isinstance(sameAs, list):
        for url in sameAs:
            if isinstance(url, str) and _PLACEHOLDER_URL_RE.search(url):
                issues["warnings"].append(f"Likely fabricated sameAs URL: {url}")

    # hasPart — enforce minimum depth
    hasPart_min = contract.get("product_min_counts", {}).get("hasPart", 3)
    hasPart_actual = len(product.get("hasPart", []))
    if hasPart_actual < max(hasPart_min, 3):
        issues["warnings"].append(
            f"hasPart too shallow ({hasPart_actual} < {max(hasPart_min, 3)}) — "
            "add more UV filter or active ingredient entries"
        )

    # aggregateRating vs review count consistency
    agg = product.get("aggregateRating", {})
    if isinstance(agg, dict) and agg.get("reviewCount"):
        try:
            agg_count = int(agg["reviewCount"])
            review_list = product.get("review", [])
            if isinstance(review_list, list) and len(review_list) > 0:
                if agg_count > len(review_list) * 5:
                    issues["warnings"].append(
                        f"aggregateRating.reviewCount ({agg_count}) is inconsistent with "
                        f"review array length ({len(review_list)})"
                    )
        except (ValueError, TypeError):
            pass

    # Marketplace aggregate reviews
    reviews = product.get("review", []) if isinstance(product.get("review"), list) else []
    marketplace_review_count = sum(
        1 for r in reviews
        if isinstance(r, dict)
        and isinstance(r.get("author"), dict)
        and r["author"].get("@type") == "Organization"
    )
    if marketplace_review_count == 0:
        issues["warnings"].append(
            "No marketplace aggregate reviews found (expected from Amazon, Nykaa, Flipkart, etc.)"
        )
    else:
        # Verify each marketplace review has required fields
        for r in reviews:
            if not isinstance(r, dict):
                continue
            author = r.get("author", {})
            if not isinstance(author, dict) or author.get("@type") != "Organization":
                continue
            mp_name = author.get("name", "")
            rating = r.get("reviewRating", {})
            if not isinstance(rating, dict) or not rating.get("ratingValue"):
                issues["warnings"].append(
                    f"Marketplace review for '{mp_name}' missing ratingValue"
                )
            if not r.get("url"):
                issues["warnings"].append(
                    f"Marketplace review for '{mp_name}' missing product URL"
                )

    faq = nodes.get("FAQPage", {})
    generic_brand_answer_pattern = re.compile(
        r"\b(neutrogena|la roche[- ]posay|minimalist|cetaphil|iba|bioderma|fixderma|requil|re'equil)\b",
        re.IGNORECASE,
    )
    for item in faq.get("mainEntity", []) if isinstance(faq.get("mainEntity"), list) else []:
        if not isinstance(item, dict):
            continue
        answer = item.get("acceptedAnswer", {})
        text = answer.get("text", "") if isinstance(answer, dict) else ""
        if text and generic_brand_answer_pattern.search(text):
            issues["warnings"].append("FAQ answer includes generic unrelated brand recommendations")

    return issues
