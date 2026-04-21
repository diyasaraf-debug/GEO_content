# Shopify WebOps Dashboard

This repository now contains the functional core for a Phase 1 Shopify WebOps dashboard, with UI intentionally deferred.

## What exists

- Multi-brand/store domain model
- Metafield registry with visibility, schema eligibility, locks, and overwrite policy
- Source-of-truth hierarchy
- Risk-class + confidence gating
- Approval queue generation
- Provenance model for generated values
- Workflow registry for product, image, discount, and nightly audit automations
- Mock data for a skincare catalog
- Benchmark calibration dataset and summary service
- App dependency inspection for KB, chatbot, reviews, and bundles
- Catalog and variant audit services
- Knowledge Base draft generation service
- Validation service for key product and variant rules
- Schema derivation service from approved structured data
- Breadcrumb generation service
- Catalog health snapshot generation

## Core principles

- 90% automation coverage, not 90% autonomous writes at launch
- Titles always require approval
- SPT starts as draft-first
- Schema is derived from structured truth
- Clinical data is extract-first and review-gated
- Hidden metafields can still power schema, AI readiness, and automations

## Suggested next steps

## Runtime

- Start the backend with `npm start`
- Health check: `GET /health`
- Runtime snapshot: `GET /api/state`
- List approval queue with filters: `GET /api/approvals/queue`
- List rollback snapshots with filters: `GET /api/rollbacks`
- Get queue/rollback/workflow summary: `GET /api/operations/summary`
- Run workflow for a product: `POST /api/workflows/run`
- Queue review-required suggestions for a workflow: `POST /api/workflows/queue`
- Update a variant title: `POST /api/variants/title`
- Upsert a reviewed metafield value: `POST /api/metafields/upsert`
- Apply an approved suggestion: `POST /api/approvals/apply`
- Apply queued suggestion by id: `POST /api/approvals/apply-by-id`
- Edit queued suggestion by id: `POST /api/approvals/edit-by-id`
- Reject a suggestion: `POST /api/approvals/reject`
- Reject queued suggestion by id: `POST /api/approvals/reject-by-id`
- Bulk apply queued suggestions: `POST /api/approvals/bulk-apply`
- Bulk reject queued suggestions: `POST /api/approvals/bulk-reject`
- Roll back an applied change locally: `POST /api/approvals/rollback`
- Reset local state: `POST /api/state/reset`
- Shopify config status: `GET /api/shopify/status`
- Sync products from Shopify Admin GraphQL: `POST /api/shopify/sync`
- Update product fields in Shopify: `POST /api/shopify/product/update`
- Set a Shopify metafield: `POST /api/shopify/metafield/set`
- Update Shopify file alt text: `POST /api/shopify/file/alt`
- Update Shopify inventory item metadata: `POST /api/shopify/inventory-item/update`
- Receive Shopify webhooks: `POST /webhooks/shopify`

The backend persists working state to SQLite.

- default local DB path: `storage/webops.db`
- override with `SQLITE_PATH`

SQLite also now stores:

- approval queue
- audit log
- workflow run history
- rollback snapshots

## Shopify environment

Set these before using the live Shopify endpoints:

- `SHOPIFY_STORE_DOMAIN`
- `SHOPIFY_ADMIN_ACCESS_TOKEN`
- `SHOPIFY_API_VERSION` optional, defaults to `2025-10`
- `SHOPIFY_WEBHOOK_SECRET` optional, required for webhook verification

## Gemini environment

Gemini generation now runs through `python/gemini_client.py` with graceful fallback.

- `GOOGLE_APPLICATION_CREDENTIALS`
- `GEMINI_MODEL` optional, defaults to `gemini-2.5-pro-preview`
- `GEMINI_FLASH_MODEL` optional, defaults to `gemini-2.5-flash`

Generation paths using Gemini when available:

- product title drafts
- product description drafts
- image alt text drafts
- internal image description drafts

If Gemini credentials or packages are unavailable, the backend falls back to deterministic local heuristics instead of failing workflows.

## Docker

- Build and run with `docker compose up --build`
- The SQLite database is mounted at `./storage:/app/storage`
- The backend listens on `0.0.0.0:3000` in the container

## Shopify GraphQL implementation notes

- Product reads and sync use Admin GraphQL `products`
- Product writes use `productUpdate`
- Metafield writes use `metafieldsSet`
- File alt text writes use `fileUpdate`
- Inventory item metadata writes use `inventoryItemUpdate`
- Webhook verification uses `X-Shopify-Hmac-SHA256` against the raw request body

## Suggested next steps

1. Add Shopify Admin GraphQL data ingestion.
2. Replace mock workflow triggers with webhook handlers.
3. Upgrade JSON-file persistence to Postgres.
4. Add a queue for asynchronous workflow execution.
5. Add the dashboard UI on top of the services in `src/`.
