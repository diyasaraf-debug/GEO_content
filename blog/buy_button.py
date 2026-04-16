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
        "domain": os.environ.get("SHOPIFY_AQUALOGICA_STOREFRONT_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_AQUALOGICA_STOREFRONT_TOKEN", ""),
    },
    "BBlunt": {
        "domain": os.environ.get("SHOPIFY_BBLUNT_STOREFRONT_DOMAIN", ""),
        "token": os.environ.get("SHOPIFY_BBLUNT_STOREFRONT_TOKEN", ""),
    },
}


def generate_buy_button(brand: str, product_id: str, product_name: str = "") -> str:
    """Generate Shopify Buy Button widget HTML.

    Uses The Derma Co layout config as standard for all brands:
    - buttonDestination: checkout (direct to checkout)
    - buttonWithQuantity: true
    - carousel images
    - black button styling
    - cart popup disabled

    Only domain + token + product_id change per brand.
    """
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
          "max-width": "calc(25% - 20px)",
          "margin-left": "20px",
          "margin-bottom": "50px"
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

    Args:
        brand: Brand name
        products: List of dicts with {name, url, shopify_product_id?}
    """
    parts = []
    for p in products:
        pid = p.get("shopify_product_id", "")
        if not pid:
            # Try to extract from URL
            import re
            match = re.search(r"/products/(\d+)", p.get("url", ""))
            if match:
                pid = match.group(1)
        if pid:
            widget = generate_buy_button(brand, pid, p.get("name", ""))
            if widget:
                parts.append(widget)
    return "\n\n".join(parts)
