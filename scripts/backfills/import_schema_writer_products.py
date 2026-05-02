"""Refresh the FAQ pipeline `products` table from the Schema Writer scraper.

Source DB: /Users/diyasaraf/Documents/Claude/Projects/Schema writer/scraper-js/scraped_data.db
  - 1510 scraped products across 4 brands. Each row has a `data` JSON blob
    with body_html, full_text, comma_blocks, faqs, tables, claims, certificate.
  - This is the canonical product+ingredient source per user direction
    ("we were using schem writer output. we have ingredients per product").

Also enriches with the schema-writer SCHEMA db where available (148 rows),
populating spf_value / pa_rating from additionalProperty.

What this script does
  1. Adds 5 columns to `products` (idempotent):
       schema_writer_id, scraper_id, detected_filters, spf_value, pa_rating
  2. For every scraper row, regex-matches the full data blob against a
     dictionary of UV filters + common actives. Builds a deduped,
     comma-separated ingredient list.
  3. UPDATEs the FAQ pipeline `products` row matched by URL.
  4. Inserts scraper products that aren't in FAQ pipeline yet.

Safe to re-run.
"""
import json
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
FAQ_DB = ROOT / "data" / "bpc_pipeline.db"
SCRAPER_DB = Path("/Users/diyasaraf/Documents/Claude/Projects/Schema writer/scraper-js/scraped_data.db")
SCHEMAS_DB = Path("/Users/diyasaraf/Documents/Claude/Projects/Schema writer/output/schemas.db")

BRAND_MAP = {
    "aqualogica": "Aqualogica",
    "drsheths": "Dr. Sheth's",
    "thedermaco": "The Derma Co",
    "mamaearth": "Mamaearth",
    "bblunt": "BBlunt",
}

# Ordered: UV filters (modern → mineral → old), then common actives.
INGREDIENT_PATTERNS = [
    # Modern (new-gen) UV filters
    ("Tinosorb S", r"\btinosorb\s*-?\s*s\b|\bbemotrizinol\b|\bbis-?ethylhexyloxyphenol\s+methoxyphenyl\s+triazine\b"),
    ("Tinosorb M", r"\btinosorb\s*-?\s*m\b|\bbisoctrizole\b|\bmethylene\s+bis-?benzotriazolyl\s+tetramethylbutylphenol\b"),
    ("Mexoryl SX", r"\bmexoryl\s*-?\s*sx\b|\becamsule\b|\bterephthalylidene\s+dicamphor\s+sulfonic\s+acid\b"),
    ("Mexoryl XL", r"\bmexoryl\s*-?\s*xl\b|\bdrometrizole\s+trisiloxane\b"),
    ("Uvinul A Plus", r"\buvinul\s*a\s*plus\b|\bdiethylamino\s+hydroxybenzoyl\s+hexyl\s+benzoate\b"),
    ("Uvinul T 150", r"\buvinul\s*t\s*150\b|\bethylhexyl\s+triazone\b"),
    ("Iscotrizinol", r"\biscotrizinol\b|\bdiethylhexyl\s+butamido\s+triazone\b"),
    # Mineral
    ("Zinc Oxide", r"\bzinc\s+oxide\b"),
    ("Titanium Dioxide", r"\btitanium\s+dioxide\b"),
    # Old-gen UV filters
    ("Avobenzone", r"\bavobenzone\b|\bbutyl\s+methoxydibenzoylmethane\b"),
    ("Octocrylene", r"\boctocrylene\b"),
    ("Oxybenzone", r"\boxybenzone\b|\bbenzophenone-?3\b"),
    ("Octinoxate", r"\boctinoxate\b|\bethylhexyl\s+methoxycinnamate\b"),
    ("Homosalate", r"\bhomosalate\b"),
    ("Octisalate", r"\boctisalate\b|\bethylhexyl\s+salicylate\b"),
    # Common actives
    ("Niacinamide", r"\bniacinamide\b"),
    ("Hyaluronic Acid", r"\bhyaluronic\s+acid\b|\bsodium\s+hyaluronate\b"),
    ("Salicylic Acid", r"\bsalicylic\s+acid\b|\bbeta\s+hydroxy\s+acid\b|\bBHA\b"),
    ("Glycolic Acid", r"\bglycolic\s+acid\b"),
    ("Lactic Acid", r"\blactic\s+acid\b"),
    ("Mandelic Acid", r"\bmandelic\s+acid\b"),
    ("Vitamin C", r"\bvitamin\s*c\b|\bascorbic\s+acid\b|\btetrahexyldecyl\s+ascorbate\b|\bsodium\s+ascorbyl\s+phosphate\b|\bethyl\s+ascorbic\s+acid\b"),
    ("Vitamin E", r"\bvitamin\s*e\b|\btocopherol\b|\btocopheryl\s+acetate\b"),
    ("Retinol", r"\bretinol\b|\bretinyl\s+palmitate\b"),
    ("Retinal", r"\bretinal\b|\bretinaldehyde\b"),
    ("Ceramides", r"\bceramide(s|-?np|-?ap|-?eop)?\b"),
    ("Alpha Arbutin", r"\balpha\s+arbutin\b|\barbutin\b"),
    ("Kojic Acid", r"\bkojic\s+acid\b"),
    ("Azelaic Acid", r"\bazelaic\s+acid\b"),
    ("Tretinoin", r"\btretinoin\b"),
    ("Adapalene", r"\badapalene\b"),
    ("Squalane", r"\bsqualane\b"),
    ("Peptides", r"\bpeptide(s)?\b|\bpalmitoyl\s+pentapeptide\b|\bcopper\s+peptide\b"),
    ("Bakuchiol", r"\bbakuchiol\b"),
    ("Centella Asiatica", r"\bcentella\s+asiatica\b|\bcica\b|\bmadecassoside\b|\bmadecassic\s+acid\b|\basiaticoside\b"),
    ("Aloe Vera", r"\baloe\s+vera\b|\baloe\s+barbadensis\b"),
    ("Glycerin", r"\bglycerin\b|\bglycerol\b"),
    ("Panthenol", r"\bpanthenol\b|\bpro-?vitamin\s*b5\b"),
    ("Allantoin", r"\ballantoin\b"),
    ("Caffeine", r"\bcaffeine\b"),
    ("Turmeric", r"\bturmeric\b|\bcurcumin\b"),
    ("Saffron", r"\bsaffron\b|\bcrocus\s+sativus\b"),
    ("Green Tea", r"\bgreen\s+tea\b|\bcamellia\s+sinensis\b"),
]

UV_FILTER_LABELS = {
    "Tinosorb S", "Tinosorb M", "Mexoryl SX", "Mexoryl XL",
    "Uvinul A Plus", "Uvinul T 150", "Iscotrizinol",
    "Zinc Oxide", "Titanium Dioxide",
    "Avobenzone", "Octocrylene", "Oxybenzone", "Octinoxate",
    "Homosalate", "Octisalate",
}

SPF_RE = re.compile(r"\bspf\s*[:\-]?\s*(\d{2,3})\b", re.I)
PA_RE = re.compile(r"\bpa\s*\+{1,4}\b", re.I)


def detect_ingredients(text: str) -> list[str]:
    text = text or ""
    found = []
    for label, pattern in INGREDIENT_PATTERNS:
        if re.search(pattern, text, flags=re.I):
            found.append(label)
    return found


def detect_filters(ingredients: list[str]) -> list[str]:
    return [i for i in ingredients if i in UV_FILTER_LABELS]


def extract_spf(blob: str) -> str:
    m = SPF_RE.search(blob)
    return m.group(1) if m else ""


def extract_pa(blob: str) -> str:
    m = PA_RE.search(blob)
    return m.group(0).upper().replace(" ", "") if m else ""


def ensure_columns(con: sqlite3.Connection):
    cols = {r[1] for r in con.execute("PRAGMA table_info(products)").fetchall()}
    for col, ddl in [
        ("schema_writer_id", "INTEGER"),
        ("scraper_id", "INTEGER"),
        ("detected_filters", "TEXT"),
        ("spf_value", "TEXT"),
        ("pa_rating", "TEXT"),
    ]:
        if col not in cols:
            con.execute(f"ALTER TABLE products ADD COLUMN {col} {ddl}")
    con.commit()


def load_schema_writer_index() -> dict:
    """Map product_url -> {sw_id, spf, pa} from schemas.db (148 rows).
    SPF/PA come from the additionalProperty entries in the curated schemas."""
    if not SCHEMAS_DB.exists():
        return {}
    con = sqlite3.connect(str(SCHEMAS_DB))
    con.row_factory = sqlite3.Row
    out = {}
    for r in con.execute("SELECT id, product_url, schema FROM schemas"):
        try:
            schema = json.loads(r["schema"]) if r["schema"] else {}
        except Exception:
            schema = {}
        spf = pa = ""
        for node in schema.get("@graph", []) or []:
            if node.get("@type") != "Product":
                continue
            for ap in node.get("additionalProperty", []) or []:
                nm = (ap.get("name", "") or "").lower()
                val = str(ap.get("value", "") or "")
                if not spf and "spf" in nm:
                    m = re.search(r"\d{2,3}", val)
                    if m:
                        spf = m.group(0)
                if not pa and ("pa rating" in nm or "pa+" in val.lower()):
                    m = PA_RE.search(val)
                    if m:
                        pa = m.group(0).upper().replace(" ", "")
        out[r["product_url"]] = {"sw_id": r["id"], "spf": spf, "pa": pa}
    return out


def main():
    if not SCRAPER_DB.exists():
        print(f"Scraper DB not found: {SCRAPER_DB}", file=sys.stderr)
        return 1
    sw_idx = load_schema_writer_index()
    print(f"Schema-writer index: {len(sw_idx)} URLs with SPF/PA")

    src = sqlite3.connect(str(SCRAPER_DB))
    src.row_factory = sqlite3.Row
    faq = sqlite3.connect(str(FAQ_DB))
    faq.row_factory = sqlite3.Row

    ensure_columns(faq)

    rows = src.execute(
        "SELECT id, brand, handle, title, product_type, price, url, data FROM products"
    ).fetchall()
    print(f"Scraper rows: {len(rows)}")

    updated = inserted = 0
    for r in rows:
        scraper_id = r["id"]
        brand = BRAND_MAP.get(r["brand"], r["brand"])
        url = r["url"]
        name = r["title"]
        handle = r["handle"]
        blob = r["data"] or ""

        ings = detect_ingredients(blob)
        filters = detect_filters(ings)
        # Prefer schema-writer SPF/PA when present (curated, includes the
        # actual numeric value); fall back to regex on scraper text.
        sw_meta = sw_idx.get(url, {})
        spf = sw_meta.get("spf") or extract_spf(blob)
        pa = sw_meta.get("pa") or extract_pa(blob)
        sw_id = sw_meta.get("sw_id")

        ing_csv = ", ".join(ings)
        flt_csv = ", ".join(filters)

        # Mamaearth scraper uses /products/ (plural); FAQ DB stores /product/
        # (singular). Normalize so the URL match hits the existing row.
        candidates = [url]
        if "mamaearth.in/products/" in url:
            candidates.append(url.replace("/products/", "/product/"))
        elif "mamaearth.in/product/" in url:
            candidates.append(url.replace("/product/", "/products/"))
        ph = ",".join("?" * len(candidates))
        existing = faq.execute(
            f"SELECT id FROM products WHERE url IN ({ph})", candidates
        ).fetchone()
        if existing:
            faq.execute(
                """UPDATE products
                   SET name = COALESCE(NULLIF(?, ''), name),
                       brand = ?,
                       handle = COALESCE(NULLIF(?, ''), handle),
                       ingredients = ?,
                       schema_writer_id = ?,
                       scraper_id = ?,
                       detected_filters = ?,
                       spf_value = ?,
                       pa_rating = ?
                   WHERE id = ?""",
                (name, brand, handle, ing_csv, sw_id, scraper_id, flt_csv, spf, pa, existing["id"]),
            )
            updated += 1
        else:
            faq.execute(
                """INSERT INTO products
                   (brand, name, url, handle, ingredients,
                    schema_writer_id, scraper_id, detected_filters, spf_value, pa_rating, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))""",
                (brand, name, url, handle, ing_csv, sw_id, scraper_id, flt_csv, spf, pa),
            )
            inserted += 1

    faq.commit()
    print(f"Updated: {updated}, Inserted: {inserted}")

    print("\nUV-filter coverage post-import (all scraper-sourced rows):")
    q = """SELECT brand,
              SUM(CASE WHEN detected_filters LIKE '%Tinosorb%' THEN 1 ELSE 0 END) tino,
              SUM(CASE WHEN detected_filters LIKE '%Mexoryl%' THEN 1 ELSE 0 END) mex,
              SUM(CASE WHEN detected_filters LIKE '%Avobenzone%' OR detected_filters LIKE '%Octocrylene%' OR detected_filters LIKE '%Oxybenzone%' THEN 1 ELSE 0 END) old,
              SUM(CASE WHEN detected_filters LIKE '%Zinc Oxide%' OR detected_filters LIKE '%Titanium Dioxide%' THEN 1 ELSE 0 END) mineral,
              COUNT(*) total
            FROM products
            WHERE scraper_id IS NOT NULL
            GROUP BY brand"""
    for row in faq.execute(q):
        print(f"  {row[0]:<14} | tino={row[1]:>3}  mex={row[2]:>3}  old={row[3]:>3}  mineral={row[4]:>3}  total={row[5]:>4}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
