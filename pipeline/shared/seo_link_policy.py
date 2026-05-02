"""SEO link policy — anchor-text + referral rules.

Two rules, applied to any HTML body before publish:

  1. Tier-based external-anchor whitelist: keep ALL tier1 and tier2 citations
     (authoritative sources we want credited). Unwrap tier3, unknown, and
     competitor-brand anchors to plain text. Fallback when no DB connection
     is supplied: keep the first external anchor by document order.
  2. Add rel="nofollow noopener" to every surviving external anchor.

Plus the anchor-text rule (`is_acceptable_anchor_text`):
  Internal product anchors must contain the SPECIFIC product name (e.g.
  "vitamin c serum", "haldi turmeric sunscreen") — never a single
  category word ("sunscreen", "face wash", "serum"). The rule:
    - At least 2 meaningful words (drop articles)
    - Not all words are pure category descriptors

Internal anchors (host in OWN_BRANDS) are otherwise encouraged.

Used by:
  - generate_answers.py (post-processing)
  - blog/generate_blog.py (post-processing)
  - apply_referral_policy.py (retroactive referral-policy cleanup)
  - apply_anchor_text_policy.py (retroactive anchor-text cleanup)
"""

from __future__ import annotations

import re
import sqlite3
from typing import Dict, Optional, Tuple

from pipeline.step4_research_sources.filter_sources import is_own_brand, host_of

# Capture full anchor including attributes + inner text.
_ANCHOR_RE = re.compile(
    r'<a\b([^>]*)\bhref\s*=\s*["\']([^"\']+)["\']([^>]*)>(.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)

_TIER_PRIORITY = {"tier1": 3, "tier2": 2, "tier3": 1}

# ── Anchor-text policy ─────────────────────────────────────────────────
# Words that are too generic to anchor a product link on their own. A
# product anchor must always include something distinctive (ingredient,
# brand prefix, descriptor) in addition to whatever category word fits.
CATEGORY_WORDS = {
    "sunscreen", "sunscreens", "moisturiser", "moisturisers",
    "moisturizer", "moisturizers", "cleanser", "cleansers",
    "serum", "serums", "cream", "creams", "toner", "toners",
    "mask", "masks", "lotion", "lotions",
    "shampoo", "shampoos", "conditioner", "conditioners",
    "wash", "washes", "scrub", "scrubs", "exfoliator", "exfoliators",
    "balm", "balms", "oil", "oils", "gel", "gels", "spray", "sprays",
    "foundation", "concealer", "lipstick", "kit", "kits",
    "face", "eye", "lip", "body", "hair", "skin",
    "treatment", "treatments", "product", "products",
}

# Articles / determiners stripped before counting "meaningful" tokens
_ARTICLE_TOKENS = {"the", "a", "an", "this", "your", "our", "my"}


def is_acceptable_anchor_text(text: str) -> bool:
    """True if `text` is allowed as the visible anchor for an internal
    product link.

    Reject single category words like "sunscreen" or "face wash" — too
    generic, leaks SEO juice and gives users no signal what they'll get.
    Accept multi-word product names with a distinctive token like
    "vitamin c serum" or "haldi turmeric sunscreen".

    Rules:
      - Strip HTML tags.
      - Drop articles (the, a, an, this, your, ...).
      - Need >= 2 meaningful tokens.
      - Reject if EVERY meaningful token is a category word (e.g.
        "face wash", "eye cream").
    """
    if not text:
        return False
    plain = re.sub(r"<[^>]+>", "", text).strip()
    tokens = [t for t in re.split(r"\W+", plain) if t]
    meaningful = [t for t in tokens if t.lower() not in _ARTICLE_TOKENS]
    if len(meaningful) < 2:
        return False
    if all(t.lower() in CATEGORY_WORDS for t in meaningful):
        return False
    return True


def _build_url_authority_lookup(conn: sqlite3.Connection) -> Dict[str, int]:
    """Return {url -> tier-priority-int} from the `sources` table so we can
    rank external anchors by authority. Higher int = higher priority."""
    lookup: Dict[str, int] = {}
    rows = conn.execute(
        "SELECT url, authority_level FROM sources WHERE url IS NOT NULL"
    ).fetchall()
    for url, lvl in rows:
        if not url:
            continue
        prio = _TIER_PRIORITY.get((lvl or "").strip(), 0)
        # Keep the highest priority if URL appears multiple times
        if prio > lookup.get(url, -1):
            lookup[url] = prio
    return lookup


def _strip_rel_attr(attrs: str) -> str:
    """Remove any existing rel="..." from an attribute string."""
    return re.sub(r'\s*\brel\s*=\s*["\'][^"\']*["\']', "", attrs, flags=re.IGNORECASE)


def _add_nofollow(attrs_left: str, attrs_right: str) -> Tuple[str, str]:
    """Strip any existing rel and inject rel="nofollow noopener".
    Returns the new (left_attrs, right_attrs)."""
    left = _strip_rel_attr(attrs_left)
    right = _strip_rel_attr(attrs_right)
    # Append the new rel attribute to the right side (after href)
    right_with_rel = right.rstrip() + ' rel="nofollow noopener"'
    return left, right_with_rel


def enforce_referral_policy(
    html: str,
    conn: Optional[sqlite3.Connection] = None,
) -> Tuple[str, Dict[str, int]]:
    """Apply the SEO referral policy to an HTML body.

    Args:
      html: source HTML
      conn: optional DB connection — if provided, used to rank external
        anchors by their `sources.authority_level`. Without it, we keep
        the first external anchor by document order.

    Returns:
      (new_html, stats) where stats has {kept, stripped, rel_added,
      internal_kept}.

    Behaviour:
      - Internal anchors (host in OWN_BRANDS): pass through untouched.
      - External anchors: keep ALL whose source is tier1 or tier2 in the
        `sources` table (priority >= 2). Unwrap everything else (tier3,
        unknown, competitor brand pages). Add rel="nofollow noopener" to
        every survivor. When no DB conn is supplied, fall back to keeping
        the first external anchor by document order.
    """
    if not html:
        return html, {"kept": 0, "stripped": 0, "rel_added": 0, "internal_kept": 0}

    authority = _build_url_authority_lookup(conn) if conn is not None else {}

    # First pass: enumerate external matches and pick the survivors.
    matches = list(_ANCHOR_RE.finditer(html))
    external_indices = []
    for i, m in enumerate(matches):
        href = m.group(2)
        if href.startswith("#"):
            continue
        if not is_own_brand(href):
            external_indices.append(i)

    # Tier-based survivors: every external anchor whose source is tier1 or
    # tier2 (priority >= 2). When no DB conn was provided we have no tier
    # data at all — fall back to the legacy "keep first external" rule.
    survivor_indices: set = set()
    if external_indices:
        if conn is not None:
            for i in external_indices:
                if authority.get(matches[i].group(2), 0) >= 2:
                    survivor_indices.add(i)
        else:
            survivor_indices.add(external_indices[0])

    # Second pass: rebuild the HTML, applying the rule per match.
    out_parts = []
    last_end = 0
    stats = {"kept": 0, "stripped": 0, "rel_added": 0, "internal_kept": 0}
    for i, m in enumerate(matches):
        out_parts.append(html[last_end : m.start()])
        href = m.group(2)
        attrs_left = m.group(1) or ""
        attrs_right = m.group(3) or ""
        inner = m.group(4)
        if href.startswith("#") or is_own_brand(href):
            # Internal / fragment — pass through unchanged
            out_parts.append(m.group(0))
            if not href.startswith("#"):
                stats["internal_kept"] += 1
        else:
            if i in survivor_indices:
                # Keep this one, force rel="nofollow noopener"
                left, right = _add_nofollow(attrs_left, attrs_right)
                out_parts.append(f'<a{left} href="{href}"{right}>{inner}</a>')
                stats["kept"] += 1
                stats["rel_added"] += 1
            else:
                # Unwrap — keep just the inner text
                out_parts.append(inner)
                stats["stripped"] += 1
        last_end = m.end()
    out_parts.append(html[last_end:])
    return "".join(out_parts), stats


# ── Modern UV-filter auto-link policy ──────────────────────────────────
# When an answer mentions a new-gen UV filter (Tinosorb S/M, Mexoryl SX/XL,
# Uvinul A Plus, Uvinul T 150, Iscotrizinol), wrap the first occurrence
# with an anchor to the brand's flagship sunscreen. Idempotent.
#
# Picked one canonical sunscreen per brand — the highest-SEO sunscreen
# whose URL is stable. Add brands here as new sunscreen lines launch.
BRAND_FLAGSHIP_SUNSCREEN: Dict[str, str] = {
    "Aqualogica": "https://aqualogica.in/products/detan-dewy-sunscreen-with-spf-50-pa-for-uvab-and-blue-light-protection-for-glowing-and-well-protected-skin-50-gm",
    "Dr. Sheth's": "https://www.drsheths.com/products/centella-niacinamide-oil-acne-control-sunscreen-spf-50-pa",
    "The Derma Co": "https://thedermaco.com/products/1-hyaluronic-sunscreen-aqua-gel-with-spf-50-pa-80g",
    "Mamaearth": "https://mamaearth.in/product/hydragel-indian-sunscreen-with-aloe-vera-raspberry-for-sun-protection-50-g",
}

MODERN_UV_FILTERS = [
    "Tinosorb S", "Tinosorb M",
    "Mexoryl SX", "Mexoryl XL",
    "Uvinul A Plus", "Uvinul T 150",
    "Iscotrizinol",
]


def _is_inside_anchor(html: str, idx: int) -> bool:
    """Check if position `idx` falls inside an existing <a>...</a>."""
    open_tag = html.rfind("<a ", 0, idx)
    if open_tag == -1:
        open_tag = html.rfind("<a>", 0, idx)
    close_tag = html.rfind("</a>", 0, idx)
    return open_tag > close_tag


def apply_modern_filter_links(html: str, brand: str) -> Tuple[str, Dict[str, int]]:
    """Wrap first mention of each modern UV filter with a hyperlink to the
    brand's flagship sunscreen. Idempotent — skips mentions already inside
    an <a>. No-op if brand has no flagship URL configured."""
    stats = {"wrapped": 0, "skipped_inside_anchor": 0}
    flagship = BRAND_FLAGSHIP_SUNSCREEN.get(brand)
    if not html or not flagship:
        return html, stats

    out = html
    for filter_name in MODERN_UV_FILTERS:
        # Word-boundary match, allow optional `-` between word and S/M/SX/XL
        # so "Tinosorb-S" / "Mexoryl-SX" also catch.
        token = re.escape(filter_name).replace(r"\ ", r"\s*-?\s*")
        pat = re.compile(rf"\b{token}\b", re.I)
        m = pat.search(out)
        if not m:
            continue
        if _is_inside_anchor(out, m.start()):
            stats["skipped_inside_anchor"] += 1
            continue
        anchor = (
            f'<a href="{flagship}" rel="noopener">'
            f'{out[m.start():m.end()]}</a>'
        )
        out = out[: m.start()] + anchor + out[m.end():]
        stats["wrapped"] += 1
    return out, stats
