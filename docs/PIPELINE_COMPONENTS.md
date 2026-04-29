# Remaining MVP Components

This document describes the SQLite-backed answer-generation, Hinglish linkage,
schema generation, and post-approval Shopify-publish components added after the
slot generation work.

The pipeline now lives in the [pipeline/](../pipeline/) package, organised
into step-numbered subfolders so the file tree reads as a flowchart:

```
pipeline/
  init_db.py
  cron.py
  api.py
  shared/                       cross-step utilities
  step1_ingest_reddit/
  step2_classify_posts/
  step3_generate_queries/
  step4_research_sources/
  step5_generate_answer/        EN + Hinglish + FAQ schema + related reading
  step6_evaluate_quality/
  step7_publish/                Shopify (Mamaearth uses WordPress instead)
```

## Components

### 1. SQLite bootstrap

File:
- [pipeline/init_db.py](../pipeline/init_db.py)

Creates:
- `phase2_understanding`
- `slots`
- `sources`
- `answers`
- `answer_evals`
- `schema_documents`

### 2. Answer generation

File:
- [pipeline/step5_generate_answer/generate_english_answer.py](../pipeline/step5_generate_answer/generate_english_answer.py)

Behavior:
- reads `slots` where `status='ready_for_answer'`
- skips slots that already have an English answer
- fetches attached `sources`
- uses Gemini to generate one English answer per slot
- writes result to `answers` with `review_status='pending_review'`

### 3. Human approval + Shopify publish

File:
- [pipeline/step7_publish/publish_to_shopify.py](../pipeline/step7_publish/publish_to_shopify.py)

Behavior:
- reads `answers` where `review_status='approved'`
- requires schema to exist first
- publishes only approved, unpublished answers
- stores Shopify article id + published URL back in SQLite

### 4. Hinglish answer generation

File:
- [pipeline/step5_generate_answer/generate_hinglish_answer.py](../pipeline/step5_generate_answer/generate_hinglish_answer.py)

Behavior:
- reads approved English answers
- generates linked Hinglish versions
- stores them in `answers` with `canonical_answer_id` pointing to the English answer

### 5. FAQ schema generation

File:
- [pipeline/step5_generate_answer/generate_faq_schema.py](../pipeline/step5_generate_answer/generate_faq_schema.py)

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
python3 -m pipeline.init_db --db-path data/bpc_pipeline.db
```

### Generate answers

```bash
python3 -m pipeline.step5_generate_answer.generate_english_answer \
  --db-path data/bpc_pipeline.db \
  --service-account /path/to/service-account.json \
  --project your-gcp-project \
  --location global \
  --limit 5
```

### Generate Hinglish versions from approved English answers

```bash
python3 -m pipeline.step5_generate_answer.generate_hinglish_answer \
  --db-path data/bpc_pipeline.db \
  --service-account /path/to/service-account.json \
  --project your-gcp-project \
  --location global \
  --limit 5
```

### Generate schema for approved answers

```bash
python3 -m pipeline.step5_generate_answer.generate_faq_schema --db-path data/bpc_pipeline.db --limit 10
```

### Publish approved answers after schema generation

```bash
export SHOPIFY_STORE_DOMAIN="your-store.myshopify.com"
export SHOPIFY_ADMIN_ACCESS_TOKEN="shpat_or_custom_app_token"
export SHOPIFY_BLOG_ID="gid://shopify/Blog/123456789"

python3 -m pipeline.step7_publish.publish_to_shopify --db-path data/bpc_pipeline.db --limit 5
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
