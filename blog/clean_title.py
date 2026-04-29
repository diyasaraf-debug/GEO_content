"""Clean blog titles before sending to LLM."""

import re


# Brand names to remove
BRAND_NAMES = [
    "Mamaearth", "Dr. Sheth's", "Dr Sheth", "Dr Sheths", "The Derma Co",
    "Aqualogica", "BBlunt", "B'Blunt",
]

# Marketplace/social references to remove
MARKETPLACE_REFS = [
    "Nykaa", "Myntra", "Amazon", "Flipkart", "Meesho", "Purplle",
    "Reddit", "YouTube", "Instagram", "TikTok", "Facebook",
]

# Promotional phrases to remove (case-insensitive)
PROMO_PATTERNS = [
    r"buy\s+online",
    r"at\s+best\s+price",
    r"upto\s+\d+%\s+off",
    r"up\s+to\s+\d+%\s+off",
    r"free\s+shipping",
    r"free\s+delivery",
    r"shop\s+now",
    r"order\s+now",
    r"best\s+deals?",
    r"limited\s+offer",
    r"sale\s+price",
    r"discount",
    r"coupon",
    r"cod\s+available",
    r"cash\s+on\s+delivery",
]

# Leading promotional openers ("Buy X", "Shop For X", "Order X", "Get X")
# Only strip when the title still has substantive content after them.
PROMO_OPENER_PATTERN = re.compile(
    r"^\s*(buy|shop\s+for|shop|order|get)\s+",
    flags=re.IGNORECASE,
)

# Bare domain suffixes anywhere in the title — e.g. "fitgood360.com"
DOMAIN_PATTERN = re.compile(
    r"\b[\w-]+\.(?:com|in|org|co|net|io|app|store)\b",
    flags=re.IGNORECASE,
)

# Trailing source attribution: " - X" or " | X" at the end of a title.
# Requires whitespace around the separator so compound words like
# "Acne-Prone" aren't split. Only strips when X is short (≤3 words) or
# contains a domain — protects legitimate tails like "- Benefits".
SOURCE_ATTR_PATTERN = re.compile(r"\s+[-|]\s+([^-|]+?)\s*$")

# Google Search scrape boilerplate in multiple languages (Devanagari Hindi +
# English). Appears at the end of titles scraped from search results.
SEARCH_BOILERPLATE_PATTERNS = [
    r"यह\s*लिंक\s*नए\s*टैब\s*में\s*खुलेगा\.?",  # Hindi: "this link will open in a new tab"
    r"this\s+link\s+will\s+open\s+in\s+a\s+new\s+tab\.?",
    r"opens\s+in\s+(a\s+)?new\s+(tab|window)\.?",
]

# Trailing ellipsis / truncation artifacts: "...", " ....", ". …", etc.
TRAILING_ELLIPSIS_PATTERN = re.compile(r"[\s.]*(?:\.{2,}|…)\s*$")

# Non-Indian languages to skip
SKIP_LANGUAGES = {"ja", "zh", "es", "fr", "de", "ru", "pt", "ar", "ko", "tr", "pl", "nl", "sv"}


def _strip_trailing_source_attribution(title: str) -> str:
    """Strip " - SourceName" / " | SourceName" at the end when it looks like
    source attribution (≤3 words or contains a domain). SEO scrapes commonly
    end with publisher names (e.g. "... - InStyle", "... - Deyga Organics").
    """
    match = SOURCE_ATTR_PATTERN.search(title)
    if not match:
        return title
    trailing = match.group(1).strip()
    word_count = len(trailing.split())
    has_domain = bool(DOMAIN_PATTERN.search(trailing))
    if word_count <= 3 or has_domain:
        return title[: match.start()].rstrip()
    return title


def clean_title(title: str) -> str:
    """Clean a blog title for content generation.

    Removes brand names, competitor/source attribution, marketplace refs,
    promotional phrases, and bare domains. Replaces 'expert(s)' with
    'dermatologist(s)'. Updates year references to 2026.
    """
    if not title:
        return ""

    cleaned = title

    # Remove URL fragments (full URLs)
    cleaned = re.sub(r"https?://\S+", "", cleaned)

    # Remove bare domain tokens anywhere (fitgood360.com, example.in, etc.)
    cleaned = DOMAIN_PATTERN.sub("", cleaned)

    # Remove search-engine boilerplate (Hindi + English variants)
    for pattern in SEARCH_BOILERPLATE_PATTERNS:
        cleaned = re.sub(pattern, "", cleaned, flags=re.IGNORECASE)

    # Remove trailing ellipsis / truncation markers
    cleaned = TRAILING_ELLIPSIS_PATTERN.sub("", cleaned)

    # Remove brand names
    for brand in BRAND_NAMES:
        cleaned = re.sub(re.escape(brand), "", cleaned, flags=re.IGNORECASE)

    # Remove marketplace/social references
    for ref in MARKETPLACE_REFS:
        cleaned = re.sub(r"\b" + re.escape(ref) + r"\b", "", cleaned, flags=re.IGNORECASE)

    # Remove promotional phrases
    for pattern in PROMO_PATTERNS:
        cleaned = re.sub(pattern, "", cleaned, flags=re.IGNORECASE)

    # Strip leading promotional openers ("Buy X", "Shop For X", etc.)
    # Loop to handle "Shop Buy ..." style stacking.
    for _ in range(3):
        new = PROMO_OPENER_PATTERN.sub("", cleaned)
        if new == cleaned:
            break
        cleaned = new

    # Replace expert(s) with dermatologist(s)
    cleaned = re.sub(r"\bexperts?\b", lambda m: "dermatologists" if m.group().endswith("s") else "dermatologist", cleaned, flags=re.IGNORECASE)

    # Update year references to 2026
    cleaned = re.sub(r"\b20(2[0-5]|1\d)\b", "2026", cleaned)

    # Strip trailing source attribution ("- Deyga Organics", "| InStyle", etc.)
    # Loop because chained attributions exist ("... - Brand - Site.com").
    for _ in range(3):
        new = _strip_trailing_source_attribution(cleaned)
        if new == cleaned:
            break
        cleaned = new

    # Remove trailing separators and clean whitespace
    cleaned = re.sub(r"\s*[-|:]\s*$", "", cleaned)
    cleaned = re.sub(r"^\s*[-|:]\s*", "", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    cleaned = cleaned.strip(" -|:.,")

    return cleaned


def detect_language(title: str) -> str:
    """Simple language detection. Returns 'en', 'hi', 'hinglish', or ISO code.

    Uses character set detection - not perfect but fast.
    """
    if not title:
        return "en"

    # Check for Devanagari
    devanagari = len(re.findall(r"[\u0900-\u097F]", title))
    latin = len(re.findall(r"[a-zA-Z]", title))

    if devanagari > latin:
        return "hi"

    # Check for other scripts
    if re.search(r"[\u3040-\u309F\u30A0-\u30FF]", title):
        return "ja"
    if re.search(r"[\u4E00-\u9FFF]", title):
        return "zh"
    if re.search(r"[\u0600-\u06FF]", title):
        return "ar"
    if re.search(r"[\uAC00-\uD7A3]", title):
        return "ko"

    # Check for Hinglish (Latin script but Hindi-ish words)
    hinglish_words = {"kya", "hai", "kaise", "kaunsa", "mein", "ke", "ka", "ki", "se", "ko", "aur", "ya", "nahi"}
    words = set(title.lower().split())
    if len(words & hinglish_words) >= 2:
        return "hinglish"

    return "en"


def should_skip(title: str) -> bool:
    """Return True if title is in a non-Indian/non-English language."""
    lang = detect_language(title)
    return lang in SKIP_LANGUAGES


# ── Transactional intent filter ──────────────────────────────────────────
# Blogs are top-of-funnel informational content. We don't want titles that
# encode purchase intent (price filters, "buy", marketplace deals) — those
# are SERP queries for product listing pages, not editorial content.
#
# Strategy: tokenize → look for transactional signals. "Best of" alone is
# fine ("Best Sunscreen for Oily Skin" is informational); combined with
# price/buy/marketplace keywords it's transactional.

# Price-anchor signals (Indian context — rupees, common price brackets)
PRICE_SIGNALS = [
    r"\bunder\s*\d", r"\bbelow\s*\d", r"\bover\s*\d",
    r"\bprice\b", r"\bcost\b", r"\bcheapest\b", r"\bcheap\b",
    r"\blowest\b", r"\bbudget\b", r"\baffordable\b",
    r"₹", r"\brs\.?\b", r"\brupees?\b", r"\binr\b",
    r"\bunder\s+\d+", r"\bdiscount\b", r"\boffer\b", r"\bcoupon\b",
    r"\bdeal\b", r"\bsale\b", r"\bsave\s+\d+%",
]

# Direct buy-intent signals
BUY_SIGNALS = [
    r"\bbuy\b", r"\bshop\b", r"\border\b", r"\bpurchase\b",
    r"\bnear\s*me\b", r"\bdelivery\b", r"\bonline\s+(?:buy|shop|order)\b",
    r"\bwhere\s+to\s+(?:buy|get|order)\b",
    r"\bavailable\s+(?:on|at)\b",
]

# Marketplace mentions in title — strong signal of transactional intent
MARKETPLACE_SIGNALS = [
    r"\bamazon\b", r"\bflipkart\b", r"\bnykaa\b", r"\bmyntra\b",
    r"\bpurplle\b", r"\bmeesho\b", r"\btira\b", r"\bajio\b",
    r"\b1mg\b", r"\btatacliq\b", r"\bsmytten\b",
]

_TRANSACTIONAL_PATTERNS = [
    re.compile(p, re.IGNORECASE) for p in PRICE_SIGNALS + BUY_SIGNALS + MARKETPLACE_SIGNALS
]


def transactional_signals(title: str) -> list:
    """Return list of matched transactional patterns in the title.
    Empty list = informational. Caller treats non-empty as transactional."""
    if not title:
        return []
    return [p.pattern for p in _TRANSACTIONAL_PATTERNS if p.search(title)]


def is_transactional(title: str) -> bool:
    """Convenience: True if title carries any transactional signal."""
    return bool(transactional_signals(title))
