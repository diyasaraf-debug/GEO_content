"""Reference schema contract extracted from the Derma Co backbone."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict


DEFAULT_REFERENCE_PATH = Path(__file__).parent / "thedermaco_sunscreen_schema_v5_final.json"


def load_reference_schema(path: str | Path = DEFAULT_REFERENCE_PATH) -> Dict[str, Any]:
    ref_path = Path(path)
    return json.loads(ref_path.read_text(encoding="utf-8"))


def build_contract(reference: Dict[str, Any]) -> Dict[str, Any]:
    graph = reference.get("@graph", [])

    # Support both @graph-wrapped schemas and flat Product schemas
    if graph:
        nodes_by_type = {
            node.get("@type"): node
            for node in graph
            if isinstance(node, dict) and node.get("@type")
        }
        product = nodes_by_type.get("Product", {})
        faq_entities = nodes_by_type.get("FAQPage", {}).get("mainEntity", [])
        graph_order = [node.get("@type") for node in graph]
    else:
        # Flat schema: the root IS the Product node
        product = reference if reference.get("@type") == "Product" else {}
        # FAQs: flat schema nests them as mainEntity (FAQPage) -> mainEntity (Q&A list)
        faq_node = product.get("mainEntity", {})
        if isinstance(faq_node, dict):
            faq_entities = faq_node.get("mainEntity", [])
        else:
            faq_entities = faq_node if isinstance(faq_node, list) else []
        graph_order = ["WebSite", "Brand", "ItemPage", "Product", "HowTo", "FAQPage", "BreadcrumbList", "ItemList"]

    subject_of = product.get("subjectOf", [])
    report = subject_of[0] if isinstance(subject_of, list) and subject_of else {}

    return {
        "graph_order": graph_order,
        "required_node_types": graph_order,
        "product_required_keys": list(product.keys()),
        "product_min_counts": {
            "additionalProperty": len(product.get("additionalProperty", [])),
            "hasPart": len(product.get("hasPart", [])),
            "hasVariant": len(product.get("hasVariant", [])),
            "citation": len(product.get("citation", [])) if isinstance(product.get("citation"), list) else 1,
            "review": len(product.get("review", [])) if isinstance(product.get("review"), list) else 1,
        },
        "faq_min_count": len(faq_entities),
        "subjectof_required_keys": list(report.keys()) if isinstance(report, dict) else [],
        "additional_property_names": [
            item.get("name")
            for item in product.get("additionalProperty", [])
            if isinstance(item, dict) and item.get("name")
        ],
    }


def load_contract(path: str | Path = DEFAULT_REFERENCE_PATH) -> Dict[str, Any]:
    return build_contract(load_reference_schema(path))
