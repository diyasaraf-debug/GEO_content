"""Backfill products.image_url from the Schema Writer scraper DB.

The scraper JSON has an `images` array per product (74+ Shopify CDN URLs).
We pull the first image's `src` as the canonical product image. Used by the
Mamaearth FAQ recommended-products block, which currently renders titles +
Shop Now buttons but no images (existing comment in publish_to_wordpress.py
says "Images deferred — products table has no image_url column" — that's
now stale; the column exists, just empty).
"""
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
FAQ_DB = ROOT / "data" / "bpc_pipeline.db"
SCRAPER_DB = Path("/Users/diyasaraf/Documents/Claude/Projects/Schema writer/scraper-js/scraped_data.db")


def first_image_url(data_json: str) -> str:
    if not data_json:
        return ""
    try:
        d = json.loads(data_json)
    except Exception:
        return ""
    imgs = d.get("images", []) or []
    for img in imgs:
        if isinstance(img, dict):
            src = (img.get("src") or "").strip()
        elif isinstance(img, str):
            src = img.strip()
        else:
            src = ""
        if src and src.startswith(("http://", "https://")):
            return src
    return ""


def main():
    src = sqlite3.connect(str(SCRAPER_DB))
    src.row_factory = sqlite3.Row
    faq = sqlite3.connect(str(FAQ_DB))

    rows = src.execute("SELECT url, data FROM products").fetchall()
    updated = skipped = 0
    for r in rows:
        url = r["url"]
        img = first_image_url(r["data"])
        if not img:
            skipped += 1
            continue
        # Mamaearth url normalization (same as the products import script)
        candidates = [url]
        if "mamaearth.in/products/" in url:
            candidates.append(url.replace("/products/", "/product/"))
        elif "mamaearth.in/product/" in url:
            candidates.append(url.replace("/product/", "/products/"))
        ph = ",".join("?" * len(candidates))
        n = faq.execute(
            f"UPDATE products SET image_url = ? WHERE url IN ({ph}) AND (image_url IS NULL OR image_url = '')",
            [img] + candidates,
        ).rowcount
        if n:
            updated += n

    faq.commit()
    print(f"Updated: {updated}, scraper rows without image: {skipped}")

    # Coverage report
    cov = faq.execute("SELECT count(*) FROM products WHERE image_url IS NOT NULL AND image_url != ''").fetchone()[0]
    total = faq.execute("SELECT count(*) FROM products").fetchone()[0]
    print(f"products with image_url: {cov}/{total}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
