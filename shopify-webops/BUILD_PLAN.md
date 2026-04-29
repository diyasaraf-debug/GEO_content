# Shopify WebOps Dashboard Build Plan

## Purpose

This repository is being built as an internal `Shopify WebOps dashboard` for India-based Shopify brands.

The system is designed to reduce manual catalog operations by automating:

- product content drafting
- image metadata generation
- metafield management
- Shopify taxonomy and catalog enrichment
- schema derivation
- approval workflows
- audit logging
- Knowledge Base draft support
- Shopify sync and mutation workflows

The system is intentionally being built `functionality first, UI later`.

## Product Goal

The product goal is:

`Build a complete Phase 1 operations platform where all core workflows exist, but only low-risk actions auto-apply at launch.`

This means:

- all key modules should exist now
- all workflows should be represented in code now
- all major data models should exist now
- all risky customer-facing or compliance-sensitive changes should remain approval-gated

## Core Operating Principles

1. `90% automation coverage, not 90% autonomous writes at launch`
2. `Titles always require approval`
3. `Descriptions default to approval before publish`
4. `SPT/category changes start as draft-first`
5. `Schema is derived from structured truth`
6. `Metafields may be hidden in UI but still power schema and automation`
7. `Risk class + confidence gating decides actionability`
8. `Clinical data is extract-first and compliance-reviewed before publish`
9. `Manual or verified data should outrank AI inference`

## Scope Being Built

The intended Phase 1 scope includes:

- Shopify product sync and product updates
- metafield registry and metafield control
- standard and custom metafield support
- image alt text workflows
- image description workflows
- product title draft generation
- product description draft generation
- SPT/category suggestion workflows
- validation and audit checks
- variant title cleanup workflows
- variant and inventory audits
- breadcrumb generation
- Product JSON-LD derivation
- Organization JSON-LD derivation
- Knowledge Base draft generation
- app dependency inspection
- approval queue generation
- provenance and lock-state handling
- webhook handling
- Shopify mutation endpoints
- Gemini-backed generation with fallback behavior

## Current Architecture

The repository is currently organized into these layers:

### 1. `Configuration`

Files:

- [src/config/metafields.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/config/metafields.ts:1)
- [src/config/policies.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/config/policies.ts:1)
- [src/config/shopify.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/config/shopify.ts:1)

Purpose:

- define metafield registry
- define overwrite and approval rules
- define source-of-truth behavior
- load Shopify environment configuration

### 2. `Domain Model`

File:

- [src/types.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/types.ts:1)

Purpose:

- define product, variant, image, metafield, workflow, approval, validation, benchmark, KB, and audit types

### 3. `Seed and Mock Data`

Files:

- [src/data/mock-store.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/data/mock-store.ts:1)
- [src/data/seed-state.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/data/seed-state.ts:1)
- [src/data/benchmark.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/data/benchmark.ts:1)

Purpose:

- provide initial local data
- provide a clean seed state
- provide benchmark calibration records

### 4. `Functional Services`

Files:

- [src/services/runtime/runtime.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/runtime/runtime.ts:1)
- [src/services/workflows/workflows.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/workflows/workflows.ts:1)
- [src/services/approvals/risk.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/approvals/risk.ts:1)
- [src/services/shared/validation.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/shared/validation.ts:1)
- [src/services/catalog/catalog-health.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/catalog/catalog-health.ts:1)
- [src/services/catalog/catalog-ops.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/catalog/catalog-ops.ts:1)
- [src/services/catalog/schema.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/catalog/schema.ts:1)
- [src/services/catalog/breadcrumbs.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/catalog/breadcrumbs.ts:1)
- [src/services/kb/kb.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/kb/kb.ts:1)
- [src/services/approvals/approvals.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/approvals/approvals.ts:1)
- [src/services/shopify/app-dependencies.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/shopify/app-dependencies.ts:1)
- [src/services/shared/benchmark.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/shared/benchmark.ts:1)
- [src/services/workflows/workflow-definitions.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/workflows/workflow-definitions.ts:1)
- [src/services/shared/provenance.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/shared/provenance.ts:1)
- [src/services/runtime/state.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/runtime/state.ts:1)

Purpose:

- operate on store data
- generate workflow suggestions
- compute audit findings
- derive schema and breadcrumbs
- generate KB drafts
- build approval queues
- maintain local persistent state

### 5. `AI Layer`

Files:

- [src/services/ai/ai.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/ai/ai.ts:1)
- [python/gemini_client.py](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/python/gemini_client.py:1)

Purpose:

- generate title drafts
- generate description drafts
- generate alt text drafts
- generate image description drafts
- use Gemini when configured
- fall back to deterministic heuristics when Gemini is unavailable or blocked

### 6. `Shopify Integration Layer`

Files:

- [src/services/shopify/shopify-client.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/shopify/shopify-client.ts:1)
- [src/services/shopify/shopify-mapper.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/shopify/shopify-mapper.ts:1)
- [src/services/shopify/shopify.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/shopify/shopify.ts:1)
- [src/services/shopify/webhooks.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/services/shopify/webhooks.ts:1)

Purpose:

- talk to Shopify Admin GraphQL
- map Shopify product data into internal types
- update products in Shopify
- set metafields in Shopify
- update file alt text in Shopify
- update inventory-item metadata in Shopify
- validate webhook HMAC
- translate webhook topics into internal workflow executions

### 7. `HTTP Runtime`

File:

- [src/server.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/server.ts:1)

Purpose:

- expose health checks
- expose runtime snapshot API
- expose local state mutation APIs
- expose Shopify sync and write APIs
- expose webhook endpoint

## Functional Modules Represented

These modules already exist conceptually in code and are intended to become UI sections later:

- Overview
- Catalog
- Taxonomy & SPT
- Titles & Descriptions
- Images & Alt Text
- Standard Metafields
- Custom Metafields
- Variants & Listings
- Schema
- Breadcrumbs
- Knowledge Base
- Discounts
- Approvals
- Automation
- Settings
- Audit

These are defined in:

- [src/platform/modules.ts](/Users/diyasaraf/Documents/Claude/Projects/Shopify%20webops:seo%20dashboard/src/platform/modules.ts:1)

## What Is Implemented Right Now

### Metafield functionality

Implemented:

- metafield registry
- visibility flags
- schema eligibility flags
- lock states
- overwrite policies
- reviewed value support
- local metafield upsert
- Shopify metafield write endpoint

### Product content functionality

Implemented:

- title draft generation
- description draft generation
- risk classification for title changes
- approval gating for title changes
- fallback generation when Gemini is unavailable

### Image functionality

Implemented:

- alt text generation
- image description generation
- safe auto-apply for low-risk image metadata
- Shopify file alt update endpoint

### Taxonomy functionality

Implemented:

- SPT suggestion logic
- risk-based approval requirement
- category mapping in the Shopify sync layer

### Variant and catalog functionality

Implemented:

- variant audit
- missing barcode audit
- missing weight audit
- low inventory detection
- Default Title detection
- combined listing recommendations
- size merge recommendations
- local variant title update endpoint

### Schema functionality

Implemented:

- Product JSON-LD derivation
- Organization JSON-LD derivation
- breadcrumb generation
- schema derived from approved structured values

### Knowledge Base functionality

Implemented:

- brand story draft
- offers draft
- product recommendation drafts
- routine guide drafts

### Approval functionality

Implemented:

- queue grouping by review requirement
- risk-based review classification
- compliance-sensitive escalation for clinical fields

### Benchmark and governance functionality

Implemented:

- benchmark records
- benchmark summary
- app dependency inspection
- validation issues
- provenance model

### Shopify functionality

Implemented:

- GraphQL client
- config status check
- product sync from Shopify
- product update mutation
- metafieldsSet mutation
- fileUpdate mutation
- inventoryItemUpdate mutation
- webhook HMAC validation
- webhook topic handler

## Runtime Endpoints

Currently exposed:

- `GET /health`
- `GET /api/state`
- `POST /api/workflows/run`
- `POST /api/variants/title`
- `POST /api/metafields/upsert`
- `POST /api/state/reset`
- `GET /api/shopify/status`
- `POST /api/shopify/sync`
- `POST /api/shopify/product/update`
- `POST /api/shopify/metafield/set`
- `POST /api/shopify/file/alt`
- `POST /api/shopify/inventory-item/update`
- `POST /webhooks/shopify`

## Data Source Strategy

Current mode:

- local seed state is used as the fallback source of truth for development
- Shopify GraphQL sync can replace local products with live Shopify data

Planned evolution:

- Shopify Admin GraphQL becomes the live source for catalog reads and writes
- local state becomes operational cache or staging state
- Postgres should replace JSON-file persistence later

## Source-of-Truth Hierarchy

The intended precedence is:

1. manual verified data
2. approved Shopify data
3. supporting documents
4. OCR extraction
5. AI inference
6. default values

Lower-ranked data should not overwrite higher-ranked data automatically.

## Lock and Visibility Rules

Each field is expected to support:

- `auto_managed`
- `manual_lock`
- `compliance_lock`

Each field may also be:

- visible on storefront
- hidden on storefront
- visible internally
- schema eligible
- KB eligible
- agentic catalog eligible

Important rule:

`A metafield can be hidden in UI and still be used for schema generation and automation.`

## AI Strategy

The generation strategy is:

- use Gemini when credentials and connectivity are available
- use fallback heuristics when Gemini fails, is unavailable, or times out

Current Gemini-supported draft areas:

- product titles
- product descriptions
- image alt text
- image descriptions

Current Gemini execution style:

- Python worker
- service account auth
- timeout-protected Node wrapper

## What Is Not Yet Complete

These areas still need more implementation before the platform can be considered production-ready:

- approval action endpoints for applying approved changes directly to Shopify
- audit log persistence beyond local state snapshots
- richer webhook coverage beyond current topic handling
- full product pagination sync for larger catalogs
- real OCR integration for clinical banners
- persistent job queue
- Postgres storage
- auth and access control
- UI
- tests

## Immediate Next Steps

The next recommended implementation order is:

1. build approval action endpoints
2. connect approved title/description/metafield changes to Shopify mutations
3. add a dedicated audit log store
4. add queue-based background execution
5. add OCR pipeline for image/clinical extraction
6. then build the dashboard UI

## Build Philosophy

This project is intentionally being built as:

- a `functional operations core first`
- a `policy-aware automation platform`
- a `Shopify-connected backend before visual polish`

The UI will sit on top of these services after the functional core is stable.
