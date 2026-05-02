"""Create the `products_linkable` view — the curated subset of `products`
that matchers (`_lookup_recommended_products`, `_get_brand_products`) are
allowed to link from article anchors.

Why a view, not a column: filtering rules evolve as new junk patterns
surface (Shopify renames a promo banner convention, a brand starts using
a new prefix). A view re-runs the rules on every query, so adding a new
filter doesn't need a backfill — just rebuild the view.

Why not just delete the junk from `products`: the scraper repopulates
the table from `/products.json` periodically, and the raw scraped data
is the source of truth for ingredient detection, image URLs, etc. Junk
is fine to keep around as DATA; it's just not LINK-ABLE.

Filters applied (each justified by an actual SKU we found in the table):
  - Orphan handles ending in -1..-6: Shopify auto-suffix for duplicate
    handles. These are drafts, re-uploads, or copies — never canonical.
    e.g. /products/.../hyaluronic-acid-10ml-1 (the FLAT30 promo banner).
  - Promo banners: name contains pipe-separator with offer keywords.
    e.g. "30% Off on Orders Over Rs. 1499 | FLAT30",
         "BBlunt | Buy 3 Pay for 2 on Hair Care & Color | B3P2".
  - Freebies: name or handle starts with FREEBIE / freebie-.
  - Copies: name starts with "Copy of" or handle starts with copy-.
  - Anything with `(copy)` suffix.

Run after every scraper refresh:
  /usr/bin/python3 scripts/ops/curate_products_linkable.py
"""
from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
DB = ROOT / "data" / "bpc_pipeline.db"


VIEW_SQL = """
CREATE VIEW IF NOT EXISTS products_linkable AS
SELECT *
FROM products
WHERE
  -- Must have the basics
  brand IS NOT NULL AND brand != ''
  AND name IS NOT NULL AND name != ''
  AND url IS NOT NULL AND url != ''

  -- Orphan-handle SKUs (Shopify auto-suffix on duplicate handles).
  -- BUT: a trailing -N can also be the literal "pack-of-N" / "set-of-N"
  -- legitimate suffix on a real bundled product. The exclusion below only
  -- fires when -N follows a non-pack-of-N pattern. So:
  --   /sunscreen-50g-1                  → exclude (auto-dupe of -50g)
  --   /lipstick-set-of-3                → KEEP (legit set-of-3 bundle)
  --   /moisturizer-pack-of-2            → KEEP (legit pack-of-2)
  --   /shampoo-600ml-1                  → exclude (auto-dupe of -600ml)
  --   /facewash-pack-of-2-1             → exclude (auto-dupe of pack-of-2)
  AND NOT (
    (handle LIKE '%-1' OR handle LIKE '%-2' OR handle LIKE '%-3'
     OR handle LIKE '%-4' OR handle LIKE '%-5' OR handle LIKE '%-6')
    AND handle NOT LIKE '%pack-of-1'
    AND handle NOT LIKE '%pack-of-2'
    AND handle NOT LIKE '%pack-of-3'
    AND handle NOT LIKE '%pack-of-4'
    AND handle NOT LIKE '%pack-of-5'
    AND handle NOT LIKE '%pack-of-6'
    AND handle NOT LIKE '%set-of-2'
    AND handle NOT LIKE '%set-of-3'
    AND handle NOT LIKE '%set-of-4'
    AND handle NOT LIKE '%set-of-5'
    AND handle NOT LIKE '%set-of-6'
  )

  -- Freebies
  AND LOWER(name) NOT LIKE 'freebie%'
  AND LOWER(name) NOT LIKE '% freebie%'
  AND LOWER(handle) NOT LIKE 'freebie-%'
  AND LOWER(handle) NOT LIKE '%-freebie%'

  -- Copies
  AND LOWER(name) NOT LIKE 'copy of%'
  AND LOWER(name) NOT LIKE '%(copy)%'
  AND LOWER(handle) NOT LIKE 'copy-%'

  -- Promo banners — Honasa / BBlunt convention is `<brand> | <offer> | <code>`
  -- e.g. "The Derma Co | 30% Off on Orders Over Rs. 1499 | FLAT30"
  AND name NOT LIKE '%FLAT%'
  AND name NOT LIKE '%B3P2%'
  AND name NOT LIKE '%BUYITALL%'
  AND name NOT LIKE '%FREESHIP%'
  AND LOWER(name) NOT LIKE '%buy 3 pay for 2%'
  AND LOWER(name) NOT LIKE '%buy 2 get 1%'
  AND LOWER(name) NOT LIKE '%off on orders%'
  AND LOWER(name) NOT LIKE '%pay for%'

  -- Test/staging SKUs
  AND LOWER(name) NOT LIKE '%test product%'
  AND LOWER(handle) NOT LIKE 'test-%'
"""


def main():
    con = sqlite3.connect(str(DB))
    # Drop and recreate so filter changes apply immediately
    con.execute("DROP VIEW IF EXISTS products_linkable")
    con.executescript(VIEW_SQL)
    con.commit()

    full = con.execute("SELECT count(*) FROM products").fetchone()[0]
    linkable = con.execute("SELECT count(*) FROM products_linkable").fetchone()[0]
    excluded = full - linkable

    print(f"products:          {full}")
    print(f"products_linkable: {linkable}")
    print(f"excluded (junk):   {excluded} ({excluded * 100 / full:.0f}%)")

    print()
    print("Per brand (linkable):")
    for r in con.execute("SELECT brand, count(*) FROM products_linkable GROUP BY brand ORDER BY brand"):
        print(f"  {r[0]:<14} {r[1]}")

    print()
    print("Sample exclusions (top 10 by name):")
    for r in con.execute("""
        SELECT brand, name FROM products
        WHERE id NOT IN (SELECT id FROM products_linkable)
        ORDER BY name LIMIT 10
    """):
        print(f"  {r[0]:<14} {r[1][:80]}")
    con.close()


if __name__ == "__main__":
    sys.exit(main() or 0)
