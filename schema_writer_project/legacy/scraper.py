"""Phase 2: Scrape individual product pages for structured data."""

import re
import json
import time
import requests
from urllib.parse import urljoin
from bs4 import BeautifulSoup
from config import BRANDS, FEATURE_KEYWORDS, KNOWN_ACTIVES

# Playwright for JS-rendered content (lazy import)
_playwright_available = None


HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-IN,en;q=0.9",
}


def fetch_page(url, retries=3):
    for attempt in range(retries):
        try:
            resp = requests.get(url, headers=HEADERS, timeout=30)
            resp.raise_for_status()
            return resp.text
        except requests.RequestException as e:
            if attempt < retries - 1:
                time.sleep(2 * (attempt + 1))
            else:
                print(f"  Failed to fetch {url}: {e}")
                return None


def fetch_rendered_html(url, timeout=30000):
    """Fetch fully JS-rendered HTML using Playwright headless browser.

    Scrolls the page to trigger lazy-loaded sections, then clicks
    ingredient/INCI accordion elements to expand them.
    """
    global _playwright_available
    if _playwright_available is False:
        return None
    try:
        from playwright.sync_api import sync_playwright
        _playwright_available = True
    except ImportError:
        _playwright_available = False
        print("    Playwright not available, skipping JS rendering")
        return None

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(
                user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
            )
            page.goto(url, wait_until="domcontentloaded", timeout=timeout)
            page.wait_for_timeout(3000)

            # Scroll progressively to trigger lazy-loaded Shopify sections
            for i in range(12):
                page.evaluate(f"window.scrollTo(0, {(i + 1) * 800})")
                page.wait_for_timeout(400)
            page.wait_for_timeout(2000)

            # Click any ingredient accordion/details to expand content
            selectors = [
                '.ingredients-list summary',
                '[class*="ingredients-list"] summary',
                'details[class*="ingredient"] summary',
                '[class*="inci"] summary',
                'summary:has-text("Ingredient")',
            ]
            for sel in selectors:
                try:
                    el = page.query_selector(sel)
                    if el:
                        el.scroll_into_view_if_needed()
                        el.click()
                        page.wait_for_timeout(1500)
                        break
                except Exception:
                    continue

            html = page.content()
            browser.close()
            return html
    except Exception as e:
        print(f"    Playwright rendering failed: {e}")
        return None


def fetch_shopify_json(url):
    """Fetch Shopify product JSON endpoint (.json)."""
    json_url = url.rstrip("/") + ".json"
    try:
        resp = requests.get(json_url, headers=HEADERS, timeout=15)
        if resp.status_code == 200:
            return resp.json().get("product", {})
    except Exception:
        pass
    return {}


def scrape_product(url, brand_slug):
    """Scrape a single product page. Returns structured data dict."""
    html = fetch_page(url)
    if not html:
        return None

    soup = BeautifulSoup(html, "lxml")
    brand = BRANDS[brand_slug]

    # Also fetch Shopify JSON for richer data (if Shopify platform)
    shopify_json = {}
    if brand["platform"] == "shopify":
        shopify_json = fetch_shopify_json(url)

    data = {
        "url": url,
        "brand_slug": brand_slug,
        "brand_name": brand["name"],
        "domain": brand["domain"],
    }

    # --- Title ---
    h1 = soup.find("h1")
    data["title"] = h1.get_text(strip=True) if h1 else ""

    # --- Meta description ---
    meta = soup.find("meta", attrs={"name": "description"})
    data["meta_description"] = meta["content"].strip() if meta and meta.get("content") else ""

    # --- OG image ---
    og_img = soup.find("meta", property="og:image")
    data["og_image"] = og_img["content"] if og_img and og_img.get("content") else ""

    # --- JSON-LD ---
    jsonld_list = []
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            parsed = json.loads(script.string)
            if isinstance(parsed, list):
                jsonld_list.extend(parsed)
            else:
                jsonld_list.append(parsed)
        except (json.JSONDecodeError, TypeError):
            pass
    data["jsonld"] = jsonld_list

    # Extract product JSON-LD
    product_ld = _find_jsonld_type(jsonld_list, ("Product", "ProductGroup"))
    data["product_jsonld"] = product_ld

    # --- Variants from JSON-LD + Shopify JSON ---
    data["variants"] = _extract_variants(product_ld, soup, url, brand_slug, shopify_json)

    # --- Images from JSON-LD + Shopify JSON + page ---
    data["images"] = _extract_images(product_ld, soup, url, shopify_json)

    # --- Ingredients ---
    data["ingredients_raw"] = _extract_ingredients(soup, html, shopify_json)

    # Fallback: if no ingredients found, try JS-rendered page
    if not data["ingredients_raw"]:
        print("    No ingredients in static HTML, trying JS rendering...")
        rendered_html = fetch_rendered_html(url)
        if rendered_html:
            rendered_soup = BeautifulSoup(rendered_html, "lxml")
            data["ingredients_raw"] = _extract_ingredients(rendered_soup, rendered_html, None)

    # --- Clinical data ---
    data["clinical"] = _extract_clinical(soup, html, shopify_json)

    # --- Review count ---
    data["review_count"] = _extract_review_count(product_ld, soup, html, shopify_json)

    # --- Features ---
    data["features"] = _extract_features(soup, html)

    # --- Manufacturer / regulatory ---
    data["manufacturer_info"] = _extract_manufacturer(soup, html)

    # --- Highlighted actives ---
    data["highlighted_actives"] = _extract_actives(soup, html, data["ingredients_raw"])

    # --- Breadcrumb JSON-LD ---
    breadcrumb_ld = _find_jsonld_type(jsonld_list, ("BreadcrumbList",))
    data["breadcrumb_jsonld"] = breadcrumb_ld

    return data


def _find_jsonld_type(jsonld_list, type_names):
    """Find first JSON-LD node matching any of type_names."""
    for item in jsonld_list:
        if isinstance(item, dict):
            t = item.get("@type", "")
            if isinstance(t, list):
                if any(tn in t for tn in type_names):
                    return item
            elif t in type_names:
                return item
            # Check @graph
            if "@graph" in item:
                for node in item["@graph"]:
                    if isinstance(node, dict):
                        nt = node.get("@type", "")
                        if isinstance(nt, list):
                            if any(tn in nt for tn in type_names):
                                return node
                        elif nt in type_names:
                            return node
    return None


def _extract_variants(product_ld, soup, url, brand_slug, shopify_json=None):
    """Extract variant data (name, SKU, price, size, availability)."""
    variants = []

    # From Shopify JSON (most reliable for Shopify stores)
    if shopify_json and "variants" in shopify_json:
        for sv in shopify_json["variants"]:
            price_raw = sv.get("price", "")
            # Shopify prices are in "649.00" format
            price = str(price_raw).split(".")[0] if price_raw else ""
            v = {
                "name": sv.get("title", ""),
                "sku": sv.get("sku", ""),
                "gtin": sv.get("barcode", ""),
                "price": price,
                "currency": "INR",
                "availability": "InStock" if sv.get("available") else "OutOfStock",
                "url": url,
            }
            variants.append(v)

    # From JSON-LD offers (fallback or supplement)
    if product_ld and not variants:
        offers = product_ld.get("offers", [])
        if isinstance(offers, dict):
            offers = [offers]
        for offer in offers:
            if isinstance(offer, dict):
                v = {
                    "name": offer.get("name", ""),
                    "sku": offer.get("sku", ""),
                    "gtin": offer.get("gtin13", offer.get("gtin", offer.get("gtin12", ""))),
                    "price": offer.get("price", ""),
                    "currency": offer.get("priceCurrency", "INR"),
                    "availability": offer.get("availability", ""),
                    "url": offer.get("url", url),
                }
                variants.append(v)

        # hasVariant
        for hv in product_ld.get("hasVariant", []):
            if isinstance(hv, dict):
                hv_offers = hv.get("offers", {})
                if isinstance(hv_offers, dict):
                    hv_offers = [hv_offers]
                for offer in hv_offers:
                    v = {
                        "name": hv.get("name", offer.get("name", "")),
                        "sku": hv.get("sku", offer.get("sku", "")),
                        "gtin": hv.get("gtin13", hv.get("gtin", "")),
                        "price": offer.get("price", ""),
                        "currency": offer.get("priceCurrency", "INR"),
                        "availability": offer.get("availability", ""),
                        "url": offer.get("url", url),
                    }
                    variants.append(v)

    # From Shopify product JSON in <script> tags
    for script in soup.find_all("script"):
        text = script.string or ""
        if "var product" in text or '"variants"' in text:
            # Try to extract the product JSON
            for match in re.finditer(r'(\{[^{}]*"variants"\s*:\s*\[.*?\].*?\})', text, re.DOTALL):
                try:
                    pj = json.loads(match.group(1))
                    for sv in pj.get("variants", []):
                        v = {
                            "name": sv.get("title", sv.get("name", "")),
                            "sku": sv.get("sku", ""),
                            "gtin": sv.get("barcode", ""),
                            "price": str(sv.get("price", "")).replace("00", "", 1) if isinstance(sv.get("price"), int) else str(sv.get("price", "")),
                            "currency": "INR",
                            "availability": "InStock" if sv.get("available") else "OutOfStock",
                            "url": url,
                        }
                        if v["name"] and v not in variants:
                            variants.append(v)
                except (json.JSONDecodeError, TypeError):
                    pass

    # Deduplicate by SKU
    seen = set()
    unique = []
    for v in variants:
        key = v.get("sku") or v.get("gtin") or v.get("name")
        if key and key not in seen:
            seen.add(key)
            unique.append(v)
    return unique


def _extract_images(product_ld, soup, url, shopify_json=None):
    """Extract product images."""
    images = []
    seen_urls = set()

    # From Shopify JSON (best source)
    if shopify_json and "images" in shopify_json:
        for img in shopify_json["images"]:
            src = img.get("src", "")
            if src and src not in seen_urls:
                images.append({
                    "url": src,
                    "name": img.get("alt", ""),
                    "caption": "",
                })
                seen_urls.add(src)

    # From JSON-LD
    if product_ld:
        img_data = product_ld.get("image", [])
        if isinstance(img_data, str):
            img_data = [img_data]
        elif isinstance(img_data, dict):
            img_data = [img_data]
        for img in img_data:
            if isinstance(img, str):
                if img not in seen_urls:
                    images.append({"url": img})
                    seen_urls.add(img)
            elif isinstance(img, dict):
                img_url = img.get("url", img.get("contentUrl", ""))
                if img_url and img_url not in seen_urls:
                    images.append({
                        "url": img_url,
                        "name": img.get("name", ""),
                        "caption": img.get("caption", ""),
                    })
                    seen_urls.add(img_url)

    # OG image
    og = soup.find("meta", property="og:image")
    if og and og.get("content") and og["content"] not in seen_urls:
        images.append({"url": og["content"]})
        seen_urls.add(og["content"])

    return images


def _extract_ingredients(soup, html, shopify_json=None):
    """Extract ingredients list from page."""
    ingredients = ""

    # Source 1: Shopify JSON body_html (search for ingredient-like content)
    if shopify_json and not ingredients:
        body_html = shopify_json.get("body_html", "")
        if body_html:
            ingredients = _find_ingredients_in_html(body_html)

    # Source 2: Main page HTML
    if not ingredients:
        ingredients = _find_ingredients_in_html(html)

    # Source 3: Look for <details> / accordion elements with ingredient-related class/id
    if not ingredients:
        for details in soup.find_all(["details", "div", "section"]):
            classes = " ".join(details.get("class", []))
            el_id = details.get("id", "")
            combined_attr = (classes + " " + el_id).lower()
            if "ingredient" in combined_attr or "inci" in combined_attr or "composition" in combined_attr:
                # Get the content text inside this element
                content = details.get_text(separator=" ", strip=True)
                # Try to isolate the actual ingredient list (skip the heading/label)
                # Look for the comma-separated chemical list portion
                for sub in details.find_all(["p", "div", "span"]):
                    sub_text = sub.get_text(strip=True)
                    if _looks_like_ingredient_list(sub_text):
                        ingredients = sub_text
                        break
                if not ingredients and _looks_like_ingredient_list(content):
                    ingredients = content
                if ingredients:
                    break

    # Source 4: Look in all elements for ingredient-like text blocks
    if not ingredients:
        for tag in soup.find_all(["div", "p", "span", "td", "li", "section"]):
            text = tag.get_text(strip=True)
            if _looks_like_ingredient_list(text):
                ingredients = text
                break

    # Source 5: Shopify metafield or data attribute
    if not ingredients:
        for el in soup.find_all(attrs={"data-ingredients": True}):
            ingredients = el["data-ingredients"]
            break

    return ingredients.strip()


def _find_ingredients_in_html(html_text):
    """Search HTML text for ingredient list patterns."""
    # Pattern 1: Heading followed by ingredient list
    patterns = [
        # "Ingredients:" or "INCI List:" followed by comma-separated names
        r'(?:ingredients?|inci|full\s+ingredient)\s*(?:list)?\s*[:\s]*(?:</?\w[^>]*>\s*)*((?:aqua|water|dimethicone|zinc|titanium|homosalate|octocrylene|niacinamide|glycerin|propylene)[^<]{20,})',
        # Standalone block starting with common first ingredients
        r'(?:Ingredients?|INCI)\s*(?:List)?\s*[:\-]\s*((?:Aqua|Water|Dimethicone|Zinc|Titanium|Glycerin|Propylene)[A-Za-z0-9\s,/\-\(\)\.\%&;]+)',
    ]

    for pattern in patterns:
        match = re.search(pattern, html_text, re.IGNORECASE)
        if match:
            raw = match.group(1)
            raw = re.sub(r'<[^>]+>', ' ', raw)
            raw = re.sub(r'&amp;', '&', raw)
            raw = re.sub(r'&nbsp;', ' ', raw)
            raw = re.sub(r'\s+', ' ', raw).strip()
            # Trim at sentence boundary that starts a new section
            raw = re.split(r'\.\s*[A-Z][a-z]{3,}', raw)[0]
            if len(raw) > 30 and raw.count(",") > 3:
                return raw

    # Pattern 2: Look for comma-separated chemical names in plain text
    # Strip all HTML tags first
    plain = re.sub(r'<[^>]+>', ' ', html_text)
    plain = re.sub(r'\s+', ' ', plain)

    for match in re.finditer(r'((?:Aqua|Water|Glycerin|Dimethicone|Propylene Glycol)[\w\s,/\-\(\)\.\%&;]{50,})', plain):
        candidate = match.group(1)
        if _looks_like_ingredient_list(candidate):
            # Trim to reasonable length
            candidate = re.split(r'\.\s*[A-Z][a-z]{3,}', candidate)[0]
            return candidate.strip()

    return ""


def _looks_like_ingredient_list(text):
    """Check if text looks like a cosmetic ingredients list."""
    if not text or len(text) < 40:
        return False
    if text.count(",") < 4:
        return False
    lower = text.lower()
    # Must contain at least 2 common cosmetic ingredients
    ingredient_markers = ["aqua", "water", "glycerin", "dimethicone", "titanium dioxide",
                          "zinc oxide", "niacinamide", "tocopherol", "phenoxyethanol",
                          "propylene glycol", "cetearyl", "stearic acid", "butyl methoxydibenzoylmethane",
                          "ethylhexyl", "sodium hyaluronate", "caprylic", "isododecane",
                          "triethanolamine", "xanthan gum", "sorbitan", "cyclopentasiloxane",
                          "decyl glucoside", "octocrylene", "homosalate", "panthenol",
                          "butylene glycol", "ceteareth", "polyester"]
    matches = sum(1 for m in ingredient_markers if m in lower)
    if matches < 2:
        return False
    # Should be mostly commas, not mostly periods (sentences)
    if text.count(".") > text.count(",") / 2:
        return False
    return True


def _extract_clinical(soup, html, shopify_json=None):
    """Extract clinical/testing data from page."""
    clinical = {}
    text = soup.get_text(" ", strip=True)

    # Also search Shopify body_html
    if shopify_json:
        body = shopify_json.get("body_html", "")
        if body:
            body_text = re.sub(r'<[^>]+>', ' ', body)
            text = text + " " + body_text

    # CTRI
    ctri_match = re.search(r'CTRI[/\-]?\s*(\d{4}[/\-]\d{2}[/\-]\d+)', text)
    if ctri_match:
        clinical["ctri"] = "CTRI/" + ctri_match.group(1).replace("-", "/")

    # In-Vivo SPF
    invivo_match = re.search(r'[Ii]n[-\s]?[Vv]ivo\s+SPF\s*[:\-]?\s*([\d.]+)', text)
    if invivo_match:
        clinical["invivo_spf"] = invivo_match.group(1)

    # In-Vitro SPF
    invitro_match = re.search(r'[Ii]n[-\s]?[Vv]itro\s+SPF\s*[:\-]?\s*([\d.]+)', text)
    if invitro_match:
        clinical["invitro_spf"] = invitro_match.group(1)

    # Critical Wavelength
    cw_match = re.search(r'[Cc]ritical\s+[Ww]avelength\s*[:\-]?\s*([\d.]+)\s*nm', text)
    if cw_match:
        clinical["critical_wavelength"] = cw_match.group(1) + " nm"

    # PA Rating
    pa_match = re.search(r'PA\s*(\++)', text)
    if pa_match:
        clinical["pa_rating"] = "PA" + pa_match.group(1)

    # Boots Star
    boots_match = re.search(r'Boots\s+Star\s*(?:Rating)?\s*[:\-]?\s*(\*+|[\d.]+)', text, re.IGNORECASE)
    if boots_match:
        clinical["boots_star"] = boots_match.group(1)

    # Broad Spectrum
    if re.search(r'[Bb]road\s+[Ss]pectrum', text):
        clinical["broad_spectrum"] = True

    # SPF from title/text
    spf_match = re.search(r'SPF\s*(\d+)', text)
    if spf_match:
        clinical["spf"] = spf_match.group(1)

    # Study / report links (PDF)
    for a in soup.find_all("a", href=True):
        href = a["href"]
        if ".pdf" in href.lower() and any(kw in href.lower() for kw in ["ctri", "certificate", "report", "test", "spf"]):
            clinical.setdefault("report_urls", []).append(href)

    # Also look for PDF links in image src (sometimes certificates are shown as images)
    for img in soup.find_all("img", src=True):
        src = img["src"]
        if ".pdf" in src.lower():
            clinical.setdefault("report_urls", []).append(src)

    return clinical


def _extract_review_count(product_ld, soup, html, shopify_json=None):
    """Extract review/rating count."""
    # From JSON-LD aggregateRating
    if product_ld:
        ar = product_ld.get("aggregateRating", {})
        if ar and (ar.get("reviewCount") or ar.get("ratingCount")):
            return {
                "rating": ar.get("ratingValue", ""),
                "count": ar.get("reviewCount", ar.get("ratingCount", "")),
                "best": ar.get("bestRating", "5"),
            }

    # From page text — look for rating widgets
    text = soup.get_text(" ", strip=True)

    # Pattern: "4.87 627 Reviews" or "4.5/5 (234 reviews)"
    for pattern in [
        r'([\d.]+)\s*(?:out of|/)\s*5\s*(?:based on|from)?\s*\(?(\d+)\)?\s*reviews?',
        r'([\d.]+)\s+(\d+)\s+[Rr]eviews?',
        r'rating["\s:]*(\d+\.?\d*)[^0-9]*(\d+)\s*reviews?',
    ]:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            return {"rating": match.group(1), "count": match.group(2), "best": "5"}

    # From HTML data attributes (common review widgets)
    for el in soup.find_all(attrs={"data-rating": True}):
        rating = el.get("data-rating", "")
        count = el.get("data-review-count", el.get("data-number-of-reviews", ""))
        if rating:
            return {"rating": rating, "count": count or "0", "best": "5"}

    return None


def _extract_features(soup, html):
    """Extract feature claims from page."""
    features = []
    text_lower = html.lower()

    # Look for list items with feature keywords
    for li in soup.find_all("li"):
        li_text = li.get_text(strip=True)
        li_lower = li_text.lower()
        if any(kw in li_lower for kw in FEATURE_KEYWORDS):
            if len(li_text) < 300:
                features.append(li_text)

    # Also scan headings and strong/b tags
    for tag in soup.find_all(["h2", "h3", "h4", "strong", "b"]):
        tag_text = tag.get_text(strip=True)
        tag_lower = tag_text.lower()
        if any(kw in tag_lower for kw in FEATURE_KEYWORDS):
            if len(tag_text) < 300 and tag_text not in features:
                features.append(tag_text)

    return features[:30]


def _extract_manufacturer(soup, html):
    """Extract manufacturer, license, country of origin info."""
    info = {}
    text = soup.get_text(" ", strip=True)

    patterns = {
        "manufacturer": r'[Mm]anufactur(?:ed?\s+[Bb]y|er)\s*[:\-]?\s*([A-Z][A-Za-z\s&.]+(?:Ltd|Limited|Pvt|Inc|Corp)[A-Za-z\s.]*)',
        "marketer": r'[Mm]arketed\s+[Bb]y\s*[:\-]?\s*([A-Z][A-Za-z\s&.]+(?:Ltd|Limited|Pvt|Inc|Corp)[A-Za-z\s.]*)',
        "country_of_origin": r'[Cc]ountry\s+of\s+[Oo]rigin\s*[:\-]?\s*(India|USA|Korea|Japan|France|[A-Z][a-z]+)',
        "license": r'[Ll]icen[sc]e\s*(?:No\.?)?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{3,30})',
    }

    for key, pattern in patterns.items():
        match = re.search(pattern, text)
        if match:
            info[key] = match.group(1).strip()

    return info


def _extract_actives(soup, html, ingredients_raw):
    """Find highlighted active ingredients. Prioritize ingredients list."""
    found = []

    # Primary source: ingredients list
    ingredients_lower = ingredients_raw.lower() if ingredients_raw else ""

    # Secondary: title + key product sections (not the whole page, which mentions other products)
    title = soup.find("h1")
    title_text = title.get_text(strip=True).lower() if title else ""

    for active, info in KNOWN_ACTIVES.items():
        names_to_check = [active] + info["alt"]
        # Check ingredients list first
        in_ingredients = any(name.lower() in ingredients_lower for name in names_to_check)
        # Check title as secondary
        in_title = any(name.lower() in title_text for name in names_to_check)

        if in_ingredients or in_title:
            matched = next((n for n in names_to_check if n.lower() in (ingredients_lower + " " + title_text)), names_to_check[0])
            found.append({
                "name": active.title(),
                "matched_as": matched,
                "function": info["function"],
                "source": "ingredients" if in_ingredients else "title",
            })

    return found


def scrape_brand_products(brand_slug, product_groups):
    """Scrape all products for a brand.

    Args:
        brand_slug: brand key from config
        product_groups: dict from crawler {canonical_slug: [url1, url2, ...]}

    Returns:
        dict: {canonical_slug: {"primary": scraped_data, "variant_urls": [...]}}
    """
    results = {}
    total = len(product_groups)

    for i, (canonical, urls) in enumerate(sorted(product_groups.items()), 1):
        primary_url = urls[0]
        print(f"  [{i}/{total}] Scraping {canonical}...")

        scraped = scrape_product(primary_url, brand_slug)
        if scraped:
            results[canonical] = {
                "primary": scraped,
                "all_urls": urls,
            }
            # If multiple variant URLs, scrape just variant-level data from others
            if len(urls) > 1:
                variant_data = []
                for vurl in urls[1:]:
                    print(f"    Variant: {vurl}")
                    vdata = scrape_product(vurl, brand_slug)
                    if vdata:
                        variant_data.append(vdata)
                    time.sleep(1)
                results[canonical]["variant_pages"] = variant_data

        time.sleep(1.5)

    return results


if __name__ == "__main__":
    # Test with a single product
    import sys
    url = sys.argv[1] if len(sys.argv) > 1 else "https://thedermaco.com/products/1-hyaluronic-sunscreen-aqua-gel-with-spf-50-pa-80g"
    brand = sys.argv[2] if len(sys.argv) > 2 else "thedermaco"

    data = scrape_product(url, brand)
    if data:
        print(json.dumps({
            "title": data["title"],
            "ingredients_raw": data["ingredients_raw"][:200] + "..." if len(data.get("ingredients_raw", "")) > 200 else data.get("ingredients_raw", ""),
            "clinical": data["clinical"],
            "review_count": data["review_count"],
            "features_count": len(data["features"]),
            "variants_count": len(data["variants"]),
            "images_count": len(data["images"]),
            "highlighted_actives": [a["name"] for a in data["highlighted_actives"]],
            "manufacturer_info": data["manufacturer_info"],
        }, indent=2))
