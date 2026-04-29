#!/usr/bin/env python3
"""
Publish approved blog posts to Shopify.

For each blog we now publish THREE Shopify articles — one per language —
using slug suffixes so they live as siblings under the same Shopify blog:

  EN       → /blogs/news/<slug>
  Hinglish → /blogs/news/<slug>-hinglish
  Hindi    → /blogs/news/<slug>-hindi

Each article carries that language's body, meta title/description, and
JSON-LD schema. Per-language URLs + Shopify article IDs are stored in
blog_posts.published_url_<lang> / shopify_article_id_<lang>.

Usage:
  python3 blog/publish_blog.py --limit 3
"""

import argparse
import json
import os
import re
import sqlite3
import sys
from pathlib import Path
from typing import Optional

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline.step7_publish.publish_to_shopify import (
    SHOPIFY_API_VERSION,
    get_brand_config, update_published_answer,
)
from blog.shared.buy_button import generate_buy_buttons_for_products

DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")

# Map brand display names → env-var prefixes for OAuth refresh.
_BRAND_ENV_KEY = {
    "Aqualogica": "AQUALOGICA",
    "Dr. Sheth's": "DRSHETHS",
    "The Derma Co": "THEDERMACO",
    "BBlunt": "BBLUNT",
    "Mamaearth": "MAMAEARTH",
}


def refresh_brand_token(brand: str) -> Optional[str]:
    """Refresh a brand's Shopify access token via client_credentials OAuth.
    Returns the fresh token, or None if creds are missing/refresh fails."""
    env_key = _BRAND_ENV_KEY.get(brand)
    if not env_key:
        return None
    domain = os.environ.get(f"SHOPIFY_{env_key}_DOMAIN", "")
    client_id = os.environ.get(f"SHOPIFY_{env_key}_CLIENT_ID", "")
    client_secret = os.environ.get(f"SHOPIFY_{env_key}_CLIENT_SECRET", "")
    if not (domain and client_id and client_secret):
        return None
    try:
        r = requests.post(
            f"https://{domain}/admin/oauth/access_token",
            params={
                "grant_type": "client_credentials",
                "client_id": client_id,
                "client_secret": client_secret,
            },
            timeout=30,
        )
        r.raise_for_status()
        return r.json().get("access_token")
    except Exception:
        return None

# Languages we publish. Order matters: EN goes first so its image upload
# populates the CDN URL that later languages reference (avoids re-uploading).
LANGUAGES = [
    {"lang": "en",        "slug_suffix": ""},
    {"lang": "hinglish",  "slug_suffix": "-hinglish"},
    {"lang": "hindi",     "slug_suffix": "-hindi"},
]

# Byline attached to every published article. Matches the author already in
# use on the FAQ side (answers.author_name) so blog + FAQ content shares a
# consistent voice.
ARTICLE_AUTHOR = "Dr. Saugata Dutta"

# Brands whose Shopify theme does NOT render article.image above the body.
# Verified empty today: all four Shopify brand themes (Aqualogica,
# Dr. Sheth's, The Derma Co, BBlunt) render article.image natively.
# Prepending an in-body hero for any of them produces a duplicate image.
# If a future theme port needs it, add the brand name here.
BRANDS_REQUIRING_IN_BODY_HERO: set = set()


def _hero_image_html(cdn_url: str, alt_text: str) -> str:
    """Renders a responsive hero image inline at the top of the body. Keeps
    the image visible even when the Shopify theme's blog template doesn't
    render article.image."""
    if not cdn_url:
        return ""
    safe_alt = (alt_text or "").replace('"', '&quot;')
    return (
        f'<p style="margin:0 0 24px 0;">'
        f'<img src="{cdn_url}" alt="{safe_alt}" '
        f'style="width:100%;max-width:800px;height:auto;display:block;margin:0 auto;border-radius:8px;"/>'
        f'</p>\n\n'
    )


def _post_article(store_domain, token, blog_id, payload):
    numeric_blog_id = str(blog_id).split("/")[-1]
    url = f"https://{store_domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{numeric_blog_id}/articles.json"
    res = requests.post(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": payload},
        timeout=60,
    )
    res.raise_for_status()
    return res.json().get("article", {})


def _put_article_body(store_domain, token, blog_id, article_id, body_html):
    numeric_blog_id = str(blog_id).split("/")[-1]
    numeric_article_id = str(article_id).split("/")[-1]
    url = f"https://{store_domain}/admin/api/{SHOPIFY_API_VERSION}/blogs/{numeric_blog_id}/articles/{numeric_article_id}.json"
    requests.put(
        url,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"article": {"id": numeric_article_id, "body_html": body_html}},
        timeout=30,
    ).raise_for_status()


def _patch_schema(stored_schema, cdn_url, meta_title=None, meta_desc=None, faqs_json_str=None):
    """Replace image/headline/description/faqs in a stored JSON-LD schema."""
    if not stored_schema:
        return ""
    try:
        obj = json.loads(stored_schema)
    except (json.JSONDecodeError, TypeError):
        return stored_schema
    if meta_title:
        obj["headline"] = meta_title
    if meta_desc:
        obj["description"] = meta_desc
    if faqs_json_str:
        try:
            faqs = json.loads(faqs_json_str)
            if faqs:
                obj["hasPart"] = {
                    "@context": "https://schema.org",
                    "@type": "FAQPage",
                    "mainEntity": [
                        {"@type": "Question", "name": f["question"],
                         "acceptedAnswer": {"@type": "Answer", "text": f["answer"]}}
                        for f in faqs
                    ],
                }
        except (json.JSONDecodeError, TypeError):
            pass
    if cdn_url:
        obj["image"] = {
            "@type": "ImageObject", "url": cdn_url,
            "name": obj.get("headline", ""), "width": "1024", "height": "576",
        }
    return json.dumps(obj, ensure_ascii=False, indent=2)


_H1_TAG = re.compile(r"<h1\b[^>]*>(.*?)</h1>", re.IGNORECASE | re.DOTALL)
_BOLD_TAG = re.compile(r"<(strong|b)\b[^>]*>(.*?)</\1>", re.IGNORECASE | re.DOTALL)
_INNER_WORD = re.compile(r"\b\w+\b")
_LEADING_HEADING = re.compile(
    r"^\s*(?:<(?:div|section|article)\b[^>]*>\s*)*<h[1-3]\b[^>]*>.*?</h[1-3]>\s*",
    re.IGNORECASE | re.DOTALL,
)
_FIRST_P_BEFORE_HEADING = re.compile(r"<p\b", re.IGNORECASE)


def _strip_leading_title_heading(html: str) -> str:
    """If the body opens with an <h1>/<h2>/<h3> (before the first <p>),
    drop it. The LLM tends to repeat the article title as the first heading;
    Shopify's theme already renders the article title above the body, so
    this duplicates content. Safe rule: no heading before the first paragraph.
    """
    first_h = re.search(r"<h[1-3]\b", html, re.IGNORECASE)
    first_p = _FIRST_P_BEFORE_HEADING.search(html)
    if not first_h:
        return html
    if first_p and first_p.start() < first_h.start():
        return html  # a paragraph already comes first; leave headings alone
    return _LEADING_HEADING.sub("", html, count=1)


def _tighten_product_anchors(html: str) -> str:
    """Rewrite <a> anchor text for brand product links to use products.display_name
    (short marketing name) instead of the full SKU. Catches LLM output like
    'Ultra Matte Sunscreen Gel - 50g' → rewrites to 'Ultra Matte Sunscreen Gel'.
    Opens its own DB handle — lazy + silent on failure so publish isn't blocked.
    """
    if not html or "<a " not in html:
        return html
    try:
        import sqlite3
        import re as _re
        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT url, display_name, name FROM products "
            "WHERE url IS NOT NULL AND url != '' "
            "AND display_name IS NOT NULL AND display_name != ''"
        ).fetchall()
        conn.close()
        # url (normalized, no trailing slash, no query) → display_name
        by_url = {}
        for r in rows:
            u = (r["url"] or "").split("?")[0].rstrip("/")
            dn = (r["display_name"] or "").strip()
            if u and dn:
                by_url[u] = dn

        if not by_url:
            return html

        # `.+?` + DOTALL so anchors with nested tags (<strong>, <em>) still
        # match. `[^<]+` silently missed these — see mistakes log 2026-04-23.
        anchor_re = _re.compile(
            r'(<a\s+[^>]*href="([^"]+)"[^>]*>)(.+?)(</a>)',
            _re.IGNORECASE | _re.DOTALL,
        )
        def _repl(m):
            opening, href, inner_html, closing = m.group(1), m.group(2), m.group(3), m.group(4)
            key = href.split("?")[0].rstrip("/")
            dn = by_url.get(key)
            if not dn:
                return m.group(0)
            # Compare against the visible text (strip nested tags like <strong>).
            text = _re.sub(r"<[^>]+>", " ", inner_html).strip()
            if text == dn:
                return m.group(0)
            # Only rewrite if the current text is clearly a longer SKU variant of dn
            # (contains dn as a prefix, or dn as a substring). Avoids clobbering
            # intentionally different anchor phrasing.
            if dn.lower() not in text.lower() and text.lower() not in dn.lower():
                return m.group(0)
            return f"{opening}{dn}{closing}"
        return anchor_re.sub(_repl, html)
    except Exception:
        return html


def _sanitize_body_html(html: str) -> str:
    """Universal publish-time cleanup for generator quirks.

    - Drop any leading <h1>/<h2>/<h3> before the first <p> (duplicates the
      article title Shopify's theme renders above the body).
    - Downgrade any remaining <h1> in the body to <h2> (section-level).
    - Scrub third-party competitor SKUs via LLM sanitizer.
    - Rewrite product-link anchor text to short display_name.
    - Apply deterministic regex bolding (unwraps LLM's choices, re-wraps a
      fixed set of value-dense patterns).
    """
    if not html:
        return html
    html = _strip_leading_title_heading(html)
    html = _H1_TAG.sub(lambda m: f"<h2>{m.group(1)}</h2>", html)
    from blog.step2_evaluate_formatting.evaluate_formatting import apply_deterministic_bolding, redact_competitor_mentions
    # Scrub competitor SKUs first so we don't waste cycles bolding their prices.
    html = redact_competitor_mentions(html)
    # Shorten product anchor text using display_name.
    html = _tighten_product_anchors(html)
    html = apply_deterministic_bolding(html)
    return html


def _build_body(blog_row, lang, buy_buttons_html, image_cdn_url=""):
    """Pick the HTML body for the given language.

    Composes: [optional hero image] + sanitized language body + buy buttons.
    Hero is prepended ONLY for brands whose theme doesn't render article.image
    natively (see BRANDS_REQUIRING_IN_BODY_HERO). Everyone else relies on the
    theme's featured-image slot to avoid duplication.
    """
    body_col = f"blog_html_{lang}" if lang != "en" else "blog_html_en"
    body = blog_row.get(body_col) or ""
    if not body:
        return ""
    body = _sanitize_body_html(body)
    if buy_buttons_html:
        body += "\n\n" + buy_buttons_html
    brand = blog_row.get("brand", "")
    if brand in BRANDS_REQUIRING_IN_BODY_HERO:
        alt = _lang_title(blog_row, lang)
        hero = _hero_image_html(image_cdn_url, alt)
        return hero + body
    return body


def _lang_title(blog_row, lang):
    if lang == "hinglish":
        return blog_row.get("meta_title_hinglish") or blog_row.get("title_cleaned", "")
    if lang == "hindi":
        return blog_row.get("meta_title_hindi") or blog_row.get("title_cleaned", "")
    return blog_row.get("meta_title") or blog_row.get("title_cleaned", "")


def _lang_meta_desc(blog_row, lang):
    if lang == "hinglish":
        return blog_row.get("meta_description_hinglish") or blog_row.get("meta_description", "")
    if lang == "hindi":
        return blog_row.get("meta_description_hindi") or blog_row.get("meta_description", "")
    return blog_row.get("meta_description", "") or ""


def _lang_schema(blog_row, lang, cdn_url):
    if lang == "hinglish":
        return _patch_schema(
            blog_row.get("schema_jsonld_hinglish") or "",
            cdn_url,
            blog_row.get("meta_title_hinglish") or "",
            blog_row.get("meta_description_hinglish") or "",
            blog_row.get("faqs_json_hinglish") or "",
        )
    if lang == "hindi":
        return _patch_schema(
            blog_row.get("schema_jsonld_hindi") or "",
            cdn_url,
            blog_row.get("meta_title_hindi") or "",
            blog_row.get("meta_description_hindi") or "",
            blog_row.get("faqs_json_hindi") or "",
        )
    return _patch_schema(blog_row.get("schema_jsonld_en") or "", cdn_url)


def publish_one_blog(conn: sqlite3.Connection, blog_id: int) -> dict:
    """Publish one approved blog post's 3 language articles.

    Routes by brand:
      - Mamaearth → WordPress (mamaearth.in/blog) via publish_wordpress.py
      - all other brands → Shopify (news blog) via this module's REST flow

    Returns dict with per-language URLs + IDs and a human message.
    Raises on missing config; records partial success.
    """
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM blog_posts WHERE id = ?", (blog_id,)).fetchone()
    if not row:
        raise ValueError(f"Blog post {blog_id} not found")
    blog = dict(row)
    brand = blog["brand"]

    # Mamaearth isn't on Shopify — route to WordPress.
    if brand == "Mamaearth":
        from blog.step3_publish.publish_to_wordpress import publish_mamaearth_blog
        return publish_mamaearth_blog(conn, blog_id)

    config = get_brand_config(brand)

    if not config["domain"] or not config["blog_id"]:
        raise RuntimeError(f"Missing Shopify domain/blog_id for brand {brand}")

    fresh = refresh_brand_token(brand)
    if fresh:
        config["token"] = fresh
    elif not config["token"]:
        raise RuntimeError(f"No Shopify access token available for brand {brand}")

    # Buy buttons — same for all 3 languages. Products may span brands
    # (cross-brand recommendations), so search the Shopify pool when the host
    # is Shopify-enabled. Mamaearth host stays Mamaearth-only.
    buy_buttons_html = ""
    products = json.loads(blog.get("products_json", "[]") or "[]")
    if products:
        from pipeline.step7_publish.publish_to_shopify import CROSS_BRAND_POOL, MAMAEARTH_NOT_ON_SHOPIFY
        cross_flag = conn.execute(
            "SELECT value FROM pipeline_config WHERE key = 'cross_brand_recommendations_enabled'"
        ).fetchone()
        cross_on = (cross_flag is None) or str(cross_flag[0]).strip().lower() in ("true","1","yes","on")

        if brand in MAMAEARTH_NOT_ON_SHOPIFY or not cross_on:
            product_rows = conn.execute(
                "SELECT brand, name, url, shopify_id FROM products WHERE brand = ?",
                (brand,),
            ).fetchall()
        elif brand in CROSS_BRAND_POOL:
            placeholders = ",".join("?" for _ in CROSS_BRAND_POOL)
            product_rows = conn.execute(
                f"SELECT brand, name, url, shopify_id FROM products WHERE brand IN ({placeholders})",
                CROSS_BRAND_POOL,
            ).fetchall()
        else:
            product_rows = conn.execute(
                "SELECT brand, name, url, shopify_id FROM products WHERE brand = ?",
                (brand,),
            ).fetchall()

        matched = []
        for pname in products:
            best = None
            for pr in product_rows:
                n = pr["name"].lower()
                if pname.lower() in n or n in pname.lower():
                    # Prefer host-brand match when there's a tie; otherwise take first.
                    if best is None or pr["brand"] == brand:
                        best = dict(pr)
                    if pr["brand"] == brand:
                        break
            if best:
                matched.append(best)
        if matched:
            buy_buttons_html = generate_buy_buttons_for_products(brand, matched)

    seo_slug = blog.get("seo_slug", "") or ""
    image_cdn_url = blog.get("image_cdn_url") or ""
    per_lang_url = {}
    per_lang_article_id = {}
    per_lang_error = {}

    for entry in LANGUAGES:
        lang = entry["lang"]
        # EN may not know the CDN URL yet (first publish); later langs reuse it.
        body_lang = _build_body(blog, lang, buy_buttons_html, image_cdn_url)
        if not body_lang:
            per_lang_error[lang] = "no body"
            continue

        slug_for_lang = f"{seo_slug}{entry['slug_suffix']}" if seo_slug else ""
        payload = {
            "title": _lang_title(blog, lang),
            "author": ARTICLE_AUTHOR,
            "body_html": body_lang,
            "published": True,
            # `lang:<code>` tag — the brand theme reads this to filter the
            # /blogs/news listing per the active language tab.
            "tags": f"lang:{lang}",
        }
        if slug_for_lang:
            payload["handle"] = slug_for_lang
        meta_title = _lang_meta_title(blog, lang)
        meta_desc = _lang_meta_desc(blog, lang)
        if meta_desc:
            payload["summary"] = meta_desc
        # Shopify SEO metafields (global.title_tag / global.description_tag)
        # — equivalent of Yoast meta_title/meta_description on WordPress.
        # These appear in Shopify admin under "Search engine listing" and
        # are emitted as <title> / <meta name="description"> on the public page.
        seo_metafields = []
        if meta_title:
            seo_metafields.append({
                "namespace": "global", "key": "title_tag",
                "type": "single_line_text_field", "value": meta_title,
            })
        if meta_desc:
            seo_metafields.append({
                "namespace": "global", "key": "description_tag",
                "type": "multi_line_text_field", "value": meta_desc,
            })
        if seo_metafields:
            payload["metafields"] = seo_metafields

        if lang == "en" and not image_cdn_url:
            if blog.get("image_base64") and blog.get("image_filename"):
                payload["image"] = {
                    "attachment": blog["image_base64"],
                    "filename": blog["image_filename"],
                }
        elif image_cdn_url:
            payload["image"] = {"src": image_cdn_url}

        try:
            article = _post_article(config["domain"], config["token"], config["blog_id"], payload)
        except Exception as e:
            per_lang_error[lang] = f"create failed: {e}"
            continue

        if lang == "en" and not image_cdn_url:
            img = article.get("image") or {}
            if isinstance(img, dict):
                image_cdn_url = img.get("src", "") or image_cdn_url
            # Shopify mints the CDN URL async; the POST response often returns
            # an empty src. Poll GET until populated (5 × 2s budget) so the
            # Hinglish/Hindi branches below can inherit a real URL.
            expected_filename = blog.get("image_filename") or ""
            if expected_filename and (expected_filename not in image_cdn_url):
                import time as _time
                aid = str(article.get("id", "")).split("/")[-1]
                numeric_blog_id = str(config["blog_id"]).split("/")[-1]
                get_url = (
                    f"https://{config['domain']}/admin/api/{SHOPIFY_API_VERSION}"
                    f"/blogs/{numeric_blog_id}/articles/{aid}.json"
                )
                for _retry in range(5):
                    _time.sleep(2)
                    try:
                        r = requests.get(
                            get_url,
                            headers={"X-Shopify-Access-Token": config["token"]},
                            timeout=15,
                        )
                        r.raise_for_status()
                        poll_img = (r.json().get("article", {}) or {}).get("image") or {}
                        poll_src = poll_img.get("src", "") if isinstance(poll_img, dict) else ""
                        if expected_filename in poll_src:
                            image_cdn_url = poll_src
                            break
                    except Exception:
                        continue

        # Rebuild body with the now-known CDN URL (EN first-pass had no hero).
        body_with_hero = _build_body(blog, lang, buy_buttons_html, image_cdn_url)
        schema_json = _lang_schema(blog, lang, image_cdn_url)
        final_body = body_with_hero + (
            f'\n<script type="application/ld+json">\n{schema_json}\n</script>' if schema_json else ''
        )
        try:
            _put_article_body(config["domain"], config["token"], config["blog_id"],
                              article.get("id", ""), final_body)
        except Exception as e:
            per_lang_error[lang] = f"patch warning: {e}"

        per_lang_url[lang] = f"https://{config['domain']}/blogs/news/{slug_for_lang}" if slug_for_lang else ""
        per_lang_article_id[lang] = str(article.get("id", ""))

    if not per_lang_url:
        raise RuntimeError(f"No languages published for blog {blog_id}: {per_lang_error}")

    en_url = per_lang_url.get("en", "")
    en_article_id = per_lang_article_id.get("en", "")
    conn.execute(
        """UPDATE blog_posts SET
             published_url = ?, shopify_article_id = ?,
             published_url_en = ?, shopify_article_id_en = ?,
             published_url_hinglish = ?, shopify_article_id_hinglish = ?,
             published_url_hindi = ?, shopify_article_id_hindi = ?,
             image_cdn_url = ?,
             status = 'published', updated_at = CURRENT_TIMESTAMP
           WHERE id = ?""",
        (
            en_url, en_article_id,
            en_url, en_article_id,
            per_lang_url.get("hinglish", ""), per_lang_article_id.get("hinglish", ""),
            per_lang_url.get("hindi", ""),    per_lang_article_id.get("hindi", ""),
            image_cdn_url,
            blog_id,
        ),
    )
    conn.commit()

    return {
        "id": blog_id,
        "brand": brand,
        "title": blog.get("title_cleaned", ""),
        "urls": per_lang_url,
        "article_ids": per_lang_article_id,
        "image_cdn_url": image_cdn_url,
        "errors": per_lang_error,
    }


def main():
    parser = argparse.ArgumentParser(description="Publish approved blog posts to Shopify.")
    parser.add_argument("--db-path", default=DB_PATH)
    parser.add_argument("--limit", type=int, default=3)
    args = parser.parse_args()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    blog_ids = [r[0] for r in conn.execute("""
        SELECT id FROM blog_posts
        WHERE status = 'approved' AND (published_url IS NULL OR published_url = '')
        ORDER BY frequency DESC
        LIMIT ?
    """, (args.limit,)).fetchall()]

    if not blog_ids:
        print("No approved unpublished blogs.")
        return

    print(f"Publishing {len(blog_ids)} blogs (up to 3 language articles each)\n")
    for blog_id in blog_ids:
        try:
            result = publish_one_blog(conn, blog_id)
            for lang, url in result["urls"].items():
                print(f"  [{result['brand']}] {lang} OK {url}")
            print(f"  Published [{result['brand']}] {result['title'][:60]}")
            if result["image_cdn_url"]:
                print(f"  Image: {result['image_cdn_url']}")
        except Exception as e:
            print(f"  FAILED blog {blog_id}: {e}")

    conn.close()
    print("\nDone.")


if __name__ == "__main__":
    main()
