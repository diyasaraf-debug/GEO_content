#!/usr/bin/env python3
"""
Create sample test blog posts for each brand with 10 products embedded.
No AI generation — just product links + buy buttons to test embedding/publishing.

Usage:
  python3 create_test_blogs.py
  python3 create_test_blogs.py --brands "Dr. Sheth's,The Derma Co"
"""

import argparse
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")

BRANDS = ["Dr. Sheth's", "The Derma Co", "Aqualogica", "BBlunt"]

BRAND_TOPICS = {
    "Dr. Sheth's": ("Best Dr. Sheth's Products for Your Skincare Routine", "best-dr-sheths-products-skincare"),
    "The Derma Co": ("Best The Derma Co Products for Glowing Skin", "best-the-derma-co-products-glowing-skin"),
    "Aqualogica": ("Best Aqualogica Products for Summer Skincare", "best-aqualogica-products-summer"),
    "BBlunt": ("Best BBlunt Products for Healthy Hair", "best-bblunt-products-healthy-hair"),
    "Mamaearth": ("Best Mamaearth Products for Natural Skincare", "best-mamaearth-products-natural"),
}


def build_blog_html(brand: str, products: list) -> str:
    """Build minimal blog HTML with product hyperlinks."""
    title, _ = BRAND_TOPICS.get(brand, (f"Best {brand} Products", "test-blog"))

    product_list_html = "\n".join(
        f'  <li><a href="{p["url"]}" target="_blank" rel="noopener"><strong>{p["name"]}</strong></a>'
        f'{" - ₹" + str(int(p["price"])) if p.get("price") else ""}</li>'
        for p in products
    )

    return f"""<h1>{title}</h1>

<p>Discover the best {brand} products carefully curated for Indian skin and hair care needs.
Each product below is dermatologist-tested and formulated for India's climate and skin tones.</p>

<h2>Top 10 {brand} Products</h2>
<ol>
{product_list_html}
</ol>

<h2>How to Choose the Right Product</h2>
<p>When selecting from the {brand} range, consider your primary concern - whether it's hydration,
brightening, sun protection, or anti-ageing. All products below are linked directly so you can
read full ingredients and reviews before purchasing.</p>

<h2>Shop {brand} Products</h2>
<p>Click any product below to view details and add to cart.</p>
"""


def main():
    parser = argparse.ArgumentParser(description="Create test blogs with 10 products per brand.")
    parser.add_argument("--brands", help="Comma-separated brands (default: all 4 non-Mamaearth)")
    parser.add_argument("--db-path", default=DB_PATH)
    args = parser.parse_args()

    brands = [b.strip() for b in args.brands.split(",")] if args.brands else BRANDS

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    from blog.shared.buy_button import generate_buy_button
    from blog.shared.init_blog_db import BLOG_SCHEMA
    conn.executescript(BLOG_SCHEMA)

    for brand in brands:
        title, slug = BRAND_TOPICS.get(brand, (f"Best {brand} Products", f"best-{brand.lower().replace(' ', '-')}-products"))

        # Skip if already exists
        existing = conn.execute(
            "SELECT id FROM blog_posts WHERE seo_slug = ?", (slug,)
        ).fetchone()
        if existing:
            print(f"[{brand}] already exists — skipping")
            continue

        # Fetch 10 products with shopify_id
        products = conn.execute(
            """SELECT name, url, shopify_id, price FROM products
               WHERE brand = ? AND shopify_id IS NOT NULL AND shopify_id != ''
               ORDER BY RANDOM() LIMIT 10""",
            (brand,)
        ).fetchall()
        products = [dict(p) for p in products]

        if not products:
            print(f"[{brand}] no products with shopify_id — skipping buy buttons")
            # Fall back to any 10 products
            products = conn.execute(
                "SELECT name, url, shopify_id, price FROM products WHERE brand = ? LIMIT 10",
                (brand,)
            ).fetchall()
            products = [dict(p) for p in products]

        print(f"[{brand}] {len(products)} products — building blog...")

        # Blog body: text + product hyperlinks
        blog_html = build_blog_html(brand, products)

        # Buy button widgets for products that have shopify_id
        buy_buttons = []
        for p in products:
            if p.get("shopify_id"):
                widget = generate_buy_button(brand, str(p["shopify_id"]), p["name"])
                if widget:
                    buy_buttons.append(widget)

        if buy_buttons:
            blog_html += '\n\n<div class="recommended-products" style="margin-top:40px;padding-top:30px;border-top:2px solid #eee;">\n'
            blog_html += f'<h2>Shop {brand}</h2>\n'
            blog_html += '\n'.join(buy_buttons)
            blog_html += '\n</div>'
            print(f"  Embedded {len(buy_buttons)} buy button(s)")
        else:
            print(f"  No buy buttons (missing storefront token env vars for {brand})")

        meta_desc = f"Shop the best {brand} products for skincare and haircare. Dermatologist-recommended, formulated for Indian skin."

        conn.execute(
            """INSERT INTO blog_posts
               (title_original, title_cleaned, brand, frequency,
                blog_html_en, products_json, seo_slug, meta_title,
                meta_description, focus_keyword, schema_jsonld,
                schema_jsonld_en, status)
               VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, '', '', 'approved')""",
            (
                title, title, brand,
                blog_html,
                json.dumps([p["name"] for p in products], ensure_ascii=False),
                slug, title[:60], meta_desc,
                f"best {brand.lower()} products",
            ),
        )
        conn.commit()
        inserted_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
        print(f"  Inserted blog_post #{inserted_id} — status: approved, slug: /{slug}")

    conn.close()
    print("\nDone. Run: python3 blog/publish_blog.py --limit 10")


if __name__ == "__main__":
    main()
