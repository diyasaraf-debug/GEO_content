"""Blog module DB schema. Run once or import BLOG_SCHEMA."""

BLOG_SCHEMA = """
CREATE TABLE IF NOT EXISTS blog_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title_original TEXT NOT NULL,
    title_cleaned TEXT NOT NULL,
    source_url TEXT,
    brand TEXT NOT NULL,
    frequency INTEGER DEFAULT 0,
    blog_html_en TEXT,
    blog_html_hinglish TEXT,
    blog_html_hindi TEXT,
    faqs_json TEXT DEFAULT '[]',
    products_json TEXT DEFAULT '[]',
    seo_slug TEXT,
    meta_title TEXT,
    meta_description TEXT,
    focus_keyword TEXT,
    schema_jsonld TEXT,
    schema_jsonld_en TEXT,
    schema_jsonld_hinglish TEXT,
    schema_jsonld_hindi TEXT,
    image_base64 TEXT,
    image_filename TEXT,
    image_cdn_url TEXT,
    status TEXT DEFAULT 'pending',
    published_url TEXT,
    shopify_article_id TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_blog_posts_brand ON blog_posts(brand);
CREATE INDEX IF NOT EXISTS idx_blog_posts_status ON blog_posts(status);
CREATE INDEX IF NOT EXISTS idx_blog_posts_frequency ON blog_posts(frequency DESC);
"""

# Migrations for existing DBs
_MIGRATIONS = [
    "ALTER TABLE blog_posts ADD COLUMN schema_jsonld_en TEXT",
    "ALTER TABLE blog_posts ADD COLUMN schema_jsonld_hinglish TEXT",
    "ALTER TABLE blog_posts ADD COLUMN schema_jsonld_hindi TEXT",
    "ALTER TABLE blog_posts ADD COLUMN image_base64 TEXT",
    "ALTER TABLE blog_posts ADD COLUMN image_filename TEXT",
    "ALTER TABLE blog_posts ADD COLUMN image_cdn_url TEXT",
    "ALTER TABLE blog_posts ADD COLUMN meta_title_hinglish TEXT",
    "ALTER TABLE blog_posts ADD COLUMN meta_description_hinglish TEXT",
    "ALTER TABLE blog_posts ADD COLUMN faqs_json_hinglish TEXT",
    "ALTER TABLE blog_posts ADD COLUMN meta_title_hindi TEXT",
    "ALTER TABLE blog_posts ADD COLUMN meta_description_hindi TEXT",
    "ALTER TABLE blog_posts ADD COLUMN faqs_json_hindi TEXT",
    # Per-language publish URLs (Option A1: same Shopify blog, slug suffix per lang)
    "ALTER TABLE blog_posts ADD COLUMN published_url_en TEXT",
    "ALTER TABLE blog_posts ADD COLUMN published_url_hinglish TEXT",
    "ALTER TABLE blog_posts ADD COLUMN published_url_hindi TEXT",
    "ALTER TABLE blog_posts ADD COLUMN shopify_article_id_en TEXT",
    "ALTER TABLE blog_posts ADD COLUMN shopify_article_id_hinglish TEXT",
    "ALTER TABLE blog_posts ADD COLUMN shopify_article_id_hindi TEXT",
    # Languages beyond en/hi/hinglish are stored as a single JSON blob
    # keyed by language code (e.g. ta, bn). Schema stays narrow; new
    # languages don't need a DDL change. Shape:
    #   {"ta": {"blog_html": "...", "meta_title": "...",
    #           "meta_description": "...", "faqs_json": "[...]",
    #           "schema_jsonld": "...", "published_url": "...",
    #           "shopify_article_id": "..."}, "bn": {...}}
    "ALTER TABLE blog_posts ADD COLUMN extra_translations_json TEXT DEFAULT '{}'",
]


def init_blog_db(db_path="data/bpc_pipeline.db"):
    import sqlite3
    conn = sqlite3.connect(db_path)
    conn.executescript(BLOG_SCHEMA)
    # Apply migrations (ignore errors for already-existing columns)
    for sql in _MIGRATIONS:
        try:
            conn.execute(sql)
        except Exception:
            pass
    conn.commit()
    conn.close()
    print("Blog tables created.")


if __name__ == "__main__":
    init_blog_db()
