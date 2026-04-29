"""Helpers for the per-surface `languages` table.

The table is the single source of truth for which languages the cron
generates content in. Two surfaces — FAQ answers and blogs — toggle
independently per row, so the same language can be on for FAQ but off
for blog (or vice-versa).

Seeded list lives in `init_pipeline_db.LANGUAGES_SEED`. New rows added
via /api/languages are fully editable, including locale_hint.
"""

from __future__ import annotations

import sqlite3
from typing import Any, Dict, List, Optional


SURFACES = ("faq", "blog")


def _surface_column(surface: str) -> str:
    if surface not in SURFACES:
        raise ValueError(f"Unknown surface: {surface}. Expected one of {SURFACES}.")
    return f"enabled_{surface}"


def list_all(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT * FROM languages ORDER BY is_seed DESC, name ASC"
    ).fetchall()
    return [dict(r) for r in rows]


def get(conn: sqlite3.Connection, code: str) -> Optional[Dict[str, Any]]:
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM languages WHERE code = ?", (code,)).fetchone()
    return dict(row) if row else None


def enabled_for(conn: sqlite3.Connection, surface: str) -> List[Dict[str, Any]]:
    """Return enabled language rows for a given surface, ordered seed-first."""
    col = _surface_column(surface)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        f"SELECT * FROM languages WHERE {col} = 1 ORDER BY is_seed DESC, name ASC"
    ).fetchall()
    return [dict(r) for r in rows]


def is_enabled(conn: sqlite3.Connection, code: str, surface: str) -> bool:
    col = _surface_column(surface)
    row = conn.execute(
        f"SELECT {col} FROM languages WHERE code = ?", (code,)
    ).fetchone()
    return bool(row and row[0])


def upsert(
    conn: sqlite3.Connection,
    code: str,
    name: str,
    locale_hint: str,
    enabled_faq: bool = False,
    enabled_blog: bool = False,
) -> Dict[str, Any]:
    """Insert or update a language row. Manually-added rows have is_seed=0."""
    code = code.strip().lower()
    if not code or not name or not locale_hint:
        raise ValueError("code, name, locale_hint are all required")

    existing = get(conn, code)
    if existing:
        conn.execute(
            """UPDATE languages
               SET name = ?, locale_hint = ?, enabled_faq = ?, enabled_blog = ?,
                   updated_at = CURRENT_TIMESTAMP
               WHERE code = ?""",
            (name, locale_hint, int(enabled_faq), int(enabled_blog), code),
        )
    else:
        conn.execute(
            """INSERT INTO languages
               (code, name, locale_hint, enabled_faq, enabled_blog, is_seed)
               VALUES (?, ?, ?, ?, ?, 0)""",
            (code, name, locale_hint, int(enabled_faq), int(enabled_blog)),
        )
    conn.commit()
    return get(conn, code)  # type: ignore[return-value]


def set_enabled(
    conn: sqlite3.Connection, code: str, surface: str, enabled: bool
) -> Optional[Dict[str, Any]]:
    """Toggle a single surface flag. Returns the updated row or None if missing."""
    col = _surface_column(surface)
    conn.execute(
        f"UPDATE languages SET {col} = ?, updated_at = CURRENT_TIMESTAMP WHERE code = ?",
        (int(enabled), code),
    )
    conn.commit()
    return get(conn, code)


def delete(conn: sqlite3.Connection, code: str) -> bool:
    """Delete a non-seed language. Seed rows are protected — toggle them off
    instead so future seed re-runs don't resurrect a removed language."""
    row = get(conn, code)
    if not row:
        return False
    if row.get("is_seed"):
        raise ValueError(
            f"Cannot delete seed language '{code}'. Disable both surfaces instead."
        )
    conn.execute("DELETE FROM languages WHERE code = ?", (code,))
    conn.commit()
    return True
