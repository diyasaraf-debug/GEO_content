"""Generate Shopify Buy Button widget HTML for product embedding.

Uses The Derma Co layout/redirection config as standard for all brands.
Only domain, storefrontAccessToken, and product ID change per brand.
"""

import hashlib
import os
from typing import List, Optional

# Storefront config per brand
STOREFRONT_CONFIG = {
    "Dr. Sheth's": {
        "domain": "dr-sheths.myshopify.com",
        "token": "edaad43e9515538fc352d432f4137fd4",
    },
    "The Derma Co": {
        "domain": "thedermaco.myshopify.com",
        "token": "4071b40272454a466de2500ae3f1814b",
    },
    "Mamaearth": {
        "domain": os.environ.get("SHOPIFY_MAMAEARTH_STOREFRONT_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_MAMAEARTH_STOREFRONT_TOKEN", ""),
    },
    "Aqualogica": {
        "domain": "aqualogicaprod.myshopify.com",
        "token": "2354035e31807788a435209ca8cecc39",
    },
    "BBlunt": {
        "domain": "bblunt-com.myshopify.com",
        "token": "b029e3a77bfb0fd0afed077c7cac2aa4",
    },
}


def generate_mamaearth_widget(product_name: str, product_url: str) -> str:
    """Custom buy widget for Mamaearth (no Shopify Storefront API)."""
    if not product_url:
        return ""
    safe_name = product_name.replace('"', '&quot;')
    return f"""<!-- Mamaearth Product: {safe_name} -->
<div style='margin-bottom:40px;padding:20px;border:1px solid #e8e0d8;border-radius:8px;background:#fdfaf7;display:flex;align-items:center;justify-content:space-between;gap:16px;'>
  <div style='flex:1;'>
    <p style='margin:0 0 4px;font-size:13px;color:#888;font-weight:500;text-transform:uppercase;letter-spacing:.04em;'>Mamaearth</p>
    <p style='margin:0;font-size:15px;font-weight:600;color:#1a1a2e;'>{safe_name}</p>
  </div>
  <a href='{product_url}' target='_blank' rel='noopener noreferrer'
     style='display:inline-block;padding:10px 20px;background:#000;color:#fff;font-size:13px;font-weight:600;text-decoration:none;border-radius:4px;white-space:nowrap;'>
    Shop Now
  </a>
</div>"""


def generate_buy_button(brand: str, product_id: str, product_name: str = "", product_url: str = "") -> str:
    """Generate Shopify Buy Button widget HTML.

    Uses The Derma Co layout config as standard for all brands:
    - buttonDestination: checkout (direct to checkout)
    - buttonWithQuantity: true
    - carousel images
    - black button styling
    - cart popup disabled

    Only domain + token + product_id change per brand.
    """
    if brand == "Mamaearth":
        return generate_mamaearth_widget(product_name, product_url)

    config = STOREFRONT_CONFIG.get(brand, {})
    domain = config.get("domain", "")
    token = config.get("token", "")

    if not domain or not token or not product_id:
        return ""

    cid = f"product-component-{hashlib.md5(f'{brand}-{product_id}'.encode()).hexdigest()[:12]}"
    fn = cid.replace("-", "_")

    return f"""<!-- Buy Button: {product_name} -->
<div id='{cid}' style='margin-bottom: 40px; padding: 20px 0; border-bottom: 1px solid #eee;'></div>
<script type="text/javascript">
/*<![CDATA[*/
(function () {{
  var scriptURL = 'https://sdks.shopifycdn.com/buy-button/latest/buy-button-storefront.min.js';
  if (window.ShopifyBuy) {{
    if (window.ShopifyBuy.UI) {{ ShopifyBuyInit_{fn}(); }}
    else {{ loadScript(); }}
  }} else {{ loadScript(); }}
  function loadScript() {{
    var script = document.createElement('script');
    script.async = true;
    script.src = scriptURL;
    (document.getElementsByTagName('head')[0] || document.getElementsByTagName('body')[0]).appendChild(script);
    script.onload = ShopifyBuyInit_{fn};
  }}
  function ShopifyBuyInit_{fn}() {{
    var client = ShopifyBuy.buildClient({{
      domain: '{domain}',
      storefrontAccessToken: '{token}',
    }});
    ShopifyBuy.UI.onReady(client).then(function (ui) {{
      ui.createComponent('product', {{
        id: '{product_id}',
        node: document.getElementById('{cid}'),
        moneyFormat: '%E2%82%B9%7B%7Bamount%7D%7D',
        options: {{
  "product": {{
    "styles": {{
      "product": {{
        "@media (min-width: 601px)": {{
          "max-width": "calc(50% - 20px)",
          "margin-left": "20px",
          "margin-bottom": "24px"
        }}
      }},
      "button": {{
        "background-color": "#000000",
        ":hover": {{ "background-color": "#000000" }},
        ":focus": {{ "background-color": "#000000" }}
      }}
    }},
    "buttonDestination": "modal",
    "contents": {{
      "options": false
    }},
    "text": {{ "button": "View product" }}
  }},
  "productSet": {{
    "styles": {{
      "products": {{
        "@media (min-width: 601px)": {{ "margin-left": "-20px" }}
      }}
    }}
  }},
  "modalProduct": {{
    "contents": {{
      "img": false,
      "imgWithCarousel": true,
      "button": false,
      "buttonWithQuantity": true
    }},
    "styles": {{
      "product": {{
        "@media (min-width: 601px)": {{
          "max-width": "100%",
          "margin-left": "0px",
          "margin-bottom": "0px"
        }}
      }},
      "button": {{
        "background-color": "#000000",
        ":hover": {{ "background-color": "#000000" }},
        ":focus": {{ "background-color": "#000000" }}
      }}
    }},
    "text": {{ "button": "Add to cart" }}
  }},
  "option": {{}},
  "cart": {{
    "styles": {{
      "button": {{
        "background-color": "#000000",
        ":hover": {{ "background-color": "#000000" }},
        ":focus": {{ "background-color": "#000000" }}
      }}
    }},
    "text": {{ "total": "Subtotal", "button": "Checkout" }},
    "popup": false
  }},
  "toggle": {{
    "styles": {{
      "toggle": {{
        "background-color": "#000000",
        ":hover": {{ "background-color": "#000000" }},
        ":focus": {{ "background-color": "#000000" }}
      }}
    }}
  }}
}}
      }});
    }});
  }}
}})();
/*]]>*/
</script>"""


def generate_buy_buttons_for_products(brand: str, products: list) -> str:
    """Generate Buy Button widgets for a list of products.

    Each product's own `brand` field (if present) drives the storefront config,
    so cross-brand recommendations render with the correct Shopify Storefront
    token. Falls back to the `brand` argument (the article's host brand) if a
    product dict doesn't carry one.

    Wraps the widgets in a flex-wrap container so products sit side-by-side
    (2 per row on desktop, 1 per row on mobile) instead of stacking with
    wide blank space on each row.

    Args:
        brand: Host brand (fallback when a product dict has no `brand`).
        products: List of dicts with {name, url, brand?, shopify_product_id?}
    """
    parts = []
    for p in products:
        name = p.get("name", "")
        url = p.get("url", "")
        product_brand = p.get("brand") or brand

        if product_brand == "Mamaearth":
            widget = generate_mamaearth_widget(name, url)
            if widget:
                parts.append(widget)
            continue

        pid = p.get("shopify_product_id", "") or p.get("shopify_id", "")
        if not pid:
            import re
            match = re.search(r"/products/(\d+)", url)
            if match:
                pid = match.group(1)
        if pid:
            widget = generate_buy_button(product_brand, pid, name, url)
            if widget:
                parts.append(widget)

    if not parts:
        return ""

    inner = "\n\n".join(
        f'<div style="flex:1 1 300px;min-width:280px;">{part}</div>' for part in parts
    )
    return (
        '<div style="display:flex;flex-wrap:wrap;gap:16px;margin-top:24px;align-items:flex-start;">\n'
        f'{inner}\n'
        '</div>'
    )
