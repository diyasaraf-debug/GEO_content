"""
Canonical source-filter list for the FAQ content pipeline.

Used at three points:
  1. research_sources.py — drop competitor results before fetching/extracting
  2. generate_answers.py — scrub citations during answer generation
  3. relink_citations.py — strip/replace competitor links in published content

Keeping the list in one place avoids drift. Add a competitor here once and
all three pipelines start filtering it.

Categories:
  - Indian D2C beauty/skincare brands (competitors)
  - Global brand storefronts (competitors)
  - Marketplaces / retailers (no editorial value, often hijack rankings)

Excluded from this list (i.e. ALLOWED):
  - Our own brands: aqualogica.in, drsheths.com, thedermaco.com, bblunt.com,
    mamaearth.in
  - Authoritative editorial sources: Cleveland Clinic, DermNet, ijdvl.com,
    PubMed, NIH, FDA, Wikipedia, etc.
  - Dermatologist blogs and news outlets
"""

DENY_HOSTS = {
    # ── Marketplaces / retailers ────────────────────────────────────────
    "purplle.com", "nykaa.com", "amazon.in", "amazon.com", "flipkart.com",
    "meesho.com", "ajio.com", "myntra.com", "smytten.com", "parcos.com",
    "oteria.com", "tira.com", "tirabeauty.com", "1mg.com", "tatacliq.com",
    "firstcry.com", "shopify.com",

    # ── Indian D2C beauty/skincare competitors ──────────────────────────
    "plumgoodness.com", "beminimalist.co", "dotandkey.com", "mcaffeine.com",
    "wowskinscience.com", "wowskinscienceindia.com", "foxtale.in",
    "sironasafely.com", "biotique.com", "lakmeindia.com",
    "beardo.in", "themancompany.com", "ustraa.com",

    # ── Global brand storefronts ────────────────────────────────────────
    "cetaphil.com", "cetaphil.in", "neutrogena.com", "neutrogena.in",
    "nivea.in", "nivea.com", "laroche-posay.com", "laroche-posay.in",
    "cerave.com", "cerave.in", "maybelline.com", "maybelline.in",
    "olay.com", "olay.in", "ponds.com",
    "theordinary.com", "deciem.com", "garnier.in", "garnier.com",
    "loreal.com", "lorealparisusa.com",
    "thefaceshop.in", "thefaceshop.com", "innisfree.com",
}


# ── Editorial / authority allowlist ─────────────────────────────────────
# These domains are explicitly trusted as citation sources. Useful as a
# positive boost when ranking Serper results — sources from these domains
# can be promoted ahead of generic blog SEO content.
AUTHORITY_HOSTS = {
    # Medical / dermatology references
    "clevelandclinic.org", "mayoclinic.org", "webmd.com", "healthline.com",
    "medicalnewstoday.com", "dermnetnz.org", "ijdvl.com", "ncbi.nlm.nih.gov",
    "pubmed.ncbi.nlm.nih.gov", "nih.gov", "fda.gov", "ema.europa.eu",
    "ada.org", "aad.org",  # American Dental / Dermatology Associations
    "who.int",
    # Peer-reviewed / journals
    "sciencedirect.com", "springer.com", "wiley.com", "nature.com",
    "thelancet.com", "bmj.com", "jamanetwork.com",
    # General reference
    "wikipedia.org", "britannica.com",
    # Indian medical / regulatory
    "icmr.gov.in", "cdsco.gov.in",
}


def host_of(url: str) -> str:
    """Return the bare hostname (no www., no port, no path) for a URL."""
    import re
    match = re.match(r"https?://([^/]+)", url)
    if not match:
        return ""
    host = match.group(1).lower()
    if host.startswith("www."):
        host = host[4:]
    if ":" in host:
        host = host.split(":", 1)[0]
    return host


def is_denied(url_or_host: str) -> bool:
    """True if the URL or hostname is on the deny list (or a subdomain of one)."""
    host = url_or_host
    if "://" in url_or_host:
        host = host_of(url_or_host)
    if host.startswith("www."):
        host = host[4:]
    if not host:
        return False
    if host in DENY_HOSTS:
        return True
    # Subdomain check: blog.competitor.com matches competitor.com
    parts = host.split(".")
    for i in range(len(parts) - 1):
        suffix = ".".join(parts[i:])
        if suffix in DENY_HOSTS:
            return True
    return False


def is_authoritative(url_or_host: str) -> bool:
    """True if the URL or hostname is on the authority allowlist."""
    host = url_or_host
    if "://" in url_or_host:
        host = host_of(url_or_host)
    if host.startswith("www."):
        host = host[4:]
    if not host:
        return False
    if host in AUTHORITY_HOSTS:
        return True
    parts = host.split(".")
    for i in range(len(parts) - 1):
        suffix = ".".join(parts[i:])
        if suffix in AUTHORITY_HOSTS:
            return True
    return False


# ── Own-brand allowlist ─────────────────────────────────────────────────
# Used together with `source_type` to decide whether a citation should be
# rendered as a link. The rule (see `should_link`):
#   if source_type == 'brand_page' AND host NOT in OWN_BRANDS → don't link.
# Avoids hand-curating every competitor blog into DENY_HOSTS — the SERP
# universe of skincare brand sites is too large to maintain by hand.

OWN_BRANDS = {
    # Production storefront domains
    "aqualogica.in",
    "drsheths.com",
    "thedermaco.com",
    "bblunt.com",
    "mamaearth.in",
    # Honasa Consumer parent + sister brands
    "honasa.in",
    # myshopify.com subdomains for the same brands. Shopify article URLs
    # carry these in `published_url` (e.g. aqualogicaprod.myshopify.com),
    # and the related-reading footer links to them. Without these on the
    # own-brand allowlist the referral policy mistakes our own internal
    # links for external citations.
    "aqualogicaprod.myshopify.com",
    "aqualogicadev.myshopify.com",  # aqua-staging dev store
    "dr-sheths.myshopify.com",
    "thedermaco.myshopify.com",
    "bblunt-com.myshopify.com",
    "mamaearth.myshopify.com",       # included pre-emptively
}


def is_own_brand(url_or_host: str) -> bool:
    """True if the URL/host is one of our own brand domains (or subdomain)."""
    host = url_or_host
    if "://" in url_or_host:
        host = host_of(url_or_host)
    if host.startswith("www."):
        host = host[4:]
    if not host:
        return False
    if host in OWN_BRANDS:
        return True
    parts = host.split(".")
    for i in range(len(parts) - 1):
        suffix = ".".join(parts[i:])
        if suffix in OWN_BRANDS:
            return True
    return False


def should_link(url: str, source_type: str) -> bool:
    """Whether a citation source should be rendered as a clickable link.

    Returns False when it's a competitor brand page (their content, not ours).
    Returns True otherwise — editorial articles, clinical studies, news, even
    review articles citing competitor products are fine to link, because the
    *publisher* is third-party not the competitor.
    """
    if not url:
        return False
    if (source_type or "").strip() == "brand_page" and not is_own_brand(url):
        return False
    # Hard denylist still wins (marketplaces etc.)
    if is_denied(url):
        return False
    return True
