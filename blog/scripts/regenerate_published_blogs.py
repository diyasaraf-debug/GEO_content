#!/usr/bin/env python3
"""
TEMPORARY — one-off regeneration of already-published blog posts.

Re-runs the content pipeline (research → draft → eval → Hinglish → Hindi
→ image → schemas) against the CURRENT `blog_posts` rows and overwrites
the generated fields with the new output. Keeps these "sticky" fields
untouched so downstream publishing uses the same identity/URL:

  - id
  - seo_slug
  - title_original, title_cleaned
  - brand
  - frequency
  - status (left as-is, but published_url_* and shopify_article_id_*
    are cleared so these blogs re-enter the "approved, needs publish" queue)

Delete this file once Phase C (delete + republish) is done.

Usage:
  python3 blog/regenerate_published_blogs.py --dry-run            # show what would change
  python3 blog/regenerate_published_blogs.py --blog-id 4          # one blog
  python3 blog/regenerate_published_blogs.py                      # all 11 published blogs
"""

import argparse
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))

from blog.step1_generate_blog.generate_blog import (
    MODEL,
    BLOG_MAX_REGEN,
    BLOG_EVAL_THRESHOLD,
    generate_blog,
    generate_hinglish_blog,
    generate_hindi_blog,
    generate_blog_image,
    generate_blog_schema,
    eval_blog,
    build_research_row,
    research_row_sources,
    get_brand_products,
)
from blog.shared.buy_button import generate_buy_button
from blog.step2_evaluate_formatting.evaluate_formatting import evaluate_blog_html, strip_excess_bold

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")


def regenerate_one(conn: sqlite3.Connection, blog_id: int, model: str, dry_run: bool = False) -> dict:
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM blog_posts WHERE id = ?", (blog_id,)).fetchone()
    if not row:
        raise ValueError(f"Blog post {blog_id} not found")
    blog = dict(row)
    brand = blog["brand"]
    title_cleaned = blog["title_cleaned"]
    seo_slug = blog["seo_slug"] or ""  # sticky

    print(f"\n{'=' * 60}")
    print(f"[{blog_id}] [{brand}] {title_cleaned[:60]}")
    print(f"  sticky slug: /{seo_slug}")
    print(f"{'=' * 60}")

    # ── Research sources ──
    print("  Researching sources...", end=" ", flush=True)
    research_row = build_research_row(title_cleaned, brand)
    sources = research_row_sources(research_row, max_sources=8, conn=conn)
    print(f"{len(sources)} sources")

    products = get_brand_products(brand)

    # ── Generate EN with eval gates (LLM quality + static formatting) ──
    blog_html = ""
    result = {}
    for attempt in range(1, BLOG_MAX_REGEN + 1):
        print(f"  EN attempt {attempt}: generating...", end=" ", flush=True)
        try:
            result = generate_blog(title_cleaned, brand, sources, products, model)
            blog_html = result.get("blog_html", "")
            print("OK.", end=" ", flush=True)
        except Exception as e:
            print(f"ERROR: {e}")
            break

        fmt = evaluate_blog_html(blog_html)
        if not fmt.passed:
            print(f"FORMAT FAIL ({fmt.summary()}).", end=" ", flush=True)
            if attempt < BLOG_MAX_REGEN:
                print("Regenerating...")
                continue
            else:
                blog_html = strip_excess_bold(blog_html)
                result["blog_html"] = blog_html
                print("Fallback: stripped excess bold.", end=" ", flush=True)

        print("Evaluating quality...", end=" ", flush=True)
        try:
            ev = eval_blog(blog_html, title_cleaned, model)
            score = ev.get("overall_score", 0)
            print(f"Score {score}/10.", end=" ", flush=True)
            if score >= BLOG_EVAL_THRESHOLD:
                print("PASSED.")
                break
            elif attempt < BLOG_MAX_REGEN:
                print("Regenerating...")
            else:
                print(f"Max attempts, accepting at {score}.")
        except Exception as e:
            print(f"Eval error: {e}. Continuing.")
            break

    if not blog_html:
        raise RuntimeError("EN generation failed")

    faqs = result.get("faqs", [])
    meta_title = result.get("meta_title", "")
    meta_description = result.get("meta_description", "")
    focus_keyword = result.get("focus_keyword", "")
    products_recommended = result.get("products_recommended", [])

    # Append buy buttons
    matched_products = []
    for pname in products_recommended:
        for p in products:
            if pname.lower() in p["name"].lower() or p["name"].lower() in pname.lower():
                if p.get("shopify_id"):
                    matched_products.append(p)
                break
    if matched_products:
        buy_section = (
            '\n<div class="recommended-products" style="margin-top:40px;padding-top:30px;border-top:2px solid #eee;">\n'
            '<h2 style="margin-bottom:20px;">Recommended Products</h2>\n'
            '<div style="display:flex;flex-wrap:wrap;gap:30px;">\n'
        )
        for mp in matched_products:
            buy_section += generate_buy_button(brand, str(mp["shopify_id"]), mp["name"])
            buy_section += "\n"
        buy_section += "</div>\n</div>"
        blog_html += buy_section
        print(f"  Embedded {len(matched_products)} buy button(s)")

    # ── Image (with new no-text Imagen prompt) ──
    print("  Generating image...", end=" ", flush=True)
    image_b64 = ""
    image_filename = ""
    try:
        import base64 as _b64
        img_bytes, image_filename = generate_blog_image(title_cleaned, brand)
        image_b64 = _b64.b64encode(img_bytes).decode()
        print("OK")
    except Exception as e:
        print(f"ERROR: {e}")

    # ── Hinglish ──
    hi_result = {}
    blog_html_hinglish = ""
    print("  Generating Hinglish...", end=" ", flush=True)
    try:
        hi_result = generate_hinglish_blog(blog_html, model)
        blog_html_hinglish = hi_result.get("blog_html", "")
        print("OK")
    except Exception as e:
        print(f"ERROR: {e}")

    # ── Hindi ──
    hindi_result = {}
    blog_html_hindi = ""
    print("  Generating Hindi...", end=" ", flush=True)
    try:
        hindi_result = generate_hindi_blog(blog_html, model)
        blog_html_hindi = hindi_result.get("blog_html", "")
        print("OK")
    except Exception as e:
        print(f"ERROR: {e}")

    # ── Schemas (per-language) ──
    schema_en = generate_blog_schema(
        title_cleaned, blog_html, faqs, meta_description, seo_slug,
        keywords=focus_keyword, language="en",
    )
    schema_hi = generate_blog_schema(
        hi_result.get("meta_title", title_cleaned),
        blog_html_hinglish,
        hi_result.get("faqs", faqs),
        hi_result.get("meta_description", meta_description),
        seo_slug, keywords=focus_keyword, language="hinglish",
    ) if blog_html_hinglish else ""
    schema_hindi = generate_blog_schema(
        hindi_result.get("meta_title", title_cleaned),
        blog_html_hindi,
        hindi_result.get("faqs", faqs),
        hindi_result.get("meta_description", meta_description),
        seo_slug, keywords=focus_keyword, language="hi",
    ) if blog_html_hindi else ""

    if dry_run:
        return {
            "id": blog_id,
            "brand": brand,
            "dry_run": True,
            "en_chars": len(blog_html),
            "hinglish_chars": len(blog_html_hinglish),
            "hindi_chars": len(blog_html_hindi),
            "image_bytes": len(image_b64),
        }

    # ── UPDATE: overwrite generated fields; clear publish state; preserve sticky fields ──
    conn.execute(
        """UPDATE blog_posts SET
             blog_html_en = ?, blog_html_hinglish = ?, blog_html_hindi = ?,
             faqs_json = ?, products_json = ?,
             meta_title = ?, meta_description = ?, focus_keyword = ?,
             schema_jsonld = ?, schema_jsonld_en = ?,
             schema_jsonld_hinglish = ?, schema_jsonld_hindi = ?,
             image_base64 = ?, image_filename = ?, image_cdn_url = '',
             meta_title_hinglish = ?, meta_description_hinglish = ?, faqs_json_hinglish = ?,
             meta_title_hindi = ?, meta_description_hindi = ?, faqs_json_hindi = ?,
             published_url = '', published_url_en = '', published_url_hinglish = '', published_url_hindi = '',
             shopify_article_id = '', shopify_article_id_en = '', shopify_article_id_hinglish = '', shopify_article_id_hindi = '',
             updated_at = CURRENT_TIMESTAMP
           WHERE id = ?""",
        (
            blog_html, blog_html_hinglish, blog_html_hindi,
            json.dumps(faqs, ensure_ascii=False),
            json.dumps(products_recommended, ensure_ascii=False),
            meta_title, meta_description, focus_keyword,
            schema_en, schema_en, schema_hi, schema_hindi,
            image_b64, image_filename,
            hi_result.get("meta_title", ""),
            hi_result.get("meta_description", ""),
            json.dumps(hi_result.get("faqs", []), ensure_ascii=False),
            hindi_result.get("meta_title", ""),
            hindi_result.get("meta_description", ""),
            json.dumps(hindi_result.get("faqs", []), ensure_ascii=False),
            blog_id,
        ),
    )
    conn.commit()

    return {
        "id": blog_id,
        "brand": brand,
        "slug": seo_slug,
        "en_chars": len(blog_html),
        "hinglish_chars": len(blog_html_hinglish),
        "hindi_chars": len(blog_html_hindi),
        "image_bytes": len(image_b64),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db-path", default=DB_PATH)
    parser.add_argument("--model", default=MODEL)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--blog-id", type=int, default=None)
    args = parser.parse_args()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    if args.blog_id is not None:
        blog_ids = [args.blog_id]
    else:
        blog_ids = [
            r[0] for r in conn.execute(
                "SELECT id FROM blog_posts "
                "WHERE published_url IS NOT NULL AND published_url != '' "
                "ORDER BY id",
            ).fetchall()
        ]

    mode = "DRY-RUN " if args.dry_run else ""
    print(f"{mode}Regenerating {len(blog_ids)} published blogs (preserving sticky fields)")

    ok, failed = 0, 0
    for bid in blog_ids:
        try:
            result = regenerate_one(conn, bid, args.model, dry_run=args.dry_run)
            print(
                f"  ✓ blog {bid}: en={result['en_chars']}c, "
                f"hinglish={result['hinglish_chars']}c, hindi={result['hindi_chars']}c, "
                f"img={result['image_bytes']}b"
            )
            ok += 1
        except Exception as e:
            print(f"  ✗ blog {bid}: {e}")
            failed += 1

    conn.close()
    print(f"\nDone. OK: {ok}, Failed: {failed}")


if __name__ == "__main__":
    main()
