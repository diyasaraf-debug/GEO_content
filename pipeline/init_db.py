#!/usr/bin/env python3
"""
Initialize the SQLite database used by the BPC FAQ pipeline MVP.
"""

from __future__ import annotations

import argparse
import sqlite3
from pathlib import Path


SCHEMA = """
PRAGMA foreign_keys = ON;

-- Research table: output of classify_row() from build_slot_sheet.py
-- One row per classified user query/concern
CREATE TABLE IF NOT EXISTS research (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity TEXT NOT NULL,
    sub_entity TEXT NOT NULL,
    intent_stage TEXT NOT NULL,
    intent_type TEXT NOT NULL,
    exact_user_question TEXT NOT NULL,
    key_things_mentioned TEXT,
    user_expects TEXT,
    can_answer INTEGER DEFAULT 1,
    source_row_json TEXT,
    status TEXT DEFAULT 'classified',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Queries table: output of generate_slot_queries() from build_slot_sheet.py
-- Each research row produces multiple query pairs (main, personalized, comparison, etc.)
CREATE TABLE IF NOT EXISTS queries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    research_id INTEGER NOT NULL,
    query_type TEXT NOT NULL,
    en TEXT NOT NULL,
    hinglish TEXT,
    brand TEXT,
    modifiers_json TEXT DEFAULT '[]',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (research_id) REFERENCES research(id)
);

-- Sources table: output of research_row_sources() from research_sources.py
-- Keyed by research_id (all queries from same research row share sources)
CREATE TABLE IF NOT EXISTS sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    research_id INTEGER NOT NULL,
    source_type TEXT NOT NULL,
    title TEXT,
    url TEXT,
    authority_level TEXT,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (research_id) REFERENCES research(id)
);

-- Source cache: avoids re-searching for same entity/sub_entity
CREATE TABLE IF NOT EXISTS source_cache (
    entity TEXT NOT NULL,
    sub_entity TEXT NOT NULL,
    url TEXT NOT NULL,
    source_type TEXT,
    title TEXT,
    authority_level TEXT,
    notes TEXT,
    cached_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (entity, sub_entity, url)
);

-- Answers table: output of generate_answer() from generate_answers.py
-- Links to research row + the specific query pair it answers
CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    research_id INTEGER NOT NULL,
    query_id INTEGER,
    language TEXT NOT NULL DEFAULT 'en',
    canonical_answer_id INTEGER,
    title TEXT NOT NULL,
    seo_slug TEXT,
    answer_html TEXT NOT NULL,
    brand TEXT,
    query_json TEXT,
    verification_json TEXT,
    related_articles_json TEXT DEFAULT '[]',
    review_status TEXT DEFAULT 'pending_review',
    review_notes TEXT,
    generated_by_model TEXT,
    published_url TEXT,
    shopify_article_id TEXT,
    author_name TEXT DEFAULT '',
    author_url TEXT DEFAULT '',
    author_credentials TEXT DEFAULT '',
    author_affiliation TEXT DEFAULT '',
    geo_region TEXT DEFAULT 'all-india',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (research_id) REFERENCES research(id),
    FOREIGN KEY (query_id) REFERENCES queries(id),
    FOREIGN KEY (canonical_answer_id) REFERENCES answers(id)
);

-- Schema documents: JSON-LD output from generate_schema.py
CREATE TABLE IF NOT EXISTS schema_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    answer_id INTEGER NOT NULL,
    schema_type TEXT NOT NULL DEFAULT 'FAQPage',
    language TEXT NOT NULL,
    jsonld TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (answer_id) REFERENCES answers(id)
);

-- Reddit posts: one row per post, comments aggregated as JSON
CREATE TABLE IF NOT EXISTS reddit_posts (
    post_id TEXT PRIMARY KEY,
    subreddit TEXT NOT NULL,
    title TEXT,
    description TEXT,
    author TEXT,
    post_score INTEGER DEFAULT 0,
    post_created_utc TEXT,
    permalink TEXT,
    post_url TEXT,
    comments_json TEXT DEFAULT '[]',
    comment_count INTEGER DEFAULT 0,
    mode TEXT,
    imported_from TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_reddit_posts_subreddit ON reddit_posts(subreddit);

-- Subreddits: single source of truth for which subreddits to scrape
CREATE TABLE IF NOT EXISTS subreddits (
    name TEXT PRIMARY KEY,
    mode TEXT NOT NULL DEFAULT 'weekly',
    lookback_days INTEGER NOT NULL DEFAULT 7,
    max_posts INTEGER NOT NULL DEFAULT 100,
    is_active INTEGER DEFAULT 1,
    post_count INTEGER DEFAULT 0,
    last_scraped_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Products: brand product catalog
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT,
    ingredients TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_research_entity ON research(entity);
CREATE INDEX IF NOT EXISTS idx_research_status ON research(status);
CREATE INDEX IF NOT EXISTS idx_queries_research_id ON queries(research_id);
CREATE INDEX IF NOT EXISTS idx_sources_research_id ON sources(research_id);
CREATE INDEX IF NOT EXISTS idx_answers_research_id ON answers(research_id);
CREATE INDEX IF NOT EXISTS idx_answers_review_status ON answers(review_status);
CREATE INDEX IF NOT EXISTS idx_answers_language ON answers(language);
CREATE INDEX IF NOT EXISTS idx_schema_answer_id ON schema_documents(answer_id);
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Initialize pipeline SQLite DB.")
    parser.add_argument(
        "--db-path",
        default="data/bpc_pipeline.db",
        help="Path to SQLite database file.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    db_path = Path(args.db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path) as conn:
        conn.executescript(SCHEMA)
    print(f"Initialized DB at {db_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
