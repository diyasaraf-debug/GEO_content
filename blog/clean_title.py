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

# Non-Indian languages to skip
SKIP_LANGUAGES = {"ja", "zh", "es", "fr", "de", "ru", "pt", "ar", "ko", "tr", "pl", "nl", "sv"}


def clean_title(title: str) -> str:
    """Clean a blog title for content generation.

    Removes brand names, marketplace refs, promotional phrases.
    Replaces 'expert(s)' with 'dermatologist(s)'.
    Updates year references to 2026.
    """
    if not title:
        return ""

    cleaned = title

    # Remove brand names
    for brand in BRAND_NAMES:
        cleaned = re.sub(re.escape(brand), "", cleaned, flags=re.IGNORECASE)

    # Remove marketplace/social references
    for ref in MARKETPLACE_REFS:
        cleaned = re.sub(r"\b" + re.escape(ref) + r"\b", "", cleaned, flags=re.IGNORECASE)

    # Remove promotional phrases
    for pattern in PROMO_PATTERNS:
        cleaned = re.sub(pattern, "", cleaned, flags=re.IGNORECASE)

    # Replace expert(s) with dermatologist(s)
    cleaned = re.sub(r"\bexperts?\b", lambda m: "dermatologists" if m.group().endswith("s") else "dermatologist", cleaned, flags=re.IGNORECASE)

    # Update year references to 2026
    cleaned = re.sub(r"\b20(2[0-5]|1\d)\b", "2026", cleaned)

    # Remove URL fragments
    cleaned = re.sub(r"https?://\S+", "", cleaned)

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
