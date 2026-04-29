"""Static HTML-quality checks for generated blog content.

Catches formatting regressions before publish:
  - Overuse of <strong>/<b> (walls of bold)
  - Broken heading hierarchy (h3 before h2, h2 → h4 jumps)
  - Empty tags (<p></p>, <strong></strong>, …)
  - Malformed lists (<li> outside <ul>/<ol>)
  - Malformed tables (<table> without <tbody>)

Used by generate_blog.py after content generation — if a blog fails, we
retry once with the errors passed back to the model, then fall back to
a post-processor that strips excess <strong> tags.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import List


@dataclass
class EvalResult:
    passed: bool = True
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)

    def fail(self, msg: str) -> None:
        self.errors.append(msg)
        self.passed = False

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)

    def summary(self) -> str:
        parts = []
        if self.errors:
            parts.append(f"ERRORS: {'; '.join(self.errors)}")
        if self.warnings:
            parts.append(f"WARNINGS: {'; '.join(self.warnings)}")
        return " | ".join(parts) or "OK"


# Default threshold: a blog may bold at most 15% of its words. Above that,
# the "everything bold" problem kicks in and the page looks like visual noise.
DEFAULT_MAX_BOLD_DENSITY = 0.15

# Minimum word count. Prompt asks for 1000-2000 words; we gate at 800 to reject
# pathologically short output without rejecting borderline-acceptable runs.
DEFAULT_MIN_WORDS = 800


def _count_words(text: str) -> int:
    return len(re.findall(r"\b\w+\b", text))


def _strip_tags(html: str) -> str:
    return re.sub(r"<[^>]+>", " ", html)


def _bold_density(html: str) -> float:
    total_words = _count_words(_strip_tags(html))
    if total_words == 0:
        return 0.0
    bolded = 0
    for m in re.finditer(
        r"<(?:strong|b)\b[^>]*>(.*?)</(?:strong|b)>",
        html,
        re.IGNORECASE | re.DOTALL,
    ):
        bolded += _count_words(m.group(1))
    return bolded / total_words


_EMPTY_TAG_RE = re.compile(
    r"<(p|strong|b|em|i|h1|h2|h3|h4|h5|h6|li|span|td|th)\b[^>]*>\s*</\1>",
    re.IGNORECASE,
)


def _find_empty_tags(html: str) -> List[str]:
    return [m.group(0)[:60] for m in _EMPTY_TAG_RE.finditer(html)]


def _check_heading_hierarchy(html: str) -> List[str]:
    """Returns list of hierarchy-violation messages."""
    issues: List[str] = []
    seen_h2 = False
    last_level = 1  # treat article root as h1
    for m in re.finditer(r"<h([1-6])\b", html, re.IGNORECASE):
        level = int(m.group(1))
        if level == 2:
            seen_h2 = True
        if level == 3 and not seen_h2:
            issues.append("<h3> appears before any <h2>")
        # Only flag DOWNWARD jumps that skip a level (h2 → h4 is bad; h4 → h2
        # back up is fine).
        if level > last_level + 1:
            issues.append(f"heading jumps from h{last_level} to h{level}")
        last_level = level
    return issues


def _check_orphan_list_items(html: str) -> List[str]:
    """Returns list of messages for <li> tags outside <ul>/<ol>."""
    # Remove complete <ul>...</ul> and <ol>...</ol> blocks (including nested).
    # Then any remaining <li> is orphaned.
    stripped = html
    # Iterate because lists can nest; repeat until stable.
    for _ in range(5):
        new = re.sub(
            r"<(ul|ol)\b[^>]*>.*?</\1>",
            "",
            stripped,
            flags=re.DOTALL | re.IGNORECASE,
        )
        if new == stripped:
            break
        stripped = new
    if re.search(r"<li\b", stripped, re.IGNORECASE):
        return ["<li> found outside of <ul>/<ol>"]
    return []


def _check_table_structure(html: str) -> List[str]:
    issues: List[str] = []
    for m in re.finditer(r"<table\b[^>]*>(.*?)</table>", html, re.DOTALL | re.IGNORECASE):
        inner = m.group(1).lower()
        has_tr = "<tr" in inner
        has_tbody = "<tbody" in inner
        if has_tr and not has_tbody:
            issues.append("<table> has <tr> rows but no <tbody>")
    return issues


def evaluate_blog_html(
    html: str,
    max_bold_density: float = DEFAULT_MAX_BOLD_DENSITY,
    min_words: int = DEFAULT_MIN_WORDS,
) -> EvalResult:
    """Run all formatting checks against the HTML. Returns an EvalResult
    where `passed` is False if any hard check failed."""
    result = EvalResult()

    if not html or not html.strip():
        result.fail("empty HTML")
        return result

    total_words = _count_words(_strip_tags(html))
    if total_words < min_words:
        result.fail(
            f"word count {total_words} below {min_words} minimum — blog is too short,"
            f" prompt asks for 1000-2000 words"
        )

    density = _bold_density(html)
    if density > max_bold_density:
        result.fail(
            f"bold density {density:.0%} exceeds {max_bold_density:.0%} threshold"
            f" — the content is over-using <strong>, trim to 1-2 bolded phrases"
            f" per paragraph"
        )

    empties = _find_empty_tags(html)
    if empties:
        sample = ", ".join(empties[:3])
        result.fail(f"empty tags present (sample: {sample})")

    for issue in _check_heading_hierarchy(html):
        result.fail(issue)

    for issue in _check_orphan_list_items(html):
        result.fail(issue)

    for issue in _check_table_structure(html):
        result.warn(issue)

    return result


# ---------------------------------------------------------------------------
# Post-processor: last-resort fixer if LLM retries still fail the evaluator.
# ---------------------------------------------------------------------------


def apply_deterministic_bolding(html: str) -> str:
    """Normalise <strong>/<b> to a deterministic regex-based ruleset.

    Strategy: unwrap every existing <strong>/<b> in the LLM output (so the
    LLM's inconsistent bolding choices don't win), then re-apply bolding to
    a fixed set of value-dense patterns. Produces stable density across all
    generated content, solving the "some blogs at 5%, others at 24%" problem.

    Applied both at FAQ answer generation (generate_answers.post_process_answer)
    and at blog publish (blog/publish_blog._sanitize_body_html) so new + old
    content converge on the same rules.

    Patterns bolded:
      - Percentages (98%, 0.5%)
      - SPF ratings (SPF 50, SPF50)
      - PA ratings (PA++, PA++++)
      - ₹ / Rs prices (₹499, Rs. 1,200)
      - Time durations (4 weeks, 2-3 months, 12 hours)
      - Concentrations w/ ingredient (2% niacinamide, 10% vitamin C)
    """
    if not html:
        return html

    # 1) Unwrap every LLM-applied <strong>/<b>. Keep the inner content intact.
    html = re.sub(
        r"<(strong|b)\b[^>]*>(.*?)</\1>",
        r"\2",
        html,
        flags=re.IGNORECASE | re.DOTALL,
    )

    def _is_skippable_context(html_: str, start: int) -> bool:
        """True if the match at `start` sits inside a context we shouldn't
        re-wrap: already-open <strong>, <a>, heading, <script>, <style>,
        an HTML comment, or mid-attribute (unclosed opening tag).

        Critically: skips <script>/<style> — wrapping a number+% that appears
        inside JS (e.g. `calc(25% - 20px)`, `moneyFormat: '%E2%82%B9...'`)
        breaks the inline script parsing, silently killing widgets like
        Shopify Buy Button.
        """
        # For <script>, <style>, and <!-- -->, scan the ENTIRE prefix, not
        # a 300-char window — these blocks can easily exceed that.
        full_pre = html_[:start]
        def _wide_inside(open_prefix: str, close_tag: str) -> bool:
            lo = full_pre.rfind(open_prefix)
            lc = full_pre.rfind(close_tag)
            return lo != -1 and lo > lc
        if _wide_inside("<script", "</script>"):
            return True
        if _wide_inside("<style", "</style>"):
            return True
        if _wide_inside("<!--", "-->"):
            return True

        preceding = html_[max(0, start - 300):start]
        # Inside an open tag (attr value)
        if preceding.rfind("<") > preceding.rfind(">"):
            return True
        def _inside(open_prefix: str, close_tag: str) -> bool:
            lo = preceding.rfind(open_prefix)
            lc = preceding.rfind(close_tag)
            return lo != -1 and lo > lc
        if _inside("<strong", "</strong>"):
            return True
        if _inside("<a ", "</a>"):
            return True
        for n in range(1, 7):
            if _inside(f"<h{n}", f"</h{n}>"):
                return True
        return False

    def _wrap_if_outside_tag(html_: str, pat: str, flags: int = 0) -> str:
        def _repl(m):
            if _is_skippable_context(html_, m.start()):
                return m.group(0)
            return f"<strong>{m.group(0)}</strong>"
        return re.sub(pat, _repl, html_, flags=flags)

    # 2) Apply patterns — concentration + ingredient FIRST so "2% niacinamide"
    # claims the whole span before the bare percentage regex runs.
    html = _wrap_if_outside_tag(
        html,
        r"\b\d+(?:\.\d+)?%\s*(?:concentration|niacinamide|retinol|salicylic\s+acid|glycolic\s+acid|azelaic\s+acid|hyaluronic\s+acid|vitamin\s*[ce]|ceramide|cica|centella|alpha\s+arbutin|kojic\s+acid|tranexamic\s+acid)",
        re.IGNORECASE,
    )
    # Bare percentages — 2%, 0.5%
    html = _wrap_if_outside_tag(html, r"\b\d+(?:\.\d+)?%")
    # SPF ratings
    html = _wrap_if_outside_tag(html, r"\bSPF\s*\d+\b", re.IGNORECASE)
    # PA ratings — `+` is non-word so a trailing `\b` never fires; use a
    # negative-lookahead to anchor the right edge without requiring a
    # word↔non-word transition.
    html = _wrap_if_outside_tag(html, r"\bPA\+{2,4}(?!\w)")
    # Prices
    html = _wrap_if_outside_tag(html, r"(?:₹|Rs\.?)\s*[\d,]+", re.IGNORECASE)
    # Time durations
    html = _wrap_if_outside_tag(
        html,
        r"\b\d+(?:\s*-\s*\d+)?\s*(?:weeks?|months?|days?|hours?|minutes?)\b",
        re.IGNORECASE,
    )

    # Tidy: fuse or drop adjacent/nested wraps that slipped through.
    html = re.sub(r"<strong>\s*<strong>", "<strong>", html)
    html = re.sub(r"</strong>\s*</strong>", "</strong>", html)
    html = re.sub(r"</strong>(\s*)<strong>", r"\1", html)
    return html


# ── Competitor / third-party SKU scrubber ─────────────────────────────────
#
# Blog research sources frequently cite third-party skincare SKUs ("Episoft AC
# Moisturiser SPF 30", "La Shield Gel", "Cetaphil", etc.) as pharmacy/reference
# baselines. The LLM weaves them into the editorial narrative — good for
# credibility, bad for our own storefront. We run a semantic scrub at publish
# time that identifies non-allowlisted product mentions and generalises them
# to their category (e.g. "Episoft AC Moisturiser SPF 30" → "a pharmacy SPF 30
# moisturiser").
#
# No hardcoded blocklist — Gemini already knows which brand names are
# third-party. We just supply the allowlist (our cross-brand pool).

_ALLOWED_BRANDS = ("Aqualogica", "Dr. Sheth's", "The Derma Co", "BBlunt", "Mamaearth")

_COMPETITOR_SANITIZER_PROMPT = (
    "You receive HTML from a brand blog/FAQ. The ONLY allowed branded "
    "product references are from these brands: "
    + ", ".join(_ALLOWED_BRANDS)
    + ".\n\nIdentify every mention of a specific branded third-party skincare, "
    "haircare, or cosmetic PRODUCT (e.g. 'Episoft AC Moisturiser SPF 30', "
    "'La Shield Gel', 'Cetaphil', 'Minimalist Sunscreen', 'Foxtale', 'Plum', "
    "'Re'equil', 'Dot & Key', 'Himalaya', 'Nivea', 'Olay', etc.) that is NOT "
    "from an allowed brand.\n\n"
    "For each such mention, produce a replacement that generalises it to its "
    "category, preserving any specific technical attribute (SPF number, "
    "texture, formulation) but dropping the brand name, product name, and "
    "specific price. Examples:\n"
    "  'Episoft AC Moisturiser SPF 30' -> 'a pharmacy SPF 30 moisturiser'\n"
    "  'Acne UV SPF 50 Gel ₹926.40' -> 'a water-resistant SPF 50 gel sunscreen'\n"
    "  'La Shield Fisico Sunscreen' -> 'a pharmacy mineral sunscreen'\n"
    "  'Minimalist 10% Niacinamide Serum' -> 'a 10% niacinamide serum'\n"
    "  'Cetaphil Gentle Cleanser' -> 'a gentle pharmacy cleanser'\n\n"
    "Do NOT flag/replace: generic product categories, ingredient names, "
    "clinical-study product references, expert names, publication names, "
    "or any allowed-brand product.\n\n"
    "Return JSON ONLY in this shape:\n"
    "{\"replacements\": [{\"original\": \"...\", \"replacement\": \"...\"}]}\n"
    "If nothing needs replacement, return {\"replacements\": []}."
)


def redact_competitor_mentions(html: str) -> str:
    """Scrub third-party branded SKUs via a Gemini round-trip. Falls back to
    the input unchanged on any error so a transient LLM failure doesn't block
    publish. Idempotent — re-running is safe."""
    if not html or not html.strip():
        return html
    try:
        import json as _json
        import google.generativeai as _genai
        # Use the same credentials path as the rest of the pipeline. Lazy
        # import from generate_answers so we share the configure step.
        try:
            from pipeline.step5_generate_answer.generate_english_answer import configure_genai as _configure
            _configure()
        except Exception:
            pass
        from blog.step1_generate_blog.generate_blog import MODEL as _MODEL
        model = _genai.GenerativeModel(
            _MODEL,
            system_instruction=_COMPETITOR_SANITIZER_PROMPT,
        )
        resp = model.generate_content(
            html,
            generation_config=_genai.GenerationConfig(
                temperature=0.0,
                response_mime_type="application/json",
            ),
        )
        text = (resp.text or "").strip()
        if text.startswith("```"):
            text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        data = _json.loads(text) if text else {}
        replacements = data.get("replacements", []) if isinstance(data, dict) else []
        if not replacements:
            return html
        out = html
        # Apply longest-first so substrings don't clobber longer matches.
        replacements.sort(key=lambda r: len(r.get("original", "")), reverse=True)
        for r in replacements:
            orig = r.get("original", "")
            repl = r.get("replacement", "")
            if orig and orig in out:
                out = out.replace(orig, repl)
        return out
    except Exception as e:
        # Silent fallback: don't block publish on a sanitizer hiccup.
        import sys
        print(f"[competitor-sanitizer] skipped ({e})", file=sys.stderr)
        return html


def strip_excess_bold(html: str, target_density: float = 0.10) -> str:
    """Remove <strong>/<b> tags until density drops below target. Strategy:
    repeatedly unwrap the SHORTEST bolded span (usually a single-word stat,
    the most disposable bolding). Always keep at least one bolded span —
    the longest one, assumed to be the real takeaway."""
    for _ in range(200):  # safety cap
        if _bold_density(html) <= target_density:
            break
        matches = list(
            re.finditer(
                r"<(strong|b)\b[^>]*>(.*?)</\1>",
                html,
                re.IGNORECASE | re.DOTALL,
            )
        )
        if len(matches) <= 1:
            break  # preserve at least one bolded span as the main takeaway
        shortest = min(matches, key=lambda m: len(m.group(2)))
        html = html[: shortest.start()] + shortest.group(2) + html[shortest.end() :]
    return html
