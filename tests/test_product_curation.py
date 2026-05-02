"""Curation tests for the products_linkable view.

The matcher (`_lookup_recommended_products` and `_get_brand_products`) must
NEVER link an article anchor to a non-product SKU. The `products` table
includes 25% noise scraped from Shopify: promo banners, freebies, copies,
orphan-handle drafts. The `products_linkable` view filters that noise out.

These tests are the regression gate. Adding new junk patterns? Add the
filter to the view, then add a test asserting the new pattern is excluded.
"""
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "bpc_pipeline.db"


def _conn() -> sqlite3.Connection:
    c = sqlite3.connect(str(DB))
    c.row_factory = sqlite3.Row
    return c


# ── The view exists and is queryable ─────────────────────────────────────

def test_products_linkable_view_exists():
    c = _conn()
    row = c.execute(
        "SELECT name FROM sqlite_master WHERE type='view' AND name='products_linkable'"
    ).fetchone()
    c.close()
    assert row is not None, "products_linkable view does not exist — run curate_products_linkable.py"


def test_products_linkable_is_smaller_than_products():
    c = _conn()
    full = c.execute("SELECT count(*) FROM products").fetchone()[0]
    linkable = c.execute("SELECT count(*) FROM products_linkable").fetchone()[0]
    c.close()
    assert linkable < full, f"linkable view ({linkable}) should be smaller than products ({full})"
    # Sanity: don't filter MORE than 50% — that would mean the filter is too aggressive
    assert linkable > full * 0.5, f"linkable view ({linkable}) is suspiciously small vs products ({full})"


# ── The view excludes the specific junk that caused the hyaluronic-acid bug ─

def test_excludes_flat30_promo_banner():
    """The exact SKU that the LLM's 'Hyaluronic Acid' anchor linked to.
    Named '30% Off on Orders Over Rs. 1499 | FLAT30' — a discount banner
    Shopify lists alongside real products in /products.json."""
    c = _conn()
    row = c.execute(
        "SELECT count(*) FROM products_linkable WHERE name LIKE '%FLAT30%' OR url LIKE '%hyaluronic-acid-10ml-1'"
    ).fetchone()
    c.close()
    assert row[0] == 0, "FLAT30 promo banner is still in the linkable view"


def test_excludes_b3p2_promo_banner():
    """BBlunt's 'Buy 3 Pay for 2 on Hair Care & Color | B3P2' promo SKUs."""
    c = _conn()
    n = c.execute("SELECT count(*) FROM products_linkable WHERE name LIKE '%B3P2%'").fetchone()[0]
    c.close()
    assert n == 0, "B3P2 promo banner is still in the linkable view"


def test_excludes_orphan_handles():
    """Shopify auto-suffixes duplicate handles with -1, -2, -3 etc.
    These are drafts, re-uploads, or copies — never the canonical product.

    Carve-out: a trailing -N can also be the legitimate `pack-of-N` /
    `set-of-N` bundle indicator. Those SKUs are real products and must
    stay in the view.
    """
    c = _conn()
    # All -N handles MINUS the legit pack-of-N / set-of-N ones
    n = c.execute(
        """SELECT count(*) FROM products_linkable
           WHERE (handle LIKE '%-1' OR handle LIKE '%-2' OR handle LIKE '%-3'
                  OR handle LIKE '%-4' OR handle LIKE '%-5' OR handle LIKE '%-6')
             AND handle NOT LIKE '%pack-of-%'
             AND handle NOT LIKE '%set-of-%'"""
    ).fetchone()[0]
    c.close()
    assert n == 0, f"{n} non-pack-of orphan-handle SKUs still in the linkable view"


def test_pack_of_bundles_are_kept():
    """Carve-out for the orphan filter: legit `pack-of-N` / `set-of-N`
    bundles must stay in the linkable view."""
    c = _conn()
    n = c.execute(
        """SELECT count(*) FROM products_linkable
           WHERE handle LIKE '%pack-of-2' OR handle LIKE '%pack-of-3'
              OR handle LIKE '%set-of-3'"""
    ).fetchone()[0]
    c.close()
    assert n > 5, f"only {n} pack-of/set-of bundles kept — filter is excluding legit bundles"


def test_excludes_freebies_and_copies():
    """FREEBIE and 'Copy of' SKUs are non-canonical."""
    c = _conn()
    n = c.execute(
        "SELECT count(*) FROM products_linkable "
        "WHERE LOWER(name) LIKE 'freebie%' OR LOWER(name) LIKE 'copy of%' "
        "   OR LOWER(handle) LIKE 'freebie-%' OR LOWER(handle) LIKE 'copy-%'"
    ).fetchone()[0]
    c.close()
    assert n == 0, f"{n} FREEBIE/Copy-of SKUs still in the linkable view"


# ── The view INCLUDES known-real products (don't over-filter) ─────────────

def test_includes_known_real_sunscreen():
    """The Derma Co's flagship 1% Hyaluronic Sunscreen Aqua Gel — the canonical
    SPF 50 PA++++ sunscreen we link to from sunscreen FAQs. Must be in view."""
    c = _conn()
    row = c.execute(
        "SELECT count(*) FROM products_linkable WHERE brand = 'The Derma Co' "
        "AND LOWER(name) LIKE '%sunscreen%aqua gel%' AND name NOT LIKE '%FREEBIE%'"
    ).fetchone()
    c.close()
    assert row[0] >= 1, "real Derma Co Hyaluronic Sunscreen Aqua Gel missing from linkable view"


def test_each_brand_has_at_least_one_linkable_product():
    """If any brand drops to zero linkable products, the matcher will fail
    silently for that brand. Catch over-filtering."""
    c = _conn()
    rows = c.execute(
        "SELECT brand, count(*) c FROM products_linkable GROUP BY brand"
    ).fetchall()
    c.close()
    by_brand = {r[0]: r[1] for r in rows}
    for brand in ("Aqualogica", "Dr. Sheth's", "The Derma Co", "Mamaearth"):
        assert by_brand.get(brand, 0) > 10, f"{brand} has only {by_brand.get(brand, 0)} linkable products — filter too aggressive"
