#!/usr/bin/env python3
"""
Refresh Shopify OAuth access tokens for each brand.

Tokens expire in ~24h (86399s). Run at 7am daily via cron.
Stores refreshed tokens in pipeline_config table so publish_shopify.py
picks them up automatically.

Usage:
  python3 refresh_shopify_tokens.py
  python3 refresh_shopify_tokens.py --db-path data/bpc_pipeline.db
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

import requests

# Brand OAuth credentials
# Token endpoint: POST https://<domain>/admin/oauth/access_token
#   ?grant_type=client_credentials&client_id=<id>&client_secret=<secret>
BRAND_OAUTH = {
    "Aqualogica": {
        "domain": os.environ.get("SHOPIFY_AQUALOGICA_DOMAIN", "aqualogicadev.myshopify.com"),
        "client_id": os.environ.get("SHOPIFY_AQUALOGICA_CLIENT_ID", ""),
        "client_secret": os.environ.get("SHOPIFY_AQUALOGICA_CLIENT_SECRET", ""),
    },
    # Add when credentials available:
    # "Dr. Sheth's": {
    #     "domain": os.environ.get("SHOPIFY_DRSHETHS_DOMAIN", ""),
    #     "client_id": os.environ.get("SHOPIFY_DRSHETHS_CLIENT_ID", ""),
    #     "client_secret": os.environ.get("SHOPIFY_DRSHETHS_CLIENT_SECRET", ""),
    # },
    # "The Derma Co": {
    #     "domain": os.environ.get("SHOPIFY_THEDERMACO_DOMAIN", ""),
    #     "client_id": os.environ.get("SHOPIFY_THEDERMACO_CLIENT_ID", ""),
    #     "client_secret": os.environ.get("SHOPIFY_THEDERMACO_CLIENT_SECRET", ""),
    # },
    # "BBlunt": {
    #     "domain": os.environ.get("SHOPIFY_BBLUNT_DOMAIN", ""),
    #     "client_id": os.environ.get("SHOPIFY_BBLUNT_CLIENT_ID", ""),
    #     "client_secret": os.environ.get("SHOPIFY_BBLUNT_CLIENT_SECRET", ""),
    # },
}

# Mamaearth is not on Shopify — excluded


def config_key(brand: str) -> str:
    """DB key for storing a brand's token in pipeline_config."""
    return f"shopify_token_{brand.lower().replace(' ', '_').replace('.', '')}"


def refresh_token(brand: str, creds: dict) -> str:
    """POST to Shopify OAuth endpoint and return the access_token."""
    url = (
        f"https://{creds['domain']}/admin/oauth/access_token"
        f"?grant_type=client_credentials"
        f"&client_id={creds['client_id']}"
        f"&client_secret={creds['client_secret']}"
    )
    resp = requests.post(url, timeout=30)
    resp.raise_for_status()
    data = resp.json()
    token = data.get("access_token", "")
    if not token:
        raise ValueError(f"No access_token in response: {data}")
    return token


def upsert_config(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO pipeline_config (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )
    conn.commit()


def parse_args():
    parser = argparse.ArgumentParser(description="Refresh Shopify tokens for all brands.")
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    return parser.parse_args()


def main():
    args = parse_args()
    conn = sqlite3.connect(args.db_path)

    ok = 0
    errors = 0

    for brand, creds in BRAND_OAUTH.items():
        print(f"[{brand}] Refreshing token...", end=" ", flush=True)
        try:
            token = refresh_token(brand, creds)
            upsert_config(conn, config_key(brand), token)
            print(f"OK (stored as {config_key(brand)})")
            ok += 1
        except Exception as e:
            print(f"ERROR: {e}")
            errors += 1

    conn.close()
    print(f"\nDone. {ok} refreshed, {errors} errors.")
    if errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
