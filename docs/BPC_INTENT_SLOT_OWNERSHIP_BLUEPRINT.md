# BPC Intent-Slot Ownership Blueprint

For: `Mamaearth` | `Dr. Sheth's` | `The Derma Co` | `Aqualogica`

Status: `Working operating blueprint for MVP`

Purpose:
- prevent brand self-competition
- generate high-signal non-duplicative query coverage
- create answerable slots that are authoritative, personalized, fresh, and localized
- structure content so LLMs can extract, cite, and attribute it correctly

---

## 1. Core Thesis

The right model is `intent-slot ownership`, not `entity ownership`.

Wrong:
- Brand A owns `acne`
- Brand B owns `sunscreen`

Right:
- Brand A owns `acne + evaluation + clinical safety + evidence-heavy lens`
- Brand B owns `acne + gentle suitability + beginner-safe lens`
- Brand C owns `acne + actives/performance + speed lens`
- Brand D owns `sunscreen + texture + climate comfort + daily adherence lens`

The controlling unit is:

`Entity + Intent Stage + Modifier Cluster + Brand Lens + User Decision`

That is the real anti-duplication unit.

---

## 2. What This System Is Trying To Solve

All brands operate in the same broad BPC space, so naive content production creates:
- duplicated FAQs
- weak brand differentiation
- cannibalization across brands
- extractable but conflicting content
- thin query coverage
- weak LLM citation signals

The system must instead:
- deeply understand what users are actually asking
- map adjacent and hidden questions, not just surface keywords
- decide which brand should answer which question variant
- grow content depth through modifiers, not repetitive paraphrases
- ensure answers are extractable and citable

---

## 3. What We Have Learned So Far

### 3.1 Correct Principles Already Covered

- `Intent-slot ownership` is the right framework.
- `Brand angle` is the missing differentiation layer.
- `Intent coverage` matters more than keyword coverage.
- `Chunk-level extractability` matters as much as page-level optimization.
- `Modifiers` are how depth grows without duplication.
- `User journeys are non-linear`.
- `Reddit is good for voice, confusion, and pain-point mining`.
- `Reddit is not the authority source for final answers`.
- `User-query generation` and `answer generation` should be separated.
- `Product pitch belongs in answers, not in synthetic user-query generation`.
- `Citations and authoritative sourcing belong in answer generation`.

### 3.2 Important Critical Corrections

- Do not force one brand to own an entire concern.
- Do not scale by “5 FAQs/day/brand” before governance is stable.
- Do not translate weak or duplicative base slots into Hindi/Hinglish.
- Do not let all brands build the same generic encyclopedia.
- Do not mix user-language generation with branded answer-writing logic.

---

## 4. Brand Operating Profiles

These are working hypotheses and should be reviewed quarterly.

### 4.1 Mamaearth

Core positioning:
- safe
- simple
- nature-inspired
- family-friendly
- toxin-free

Trust architecture:
- safety framing
- accessibility
- beginner ease
- family-safe usage
- certification and ingredient transparency

Best-fit query types:
- beginner education
- daily-use basics
- simple routines
- family-safe scenarios
- pregnancy / kids / first-timers
- minimal routine adherence
- budget-accessible guidance

Should avoid owning:
- highly technical active comparison
- % concentration optimization
- complex contraindication protocols
- mechanism-heavy explanations
- deep melanin science

Tone:
- warm
- reassuring
- accessible
- jargon-light

Best formats:
- direct answer
- beginner checklist
- simple routines
- short FAQ
- simple comparison list

Allowed proof types:
- dermatologist quote
- safety badge / certification
- simple safety claim support
- basic brand-backed evidence

### 4.2 Dr. Sheth's

Core positioning:
- dermatologist-led
- Indian-skin-specific
- melanin-aware
- barrier-conscious
- clinically nuanced

Trust architecture:
- dermatologist heritage
- Indian skin expertise
- melanin-aware positioning
- barrier + protection framing
- climate adaptation for India

Best-fit query types:
- Indian climate / Indian skin nuance
- white-cast issues
- pigmentation and brown skin
- barrier support
- suitability by skin type + concern
- contextual sunscreen logic

Should avoid owning:
- generic lifestyle explainers
- pure actives-mechanism answers with no Indian context
- sensorial texture-first content
- budget-first content

Tone:
- expert but approachable
- nuanced
- culturally aware

Best formats:
- suitability grids
- myth-vs-fact
- clinical comparison tables
- decision trees
- detailed Q&A

Allowed proof types:
- dermatology studies
- skin-of-color references
- brown-skin insights
- expert commentary
- Indian context reasoning

### 4.3 The Derma Co

Core positioning:
- actives-first
- ingredient-led
- concern-solution oriented
- efficacy/performance driven

Trust architecture:
- ingredient mechanism
- concentration transparency
- performance logic
- dermatologist-designed routines
- clinical framing

Best-fit query types:
- concentration questions
- ingredient comparisons
- efficacy / speed / trade-offs
- side effects
- contraindications
- active pairing protocols
- acne protocols

Should avoid owning:
- generic beginner reassurance
- broad family-safe messaging
- texture / feel / glow answers
- regionally nuanced Indian-skin answers where mechanism is not central

Tone:
- direct
- precise
- data-forward
- clinical confidence

Best formats:
- % usage guides
- contraindication matrices
- protocol steps
- ingredient comparison tables
- side-effects grids

Allowed proof types:
- clinical studies
- mechanism explanation
- dermatology references
- concentration science
- product specs

### 4.4 Aqualogica

Core positioning:
- hydration-first
- sensorial
- lightweight daily wear
- glow/dewy comfort
- climate comfort

Trust architecture:
- texture and wearability
- no white cast
- hydrating finish
- compliance and reapplication ease
- humid-climate suitability

Best-fit query types:
- feel / texture / comfort
- humid weather use
- reapplication over makeup
- daily adherence
- glow/dewy finish
- non-sticky/non-greasy use

Should avoid owning:
- deep clinical safety answers
- heavy actives conflicts
- mechanism-heavy side effects
- beginner-basic definitions

Tone:
- fresh
- easy
- practical
- sensorial

Best formats:
- decision trees
- texture matrices
- climate-use guides
- quick routines
- wearability comparisons

Allowed proof types:
- texture reasoning
- product specs
- hydration science at a simple level
- climate adaptation logic
- compliance-focused rationale

---

## 5. Intent Framework

The original 5-stage funnel is useful, but not enough on its own.

### 5.1 Primary Intent Stages

- `discovery`
- `interest`
- `consideration`
- `evaluation`
- `purchase`
- `maintenance`
- `troubleshooting`
- `diagnosis`
- `emotional support`

### 5.2 Secondary User Jobs

- `diagnosis`
- `control`
- `prediction`
- `optimization`
- `personalization`
- `fit`
- `comparison`
- `safety`
- `emotional reassurance`

Examples:
- `Is this purging or breakout?`
  - primary stage: `diagnosis`
  - secondary job: `safety/control`

- `How long should I wait before deciding this works?`
  - primary stage: `evaluation`
  - secondary job: `prediction/optimization`

---

## 6. Modifier System

Modifiers are how content depth grows without duplicating existing slots.

### 6.1 Core Modifier Families

- `skin_type`
  - oily, dry, combination, sensitive, reactive, dehydrated, acne-prone

- `climate_season`
  - Indian summer, monsoon, winter, humid, hot-dry, AC office, pollution-heavy

- `age_life_stage`
  - teen, adult, mature, pregnancy, postpartum, breastfeeding, menopausal

- `severity`
  - mild, moderate, severe

- `usage_frequency_lifestyle`
  - daily, alternate-day, weekly, minimal routine, intensive routine, gym, commute, makeup use

- `price_band`
  - budget, mid-range, premium

- `ingredient_compatibility`
  - with retinol, with vitamin C, with niacinamide, with AHA/BHA, with hydroquinone

- `concern`
  - acne, pigmentation, redness, dryness, dehydration, white cast, barrier damage, dandruff, buildup

- `skin_tone_melanin_context`
  - fair, medium, dark, very dark, brown-skin-specific

- `duration_timeline`
  - new, chronic, 1 week, 4 weeks, 8 weeks, relapse, maintenance

- `outcome_constraint`
  - speed, irritation risk, relapse risk, availability, affordability, adherence

### 6.2 Modifier Rule

A new FAQ slot is only justified if at least one of these changes meaningfully:
- modifier cluster
- user decision
- intent stage
- brand lens
- extractable format
- evidence payload

If only wording changes, it is not a new slot.

---

## 7. What Users Are Actually Solving

Most people are not just asking:
- “What product should I use?”

They are usually solving these deeper jobs:
- `Diagnosis`: What is happening?
- `Control`: What should I do or stop?
- `Prediction`: What will happen next?
- `Optimization`: What is the fastest/safest path?
- `Personalization`: Why is my case different?

### 7.1 Repeated User Anxiety Buckets

These emerged as major repeated patterns:

1. `Is this normal or is something wrong with me?`
2. `Am I using this correctly?`
3. `Is it worth it vs alternatives?`
4. `Why is nothing working for me?`
5. `Barrier vs actives confusion`
6. `Side effects vs results trade-off`
7. `Aging anxiety + realism`
8. `Hidden triggers / root cause confusion`
9. `Access + affordability constraints`
10. `Outcome expectations vs reality`
11. `Am I making it worse without realizing?`
12. `What should I stop doing?`
13. `Order, combinations, and conflicts`
14. `Personal identity + lifestyle context`
15. `Trust collapse`
16. `Speed vs safety trade-off`
17. `Relapse + maintenance`
18. `Edge cases / exceptions`
19. `Social + emotional layer`
20. `Comparison traps`
21. `Meta-questions: how do I think systematically?`

This means thread analysis and slot creation must preserve:
- emotional friction
- uncertainty
- personal context
- conflicting advice
- adjustment loops

---

## 8. Query Fan-Out Logic

Query fan-out is central to this system.

Example:
`Salicylic acid for acne`

Likely fan-out branches:
- diagnosis: `Is my acne even suitable for salicylic acid?`
- fit: `Is salicylic acid better for oily vs dry skin?`
- safety: `Will it damage my barrier?`
- usage: `How often should I use it?`
- optimization: `What % works fastest?`
- prediction: `When will I see results?`
- personalization: `Why didn’t it work for me?`

This means slot design should anticipate adjacent branches, not just one core query.

---

## 9. Ownership Assignment Rules

### 9.1 Primary Decision Logic

When deciding primary ownership:

- `Mamaearth`
  - beginner-safe
  - accessible
  - family-friendly
  - reassurance-first

- `Dr. Sheth's`
  - Indian skin
  - melanin-aware
  - barrier and protection nuance
  - clinical but contextual

- `The Derma Co`
  - ingredient mechanism
  - efficacy
  - concentration
  - contraindication
  - protocol logic

- `Aqualogica`
  - feel
  - texture
  - climate comfort
  - daily adherence
  - hydration-led usage

### 9.2 Overlap Rule

Overlap is acceptable only if structured:
- one brand owns the deep answer
- others may mention the generic point lightly
- secondary mentions must not become competing depth

### 9.3 Disallowed Ownership

Examples:
- The Derma Co should not own `best sunscreen for beginners`
- Aqualogica should not own `salicylic acid side effects`
- Mamaearth should not own `optimal salicylic acid concentration`
- Dr. Sheth's should not own `dewy finish texture explanation`

### 9.4 Ownership Must Happen After Dedupe

Correct order:
1. generate candidate questions
2. normalize and dedupe
3. assign ownership

Not:
1. assign ownership to broad themes
2. generate uncontrolled depth

---

## 10. Dedupe Rule

Two queries are the same slot if they share the same:
- `entity`
- `intent stage`
- `modifier cluster`
- `user decision`

Example:
- `Can I use sunscreen every day?`
- `Should sunscreen be used daily?`

These are one slot.

Dedupe must happen before:
- translation
- ownership
- answer generation

---

## 11. Extractable Format Strategy

Every strong answer should include at least one extractable format.

Preferred formats:
- `direct answer`
- `comparison table`
- `suitability grid`
- `contraindication matrix`
- `myth vs fact`
- `decision tree`
- `% usage guide`
- `routine protocol steps`

Why this matters:
- LLM retrieval often happens at chunk level
- tables and scoped blocks are easier to extract and cite
- multimodal parity increases retrieval opportunities

---

## 12. Evidence and Authority Strategy

User-generated questions do not need citations.
Answers do.

### 12.1 Source Tiers

Tier 1:
- clinical studies
- dermatology journals
- evidence-based medical references
- ingredient safety databases

Tier 2:
- official brand pages
- dermatologist/founder content
- product specifications

Tier 3:
- Reddit and other UGC
  - use only for voice, pain-point mining, phrasing, and constraints
  - not for final authority

### 12.2 Claim Policy by Brand

- `Mamaearth`
  - simple safety and gentle use claims
  - avoid mechanism-heavy authority

- `Dr. Sheth's`
  - dermat-backed nuance, barrier, melanin, climate

- `The Derma Co`
  - mechanism, concentration, contraindications, efficacy

- `Aqualogica`
  - texture, hydration, climate wearability, adherence

### 12.3 Answer-Layer Citation Requirements

Every answer slot should define:
- `citation_required`
- `authoritative_source_required`
- `allowed_source_types`
- `medical_review_required`

High-risk categories needing stronger evidence:
- pregnancy
- breastfeeding
- medicines / medical conditions
- side effects
- contraindications
- severe irritation / barrier damage

---

## 13. Product Pitch Policy

Product mention belongs in the `answer layer`, not the `user-query layer`.

### 13.1 Do Not Do This

Do not inject product pitch into synthetic user questions.

Wrong:
- unnatural brand-led user queries
- promotional query generation

### 13.2 Do This Instead

In answers:
- direct answer first
- evidence second
- practical guidance third
- subtle product mention only where appropriate

### 13.3 40% Product Mention Principle

This should not mean:
- 40% of all answers must pitch products

Better interpretation:
- up to ~40% of `eligible` answer slots can include subtle product suggestions

Best candidates:
- purchase
- consideration
- evaluation
- routine-building
- troubleshooting with replacement/format guidance

Avoid or minimize in:
- pregnancy
- medicines
- contraindications
- severe safety questions
- emotional-support questions

Each answer slot should carry:
- `pitch_allowed`
- `pitch_intensity`
- `product_mention_style`

---

## 14. Language Strategy

Content can exist in:
- English
- Hinglish
- Hindi

Rule:
- translation is downstream
- translation does not create a new slot
- the canonical slot should be established first

Do not multiply weak content via translation.

Best order:
1. define slot
2. dedupe slot
3. assign ownership
4. write strong English canonical answer
5. translate into Hinglish / Hindi

---

## 15. Pipeline Architecture

This is the current recommended structure.

### Phase 1: Reddit / Community Extraction

Purpose:
- capture real user language
- capture confusion, constraints, tangents, and hidden needs

Output:
- raw Reddit CSVs
- post + comment data

### Phase 2: Flat Understanding Table

Purpose:
- human-readable user-understanding layer
- preserves exact user tone
- summarizes what users are really asking

Recommended columns:
- `Product category`
- `Entity / theme`
- `Intent stage`
- `Intent type`
- `Exact user tone (EN)`
- `Exact user tone (Hinglish)`
- `What user is really asking`
- `What they expect in answer`
- `Core query`
- `Fan-out branches`
- `Modifiers`

This table is for:
- user understanding
- clustering
- strategy review
- not final publishing

### Phase 3: Slot-Ready Structured Output

Purpose:
- operational production table
- feed query generation and answer generation

Recommended fields:
- `slot_id`
- `entity`
- `sub_entity`
- `intent_stage`
- `secondary_job`
- `modifier_cluster`
- `user_job`
- `primary_prompt`
- `normalized_q`
- `dedupe_key`
- `risk_level`
- `ownership_candidate`
- `answer_format`
- `evidence_needed`
- `pitch_allowed`
- `authoritative_source_required`

### Phase 4: Query Generation

For each `slot_id`, generate under one primary prompt cluster:
- `core_queries`
- `comparison_queries`
- `side_effect_queries`
- `availability_queries`
- `dermat_clinical_trust_queries`
- `purchase_queries`
- `support_faq_queries`

Then generate fan-outs per query:
- reformulation
- related
- implicit_intent
- comparative
- entity_expansion
- personalized

English and Hinglish should be separate.

### Phase 5: Answer Generation

For each approved slot:
- write answer in assigned brand lens
- use correct extractable format
- include evidence and citations
- apply product pitch only if allowed

### Phase 6: Translation

Translate canonical approved answers into:
- Hinglish
- Hindi

### Phase 7: Refresh / Review

Each answer should include:
- freshness_date
- next_review_date
- evidence sources
- review status

---

## 16. How Information Should Be Structured When Running The Pipeline

This is the most important operational section.

### 16.1 Input Layer: Raw Source

Artifacts:
- Reddit scrape CSV
- manual research
- phase 2 flat understanding table
- brand pages / evidence links

This layer is messy by design.

### 16.2 Understanding Layer

Artifact:
- flat understanding table

This is where you preserve:
- user wording
- hidden needs
- emotional framing
- expectations
- modifiers

### 16.3 Normalization Layer

Convert understanding rows into structured slots.

For every row:
- choose one `entity`
- define one `sub_entity`
- define one `primary prompt`
- define one `normalized_q`
- attach modifiers
- attach primary intent stage + secondary job

### 16.4 Dedupe Layer

Before ownership:
- compare entity
- compare intent
- compare modifier cluster
- compare user decision

If same, merge into one slot.

### 16.5 Ownership Layer

After dedupe:
- assign `ownership_candidate`
- assign `blocked_brands`
- assign `secondary_mentions_allowed`
- assign `preferred_formats`
- assign `evidence_needed`

### 16.6 Query-Family Generation Layer

Within one `slot_id`, generate grouped query families:
- core
- comparison
- side effects
- availability
- dermat/clinical trust
- purchase
- support FAQ

### 16.7 Answer Layer

For each chosen query:
- answer in the brand’s approved style
- use approved evidence types
- structure answer for extraction
- include subtle product mention only if appropriate

### 16.8 Publication Layer

Attach:
- metadata
- schema
- freshness dates
- translation lineage
- canonical URL relationships

---

## 17. MVP Scope: What Is Actually Needed Now

Not everything needs to be industrialized on day 1.

### 17.1 Must-Have For MVP

- one-entity pilot
- brand lens map
- understanding table
- dedupe rule
- slot sheet
- ownership logic
- answer evidence policy

### 17.2 Good to Have, But Can Be Lighter

- giant standalone modifier taxonomy sheet
- giant manual ownership matrix
- full publication-state tracker

### 17.3 Best MVP Entity

Recommended pilot:
- `sunscreen`

Why:
- rich modifier space
- high Indian context relevance
- strong differences across the four brands
- supports discovery through purchase
- includes safety, white cast, climate, reapplication, and adherence

---

## 18. Example Working Slot Logic

### Example A

Query:
`Is sunscreen safe with salicylic acid?`

Decomposition:
- entity: sunscreen
- stage: evaluation
- modifier cluster: acne treatment compatibility
- user decision: can I use these safely together?

Ownership:
- primary: `The Derma Co`
- secondary mention: `Dr. Sheth's`

Format:
- contraindication matrix
- protocol steps

Evidence:
- clinical study
- dermatology protocol reference

### Example B

Query:
`Best sunscreen for oily skin in humid weather`

Decomposition:
- entity: sunscreen
- stage: interest
- modifier cluster: oily skin + humid weather
- user decision: what texture/type should I choose?

Ownership:
- primary: `Aqualogica`
- secondary mention: `Dr. Sheth's`

Format:
- decision tree
- texture guide

Evidence:
- product specification
- climate reasoning
- compliance logic

---

## 19. Flat Understanding Table vs Slot Table

You decided to keep two tables.
That is the right structure.

### Output A: Flat Understanding Table

Use for:
- preserving user voice
- understanding the problem
- identifying tangents and pain points

### Output B: Slot-Ready Structured Output

Use for:
- dedupe
- ownership
- answer generation
- evidence assignment
- format assignment

Keep them separate.
Do not collapse them too early.

---

## 20. Weekly Query Generation Workflow

Recommended cycle:

1. choose entity
2. collect / review fresh user inputs
3. update understanding table
4. normalize into candidate slots
5. dedupe
6. assign ownership
7. prioritize high-signal missing slots
8. generate answers
9. QA evidence + format + duplication
10. publish / translate / review

---

## 21. Final Operating Rules

### 21.1 Never let one brand own an entire concern

Own:
- question territory
- modifier-rich user decisions

Not:
- generic concern categories

### 21.2 Never translate before dedupe

Translation multiplies duplication if governance is weak.

### 21.3 Never let product pitch contaminate user-query generation

Product pitch belongs in answer generation only.

### 21.4 Never rely on Reddit as evidence

Use Reddit for:
- wording
- pain points
- objections
- contextual confusion

Do not use it for:
- medical truth
- safety truth
- contraindication authority

### 21.5 Never publish a slot without a clear owner, evidence expectation, and extractable format

These three are mandatory:
- owner
- evidence
- format

---

## 22. Suggested Next Steps

1. finalize one canonical `sunscreen` pilot slot sheet
2. encode brand guardrails in generation prompts and validation
3. convert flat understanding rows into structured slots
4. generate grouped query families under one slot_id
5. add answer-layer evidence and product-pitch policy
6. produce first 8-12 high-signal answers
7. only then expand to Hindi / Hinglish at scale

---

## 23. Short Summary

This system should be run as:

`community language -> understanding table -> normalized slot -> dedupe -> ownership -> grouped query generation -> evidence-backed answer -> translation -> refresh`

The most important thing to preserve is:
- non-duplicative slot ownership
- brand-safe answer logic
- extractable, citable answer structure

The most important thing to avoid is:
- brand-first FAQ sprawl
- uncontrolled translation scaling
- product-led synthetic query generation
- weak evidence under strong claims

