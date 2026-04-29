# Contentus

Automated FAQ content pipeline for Indian skincare/haircare brands. Generates research-backed, brand-toned answers in English and Hinglish, with structured schema for SEO.

## Brands

Mamaearth, Dr. Sheth's, The Derma Co, Aqualogica, BBlunt

## Pipeline Flow

```
Reddit Posts -> Classify -> Generate Queries -> Approve Queries -> Research Sources -> Generate Answer (2-pass) -> Post-Process -> Hinglish -> Schema -> Publish to Shopify
```

---

## Stage-by-Stage

### 1. Reddit Scraping

- **File**: `scrapers/reddit_scrape.js` + `pipeline/step1_ingest_reddit/import_reddit_posts.py`
- **Trigger**: Manual (UI scrape button) or cron (daily midnight)

**Schema** (`reddit_posts` table):

| Column | Type | Purpose |
|--------|------|---------|
| post_id | VARCHAR PK | Reddit unique post ID |
| subreddit | VARCHAR | Sub name |
| title | VARCHAR | Post title |
| description | TEXT | Post body |
| comments_json | JSON | All comments (deduplicated by comment text) |
| post_score | INT | Upvotes |
| post_created_utc | TIMESTAMP | Reddit post creation date |
| created_at | TIMESTAMP | When we imported it |

**Dedup**: `post_id` is PRIMARY KEY. If same post appears in next run: merge new comments into `comments_json`, update `post_score` if higher. Post row grows richer over runs, never duplicates.

**Cron logic** (daily midnight):
- For each active subreddit, check `last_scraped_at + interval <= now`
- Weekly subs: interval = 7 days
- Monthly subs: interval = 30 days
- Reads `CRON_WEEKLY_MAX_THREADS` (100) and `CRON_MONTHLY_MAX_THREADS` (200) from env
- Passes `last_scraped_at` as cutoff to node script (only fetch posts newer than last scrape)
- First-time scrape (last_scraped_at is NULL): uses full lookback window

**Manual scrape** (UI):
- Global days + threads sliders = session only (reset on page refresh, never persist to DB)
- Per-sub days + threads = session only
- Mode dropdown (weekly/monthly/none) = persists to DB
- Sends session values in request body to `POST /api/scrape`
- Also passes `last_scraped_at` as cutoff

**After scrape completes**:
- UPDATE `subreddits.last_scraped_at` = now
- UPDATE `subreddits.post_count` = COUNT(*)
- AUTO-TRIGGER classification (background thread, non-blocking)

**Non-Reddit sources** (future): Same `reddit_posts`-like table per source. YouTube comments would have `video_id`, `comment_id`, `likes`, `published_at`.

### 2. Classification

- **File**: `pipeline/slot_sheet.py` -> `classify_row()`
- **Trigger**: Auto after scrape (background thread), or `pipeline.cron --job classify`
- **LLM**: Gemini 3.1 Pro

**Schema** (`research` table):

| Column | Stored | UI Filter |
|--------|--------|-----------|
| id (PK) | Yes | - |
| entity | Yes | - |
| sub_entity | Yes | - |
| intent_stage | Yes | - |
| intent_type | Yes | - |
| exact_user_question | Yes | - |
| key_things_mentioned | Yes | - |
| user_expects | Yes | - |
| can_answer | Both true and false | Show only true |
| status | Yes | - |
| source_row_json | Yes | - |
| created_at | Yes | - |

**source_row_json** stores post metadata generically (no foreign keys):
```json
{"source": "reddit", "post_id": "abc123", "post_score": 5, "post_created_utc": 1776148262}
{"source": "youtube", "video_id": "dQw4w9", "comment_id": "Ugz1234", "likes": 12}
{"source": "csv", "file_id": "uploads/batch.csv", "row_number": 42}
```

**Selection from reddit_posts**:
- Find posts where `post_id` not in any `research.source_row_json`
- Order by `post_score DESC, post_created_utc DESC` (popular recent posts first)

**Process**:
1. Call `classify_row(title, description, comments_json)`
2. Gemini returns: entity, sub_entity, intent_stage, intent_type, exact_user_question, key_things_mentioned, user_expects, can_answer
3. One post -> one research row (primary intent only)
4. Insert with `status = 'classified'`, `source_row_json = {post metadata}`
5. Classification is point-in-time (no re-run on comment updates)

**Entities**: sunscreen, moisturiser, shampoo, facewash, ingredients, skin concern, haircare, bodycare
**Intent stages**: Discovery, Interest, Consideration, Evaluation, Troubleshooting, Routine-building, Maintenance, Purchase

**UI**: Research Classification tab shows `can_answer = true` only. All fields editable.

### 3. Query Generation

- **File**: `pipeline/slot_sheet.py` -> `generate_slot_queries()`
- **Trigger**: Daily cron 7am (`pipeline.cron --job queries --limit 20`)
- **LLM**: Gemini 3.1 Pro - clerk-thinking approach with 6 mandatory modifier categories
- **Default limit**: 20 (configurable from UI, persists)

**Selection** (priority ordering):
```sql
WHERE status = 'classified' AND can_answer = 1
  AND NOT EXISTS (SELECT 1 FROM queries WHERE research_id = research.id)
ORDER BY
  post_score >= 2 first (popular posts prioritised),
  post_score DESC,
  post_created_utc DESC (newest first)
```

**Output**: `queries` table (17-30 per research row)
- Query types: main, personalized (8-12), comparison (2-4), freshness (1-2), follow_up (2)
- All inserted with `status = 'pending'`
- Updates `research.status` -> `'queries_generated'`

**6 Mandatory Modifier Categories** (each must appear in at least 1 query):
1. Persona / Life Stage (student, pregnant, menopausal, bride-to-be)
2. Climate / Environment (Mumbai monsoon, Delhi winter, hard water)
3. Routine (beginner, advanced, layering, frequency)
4. Expectation (timeline, side effects, maintenance)
5. Skin Type / Hair Type / Medical (oily, PCOS, post-laser, allergies)
6. Product (texture, pilling, oxidised, application technique)

**Brand Assignment** follows the query's angle, not the user's identity:
- Beginner asking about retinol concentration -> The Derma Co (actives)
- Beginner asking for simple toxin-free routine -> Mamaearth (simple)

### 4. Query Approval

- **Where**: UI (Generated Queries tab) or API
- **Action**: User approves/rejects each query via dropdown
- **Auto-triggers**: Answer generation (Stage 5) immediately in background thread when approved via API
- **Auto-approve cron** (daily 4pm): If no queries were manually approved today, auto-approve yesterday's pending batch
- **Cron fallback**: `pipeline.cron --job answers` for batch processing approved queries

### 5. Source Research

- **File**: `pipeline/step4_research_sources/research_sources.py` -> `research_row_sources()`
- **Trigger**: Called by answer generation (shared per research row)
- **Input**: Research row fields
- **Process**: 8 search queries (Serper API) -> fetch pages -> Gemini extracts claims/experts -> filter by relevance >= 0.3
- **Output**: `sources` table (max 10 per research row) + `source_cache` (90-day TTL)
- **Authority tiers**: tier1 (journals/studies), tier2 (named experts), tier3 (forums - tone only)

**8 Search Angles**:
1. Core query + Indian dermatologist
2. Clinical study / journal evidence
3. Indian context from key_things_mentioned
4. Ingredient science / mechanism
5. Indian climate / skin type
6. Safety / contraindications
7. Brand product pages
8. Routine / application tips

### 6. Answer Generation (Two-Pass)

- **File**: `pipeline/step5_generate_answer/generate_english_answer.py` -> `generate_answer()`

**Pass 1 - Draft with Reasoning** (free text, no JSON constraint):
- LLM plans topics, extracts source data points, picks structure format
- Writes full Shopify HTML answer
- Temperature: 0.3

**Pass 2 - Format + Verify** (JSON output):
- Formats into structured JSON with verification fields
- Self-checks: missing topics, uncited sources, first-person voice, unnamed authority
- Fills gaps before returning
- Temperature: 0.1

**Pass 3 - Post-Process** (rule-based, no LLM):
- `post_process_answer()` - fixes product URLs from DB, flags ingredient conflicts
- Matches invented URLs to real products in `products` table
- Warns if answer tells users to avoid an ingredient the brand sells

**Answer Rules**:
- First sentence: direct answer, no filler, no "Congratulations"
- Every chunk (40-70 words): claim + proof + reasoning in same chunk
- Named experts from sources (never "experts say" or "studies show")
- Tables must have data columns (numbers, %, FDA categories)
- Indian context (Fitzpatrick III-V, monsoon, hard water, Rs pricing)
- Products are examples, not pitches (third-person advisor voice)
- British spelling throughout (moisturiser, colour, favourite)
- Hyphens only (-), never em dash or en dash

**Output**: `answers` table -> `review_status = 'pending_review'`

### 7. Hinglish Generation

- **File**: `pipeline/step5_generate_answer/generate_hinglish_answer.py` -> `generate_hinglish_answer()`
- **Input**: Approved EN answer
- **LLM**: Gemini 3.1 Pro
- **Output**: New row in `answers` with `language = 'hinglish'`, linked via `canonical_answer_id`
- **Rules**: Roman script only, WhatsApp-style EN+HI mix, preserve all structure/numbers/authority references

### 8. Schema Generation

- **File**: `pipeline/step5_generate_answer/generate_faq_schema.py` -> `generate_schema()`
- **Input**: Answer HTML + metadata
- **Output**: `schema_documents` table - FAQPage JSON-LD with:
  - Clean plain text (HTML stripped for `text` field)
  - Structured content (HTML tables -> Table schema, lists -> ItemList)
  - Citations extracted from hyperlinks as WebPage objects
  - WikiData entity anchoring (40+ ingredient/concern mappings)
  - Author metadata (Person schema)
  - dateCreated / dateModified
  - Geo context (Indian regional climate data)

### 9. Publishing

- **File**: `pipeline/step7_publish/publish_to_shopify.py`
- **Routes**: Each brand -> its own Shopify store
- **URL structure**: `<brand>.com/faq/<seo-slug>`
- **Publishes**: HTML body + JSON-LD schema embedded + alternate language link
- **GraphQL**: Shopify Admin API articleCreate mutation
- **Author**: Stored in schema only, not shown on Shopify frontend

### 10. Evaluation (Quality Gate)

Evals run automatically BEFORE content becomes visible in UI. Users never see low-quality queries or answers.

- **File**: `pipeline/step6_evaluate_quality/evaluate_answer.py` + integrated into `pipeline/cron.py`
- **Query checks**: Naturalness (Indian English), modifier coverage (6 categories), brand assignment
- **Answer checks**: Depth, source quality, Indian context, language, actionability
- **Thresholds**: Queries >= 9/10, Answers >= 7/10
- **Max regen attempts**: 2 per item
- **Fallback**: If max attempts reached, publish anyway (imperfect content > no content)

**Query eval flow**:
```
Generate queries (status='evaluating', hidden from UI)
  -> Eval scores >= 9 -> status='pending' (visible in UI)
  -> Eval scores < 9 -> regenerate -> re-eval -> pending or publish at max attempts
```

**Answer eval flow**:
```
Generate answer (review_status='evaluating', hidden from UI)
  -> Eval scores >= 7 -> review_status='pending_review' (visible in UI)
  -> Eval scores < 7 -> delete + regenerate -> re-eval -> pending_review or publish
```

---

## Status Flow

```
research.status:   classified -> queries_generated -> answers_generated
queries.status:    evaluating (hidden) -> pending (visible) -> approved / rejected
answers.review:    evaluating (hidden) -> pending_review (visible) -> approved -> (published_url set)
```

---

## DB Tables

| Table | Purpose |
|-------|---------|
| reddit_posts | Raw scraped posts with grouped comments |
| subreddits | Scrape configuration (mode, last_scraped_at, post_count) |
| research | Classified user questions with source_row_json metadata |
| queries | Generated query pairs (EN + Hinglish + brand + modifiers) |
| sources | Verified web sources with extracted claims |
| source_cache | Cached source lookups (90-day TTL, keyed by entity + sub_entity) |
| answers | EN + Hinglish answers with verification |
| schema_documents | JSON-LD FAQPage schemas |
| products | Brand product catalog (name, url, ingredients) |
| pipeline_config | UI-configurable pipeline limits and settings |

---

## Brand Tone Rules

| Brand | Tone | Owns | Never Owns |
|-------|------|------|------------|
| Mamaearth | Reassuring, simple, ayurveda-meets-science | Beginner education, family-safe, pregnancy, budget | Concentration %, actives mechanism |
| Dr. Sheth's | Dermatology expertise, Indian-skin-aware, melanin-conscious | Indian climate context, pigmentation on brown skin, barrier repair | Generic lifestyle, budget-first |
| The Derma Co | Direct, precise, mechanism-aware, clinical | Actives at concentration level, mechanism, efficacy timelines, protocols | Soft reassurance without reasoning |
| Aqualogica | Fresh, practical, sensorial, climate-smart | Texture/feel, hydration science, daily wearability, monsoon-ready | Clinical safety, mechanism-only |
| BBlunt | Salon-expert, confident, style-forward | Hair texture, styling, salon-grade at home, Indian hair types | Skincare framing, clinical dermatology |

---

## Pipeline Config (UI-configurable)

| Setting | Default | Controls |
|---------|---------|----------|
| `query_gen_limit` | 20 | Research rows to generate queries for per cron run |
| `answer_gen_limit` | 20 | Research rows to generate answers for per cron run |
| `auto_approve_enabled` | true | Whether 4pm auto-approve is active |

**Note**: Limits are per research row, not per query. 20 research rows = ~340 queries = ~340 answers.

Configurable via `GET/PATCH /api/config` or from UI. CLI `--limit` flag overrides DB config when explicitly set.

---

## Running the Pipeline

### Manual

```bash
# Scrape Reddit (checks which subs are due)
python3 -m pipeline.cron --job scrape --limit 50

# Classify Reddit posts
python3 -m pipeline.cron --job classify --limit 20

# Generate queries (with eval gate, reads limit from DB config)
python3 -m pipeline.cron --job queries

# Generate answers (with eval gate, reads limit from DB config)
python3 -m pipeline.cron --job answers

# Auto-approve yesterday's queries if none approved today
python3 -m pipeline.cron --job auto_approve

# All jobs in sequence
python3 -m pipeline.cron --job all --limit 20

# Generate Hinglish + Schema
python3 -m pipeline.run_hinglish_and_schema

# Publish to Shopify
python3 -m pipeline.step7_publish.publish_to_shopify --limit 10
```

### Cron (automated)

```bash
# Midnight - scrape Reddit (checks which subs are due)
0 0 * * * cd /path/to/contentus && python3 -m pipeline.cron --job scrape --limit 50

# 7am - generate queries for top N classified research rows (N from DB config)
0 7 * * * cd /path/to/contentus && python3 -m pipeline.cron --job queries

# 4pm - auto-approve yesterday's queries if none manually approved today
0 16 * * * cd /path/to/contentus && python3 -m pipeline.cron --job auto_approve
```

**Note**: Answer generation is triggered immediately when queries are approved (via UI or auto-approve). The `--job answers` command is a fallback for batch processing.

### API Server

```bash
uvicorn api:app --host 0.0.0.0 --port 8000 --reload
```

### UI

```bash
cd UI && npm run dev
```

---

## Environment Variables

```bash
# Gemini
GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json

# Serper (web search)
SERPER_API_KEY=your_key

# Shopify (per brand)
SHOPIFY_MAMAEARTH_DOMAIN=mamaearth.myshopify.com
SHOPIFY_MAMAEARTH_TOKEN=shpat_xxx
SHOPIFY_MAMAEARTH_BLOG_ID=gid://shopify/Blog/xxx
# (repeat for DRSHETHS, THEDERMACO, AQUALOGICA, BBLUNT)
```

---

## Blog Module

Separate module within the codebase (`/blog/` folder) for generating SEO-optimised blog posts with product recommendations and structured data.

### Source Data

- **Input**: `Blog.csv` (3,847 rows) - columns: Title, URL, Brand, Frequency
- Brand = Shopify store where the blog publishes
- Frequency = search popularity (higher = generate first)
- URLs are reference sources (Reddit, YouTube, articles) - not publish targets

### Blog Generation Pipeline

```
Blog.csv (sorted by frequency DESC)
  -> Title cleaning
  -> Blog content generation (Gemini)
  -> 10 FAQs generation
  -> Product matching + Buy Button widget
  -> Schema generation (all languages)
  -> Hinglish generation
  -> Auto-publish to brand's Shopify store
```

**Rate**: 3 blogs per day maximum

### Title Cleaning (Pre-Generation)

Before sending to Gemini, clean the title:
1. Remove brand names (Dr. Sheth's, The Derma Co, Mamaearth, Aqualogica, Nykaa, Myntra, Amazon)
2. Replace "expert/experts" with "dermatologist/dermatologists"
3. Remove marketplace/social references (Reddit, YouTube, Instagram, Flipkart)
4. Remove promotional phrases ("Buy Online", "At Best Price", "Upto X% Off", "Free Shipping")
5. Preserve: numbers (Top 10, 7 Best), skin concerns, SPF/PA ratings, core intent
6. Update years to 2026

### Blog Content Structure

**Main body** (1000-2000 words):
- Editorial narrative flow with H2/H3 section headings - reads like a well-written article, not a data sheet
- Sections have natural transitions, context, and reader-friendly pacing
- Each H2/H3 section must contain at least one specific data point or named expert citation (not every sentence, but every section earns credibility)
- Structured data breaks up the narrative naturally: comparison tables, listicles, step protocols, decision trees. These are the extractable chunks for AI citability
- Named expert citations with hyperlinks (same sourcing rules as FAQ pipeline)
- Indian context (climate, skin types, pricing, availability)
- Brand tone rules from existing codebase apply
- Products woven naturally as recommendations within the narrative (not appended or pitched)
- For listicle posts (Top X products): recommend from any of our own brands

**10 FAQs section** (embedded within the blog, not separate):
- Q&A section at the bottom of the article, part of the same HTML
- Relevant to the core blog title
- Each answer: 70-100 words, crisp
- Mix of: usage, safety, efficacy, skin-type suitability, ingredient questions
- 1-2 FAQs that naturally lead to product recommendation
- Answers align with brand's existing tone/rules
- FAQ answers follow AI citability rules (claim + proof in same chunk)
- Schema: single BlogPosting with FAQPage embedded within (not separate)

**Product recommendations**:
- LLM picks the most relevant product from brand's catalog based on title/content alignment
- Shopify Buy Button widget embedded per recommended product
- For brand-specific posts: recommend products from that brand
- For listicles: recommend from any of our brands
- Buy Button available for Dr. Sheth's and The Derma Co (storefront tokens ready). Other brands: generate content, skip Buy Button until tokens added

**Internal linking**:
- Link to existing FAQ answers on the same brand's site
- Link to other published blog posts on the same brand's site

### Shopify Buy Button Integration

Automated widget generation per product. Template requires:
- `domain`: brand's Shopify domain (e.g. `dr-sheths.myshopify.com`)
- `storefrontAccessToken`: per-brand token (different from Admin API token)
- `product_id`: Shopify product ID

```
Config per brand:
SHOPIFY_STOREFRONT_TOKENS = {
  "Dr. Sheth's": {"domain": "dr-sheths.myshopify.com", "token": "xxx"},
  "The Derma Co": {"domain": "the-derma-co.myshopify.com", "token": "yyy"},
  ...
}
```

Cross-domain embedding works natively - SDK loads from Shopify CDN, no CORS issues.

### Source Research

Same pipeline as FAQ: Serper API search + Gemini claim extraction. 8 search angles, max 10 sources per blog. Sources cached by topic.

### Blog SEO

Each blog generates:
- **Meta title**: max 60 chars
- **Meta description**: max 155 chars
- **Focus keyword**: extracted from cleaned title
- **SEO slug**: `/blog/<slug>` (English for all language versions)
- **H1/H2/H3 structure**: proper heading hierarchy
- **Schema**: Single BlogPosting JSON-LD with embedded FAQPage for the Q&A section

### Language Output

For each blog, generate 3 versions:
- **English**: primary version
- **Hinglish**: Roman script Hindi+English mix (same rules as FAQ Hinglish)
- **Hindi**: Devanagari script
- Same EN slug for all versions
- Skip non-English/non-Indian language source titles

### Publishing

- Publish to the brand's Shopify store specified in the `Brand` column
- URL: `<brand>.com/blog/<seo-slug>`
- Embed JSON-LD schema in the HTML
- Buy Button widgets embedded inline with product recommendations
- Track in `blog_posts` DB table (not a text file)

### Processing Priority

- Sort by `Frequency` descending (highest search volume first)
- 3 blogs per day
- Skip already-generated titles (check `blog_posts` table)
- Skip non-English/non-Indian language titles

### DB Schema

```
blog_posts table:
  id, title_original, title_cleaned, brand, frequency,
  blog_html_en, blog_html_hinglish, faqs_json,
  seo_slug, meta_title, meta_description, focus_keyword,
  schema_jsonld, products_recommended_json,
  status (generating/pending_review/approved/published),
  published_url, shopify_article_id,
  created_at, updated_at
```

### Cron

```bash
# Daily 8am - generate 3 blogs (highest frequency first)
0 8 * * * cd /path/to/contentus && python3 -m blog.step1_generate_blog.generate_blog --limit 3
```

---

## Tech Stack

- **LLM**: Google Gemini 3.1 Pro Preview (via google.generativeai SDK)
- **DB**: SQLite
- **API**: FastAPI + Uvicorn
- **UI**: React 18 + TypeScript + Vite + Tailwind CSS
- **Scraping**: Playwright (Node.js)
- **Search**: Serper API (Google search)
- **Publishing**: Shopify Admin GraphQL API
- **Schema**: JSON-LD (schema.org FAQPage)
