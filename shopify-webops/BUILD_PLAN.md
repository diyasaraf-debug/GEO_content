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

- [src/config/metafields.ts](src/config/metafields.ts)
- [src/config/policies.ts](src/config/policies.ts)
- [src/config/shopify.ts](src/config/shopify.ts)

Purpose:

- define metafield registry
- define overwrite and approval rules
- define source-of-truth behavior
- load Shopify environment configuration

### 2. `Domain Model`

File:

- [src/types.ts](src/types.ts)

Purpose:

- define product, variant, image, metafield, workflow, approval, validation, benchmark, KB, and audit types

### 3. `Seed and Mock Data`

Files:

- [src/data/mock-store.ts](src/data/mock-store.ts)
- [src/data/seed-state.ts](src/data/seed-state.ts)
- [src/data/benchmark.ts](src/data/benchmark.ts)

Purpose:

- provide initial local data
- provide a clean seed state
- provide benchmark calibration records

### 4. `Functional Services`

Files:

- [src/services/runtime/runtime.ts](src/services/runtime/runtime.ts)
- [src/services/workflows/workflows.ts](src/services/workflows/workflows.ts)
- [src/services/approvals/risk.ts](src/services/approvals/risk.ts)
- [src/services/shared/validation.ts](src/services/shared/validation.ts)
- [src/services/catalog/catalog-health.ts](src/services/catalog/catalog-health.ts)
- [src/services/catalog/catalog-ops.ts](src/services/catalog/catalog-ops.ts)
- [src/services/catalog/schema.ts](src/services/catalog/schema.ts)
- [src/services/catalog/breadcrumbs.ts](src/services/catalog/breadcrumbs.ts)
- [src/services/kb/kb.ts](src/services/kb/kb.ts)
- [src/services/approvals/approvals.ts](src/services/approvals/approvals.ts)
- [src/services/shopify/app-dependencies.ts](src/services/shopify/app-dependencies.ts)
- [src/services/shared/benchmark.ts](src/services/shared/benchmark.ts)
- [src/services/workflows/workflow-definitions.ts](src/services/workflows/workflow-definitions.ts)
- [src/services/shared/provenance.ts](src/services/shared/provenance.ts)
- [src/services/runtime/state.ts](src/services/runtime/state.ts)
- [src/services/blog-refresh/blog-refresh.ts](src/services/blog-refresh/blog-refresh.ts)
- [src/services/approvals/approval-execution.ts](src/services/approvals/approval-execution.ts)
- [src/services/db/database.ts](src/services/db/database.ts)
- [src/services/shopify/store-credentials.ts](src/services/shopify/store-credentials.ts)
- [src/services/catalog/catalog-mapping.ts](src/services/catalog/catalog-mapping.ts)
- [src/services/runtime/run.ts](src/services/runtime/run.ts)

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

- [src/services/ai/ai.ts](src/services/ai/ai.ts)
- [python/gemini_client.py](python/gemini_client.py)

Purpose:

- generate title drafts
- generate description drafts
- generate alt text drafts
- generate image description drafts
- use Gemini when configured
- fall back to deterministic heuristics when Gemini is unavailable or blocked

### 6. `Shopify Integration Layer`

Files:

- [src/services/shopify/shopify-client.ts](src/services/shopify/shopify-client.ts)
- [src/services/shopify/shopify-mapper.ts](src/services/shopify/shopify-mapper.ts)
- [src/services/shopify/shopify.ts](src/services/shopify/shopify.ts)
- [src/services/shopify/webhooks.ts](src/services/shopify/webhooks.ts)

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

- [src/server.ts](src/server.ts)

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
- Knowledge Base (3 sub-tabs: **Per-product**, **Per-category**, **Overall/Brand-level**)
- Discounts
- Approvals
- Automation
- Settings
- Audit

These are defined in:

- [src/platform/modules.ts](src/platform/modules.ts)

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

Currently exposed (per-brand routes require `x-brand` header, port 3000):

- `GET /health`
- `GET /api/state` (brand-scoped)
- `GET /api/products` (brand-scoped)
- `GET /api/catalog/health` (brand-scoped)
- `GET /api/operations/summary`
- `GET /api/approvals/queue`
- `GET /api/rollbacks`
- `POST /api/workflows/run`
- `POST /api/workflows/queue`
- `POST /api/run`
- `POST /api/variants/title`
- `POST /api/metafields/upsert`
- `POST /api/state/reset`
- `POST /api/approvals/edit-by-id`
- `POST /api/approvals/reject` / `reject-by-id` / `bulk-reject`
- `GET /api/shopify/status` (brand-scoped)
- `POST /api/shopify/sync` (brand-scoped)
- `POST /api/shopify/product/update` (brand-scoped)
- `POST /api/shopify/metafield/set` (brand-scoped)
- `POST /api/shopify/metafield/delete` (brand-scoped)
- `POST /api/shopify/file/alt/update` (brand-scoped)
- `POST /api/shopify/inventory/item/update` (brand-scoped)
- `GET /api/blogs/status` / `POST /api/blogs/refresh` / `POST /api/blogs/schedule`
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

## Shopify-Doc-Backed Requirements (Canonical)

This section is the authoritative spec. Every operation below is cross-checked against `shopify.dev` (verified) or `help.shopify.com` (flagged where blocked by 403s during automated fetch). Any implementation must match this.

### 1. Product Titles

- **Verified (shopify.dev):** `title` is used to derive `handle`. No API-enforced length.
- **Scope / Mutation:** `write_products` → `productUpdate`. SEO title is separate via `seo: { title }`.
- **Gotcha:** Changing `title` changes `handle` → inbound URLs break unless you override `handle` and add a redirect.
- **Doc-unverified:** the 150-char limit / "front-load keywords" guidance (help.shopify.com returned 403 during verification).

### 2. Product Descriptions

- **Verified:** `description` is read-only derived; only `descriptionHtml` is persisted.
- **Scope / Mutation:** `write_products` → `productUpdate`. For bulk: wrap in `bulkOperationRunMutation`.
- **Format:** allowed tags `<p>, <strong>, <em>, <ul>, <li>, <h2>/<h3>, <a>, <table>, <img>`. `<script>`/`<iframe>` stripped.
- **Structured-block template (internal convention):** one-line benefit → suitable for → key actives (with %) → free from → certifications → usage → pairs well with. Each block conditional on real data presence.
- **Doc-unverified:** 6,000-char legal-disclosure rule (needs live help-doc check).

### 3. Taxonomy (SPT) + Category Metafields

- **Verified:** setting `category` (e.g., `gid://shopify/TaxonomyCategory/aa-6-2-3`) auto-provisions definitions under the reserved `shopify` namespace. Taxonomy tree at `shopify.github.io/product-taxonomy/`.
- **Scope / Mutation:** `productUpdate { category }` → `metafieldsSet { namespace: "shopify", key: ... }` for auto-provisioned category metafields.
- **Gotchas:** (a) category must match product's **primary** function; (b) changing category orphans old category-metafield values; (c) `shopify` namespace is reserved — cannot create own definitions there via `metafieldDefinitionCreate`.

### 4. Standard Metafields + Variant Weight

- **Verified:** weight lives on `InventoryItem.measurement.weight` (post-2024 API), **not** on `ProductVariant` directly.
- **Scope / Mutation:** `productVariantsBulkUpdate` with `variants: [{ id, inventoryItem: { measurement: { weight: { value, unit: GRAMS } } } }]`. Standard metafields via `metafieldsSet`.
- **Gotcha:** deprecated `weight`/`weightUnit` on variant silently fails on current API versions.

### 5. Custom Metafields — Create + Fill

- **Verified (shopify.dev):** `metafieldDefinitionCreate` required inputs = `name, namespace, key, type, ownerType`. Types include `single_line_text_field, multi_line_text_field, list.single_line_text_field, dimension, weight, json, url, color, rating, product_reference, metaobject_reference, file_reference`. Access: `{ admin: MERCHANT_READ_WRITE, storefront: PUBLIC_READ }`.
- **Scope / Mutation:** `write_metafield_definitions` + `write_products` → `metafieldDefinitionCreate` → `metafieldsSet`.
- **Gotchas:** (a) duplicate definition throws `TAKEN` userError — swallow it; (b) `metafieldsSet` writes values even without a definition ("unstructured") — **always create definition first**.

### 6. Images & Alt Text

- **Verified (shopify.com/blog):** alt text max 512 chars, 125 or less is ideal. Don't start with "image of"/"picture of", don't stuff keywords, use `alt=""` for decorative images. Descriptive filenames help SEO.
- **Scope / Mutation:** `write_products` + `write_files`. New image: `stagedUploadsCreate` → PUT/POST to returned URL → `productCreateMedia(productId, media: [{ originalSource, mediaContentType: IMAGE, alt }])`. Alt update: `fileUpdate`.
- **Gotcha:** WebP/AVIF accepted at upload but Shopify re-encodes via CDN on delivery.
- **Doc-unverified:** 2048×2048 max dimension (community claim, not confirmed in live doc).

### 7. Catalog Mapping (variant grouping)

- **Entirely doc-unverified** — both help.shopify.com URLs 403'd. The specific UI path *"Products → Catalog Mapping → Add variant selector"* in earlier notes could not be verified.
- **What's verifiable:** grouping works via `linkedMetafield` on a product option — option values pointing to the same `metaobject_reference` get grouped.
- **Mutation:** `productOptionUpdate` / `productOptionsCreate` to attach `linkedMetafield`. No dedicated "default-listing selection" mutation surfaced.
- **Action before building:** manually verify the admin path in the live help doc.

### 8. Combined Listings (bundles / kits)

- **Verified (shopify.dev):** **Shopify Plus-only.** Requires Combined Listings app install.
- **Mutation:** `combinedListingUpdate(parentProductId, productsAdded, productsEdited, productsRemovedIds, optionsAndValues, title)`. Children reference parent via `ChildProductRelationInput`.
- **Hard limits (verbatim):** parent up to 60 children; parent+children up to 2000 variants total; parent up to 3 options (6 total incl. child); combined listings can't nest; sold only via Online Store channel; sales tracked on children, not parent.
- **Missing from backend:** `combinedListingUpdate` — to be added.

### 9. Currency Localization / Markets

- **Verified (partial):** three currency concepts — presentment, shop, settlement. Multi-currency requires Shopify Payments in supported regions.
- **Mutation:** market-specific pricing via `priceListCreate(context: { marketContext | countryContext })` → `priceListFixedPricesAdd`. Market catalog exclusion via `publicationCreate` / `publicationUpdate`.
- **Gotchas:** (a) market catalogs can hide products — product behaves as archived from that market's view; (b) hardcoded storefront URLs bypass locale routing.
- **Missing from backend:** `priceListCreate`, `priceListFixedPricesAdd`, `publicationCreate`/`publicationUpdate`.

### 10. Discounts — Automatic vs Code-Based

- **Verified (shopify.dev):** `discountAutomaticBasicCreate` = applied automatically at cart/checkout (no code). `discountCodeBasicCreate` = code-gated counterpart. Required inputs: `customerGets`, `combinesWith { orderDiscounts, productDiscounts, shippingDiscounts }`, `startsAt`, `endsAt`.
- **Gotcha:** `combinesWith` default is no-combine — silently suppresses stacking.
- **Doc-unverified:** the "agentic checkouts cannot enter promo codes → automatic discounts only" guidance (agentic-storefronts help page 403). Treat as working assumption pending live-doc confirmation.
- **Missing from backend:** both discount mutations.

### 11. Knowledge Base for Agentic Storefronts — **BLOCKED**

- **Verified via App Store listing:** "Shopify Knowledge Base" app is free, admin-UI only. **No public API for FAQ management.** App reviews explicitly flag this as a gap.
- **Real-world consequence:** the pipeline cannot push FAQ content into the Knowledge Base app programmatically today. Workarounds:
  - (a) admin-session automation (fragile);
  - (b) store FAQ content in `metafieldsSet` under the `faq` namespace on the Shop resource — but agents won't index these the same way.
- **Action:** treat as blocked on Shopify shipping the Knowledge Base admin API. Generate and store FAQ content internally (see KB Tab Structure below); hold off on KB-specific push automation until Shopify ships the API.

### 12. Bulk Operations

- **Verified:** `bulkOperationRunQuery` returns JSONL URL valid 7 days. Query must include ≥1 connection field, max 5 connections, max nesting depth 2. One bulk query + one bulk mutation per shop at a time.
- **Mutation:** `bulkOperationRunMutation(mutation, stagedUploadPath)` after `stagedUploadsCreate(resource: BULK_MUTATION_VARIABLES)`.
- **Impact:** right surface for catalog-wide writes once beyond aqua-staging. Not yet in backend.

---

## Knowledge Base Tab Structure

The Knowledge Base module in the UI surfaces three sub-tabs reflecting the three scopes of FAQ/KB content the pipeline generates.

### Tab 1 — **Per-product KB**

- One FAQ set per product. Generated from the product's context: title, description, actives/metafields, category.
- Typical questions: "Is this product suitable for [skin type]?", "When should I apply it?", "Which concern does it target?", "What results can I expect in X weeks?", "Can I layer it with [another product]?"
- Storage: metafield `faq.per_product` on the product resource (JSON list of `{question, answer, source}`).
- Generator: `generateProductFaqDraft(product)` — uses brand voice + ingredient context from Phase 1 generators.
- UI: table view under each product, approvable entries like any other suggestion.

### Tab 2 — **Per-category KB**

- One FAQ set per product category (e.g., "Sunscreens", "Serums", "Moisturisers", "Combos/Kits").
- Typical questions: "How do I choose the right sunscreen for my skin type?", "What's the difference between a gel and a cream sunscreen?", "How often should I reapply?", "Can I use a sunscreen with retinol at night?"
- Storage: metaobject `category_faq` keyed by SPT category (or product type). Fields: `{category_key, faqs: [{question, answer}]}`.
- Generator: `generateCategoryFaqDraft(category, products_in_category)` — aggregates common ingredients/concerns across all products in the category.
- UI: separate list view by category under the KB module.

### Tab 3 — **Overall / Brand-level KB**

- Brand-identity FAQs, certifications, shipping/returns, policies, complete AM/PM routine guides.
- Typical content: 40 Q&As across brand-story / product-recommendations / ingredient-education / certifications / shipping / routines (template delivered 2026-04-23).
- Storage: metafield set on Shop resource under `faq.brand_overall` namespace (single JSON doc, versioned).
- Generator: curated content, not purely AI-generated. AI helps write answers; brand team verifies factual fields (shipping timelines, certifications, prices) — marked `[VERIFY]` placeholders in drafts.
- UI: single structured editor under the KB module with all 6 sections (Brand identity, Product recommendations, Ingredient education, Certifications, Shipping & policies, Routines AM/PM).

### Publishing flow for all 3 tabs

Until Shopify ships a KB admin API:

1. Content stored in our metafields (`faq.per_product`, `category_faq` metaobject, `faq.brand_overall`).
2. Team exports as CSV / copy-paste block from the UI.
3. Team pastes into the Shopify Knowledge Base admin UI manually.
4. When Shopify ships the API, automate with `metafieldsSet` or a dedicated `knowledgeBaseEntryUpsert`-style mutation (whatever Shopify ultimately exposes).

### Approval flow

All 3 tabs route through the standard pre-apply approval queue — same as product titles, descriptions, etc. No auto-apply.

---

## Missing Mutations to Add to Backend

Based on the Shopify-doc-backed spec above, the following mutations are **not yet wired** in `src/services/shopify/shopify.ts` and are blocking full checklist coverage:

| Mutation | Unblocks section | Plan tier |
|---|---|---|
| `combinedListingUpdate` | §8 bundles / kits | Plus-only |
| `priceListCreate`, `priceListFixedPricesAdd` | §9 market-specific pricing | All plans |
| `publicationCreate`, `publicationUpdate` | §9 market catalog exclusion | All plans |
| `discountAutomaticBasicCreate`, `discountCodeBasicCreate` | §10 discounts (agentic-compatible) | All plans |
| `bulkOperationRunQuery`, `bulkOperationRunMutation`, `stagedUploadsCreate(resource: BULK_MUTATION_VARIABLES)` | §12 catalog-scale reads & writes | All plans |
| `productOptionUpdate`, `productOptionsCreate` | §7 catalog mapping (variant grouping via `linkedMetafield`) | All plans |

---

## What Is Not Yet Complete

These areas still need more implementation before the platform can be considered production-ready:

- The 6 mutations listed above (Missing Mutations)
- Knowledge Base — the generator side (three sub-tab workflows) + export-to-CSV for manual paste. Programmatic push blocked on Shopify API.
- Full catalog-wide runs via `bulkOperationRunQuery`/`bulkOperationRunMutation` (beyond aqua-staging's ~200 products)
- Postgres storage (currently SQLite — fine for now)
- Auth / access control
- Tests
- Prod-brand Shopify app scopes (Aqualogica, Dr. Sheth's, Derma Co, BBlunt) — Phase 0 user-side action

## Immediate Next Steps

Ordered by leverage:

1. **Structured-description generator** (§2) — enrich `generateDescriptionDraft` with the 7-block template (benefit → suitable-for → actives → free-from → certifications → usage → pairs-with). In progress.
2. **Wire missing mutations** — start with `discountAutomaticBasicCreate`/`discountCodeBasicCreate` (§10) and `publicationCreate`/`publicationUpdate` (§9). Quick wins, clear doc.
3. **Knowledge Base module** — build the 3-tab generator + storage (per-product, per-category, overall). Export to CSV for manual admin-UI paste until API ships.
4. **Bulk operations wrapper** (§12) — once ready to go past aqua-staging, needed for catalog-scale writes on the 4 prod brands.
5. **Combined Listings** (§8) — Plus-only; revisit when a prod brand formally needs bundle/kit merging.
6. **Catalog Mapping** (§7) — verify admin path in live help doc before building.

## Build Philosophy

This project is intentionally being built as:

- a `functional operations core first`
- a `policy-aware automation platform`
- a `Shopify-connected backend before visual polish`

The UI will sit on top of these services after the functional core is stable.
