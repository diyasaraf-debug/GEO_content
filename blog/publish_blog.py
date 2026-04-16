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
    SHOPIFY_API_VERSION,
    get_brand_config, update_published_answer,
)
from blog.buy_button import generate_buy_buttons_for_products
from blog.generate_blog import generate_blog_schema

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")


def publish_blog_article(store_domain, token, blog_id, title, body_html,
                         handle="", meta_description="", image_b64="", image_filename=""):
    """Create a Shopify blog article via REST API.

    Uploads image attachment if provided. Returns the article dict including
    image CDN URL if available.
    """
    article_payload = {
        "title": title,
        "body_html": body_html,
        "published": True,
    }
    if handle:
        article_payload["handle"] = handle
    if meta_description:
        article_payload["summary"] = meta_description
    if image_b64 and image_filename:
        article_payload["image"] = {
            "attachment": image_b64,
            "filename": image_filename,
        }

    # blog_id may be a GID string or numeric — extract numeric ID
    numeric_blog_id = str(blog_id).split("/")[-1]

    url = f"https://{store_domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{numeric_blog_id}/articles.json"
    response = requests.post(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": article_payload},
        timeout=60,
    )
    response.raise_for_status()
    return response.json().get("article", {})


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

        # Build final HTML (schema appended after we have CDN URL)
        body_html = blog["blog_html_en"] or ""

        # Append buy button widgets
        products = json.loads(blog.get("products_json", "[]"))
        if products:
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

        try:
            article = publish_blog_article(
                config["domain"], config["token"], config["blog_id"],
                blog["title_cleaned"], body_html,
                handle=blog.get("seo_slug", ""),
                meta_description=blog.get("meta_description", ""),
                image_b64=blog.get("image_base64", "") or "",
                image_filename=blog.get("image_filename", "") or "",
            )

            # Get image CDN URL from response
            image_cdn_url = ""
            article_image = article.get("image") or {}
            if isinstance(article_image, dict):
                image_cdn_url = article_image.get("src", "")

            # Rebuild schemas with CDN URL for all 3 languages
            faqs = json.loads(blog.get("faqs_json", "[]") or "[]")
            seo_slug = blog.get("seo_slug", "")
            meta_description = blog.get("meta_description", "")
            focus_keyword = blog.get("focus_keyword", "")
            title_cleaned = blog["title_cleaned"]

            schema_en = generate_blog_schema(title_cleaned, blog.get("blog_html_en") or "",
                                             faqs, meta_description, seo_slug,
                                             keywords=focus_keyword, image_url=image_cdn_url, language="en")
            schema_hi = generate_blog_schema(title_cleaned, blog.get("blog_html_hinglish") or "",
                                             faqs, meta_description, seo_slug,
                                             keywords=focus_keyword, image_url=image_cdn_url, language="hinglish") if blog.get("blog_html_hinglish") else ""
            schema_hindi = generate_blog_schema(title_cleaned, blog.get("blog_html_hindi") or "",
                                                faqs, meta_description, seo_slug,
                                                keywords=focus_keyword, image_url=image_cdn_url, language="hi") if blog.get("blog_html_hindi") else ""

            # Now update article body to append EN schema with image URL
            if schema_en:
                updated_body = body_html + f'\n<script type="application/ld+json">\n{schema_en}\n</script>'
                numeric_blog_id = str(config["blog_id"]).split("/")[-1]
                article_id = str(article.get("id", "")).split("/")[-1]
                requests.put(
                    f"https://{config['domain']}/admin/api/{SHOPIFY_API_VERSION}/blogs/{numeric_blog_id}/articles/{article_id}.json",
                    headers={"X-Shopify-Access-Token": config["token"], "Content-Type": "application/json"},
                    json={"article": {"id": article_id, "body_html": updated_body}},
                    timeout=30,
                )

            published_url = f"https://{config['domain']}/blogs/news/{seo_slug}"
            conn.execute(
                """UPDATE blog_posts SET
                     published_url = ?, shopify_article_id = ?,
                     image_cdn_url = ?,
                     schema_jsonld = ?, schema_jsonld_en = ?,
                     schema_jsonld_hinglish = ?, schema_jsonld_hindi = ?,
                     status = 'published', updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (published_url, str(article.get("id", "")),
                 image_cdn_url, schema_en, schema_en, schema_hi, schema_hindi,
                 blog["id"]),
            )
            conn.commit()
            print(f"  Published [{brand}] /{seo_slug}")
            if image_cdn_url:
                print(f"  Image: {image_cdn_url}")
        except Exception as e:
            print(f"  Failed [{brand}] {blog['title_cleaned'][:40]}...: {e}")

    conn.close()
    print("\nDone.")


if __name__ == "__main__":
    main()
