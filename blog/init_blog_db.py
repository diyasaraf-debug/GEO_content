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


def init_blog_db(db_path="data/bpc_pipeline.db"):
    import sqlite3
    conn = sqlite3.connect(db_path)
    conn.executescript(BLOG_SCHEMA)
    conn.commit()
    conn.close()
    print("Blog tables created.")


if __name__ == "__main__":
    init_blog_db()
