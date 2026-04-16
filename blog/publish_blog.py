#!/usr/bin/env python3
"""
Publish approved blog posts to Shopify.

Usage:
  python3 blog/publish_blog.py --limit 3
"""

import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from publish_shopify import (
    SHOPIFY_API_VERSION, ARTICLE_CREATE_MUTATION,
    get_brand_config, update_published_answer,
)
from blog.buy_button import generate_buy_buttons_for_products

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")


def publish_blog_article(store_domain, token, blog_id, title, body_html, handle="", meta_description=""):
    """Create a Shopify blog article."""
    article_input = {
        "title": title,
        "body": body_html,
        "isPublished": True,
    }
    if handle:
        article_input["handle"] = handle
    if meta_description:
        article_input["summary"] = meta_description

    url = f"https://{store_domain}/admin/api/{SHOPIFY_API_VERSION}/graphql.json"
    response = requests.post(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"query": ARTICLE_CREATE_MUTATION, "variables": {"blogId": blog_id, "article": article_input}},
        timeout=60,
    )
    response.raise_for_status()
    payload = response.json()
    if payload.get("errors"):
        raise RuntimeError(json.dumps(payload["errors"]))
    result = payload["data"]["articleCreate"]
    if result["userErrors"]:
        raise RuntimeError(json.dumps(result["userErrors"]))
    return result["article"]


def main():
    parser = argparse.ArgumentParser(description="Publish approved blog posts to Shopify.")
    parser.add_argument("--db-path", default=DB_PATH)
    parser.add_argument("--limit", type=int, default=3)
    args = parser.parse_args()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    blogs = conn.execute("""
        SELECT * FROM blog_posts
        WHERE status = 'approved' AND published_url IS NULL
        ORDER BY frequency DESC
        LIMIT ?
    """, (args.limit,)).fetchall()

    if not blogs:
        print("No approved unpublished blogs.")
        return

    print(f"Publishing {len(blogs)} blogs\n")

    for blog in blogs:
        blog = dict(blog)
        brand = blog["brand"]
        config = get_brand_config(brand)

        if not config["domain"] or not config["token"] or not config["blog_id"]:
            print(f"  Skipping [{brand}] {blog['title_cleaned'][:40]}... - no Shopify config")
            continue

        # Build final HTML with schema embedded
        body_html = blog["blog_html_en"] or ""

        # Append buy button widgets
        products = json.loads(blog.get("products_json", "[]"))
        if products:
            # Try to match product names to DB for buy buttons
            product_rows = conn.execute(
                "SELECT name, url FROM products WHERE brand = ?", (brand,)
            ).fetchall()
            matched = []
            for pname in products:
                for pr in product_rows:
                    if pname.lower() in pr["name"].lower() or pr["name"].lower() in pname.lower():
                        matched.append(dict(pr))
                        break
            if matched:
                body_html += "\n\n" + generate_buy_buttons_for_products(brand, matched)

        # Append schema
        if blog["schema_jsonld"]:
            body_html += f'\n<script type="application/ld+json">\n{blog["schema_jsonld"]}\n</script>'

        try:
            article = publish_blog_article(
                config["domain"], config["token"], config["blog_id"],
                blog["title_cleaned"], body_html,
                handle=blog.get("seo_slug", ""),
                meta_description=blog.get("meta_description", ""),
            )
            conn.execute(
                """UPDATE blog_posts SET
                     published_url = ?, shopify_article_id = ?,
                     status = 'published', updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (article.get("onlineStoreUrl", ""), article.get("id", ""), blog["id"]),
            )
            conn.commit()
            print(f"  Published [{brand}] /blog/{blog.get('seo_slug', '')} -> {article.get('onlineStoreUrl', '')}")
        except Exception as e:
            print(f"  Failed [{brand}] {blog['title_cleaned'][:40]}...: {e}")

    conn.close()
    print("\nDone.")


if __name__ == "__main__":
    main()
