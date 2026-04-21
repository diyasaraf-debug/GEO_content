# Remaining MVP Components

This document describes the SQLite-backed answer-generation, Hinglish linkage,
schema generation, and post-approval Shopify-publish components added after the
slot generation work.

## Components

### 1. SQLite bootstrap

File:
- [init_pipeline_db.py](/Users/diyasaraf/Documents/Claude/Projects/FAQ%20content%20pipeline/init_pipeline_db.py)

Creates:
- `phase2_understanding`
- `slots`
- `sources`
- `answers`
- `answer_evals`
- `schema_documents`

### 2. Answer generation

File:
- [generate_answers.py](/Users/diyasaraf/Documents/Claude/Projects/FAQ%20content%20pipeline/generate_answers.py)

Behavior:
- reads `slots` where `status='ready_for_answer'`
- skips slots that already have an English answer
- fetches attached `sources`
- uses Gemini to generate one English answer per slot
- writes result to `answers` with `review_status='pending_review'`

### 3. Human approval + Shopify publish

File:
- [publish_shopify.py](/Users/diyasaraf/Documents/Claude/Projects/FAQ%20content%20pipeline/publish_shopify.py)

Behavior:
- reads `answers` where `review_status='approved'`
- requires schema to exist first
- publishes only approved, unpublished answers
- stores Shopify article id + published URL back in SQLite

### 4. Hinglish answer generation

File:
- [generate_hinglish_answers.py](/Users/diyasaraf/Documents/Claude/Projects/FAQ%20content%20pipeline/generate_hinglish_answers.py)

Behavior:
- reads approved English answers
- generates linked Hinglish versions
- stores them in `answers` with `canonical_answer_id` pointing to the English answer

### 5. FAQ schema generation

File:
- [generate_schema.py](/Users/diyasaraf/Documents/Claude/Projects/FAQ%20content%20pipeline/generate_schema.py)

Behavior:
- reads approved answers
- creates `FAQPage` JSON-LD
- stores schema in `schema_documents`
- supports language-specific schema values for English and Hinglish answers

## Human review workflow

Recommended manual review states:
- `pending_review`
- `approved`
- `rejected`
- `needs_revision`

Only `approved` answers should publish.

## Minimal usage

### Initialize DB

```bash
python3 init_pipeline_db.py --db-path data/bpc_pipeline.db
```

### Generate answers

```bash
python3 generate_answers.py \
  --db-path data/bpc_pipeline.db \
  --service-account /path/to/service-account.json \
  --project your-gcp-project \
  --location global \
  --limit 5
```

### Generate Hinglish versions from approved English answers

```bash
python3 generate_hinglish_answers.py \
  --db-path data/bpc_pipeline.db \
  --service-account /path/to/service-account.json \
  --project your-gcp-project \
  --location global \
  --limit 5
```

### Generate schema for approved answers

```bash
python3 generate_schema.py --db-path data/bpc_pipeline.db --limit 10
```

### Publish approved answers after schema generation

```bash
export SHOPIFY_STORE_DOMAIN="your-store.myshopify.com"
export SHOPIFY_ADMIN_ACCESS_TOKEN="shpat_or_custom_app_token"
export SHOPIFY_BLOG_ID="gid://shopify/Blog/123456789"

python3 publish_shopify.py --db-path data/bpc_pipeline.db --limit 5
```

## Recommended next step

Before generating answers at scale, seed the SQLite DB with:
- Phase 2 rows
- Phase 3 slot briefs
- source rows attached to each slot

Then run:
1. English answer generation
2. human review
3. Hinglish answer generation
4. human review
5. schema generation
6. publish only approved answers
