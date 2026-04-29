"""Related Reading footer block.

Appends a "Related reading" block at the end of an FAQ answer with up to
N internal links to the most relevant published pages. Standard SEO
pattern (every WordPress + Yoast site does this) — passes link authority,
improves crawlability, gives users a clear navigation step.

Source pool (own-brand published pages):
  - answers (other published FAQs) — JOIN research for entity/sub_entity
  - blog_posts — keyword overlap on focus_keyword/title

Ranking signals (additive):
  +10  same sub_entity (FAQ only)
  +5   same entity (FAQ only)
  +5   same brand
  +3 × keyword token overlap with current entity/sub_entity (blogs)

Idempotent: re-running replaces the existing block in-place via comment
markers. If no related items are found, any existing block is stripped.

Used by:
  - generate_answers.py (post-processing)
  - apply_related_reading.py (retroactive cleanup)
"""

from __future__ import annotations

import re
import sqlite3
from typing import Any, Dict, List, Optional, Tuple

DEFAULT_COUNT = 3
MARKER_START = "<!-- related-reading: start -->"
MARKER_END = "<!-- related-reading: end -->"

_STOP = {"and", "or", "for", "the", "a", "an", "in", "of", "to", "on",
         "with", "is", "are", "skin", "hair"}


def _strip_existing_block(html: str) -> str:
    pat = re.compile(
        re.escape(MARKER_START) + r".*?" + re.escape(MARKER_END),
        re.DOTALL,
    )
    return pat.sub("", html).rstrip()


def _build_block(items: List[Dict[str, Any]]) -> str:
    lis = "\n".join(
        f'    <li><a href="{i["url"]}">{i["title"]}</a></li>' for i in items
    )
    return (
        f"{MARKER_START}\n"
        f'<div class="related-reading">\n'
        f"  <h3>Related reading</h3>\n"
        f"  <ul>\n"
        f"{lis}\n"
        f"  </ul>\n"
        f"</div>\n"
        f"{MARKER_END}"
    )


def _tokens(s: str) -> set:
    return {t for t in re.split(r"\W+", (s or "").lower()) if t and t not in _STOP}


def _apply_recency_boost(candidates: List[Dict[str, Any]]) -> None:
    """Multiply each candidate's score by (1 + 0.3 * recency_factor) where
    recency_factor is the candidate's id normalized to the candidate pool's
    max id [0,1]. Auto-increment id is used as a no-extra-column recency
    proxy (newer rows = larger ids).

    Newer items get up to a 30% score bump. This counteracts the natural
    bias where the earliest published pages accumulate inbound related-read
    links forever while newer content stays invisible. The boost is gentle
    enough that strong topical matches still win — it only breaks ties
    among similarly-scored candidates."""
    if not candidates:
        return
    max_id = max(c.get("id") or 0 for c in candidates)
    if max_id <= 0:
        return
    for c in candidates:
        cid = c.get("id") or 0
        recency = cid / max_id  # 0..1
        c["score"] = c["score"] * (1 + 0.3 * recency)


def _find_related(
    conn: sqlite3.Connection,
    research_id: int,
    brand: str,
    count: int,
    self_url: Optional[str],
) -> List[Dict[str, Any]]:
    row = conn.execute(
        "SELECT entity, sub_entity FROM research WHERE id = ?",
        (research_id,),
    ).fetchone()
    if not row:
        return []
    entity, sub_entity = row[0] or "", row[1] or ""
    cur_tokens = _tokens(entity) | _tokens(sub_entity)

    candidates: List[Dict[str, Any]] = []

    # Other published FAQs sharing entity / sub_entity
    rows = conn.execute(
        """SELECT a.id, a.title, a.published_url, a.brand,
                  r.entity, r.sub_entity
           FROM answers a
           JOIN research r ON r.id = a.research_id
           WHERE a.published_url IS NOT NULL AND a.published_url != ''
             AND a.language = 'en'
             AND a.research_id != ?""",
        (research_id,),
    ).fetchall()
    for aid, title, url, b, ent, sub in rows:
        if self_url and url == self_url:
            continue
        score = 0
        if sub and sub.lower() == sub_entity.lower():
            score += 10
        if ent and ent.lower() == entity.lower():
            score += 5
        if b == brand:
            score += 5
        if score <= 0:
            continue
        candidates.append({
            "id": aid, "title": title, "url": url, "score": score,
            "kind": "faq", "brand": b,
        })

    # Published blogs ranked by token overlap with entity/sub_entity
    blog_rows = conn.execute(
        """SELECT id, title_cleaned, focus_keyword, published_url, brand
           FROM blog_posts
           WHERE published_url IS NOT NULL AND published_url != ''""",
    ).fetchall()
    for bid, title, fk, url, b in blog_rows:
        if self_url and url == self_url:
            continue
        blog_tokens = _tokens(fk) | _tokens(title)
        overlap = cur_tokens & blog_tokens
        score = 3 * len(overlap)
        if b == brand:
            score += 5
        if score <= 0:
            continue
        candidates.append({
            "id": bid, "title": title, "url": url, "score": score,
            "kind": "blog", "brand": b,
        })

    # Rank desc, distinct URLs, top `count`
    _apply_recency_boost(candidates)
    candidates.sort(key=lambda x: -x["score"])
    seen, picked = set(), []
    for c in candidates:
        if c["url"] in seen:
            continue
        seen.add(c["url"])
        picked.append(c)
        if len(picked) >= count:
            break
    return picked


def _find_related_for_blog(
    conn: sqlite3.Connection,
    blog_id: Optional[int],
    focus_keyword: str,
    title: str,
    brand: str,
    count: int,
    self_url: Optional[str],
) -> List[Dict[str, Any]]:
    """Same idea as _find_related but anchored on a blog's focus_keyword
    + title tokens instead of a research row's entity/sub_entity.

    blog_id may be None when called during fresh generation (the row
    doesn't exist yet) — in that case we use -1 as a never-matches
    sentinel so the WHERE clause excludes nothing extra."""
    cur_tokens = _tokens(focus_keyword) | _tokens(title)
    if not cur_tokens:
        return []
    bid_param = blog_id if blog_id is not None else -1
    candidates: List[Dict[str, Any]] = []

    # Other published blogs
    rows = conn.execute(
        """SELECT id, title_cleaned, focus_keyword, published_url, brand
           FROM blog_posts
           WHERE published_url IS NOT NULL AND published_url != ''
             AND id != ?""",
        (bid_param,),
    ).fetchall()
    for bid, t, fk, url, b in rows:
        if self_url and url == self_url:
            continue
        overlap = cur_tokens & (_tokens(fk) | _tokens(t))
        score = 3 * len(overlap)
        if b == brand:
            score += 5
        if score <= 0:
            continue
        candidates.append({"id": bid, "title": t, "url": url, "score": score, "kind": "blog"})

    # Published FAQs — ranked by token overlap with research.entity/sub_entity
    faq_rows = conn.execute(
        """SELECT a.id, a.title, a.published_url, a.brand, r.entity, r.sub_entity
           FROM answers a
           JOIN research r ON r.id = a.research_id
           WHERE a.published_url IS NOT NULL AND a.published_url != ''
             AND a.language = 'en'""",
    ).fetchall()
    for aid, t, url, b, ent, sub in faq_rows:
        if self_url and url == self_url:
            continue
        overlap = cur_tokens & (_tokens(ent) | _tokens(sub))
        score = 3 * len(overlap)
        if b == brand:
            score += 5
        if score <= 0:
            continue
        candidates.append({"id": aid, "title": t, "url": url, "score": score, "kind": "faq"})

    _apply_recency_boost(candidates)
    candidates.sort(key=lambda x: -x["score"])
    seen, picked = set(), []
    for c in candidates:
        if c["url"] in seen:
            continue
        seen.add(c["url"])
        picked.append(c)
        if len(picked) >= count:
            break
    return picked


def append_related_reading(
    html: str,
    conn: sqlite3.Connection,
    research_id: Optional[int] = None,
    brand: str = "",
    count: int = DEFAULT_COUNT,
    self_url: Optional[str] = None,
    *,
    blog_id: Optional[int] = None,
    focus_keyword: str = "",
    blog_title: str = "",
) -> Tuple[str, Dict[str, int]]:
    """Append (or replace) a 'Related reading' footer block.

    Two callers:
      - FAQ answers: pass research_id (uses entity/sub_entity match)
      - Blog posts:  pass blog_id + focus_keyword + blog_title

    Returns (new_html, {appended: N}). Idempotent — re-running replaces
    any existing block. If no related items found, any existing block
    is stripped.
    """
    if not html:
        return html, {"appended": 0}

    if research_id is not None:
        items = _find_related(conn, research_id, brand, count, self_url)
    elif focus_keyword or blog_title:
        items = _find_related_for_blog(
            conn, blog_id, focus_keyword, blog_title, brand, count, self_url,
        )
    else:
        return html, {"appended": 0}

    base = _strip_existing_block(html)
    if not items:
        return base, {"appended": 0}
    new_html = base + "\n\n" + _build_block(items)
    return new_html, {"appended": len(items)}
