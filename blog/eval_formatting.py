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
) -> EvalResult:
    """Run all formatting checks against the HTML. Returns an EvalResult
    where `passed` is False if any hard check failed."""
    result = EvalResult()

    if not html or not html.strip():
        result.fail("empty HTML")
        return result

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
