"""
Publish Mamaearth blogs + FAQs to WordPress via the REST API + Application
Password (Basic Auth). Mamaearth is not on Shopify — all its content goes to
the WP site at https://mamaearth.in/blog/<slug>. Blogs and FAQs share the
same WP posts collection (WP has no native blog/faq URL split on this site).

Env vars (read at call time so restart isn't required after .env edits when
the server re-reads dotenv):
  WP_MAMAEARTH_URL                 — base URL, e.g. https://mamaearth.in/blog
  WP_MAMAEARTH_USER                — admin email
  WP_MAMAEARTH_APP_PASSWORD        — Application Password (Basic Auth)
  WP_MAMAEARTH_DEFAULT_CATEGORY_ID — (optional) category id to tag every post
  WP_MAMAEARTH_AUTHOR_ID           — (optional) WP user id for byline override;
                                     if empty, posts show the authenticated user

Public surface (mirrors publish_shopify / blog/publish_blog shapes so upstream
callers don't care which backend publishes):
  publish_mamaearth_blog(conn, blog_id)    -> dict with per-lang urls + ids
  publish_mamaearth_answer(conn, answer_id) -> dict with url + post id
"""

from __future__ import annotations

import base64
import os
import sqlite3
import functools
from typing import List, Optional

import requests


# Language slug-suffix convention matches Shopify's blog publisher so the
# blog's UI + DB can stay language-agnostic across backends.
_LANGUAGES = [
    {"lang": "en",       "slug_suffix": ""},
    {"lang": "hinglish", "slug_suffix": "-hinglish"},
    {"lang": "hindi",    "slug_suffix": "-hindi"},
]


def _auth_header() -> dict:
    user = os.environ.get("WP_MAMAEARTH_USER", "").strip()
    pw = os.environ.get("WP_MAMAEARTH_APP_PASSWORD", "").strip()
    if not user or not pw:
        raise RuntimeError(
            "WP_MAMAEARTH_USER and WP_MAMAEARTH_APP_PASSWORD must be set in .env"
        )
    token = base64.b64encode(f"{user}:{pw}".encode()).decode()
    return {"Authorization": f"Basic {token}"}


def _wp_base() -> str:
    base = os.environ.get("WP_MAMAEARTH_URL", "").strip().rstrip("/")
    if not base:
        raise RuntimeError("WP_MAMAEARTH_URL must be set in .env")
    return base


def _upload_media(image_b64: str, filename: str) -> dict:
    """Upload a base64 image as a WP media item. Returns {id, source_url}.
    WP requires Content-Disposition with a filename and raw bytes as body.
    """
    if not image_b64 or not filename:
        return {}
    data = base64.b64decode(image_b64)
    headers = _auth_header()
    headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    headers["Content-Type"] = "image/jpeg"
    r = requests.post(
        f"{_wp_base()}/wp-json/wp/v2/media",
        headers=headers, data=data, timeout=90,
    )
    r.raise_for_status()
    j = r.json()
    return {"id": j.get("id"), "source_url": j.get("source_url", "")}


@functools.lru_cache(maxsize=512)
def _resolve_wp_tag_id(name: str) -> Optional[int]:
    """Look up a WP tag by name; create it if missing. Returns the WP tag id
    or None on failure. Cached so a repeating concern/ingredient doesn't
    re-hit the API for every FAQ.

    Strategy:
      1. Slug lookup (`?slug=...`) — exact, fast, succeeds when WP already
         has the tag (search-based lookup misses because WP's search is
         relevance-ranked across thousands of tags and may not return the
         exact match in the top page).
      2. POST to create. WP returns 400 `term_exists` with the existing
         term_id embedded in `data.status.term_id` when the name collides
         with a different-cased existing tag — extract it from there.
    """
    name_clean = (name or "").strip()
    if not name_clean:
        return None
    headers = _auth_header()
    if not headers:
        return None
    # WP slugs are lowercase + hyphenated. "Asymmetrical Pigmentation" -> "asymmetrical-pigmentation"
    slug = "-".join(name_clean.lower().split())
    try:
        r = requests.get(
            f"{_wp_base()}/wp-json/wp/v2/tags",
            headers=headers, params={"slug": slug}, timeout=15,
        )
        if r.status_code == 200:
            arr = r.json()
            if arr:
                return int(arr[0]["id"])
    except Exception:
        pass
    # Not found — create
    try:
        create_headers = dict(headers)
        create_headers["Content-Type"] = "application/json"
        r = requests.post(
            f"{_wp_base()}/wp-json/wp/v2/tags",
            headers=create_headers,
            json={"name": name_clean},
            timeout=15,
        )
        if r.status_code in (200, 201):
            return int(r.json()["id"])
        # term_exists collision — WP gives us the existing id in the error body
        if r.status_code == 400:
            try:
                body = r.json()
                if body.get("code") == "term_exists":
                    existing = body.get("data", {}).get("term_id")
                    if existing:
                        return int(existing)
            except Exception:
                pass
    except Exception:
        pass
    return None


# Meta-category words that are too generic to publish as a tag. The research
# table sometimes labels entity="skin concern" / "hair concern" — those are
# bucketing labels, not tag-worthy. Behavioural sub_entities like
# "inconsistent usage" / "incorrect application" describe user patterns, not
# concerns/ingredients, so we drop those too.
import re as _re_tag
_TAG_SKIP_EXACT = {
    "skin concern", "hair concern", "concern", "category", "topic",
    "general", "inconsistent usage", "usage", "fit", "incorrect application",
    "user error", "behavior", "behaviour", "frequency",
}
_TAG_TRAILING_NOISE = _re_tag.compile(
    r"\s+(in|for|with|under|during|after|before)\s+.+$",
    _re_tag.IGNORECASE,
)
_TAG_TRAILING_WORDS = _re_tag.compile(
    r"\s+(usage|fit|behavior|behaviour|frequency)$",
    _re_tag.IGNORECASE,
)


def _sanitize_tag_name(name: str) -> str:
    """Turn a research entity/sub_entity into a publishable WP tag name.
    Returns '' if the input is too generic / verbose to be a useful tag.
    Examples:
      "sunscreen"                       -> "Sunscreen"
      "skin concern"                    -> ""               (meta-category)
      "asymmetrical pigmentation"       -> "Asymmetrical Pigmentation"
      "sensory fit in hot weather"      -> ""               (over-stripped to
                                                              a single fragment)
      "inconsistent usage"              -> ""               (behaviour pattern)
    """
    if not name:
        return ""
    s = str(name).strip().lower()
    if s in _TAG_SKIP_EXACT:
        return ""
    original_word_count = len(s.split())
    # Drop trailing context phrases ("X in hot weather", "X for oily skin")
    s = _TAG_TRAILING_NOISE.sub("", s).strip()
    # Drop trailing noise words ("X usage", "X fit")
    s = _TAG_TRAILING_WORDS.sub("", s).strip()
    if not s or s in _TAG_SKIP_EXACT:
        return ""
    cleaned_word_count = len(s.split())
    # Reject over-stripped fragments. If we started with 3+ words and now have
    # only 1 word left, the residue is a noise fragment ("sensory" from
    # "sensory fit in hot weather") — not a real concept tag.
    if original_word_count >= 3 and cleaned_word_count < 2:
        return ""
    return " ".join(w.capitalize() for w in s.split())


def _resolve_tag_ids_for_answer(conn, answer_id: int) -> List[int]:
    """Pull research.entity + research.sub_entity for an answer, sanitize
    each into a publishable tag name (concern/ingredient/category), and
    resolve to WP tag ids. Returns [] if no usable names — caller falls
    back to WP_MAMAEARTH_DEFAULT_TAG_IDS."""
    row = conn.execute(
        """SELECT r.entity, r.sub_entity
           FROM answers a
           JOIN research r ON r.id = a.research_id
           WHERE a.id = ?""",
        (answer_id,),
    ).fetchone()
    if not row:
        return []
    raw_names = [row[0], row[1]]
    clean_names = [_sanitize_tag_name(n) for n in raw_names]
    clean_names = [n for n in clean_names if n]
    return [tid for tid in (_resolve_wp_tag_id(n) for n in clean_names) if tid]


def _find_post_by_slug(slug: str) -> Optional[dict]:
    """Return existing WP post with this exact slug, if any. Returns None otherwise.
    Checks all statuses (publish, draft, private, pending) so we don't collide
    with an unpublished draft either."""
    if not slug:
        return None
    try:
        r = requests.get(
            f"{_wp_base()}/wp-json/wp/v2/posts",
            headers=_auth_header(),
            params={"slug": slug, "status": "publish,draft,private,pending"},
            timeout=30,
        )
        r.raise_for_status()
        arr = r.json()
        if isinstance(arr, list) and arr:
            return arr[0]
    except Exception:
        # Don't let a search failure block a publish; fall through to create.
        return None
    return None


def _create_post(
    title: str,
    content: str,
    slug: str = "",
    featured_media: Optional[int] = None,
    excerpt: str = "",
    status: str = "publish",
    yoast_focus_keyword: str = "",
    yoast_meta_title: str = "",
    yoast_meta_description: str = "",
    tag_ids: Optional[List[int]] = None,
) -> dict:
    """Create (or update-in-place) a WP post. Idempotent: if a post with this
    slug already exists, we PATCH it rather than POSTing a new one. Prevents
    duplicate pushes if the caller is retried / re-run.

    Yoast SEO fields (focus keyphrase, SEO title, meta description) are
    pushed via WordPress REST `meta` payload using Yoast's underscore-
    prefixed meta keys. Requires the keys to be registered with
    `show_in_rest=true` on the WP side — typically via Yoast's own REST
    integration or a small mu-plugin. If Yoast is configured but the keys
    aren't REST-exposed, WP silently drops them; the rest of the publish
    still succeeds."""
    headers = _auth_header()
    headers["Content-Type"] = "application/json"
    payload: dict = {"title": title, "content": content, "status": status}
    if slug:
        payload["slug"] = slug
    if featured_media:
        payload["featured_media"] = int(featured_media)
    if excerpt:
        payload["excerpt"] = excerpt
    yoast_meta = {}
    if yoast_focus_keyword:
        yoast_meta["_yoast_wpseo_focuskw"] = yoast_focus_keyword
    if yoast_meta_title:
        yoast_meta["_yoast_wpseo_title"] = yoast_meta_title
    if yoast_meta_description:
        yoast_meta["_yoast_wpseo_metadesc"] = yoast_meta_description
    if yoast_meta:
        payload["meta"] = yoast_meta
    author_id = os.environ.get("WP_MAMAEARTH_AUTHOR_ID", "").strip()
    if author_id:
        try:
            payload["author"] = int(author_id)
        except ValueError:
            pass
    category_id = os.environ.get("WP_MAMAEARTH_DEFAULT_CATEGORY_ID", "").strip()
    if category_id:
        try:
            payload["categories"] = [int(category_id)]
        except ValueError:
            pass
    # Tags: per-FAQ resolved from research entity/sub_entity (concern or
    # ingredient). Falls back to WP_MAMAEARTH_DEFAULT_TAG_IDS env var if
    # the caller didn't supply tag_ids.
    if tag_ids:
        payload["tags"] = list(tag_ids)
    else:
        tag_ids_raw = os.environ.get("WP_MAMAEARTH_DEFAULT_TAG_IDS", "").strip()
        if tag_ids_raw:
            try:
                payload["tags"] = [int(x.strip()) for x in tag_ids_raw.split(",") if x.strip()]
            except ValueError:
                pass

    # Idempotency: if a post already exists at this exact slug, update in place.
    existing = _find_post_by_slug(slug) if slug else None
    if existing and existing.get("id"):
        r = requests.post(
            f"{_wp_base()}/wp-json/wp/v2/posts/{existing['id']}",
            headers=headers, json=payload, timeout=60,
        )
        r.raise_for_status()
        j = r.json()
        return {"id": j["id"], "slug": j.get("slug", ""), "link": j.get("link", "")}

    r = requests.post(
        f"{_wp_base()}/wp-json/wp/v2/posts",
        headers=headers, json=payload, timeout=60,
    )
    r.raise_for_status()
    j = r.json()
    return {"id": j["id"], "slug": j.get("slug", ""), "link": j.get("link", "")}


def _pick(blog: dict, en_col: str, suffix_col: Optional[str] = None, lang: str = "en") -> str:
    """Pull a language-specific field with sensible fallback to English."""
    if lang == "en" or not suffix_col:
        return (blog.get(en_col) or "") or ""
    return blog.get(suffix_col) or blog.get(en_col) or ""


_HEADING_BY_LANG = {
    "en": "Recommended products",
    "hinglish": "Recommended products",
    "hindi": "अनुशंसित उत्पाद",
}
_CTA_BY_LANG = {
    "en": "Shop now",
    "hinglish": "Shop now",
    "hindi": "अभी खरीदें",
}


def _lookup_recommended_products(conn: sqlite3.Connection, brand: str, product_names: list) -> list:
    """Match product names from blog/answer products_json against the products
    table. For Mamaearth we want Mamaearth-only products (WP storefront is
    Mamaearth's own — no cross-brand mixing on WP). Returns list of dicts with
    {name, display_name, url}."""
    if not product_names:
        return []
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        # products_linkable = curated subset (no promo banners, freebies,
        # orphan-handle drafts). Falls back to products if the view is
        # absent (fresh DB / pre-curation). See scripts/ops/curate_products_linkable.py
        "SELECT brand, name, display_name, url, image_url FROM products_linkable WHERE brand=?",
        (brand,),
    ).fetchall()
    rows = [dict(r) for r in rows]

    matched = []
    seen_urls: set = set()
    for pn in product_names:
        pn_low = (pn or "").lower()
        best = None
        for r in rows:
            n = (r.get("name") or "").lower()
            if pn_low in n or n in pn_low:
                best = r
                break
        if best and best.get("url") and best["url"] not in seen_urls:
            seen_urls.add(best["url"])
            matched.append(best)
    return matched


def _build_wp_recommended_products_html(products: list, lang: str = "en") -> str:
    """WP-safe product-card block: image + title + Shop Now link, laid out
    as a semantic <table> instead of flex-divs.

    WP's content sanitizer strips the `display` CSS property from inline
    styles on <div> (a known kses behaviour — `display:none` is treated as
    a clickjacking risk). Without `display:flex` the cards stacked
    vertically and the title overlapped the button. <table>/<tr>/<td>
    layout doesn't depend on `display:*` so it survives WP sanitization
    cleanly.

    Image is the products.image_url scraped from the brand site. If a row
    is missing image_url the card just omits the <img> — no broken-image
    placeholder, no layout shift.
    """
    if not products:
        return ""
    heading = _HEADING_BY_LANG.get(lang, _HEADING_BY_LANG["en"])
    cta = _CTA_BY_LANG.get(lang, _CTA_BY_LANG["en"])
    items = products[:6]
    if not items:
        return ""

    cells = []
    cell_width_pct = round(100.0 / min(len(items), 3), 4)  # up to 3 per row
    for p in items:
        dn = p.get("display_name") or p.get("name") or "Product"
        url = p.get("url") or ""
        img = p.get("image_url") or ""
        img_html = (
            f'<img src="{img}" alt="{dn}" '
            f'style="width:100%;max-width:200px;height:auto;'
            f'border-radius:8px;margin-bottom:12px;display:block;'
            f'margin-left:auto;margin-right:auto;" />'
            if img else ""
        )
        cells.append(
            f'<td width="{cell_width_pct}%" valign="top" '
            f'style="background:#fff;border:1px solid #eee;border-radius:12px;'
            f'padding:16px;text-align:center;vertical-align:top;">'
            f'{img_html}'
            f'<div style="font-weight:600;line-height:1.4;color:#333;'
            f'margin-bottom:12px;min-height:44px;">{dn}</div>'
            f'<a href="{url}" target="_blank" rel="noopener" '
            f'style="background:#2e7d32;color:#fff;padding:10px 18px;'
            f'border-radius:8px;text-decoration:none;font-weight:600;">{cta}</a>'
            f'</td>'
        )
    rows_html = "<tr>" + "".join(cells) + "</tr>"

    return (
        f'<div class="recommended-products" '
        f'style="margin:32px 0;padding:24px;background:#f8f5ef;border-radius:12px;">'
        f'<h3 style="margin:0 0 16px 0;font-size:20px;font-weight:700;color:#222;">{heading}</h3>'
        f'<table width="100%" border="0" cellpadding="0" cellspacing="16" '
        f'style="border-collapse:separate;">{rows_html}</table>'
        f'</div>'
    )


def publish_mamaearth_blog(conn: sqlite3.Connection, blog_id: int) -> dict:
    """Publish one approved Mamaearth blog post's 3 language versions to WP.

    Returns a dict shaped like blog/publish_blog.publish_one_blog so UI + bulk
    callers don't need a branch.
    """
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM blog_posts WHERE id = ?", (blog_id,)).fetchone()
    if not row:
        raise ValueError(f"Blog post {blog_id} not found")
    blog = dict(row)
    brand = blog.get("brand", "")

    # Upload featured image once, reuse media id across all 3 language posts.
    media: dict = {}
    if blog.get("image_base64") and blog.get("image_filename"):
        try:
            media = _upload_media(blog["image_base64"], blog["image_filename"])
            print(f"  [WP] blog {blog_id}: media uploaded id={media.get('id')}")
        except Exception as e:
            print(f"  [WP] blog {blog_id}: image upload failed — {e}")

    seo_slug = (blog.get("seo_slug") or "").strip()
    per_lang_url: dict = {}
    per_lang_post_id: dict = {}
    per_lang_error: dict = {}

    # Resolve recommended products once — same matched set for all 3 languages,
    # only the heading + CTA label change per language.
    import json as _json
    product_names = []
    try:
        product_names = _json.loads(blog.get("products_json") or "[]")
    except Exception:
        product_names = []
    matched_products = _lookup_recommended_products(conn, brand, product_names)

    for entry in _LANGUAGES:
        lang = entry["lang"]
        body = _pick(blog, "blog_html_en", f"blog_html_{lang}" if lang != "en" else None, lang)
        if not body:
            per_lang_error[lang] = "no body"
            continue

        # Append recommended-products block if this body doesn't already have
        # one (avoids duplicates on re-publish — the idempotent PATCH path).
        if matched_products and 'class="recommended-products"' not in body:
            body = body + "\n\n" + _build_wp_recommended_products_html(matched_products, lang)

        title = (
            _pick(blog, "meta_title", f"meta_title_{lang}" if lang != "en" else None, lang)
            or blog.get("title_cleaned", "")
        )
        excerpt = _pick(
            blog, "meta_description",
            f"meta_description_{lang}" if lang != "en" else None, lang,
        )
        slug = f"{seo_slug}{entry['slug_suffix']}" if seo_slug else ""

        # Yoast SEO fields — populated for the EN canonical (Yoast on
        # mamaearth.in scores the EN slug; translations land at suffixed
        # slugs and are scored on their own meta when language packs are
        # used). Same keys for blog + FAQ flows.
        yoast_kw = blog.get("focus_keyword") or ""
        yoast_title = title  # already SEO-optimised
        yoast_desc = excerpt

        try:
            res = _create_post(
                title=title, content=body, slug=slug,
                featured_media=media.get("id"),
                excerpt=excerpt, status="publish",
                yoast_focus_keyword=yoast_kw,
                yoast_meta_title=yoast_title,
                yoast_meta_description=yoast_desc,
            )
            post_id = str(res["id"])
            url = res.get("link") or (f"{_wp_base()}/{res['slug']}" if res.get("slug") else "")
            per_lang_post_id[lang] = post_id
            per_lang_url[lang] = url
            print(f"  [WP] blog {blog_id} {lang} -> {url}")
        except Exception as e:
            per_lang_error[lang] = str(e)
            print(f"  [WP] blog {blog_id} {lang} FAIL: {e}")

    # Write back to DB using the same columns Shopify publishes use, so the UI
    # + daily-cap queries don't need a Mamaearth branch.
    conn.execute(
        """UPDATE blog_posts SET
             status = CASE WHEN ? IS NOT NULL THEN 'published' ELSE status END,
             published_url          = COALESCE(?, published_url),
             published_url_en       = COALESCE(?, published_url_en),
             published_url_hinglish = COALESCE(?, published_url_hinglish),
             published_url_hindi    = COALESCE(?, published_url_hindi),
             shopify_article_id          = COALESCE(?, shopify_article_id),
             shopify_article_id_en       = COALESCE(?, shopify_article_id_en),
             shopify_article_id_hinglish = COALESCE(?, shopify_article_id_hinglish),
             shopify_article_id_hindi    = COALESCE(?, shopify_article_id_hindi),
             image_cdn_url = COALESCE(?, image_cdn_url),
             updated_at = CURRENT_TIMESTAMP
           WHERE id = ?""",
        (
            per_lang_url.get("en"),
            per_lang_url.get("en"),
            per_lang_url.get("en"),
            per_lang_url.get("hinglish"),
            per_lang_url.get("hindi"),
            per_lang_post_id.get("en"),
            per_lang_post_id.get("en"),
            per_lang_post_id.get("hinglish"),
            per_lang_post_id.get("hindi"),
            media.get("source_url") or None,
            blog_id,
        ),
    )
    conn.commit()

    return {
        "id": blog_id,
        "brand": brand,
        "title": blog.get("title_cleaned", ""),
        "urls": per_lang_url,
        "post_ids": per_lang_post_id,
        "errors": per_lang_error,
    }


def publish_mamaearth_answer(conn: sqlite3.Connection, answer_id: int) -> dict:
    """Publish one approved Mamaearth FAQ answer to WP.

    Returns a dict shaped like publish_shopify.publish_one_answer so callers
    (API endpoint + bulk loop + autopublish-on-approve) stay brand-agnostic.
    """
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM answers WHERE id = ?", (answer_id,)).fetchone()
    if not row:
        raise ValueError(f"Answer {answer_id} not found")
    answer = dict(row)
    brand = answer.get("brand", "")
    title = answer.get("title", "")
    body = answer.get("answer_html") or ""
    if not body:
        raise RuntimeError(f"Answer {answer_id} has no body")

    # Handle must be unique; match Shopify's convention of -<lang> suffix for
    # Hinglish/Hindi so EN canonical and translations don't collide.
    seo_slug = (answer.get("seo_slug") or "").strip()
    lang = (answer.get("language") or "en").lower()
    slug = seo_slug if lang == "en" or not seo_slug else f"{seo_slug}-{lang}"

    # Append recommended-products block if the answer's products_json has
    # matched product names and the body doesn't already carry the block.
    import json as _json
    product_names = []
    try:
        product_names = _json.loads(answer.get("products_recommended_json") or answer.get("products_json") or "[]")
    except Exception:
        product_names = []
    matched_products = _lookup_recommended_products(conn, brand, product_names)
    if matched_products and 'class="recommended-products"' not in body:
        body = body + "\n\n" + _build_wp_recommended_products_html(matched_products, lang)

    # Yoast SEO fields. The schema (added 2026-04-29) lets the generator
    # produce focus_keyword + meta_title + meta_description per answer;
    # we fall back to title/excerpt-equivalents for older rows pending
    # backfill via scripts/backfills/backfill_answer_yoast.py.
    yoast_kw = answer.get("focus_keyword") or ""
    yoast_title = answer.get("meta_title") or title
    yoast_desc = answer.get("meta_description") or ""

    # Per-FAQ tags from research entity/sub_entity (concern or ingredient).
    # E.g. entity="Sunscreen", sub_entity="Oily skin" -> two WP tags.
    tag_ids = _resolve_tag_ids_for_answer(conn, answer_id)

    # Featured image: generate via Imagen if missing, upload to WP, attach
    # to the post. Reuses the same generator as blog featured images.
    media_id = None
    image_b64 = answer.get("image_base64") or ""
    image_filename = answer.get("image_filename") or ""
    if not image_b64:
        try:
            from blog.step1_generate_blog.generate_blog import generate_blog_image
            img_bytes, gen_filename = generate_blog_image(title, brand)
            if img_bytes and gen_filename:
                import base64 as _b64
                image_b64 = _b64.b64encode(img_bytes).decode("ascii")
                image_filename = gen_filename
                conn.execute(
                    "UPDATE answers SET image_base64=?, image_filename=? WHERE id=?",
                    (image_b64, image_filename, answer_id),
                )
                conn.commit()
        except Exception as e:
            print(f"  [WP FAQ] image generation failed for #{answer_id}: {e}")
    if image_b64 and image_filename:
        try:
            media = _upload_media(image_b64, image_filename)
            media_id = media.get("id") if media else None
            if media:
                conn.execute(
                    "UPDATE answers SET image_cdn_url=? WHERE id=?",
                    (media.get("source_url") or None, answer_id),
                )
                conn.commit()
        except Exception as e:
            print(f"  [WP FAQ] media upload failed for #{answer_id}: {e}")

    res = _create_post(
        title=title, content=body, slug=slug, status="publish",
        yoast_focus_keyword=yoast_kw,
        yoast_meta_title=yoast_title,
        yoast_meta_description=yoast_desc,
        tag_ids=tag_ids,
        featured_media=media_id,
    )
    post_id = str(res["id"])
    url = res.get("link") or (f"{_wp_base()}/{res['slug']}" if res.get("slug") else "")

    conn.execute(
        """UPDATE answers SET
             published_url = ?, shopify_article_id = ?,
             review_status = 'published', updated_at = CURRENT_TIMESTAMP
           WHERE id = ?""",
        (url, post_id, answer_id),
    )
    conn.commit()

    return {
        "id": answer_id,
        "brand": brand,
        "title": title,
        "url": url,
        "handle": res.get("slug", ""),
        "shopify_article_id": post_id,
    }
