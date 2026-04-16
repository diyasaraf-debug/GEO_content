#!/usr/bin/env python3
"""
Generate FAQPage JSON-LD schema.

Key behavior:
- Preserves the answer text as-is
- Produces valid JSON-LD
- Supports optional entity tagging
- Supports optional author metadata
- Supports optional canonical / alternate URLs
"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from enum import Enum
from typing import Any, Dict, List, Optional


class ContentFormat(Enum):
    TEXT = "text"
    LIST = "list"
    TABLE = "table"
    HOWTO = "howto"
    COMPARISON = "comparison"
    LISTICLE = "listicle"


class GeoRegion(Enum):
    ALL_INDIA = "all-india"
    NORTH_INDIA = "north-india"
    SOUTH_INDIA = "south-india"
    EAST_INDIA = "east-india"
    WEST_INDIA = "west-india"
    NORTHEAST_INDIA = "northeast-india"


WIKIDATA_ENTITIES = {
    "niacinamide": {"@id": "https://www.wikidata.org/entity/Q15411862", "name": "Niacinamide"},
    "retinol": {"@id": "https://www.wikidata.org/entity/Q424887", "name": "Retinol"},
    "tretinoin": {"@id": "https://www.wikidata.org/entity/Q422438", "name": "Tretinoin"},
    "salicylic acid": {"@id": "https://www.wikidata.org/entity/Q82263", "name": "Salicylic acid"},
    "hyaluronic acid": {"@id": "https://www.wikidata.org/entity/Q407308", "name": "Hyaluronic acid"},
    "vitamin c": {"@id": "https://www.wikidata.org/entity/Q193598", "name": "Ascorbic acid"},
    "glycolic acid": {"@id": "https://www.wikidata.org/entity/Q409225", "name": "Glycolic acid"},
    "benzoyl peroxide": {"@id": "https://www.wikidata.org/entity/Q407281", "name": "Benzoyl peroxide"},
    "ceramide": {"@id": "https://www.wikidata.org/entity/Q422528", "name": "Ceramide"},
    "ceramides": {"@id": "https://www.wikidata.org/entity/Q422528", "name": "Ceramide"},
    "glycerin": {"@id": "https://www.wikidata.org/entity/Q132851", "name": "Glycerol"},
    "squalane": {"@id": "https://www.wikidata.org/entity/Q60235984", "name": "Squalane"},
    "azelaic acid": {"@id": "https://www.wikidata.org/entity/Q411390", "name": "Azelaic acid"},
    "lactic acid": {"@id": "https://www.wikidata.org/entity/Q161233", "name": "Lactic acid"},
    "zinc oxide": {"@id": "https://www.wikidata.org/entity/Q188793", "name": "Zinc oxide"},
    "titanium dioxide": {"@id": "https://www.wikidata.org/entity/Q193521", "name": "Titanium dioxide"},
    "kojic acid": {"@id": "https://www.wikidata.org/entity/Q421576", "name": "Kojic acid"},
    "tea tree oil": {"@id": "https://www.wikidata.org/entity/Q1534488", "name": "Tea tree oil"},
    "aloe vera": {"@id": "https://www.wikidata.org/entity/Q80531", "name": "Aloe vera"},
    "acne": {"@id": "https://www.wikidata.org/entity/Q131426", "name": "Acne"},
    "pigmentation": {"@id": "https://www.wikidata.org/entity/Q271178", "name": "Hyperpigmentation"},
    "hyperpigmentation": {"@id": "https://www.wikidata.org/entity/Q271178", "name": "Hyperpigmentation"},
    "melasma": {"@id": "https://www.wikidata.org/entity/Q671682", "name": "Melasma"},
    "eczema": {"@id": "https://www.wikidata.org/entity/Q128387", "name": "Eczema"},
    "rosacea": {"@id": "https://www.wikidata.org/entity/Q193046", "name": "Rosacea"},
    "dandruff": {"@id": "https://www.wikidata.org/entity/Q186235", "name": "Dandruff"},
    "dark circles": {"@id": "https://www.wikidata.org/entity/Q5765463", "name": "Periorbital dark circles"},
    "stretch marks": {"@id": "https://www.wikidata.org/entity/Q1477836", "name": "Stretch marks"},
    "hair loss": {"@id": "https://www.wikidata.org/entity/Q191776", "name": "Hair loss"},
    "hair fall": {"@id": "https://www.wikidata.org/entity/Q191776", "name": "Hair loss"},
    "sunscreen": {"@id": "https://www.wikidata.org/entity/Q179661", "name": "Sunscreen"},
    "moisturiser": {"@id": "https://www.wikidata.org/entity/Q56267782", "name": "Moisturizer"},
    "moisturizer": {"@id": "https://www.wikidata.org/entity/Q56267782", "name": "Moisturizer"},
    "shampoo": {"@id": "https://www.wikidata.org/entity/Q180204", "name": "Shampoo"},
    "serum": {"@id": "https://www.wikidata.org/entity/Q64706892", "name": "Serum (cosmetics)"},
    "cleanser": {"@id": "https://www.wikidata.org/entity/Q223807", "name": "Cleanser"},
    "oily skin": {"@id": "https://www.wikidata.org/entity/Q3100078", "name": "Oily skin"},
    "dry skin": {"@id": "https://www.wikidata.org/entity/Q949302", "name": "Xerosis"},
    "sensitive skin": {"@id": "https://www.wikidata.org/entity/Q7450294", "name": "Sensitive skin"},
}

GEO_CONTEXT = {
    "all-india": {
        "climate": "varied",
        "humidity_range": "varies",
        "seasonal_concerns": ["sun-damage", "dehydration", "pollution"],
        "popular_ingredients": ["niacinamide", "vitamin-c", "sunscreen"],
    },
    "north-india": {
        "climate": "cold-dry-winters-hot-summers",
        "humidity_range": "20-60%",
        "seasonal_concerns": ["dry-skin", "chapping", "winter-flaking"],
        "popular_ingredients": ["glycerin", "hyaluronic-acid", "ceramides"],
    },
    "south-india": {
        "climate": "tropical-humid-year-round",
        "humidity_range": "60-90%",
        "seasonal_concerns": ["oily-skin", "fungal-infections", "sweat-sensitivity"],
        "popular_ingredients": ["salicylic-acid", "niacinamide", "azelaic-acid"],
    },
    "east-india": {
        "climate": "humid-monsoon",
        "humidity_range": "70-95%",
        "seasonal_concerns": ["acne", "hyperpigmentation", "fungal-issues"],
        "popular_ingredients": ["benzoyl-peroxide", "tea-tree-oil", "glycolic-acid"],
    },
    "west-india": {
        "climate": "arid-coastal",
        "humidity_range": "40-80%",
        "seasonal_concerns": ["sun-damage", "dehydration", "pollution"],
        "popular_ingredients": ["vitamin-c", "sunscreen", "antioxidants"],
    },
    "northeast-india": {
        "climate": "subtropical-monsoon",
        "humidity_range": "65-90%",
        "seasonal_concerns": ["hair-loss", "scalp-issues", "frizz"],
        "popular_ingredients": ["tea-tree-oil", "aloe-vera", "oils"],
    },
}


@dataclass
class TableRow:
    cells: list


@dataclass
class ListItem:
    position: int
    name: str
    description: Optional[str] = None


@dataclass
class HowToStep:
    position: int
    name: str
    text: str
    duration: Optional[str] = None
    image_url: Optional[str] = None


@dataclass
class ContentBlock:
    format: ContentFormat
    title: Optional[str] = None
    items: Optional[list] = None
    headers: Optional[list] = None
    raw_content: Optional[str] = None
    geo_region: Optional[GeoRegion] = None


def resolve_entity_tags(tags: list) -> list:
    """Resolve entity_tags to schema.org Thing objects with WikiData @id."""
    resolved = []
    seen = set()

    for tag in tags or []:
        key = str(tag).strip().lower()
        if key in WIKIDATA_ENTITIES and key not in seen:
            entity = WIKIDATA_ENTITIES[key]
            resolved.append(
                {
                    "@type": "Thing",
                    "@id": entity["@id"],
                    "name": entity["name"],
                }
            )
            seen.add(key)

    return resolved


def strip_html_to_text(html: str) -> str:
    """Convert HTML to clean plain text for schema text field."""
    if not html:
        return ""
    # Remove script/style
    text = re.sub(r"<script[^>]*>.*?</script>", "", html, flags=re.DOTALL)
    text = re.sub(r"<style[^>]*>.*?</style>", "", text, flags=re.DOTALL)
    # Convert block elements to newlines
    text = re.sub(r"<br\s*/?>", "\n", text)
    text = re.sub(r"</(?:p|div|h[1-6]|tr|li)>", "\n", text)
    text = re.sub(r"<(?:p|div|h[1-6])[^>]*>", "\n", text)
    # Convert list items to bullet points
    text = re.sub(r"<li[^>]*>", "- ", text)
    # Remove all remaining tags
    text = re.sub(r"<[^>]+>", "", text)
    # Clean up entities
    text = text.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
    text = text.replace("&nbsp;", " ").replace("&#8212;", "-").replace("&#8211;", "-")
    # Normalize whitespace
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = re.sub(r" {2,}", " ", text)
    return text.strip()


def parse_html_tables(html: str) -> List[ContentBlock]:
    """Extract all <table> elements from HTML into structured TableRow blocks."""
    blocks = []
    for table_match in re.finditer(r"<table[^>]*>(.*?)</table>", html, re.DOTALL):
        table_html = table_match.group(1)
        headers = []
        rows = []

        # Extract headers from <th>
        header_cells = re.findall(r"<th[^>]*>(.*?)</th>", table_html, re.DOTALL)
        if header_cells:
            headers = [re.sub(r"<[^>]+>", "", h).strip() for h in header_cells]

        # Extract rows from <tr> containing <td>
        for tr_match in re.finditer(r"<tr[^>]*>(.*?)</tr>", table_html, re.DOTALL):
            tr_html = tr_match.group(1)
            cells = re.findall(r"<td[^>]*>(.*?)</td>", tr_html, re.DOTALL)
            if cells:
                clean_cells = [re.sub(r"<[^>]+>", "", c).strip() for c in cells]
                rows.append(TableRow(clean_cells))

        if headers or rows:
            blocks.append(ContentBlock(format=ContentFormat.TABLE, headers=headers, items=rows))

    return blocks


def parse_html_lists(html: str) -> List[ContentBlock]:
    """Extract <ul> and <ol> elements into structured ListItem blocks."""
    blocks = []

    for list_match in re.finditer(r"<(?:ul|ol)[^>]*>(.*?)</(?:ul|ol)>", html, re.DOTALL):
        list_html = list_match.group(1)
        items = []
        position = 0

        for li_match in re.finditer(r"<li[^>]*>(.*?)</li>", list_html, re.DOTALL):
            position += 1
            li_text = re.sub(r"<[^>]+>", "", li_match.group(1)).strip()
            if not li_text:
                continue
            # Split on colon or dash for name:description
            parts = re.split(r":\s*", li_text, maxsplit=1)
            name = parts[0].strip()
            desc = parts[1].strip() if len(parts) > 1 else None
            items.append(ListItem(position=position, name=name, description=desc))

        if items:
            blocks.append(ContentBlock(format=ContentFormat.LIST, items=items))

    return blocks


def parse_html_headings(html: str) -> List[Dict[str, str]]:
    """Extract section headings from HTML for structured sections."""
    headings = []
    for match in re.finditer(r"<h([2-4])[^>]*>(.*?)</h\1>", html, re.DOTALL):
        level = int(match.group(1))
        text = re.sub(r"<[^>]+>", "", match.group(2)).strip()
        if text:
            headings.append({"level": level, "text": text})
    return headings


def extract_citations(html: str) -> List[Dict[str, str]]:
    """Extract hyperlinked citations from HTML as structured references."""
    citations = []
    seen_urls = set()
    for match in re.finditer(r'<a\s+[^>]*href="([^"]+)"[^>]*>(.*?)</a>', html, re.DOTALL):
        url = match.group(1).strip()
        text = re.sub(r"<[^>]+>", "", match.group(2)).strip()
        if url and url not in seen_urls and not url.startswith("#"):
            citations.append({"@type": "WebPage", "url": url, "name": text})
            seen_urls.add(url)
    return citations


def build_content_blocks(answer_html: str) -> List[ContentBlock]:
    """Parse HTML answer into structured content blocks."""
    blocks: List[ContentBlock] = []

    # Extract tables
    blocks.extend(parse_html_tables(answer_html))

    # Extract lists
    blocks.extend(parse_html_lists(answer_html))

    # If no structured content found, just mark as text
    if not blocks:
        blocks.append(ContentBlock(format=ContentFormat.TEXT, raw_content=answer_html))

    return blocks


def build_list_schema(block: ContentBlock) -> dict:
    return {
        "@type": "ItemList",
        "itemListElement": [
            {
                "@type": "ListItem",
                "position": item.position,
                "name": item.name,
                **({"description": item.description} if getattr(item, "description", None) else {}),
            }
            for item in (block.items or [])
        ],
        "numberOfItems": len(block.items or []),
    }


def build_table_schema(block: ContentBlock) -> dict:
    return {
        "@type": "Table",
        "columnHeader": block.headers or [],
        "rows": [
            {"@type": "TableRow", "cells": row.cells}
            for row in (block.items or [])
        ],
    }


def build_howto_schema(block: ContentBlock) -> dict:
    return {
        "@type": "HowTo",
        "step": [
            {
                "@type": "HowToStep",
                "position": step.position,
                "name": step.name,
                "text": step.text,
                **({"duration": step.duration} if step.duration else {}),
                **({"image": {"@type": "ImageObject", "url": step.image_url}} if step.image_url else {}),
            }
            for step in (block.items or [])
        ],
    }


def build_answer_schema(
    question: str,
    answer_text: str,
    entity_tags: list,
    content_blocks: Optional[list] = None,
) -> dict:
    """
    Build a standard FAQ Question schema.
    The answer text is preserved as-is, with only JSON serialization handling escaping.
    """
    about_entities = resolve_entity_tags(entity_tags)

    answer_obj: Dict[str, Any] = {
        "@type": "Answer",
        "text": strip_html_to_text(answer_text),
    }

    # Extract hyperlinked citations
    citations = extract_citations(answer_text)
    if citations:
        answer_obj["citation"] = citations

    # Structured content from HTML tables/lists
    structured_content = []
    for block in content_blocks or []:
        if block.format == ContentFormat.LIST:
            structured_content.append(build_list_schema(block))
        elif block.format == ContentFormat.TABLE:
            structured_content.append(build_table_schema(block))
        elif block.format == ContentFormat.HOWTO:
            structured_content.append(build_howto_schema(block))

    if structured_content:
        answer_obj["structuredContent"] = structured_content[0] if len(structured_content) == 1 else structured_content

    question_obj: Dict[str, Any] = {
        "@type": "Question",
        "name": question,
        "acceptedAnswer": answer_obj,
    }

    if about_entities:
        question_obj["about"] = about_entities

    return question_obj


def build_geo_context_schema(region_key: str) -> Optional[dict]:
    if not region_key:
        region_key = "all-india"

    if region_key not in GEO_CONTEXT:
        return None

    geo_data = GEO_CONTEXT[region_key]

    return {
        "@type": "Place",
        "name": region_key.replace("-", " ").title(),
        "areaServed": "IN",
        "description": f"Optimized for {geo_data['climate']} climate with {geo_data['humidity_range']} humidity",
        "additionalProperty": [
            {"@type": "PropertyValue", "name": "climate", "value": geo_data["climate"]},
            {"@type": "PropertyValue", "name": "humidity", "value": geo_data["humidity_range"]},
            {"@type": "PropertyValue", "name": "seasonal_concerns", "value": ", ".join(geo_data["seasonal_concerns"])},
            {"@type": "PropertyValue", "name": "recommended_ingredients", "value": ", ".join(geo_data["popular_ingredients"])},
        ],
    }


def build_author_schema(
    name: str,
    url: Optional[str] = None,
    credentials: Optional[str] = None,
    affiliation: Optional[str] = None,
) -> dict:
    author = {
        "@type": "Person",
        "name": name,
    }
    if url:
        author["url"] = url
    if credentials:
        author["hasCredential"] = {
            "@type": "EducationalOccupationalCredential",
            "credentialCategory": credentials,
        }
    if affiliation:
        author["affiliation"] = {
            "@type": "Organization",
            "name": affiliation,
        }
    return author


def build_jsonld(
    question: str,
    answer_text: str,
    language: str,
    entity_tags: Optional[list] = None,
    canonical_url: Optional[str] = None,
    alternate_url: Optional[str] = None,
    related_questions: Optional[List[tuple]] = None,
    author: Optional[dict] = None,
    geo_region: Optional[str] = None,
    date_created: Optional[str] = None,
    date_modified: Optional[str] = None,
) -> str:
    """
    Build FAQPage JSON-LD schema.

    The answer text is kept intact. JSON serialization will escape it correctly.
    """
    lang_code = "en-IN" if language == "en" else "hi-Latn-IN"

    content_blocks = build_content_blocks(answer_text)
    main_answer = build_answer_schema(question, answer_text, entity_tags or [], content_blocks)

    main_entity = [main_answer]

    if related_questions:
        for rel_question, rel_answer in related_questions:
            main_entity.append(
                build_answer_schema(rel_question, rel_answer, entity_tags or [], [])
            )

    data: Dict[str, Any] = {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "inLanguage": lang_code,
        "mainEntity": main_entity,
    }

    if geo_region:
        geo_schema = build_geo_context_schema(geo_region)
        if geo_schema:
            data["areaServed"] = geo_schema

    if author:
        data["author"] = author

    if date_created:
        data["dateCreated"] = date_created
    if date_modified:
        data["dateModified"] = date_modified

    if canonical_url:
        data["mainEntityOfPage"] = canonical_url

    if alternate_url:
        data["isPartOf"] = alternate_url

    return json.dumps(data, ensure_ascii=False, indent=2)


def generate_schema(
    question: str,
    answer_text: str,
    language: str,
    entity_tags: Optional[list] = None,
    author_name: Optional[str] = None,
    author_url: Optional[str] = None,
    author_credentials: Optional[str] = None,
    author_affiliation: Optional[str] = None,
    canonical_url: Optional[str] = None,
    alternate_url: Optional[str] = None,
    related_questions: Optional[List[tuple]] = None,
    geo_region: Optional[str] = None,
    date_created: Optional[str] = None,
    date_modified: Optional[str] = None,
) -> str:
    author = None
    if author_name:
        author = build_author_schema(
            name=author_name,
            url=author_url,
            credentials=author_credentials,
            affiliation=author_affiliation,
        )

    return build_jsonld(
        question=question,
        answer_text=answer_text,
        language=language,
        entity_tags=entity_tags,
        canonical_url=canonical_url,
        alternate_url=alternate_url,
        related_questions=related_questions,
        author=author,
        geo_region=geo_region,
        date_created=date_created,
        date_modified=date_modified,
    )


def main() -> int:
    print("Use generate_schema() from the pipeline.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())