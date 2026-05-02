#!/bin/zsh
# Use /usr/bin/python3 (system Python 3.9) which has the project's deps
# installed (dotenv, google-generativeai, requests, etc.) — same interpreter
# the crontab uses. Homebrew python3.14 in $PATH does NOT have these deps,
# so a bare `python3 -m pipeline.api` fails with ModuleNotFoundError: dotenv.
cd "/Users/diyasaraf/Documents/Claude/Projects/FAQ content pipeline"
# Load .env into the process environment BEFORE exec'ing the API. Without
# this, the publish endpoints + health check come up "degraded" because
# SHOPIFY_*_DOMAIN / WP_MAMAEARTH_URL are unset. Same hygiene mistake we
# hit twice on the WebOps side; this is the durable fix.
if [[ -f .env ]]; then
  set -a
  source .env
  set +a
else
  echo "[start_api] WARN: .env missing — API will start but publish + auth-bound endpoints will degrade"
fi
exec /usr/bin/python3 -m pipeline.api
