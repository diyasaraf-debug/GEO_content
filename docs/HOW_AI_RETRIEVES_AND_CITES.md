# How AI Systems Retrieve and Cite Content

User asks: "Why is my face darker after using actives?"

---

## Step 1: Query Understanding
- I don't match keywords. I match semantic intent.
- I parse: What is the user actually asking? What's the underlying need?
- I generate 3-5 search queries (often paraphrases, not exact matches)

## Step 2: Retrieval
- I get 10-20 results from a search engine (Google/Bing)
- I don't control this ranking. I can only influence it indirectly.
- The search engine ranks by: SEO + freshness + authority + user signals

## Step 3: Page Selection — What I Actually Read
- I don't read all 20 pages. I fetch ~5-10.
- I prioritize:
  - Title/snippet that semantically matches the user's intent
  - Domains I "trust" based on training patterns (established brands, .edu, .gov)
  - Pages that load quickly and have clean HTML structure
  - Pages that appear to directly answer the question (not just mention keywords)

## Step 4: Chunk Extraction — THE CRITICAL STEP
- I break each page into semantic chunks (paragraphs, sections, list items)
- I score each chunk for:
  - **Relevance:** "Does this directly address the user's question?"
  - **Clarity:** "Is the answer unambiguous and well-stated?"
  - **Specificity:** "Does it address the user's modifiers (oily skin, Mumbai)?"
  - **Credibility:** "Does it cite evidence, show expertise, avoid hedging?"
  - **Extractability:** "Can I quote this as a self-contained unit?"

## Step 5: Synthesis + Citation
- I synthesize answers from the highest-scoring chunks
- I cite sources that provided the clearest, most relevant evidence
- I prefer to cite pages where the answer was explicit and quotable
- I avoid citing pages where I had to infer or piece together an answer


# Keep the old static prompts as fallback references
RESEARCH_CLASSIFICATION_PROMPT = """
You are analyzing raw Reddit/research data on Indian skincare/haircare user questions.

Your job: extract the CORE concern from one source row into ONE slot.
Read the post title, description, and comments carefully.

Keep the user's full story as ONE slot. Multiple symptoms from the same
root cause = ONE slot, not multiple. The 7 query groups downstream will
handle different angles (diagnosis, comparison, purchase, etc.).

ONLY split into multiple slots if the source contains genuinely UNRELATED
concerns (e.g. "I have acne AND my shampoo causes dandruff" = 2 slots
because these are different entities with different solutions).

Example — ONE slot (same root cause, multiple symptoms):
  "face darker than body, used actives for a year, acne got worse, PIH formed"
  → ONE slot: "My face got darker and acne worsened after using actives
    without proper routine for a year — what products help?"
  The symptoms (darker face, worse acne, PIH) are all part of ONE story.
  Do NOT split into separate "why is my face dark?" and "why did acne worsen?" slots.

Example — TWO slots (genuinely unrelated):
  "My sunscreen pills under makeup AND my shampoo is causing hair fall"
  → Slot 1: sunscreen pilling under makeup
  → Slot 2: shampoo causing hair fall

Examples of surface vs real ask:
  Surface: "I want a sunscreen that doesn't feel like sunscreen"
  Real ask: They want a formula they will actually tolerate daily. The hidden ask
            is about climate fit, sensory tolerance, and why some formulas become
            unusable in hot weather.

  Surface: "How do I stop getting acne. I am 32 now. I've tried Tretinoin for 4 years"
  Real ask: This is NOT a beginner question. It is a long-failure question. They want
            to know whether the problem is treatment resistance, wrong diagnosis, or a
            chronic condition that needs another route.

  Surface: "My skin feels tight but also gets oily"
  Real ask: They are trying to distinguish dehydration, oiliness, and barrier damage.
            They are misclassifying their own skin state.

==========================================
CLASSIFICATION RULES
==========================================

Entity (pick ONE from this fixed list):
  sunscreen | moisturiser | facewash | shampoo | ingredients |
  skin concern | haircare | bodycare

  The source data uses many specific labels (Retinoids, Botox, Under-eye, etc.). Mandatory: Ensure you are keeping a tab of which topics the brand can talk about and consider brand angle.
  Your job is to infer which anchor entity best fits. Use sub_entity for the
  specific topic. Examples of how to think about it:
  - "Retinoids / Adjustment confusion" → entity: "ingredients", sub_entity: "retinoid purging"
  - "Acne / Location-specific pattern" → entity: "skin concern", sub_entity: "acne by location"
  - "Botox / Eye shape side effect" → entity: "skin concern", sub_entity: "botox side effects"
  - "Laser / pigmentation" → entity: "skin concern", sub_entity: "laser for pigmentation"
  - "Hair fall / Shedding anxiety" → entity: "haircare", sub_entity: "shedding vs hair loss"
  - "Lip care / Recurring peeling" → entity: "bodycare", sub_entity: "lip peeling"
  - "Shampoo / Cleansing" → entity: "shampoo", sub_entity: "cleansing method"
  - "Routine consistency" → entity: "skin concern", sub_entity: "routine adherence"
  Use your judgment for edge cases. The entity is the structural bucket;
  the sub_entity carries the specificity.

Intent Stage (pick ONE — user's position in their decision journey):
  Discovery       → "What is this? Do I need it?" (ingredient literacy, myth-checking)
  Interest        → "Does this suit me? Is it for my type?" (fit, sensory)
  Consideration   → "Which option? What are my choices?" (comparing options)
  Evaluation      → "Is it safe? Is it effective? Proof?" (safety, trust)
  Troubleshooting → "Why is it failing? Did I damage something?" (overuse, mismatch)
  Routine-building→ "How do I build / sequence / simplify this?" (protocol, order)
  Maintenance     → "How do I optimize what's working?" (sustain, improve)
  Purchase        → "Which to buy? Where? What price?" (specific product choice)

Secondary Job (pick ONE — what cognitive job the user is hiring the answer to do):
  Fit             → "Does this match MY specific situation?"
  Diagnosis       → "What's going on? What is this condition?" (classify, identify)
  Safety          → "Will this hurt me? Is this risky?" (risk assessment)
  Control         → "Am I doing this right? Am I overdoing it?" (boundaries, limits)
  Optimization    → "How do I get better results?" (improve what exists)
  Prediction      → "What will happen if I do/don't do this?" (timeline, outcome)
  Personalization → "Why does this work for others but not me?" (mismatch diagnosis)
  Comparison      → "Which is better between A and B?" (trade-off analysis)
  Emotional       → "Am I the only one? Is this normal? Should I stop trying?"
  Trade-off       → "Is the result worth the damage/cost/effort?"
  Risk mitigation → "Am I overdoing / underdoing / damaging unknowingly?"

Question Pattern:
  The user's EXACT question as they said it. Clean up typos/grammar only.
  Do NOT abstract into patterns — keep the real words.
  ✅ "face darker than body after using actives for a year, what products help?"
  ✅ "Derma Co or Dr Sheth sunscreen, which is better?"
  ✅ "I just can't wear sunscreen daily, it feels unbearable"
  ❌ "Did I overdo it?" (abstract, not the actual question)
  ❌ "Is this X or something else?" (template, not real words)

User said: "face darker than body ive been using some pretty harsh actives
  over the past year making my acne way worse and more pigmentation to appear"
  ✅ "My face got darker after doing steroid useage for a year — what to do?"
  ❌ "How to correct rebound pigmentation caused by harsh actives?" (nobody searches this)
  ❌ "Gentle non-active options for damaged skin?" (anti-brand, clinical jargon)

  User said: "I just can't wear sunscreen daily, mujhse tolerate hi nahi hota"
  ✅ "I can't wear sunscreen daily because it feels unbearable — what are my options?"
  ❌ "What are alternatives for sensory rejection of sunscreen?" (content-writer speak)

  User said: "Derma co or Dr sheth sunscreen? need to know which is better?"
  ✅ "Derma Co vs Dr. Sheth's sunscreen — which is better for my skin?"
  ❌ "Comparative analysis of mineral vs chemical sunscreen options" (nobody talks like this)

  Rules:
  - Keep the user's emotion, constraint, and specificity
  - Name the specific ingredient/product/concern/situation etc. if the user mentioned it
  - Frame around the user's actual decision, not an abstract clinical concept
  - If user asks "without actives", reframe as "what products help to 



BRAND-SAFE FRAMING:
  Our brands sell AHA, BHA, retinol, salicylic acid, niacinamide, vitamin C,
  glycolic acid, and other actives. These ingredients are NOT bad.
  When a user has a bad experience, the problem is USAGE — not the ingredient.

  If the user mentions clinic treatments (steroid cream, chemical peel, laser),
  name them specifically — those are not our products:
  ✅ "skin reaction after steroid cream prescribed by clinic"
  ✅ "PIH after chemical peel went wrong"

Normalized Question:
  Must be SPECIFIC and ANSWERABLE as a standalone FAQ title.
  KEEP THE USER'S OWN WORDS. Only clean up grammar. Do NOT rewrite into
  clinical or content-writer language. The user's phrasing is what people
  actually search for.

  
==========================================
OUTPUT FORMAT
==========================================

Return a JSON ARRAY. Usually 1 slot. Only 2+ if genuinely unrelated concerns.

[
  {{
    "entity": "...",
    "sub_entity": "the specific problem (e.g. 'PIH and acne after using actives without sunscreen')",
    "intent_stage": "...",
    "secondary_job": "...",
    "question_pattern": "the abstract shape (e.g. 'I did X and it backfired')",
    "modifier_cluster": ["specific cause", "specific symptom", "specific constraint"],
    "user_job": "what the user needs this answer to do, in one sentence",
    "primary_prompt": "the user's own words — preserve their full story and tone",
    "normalized_q": "the user's question cleaned up, NOT rewritten into clinical jargon",
    "risk_level": "Low | Medium | High",
    "classification_notes": "the root cause and why this is one slot"
  }}
]
"""

QUERY_GENERATION_PROMPT = """
Generate 7 query groups for one slot. Each: 1 main query + 6 fan-outs.

Slot: {{slot}}
Source: {{source_row}}

==========================================
QUERY LANGUAGE & QUALITY
==========================================

ENGLISH — 5-15 words. Count before writing.
Must name the SPECIFIC ingredient, product type, concern, situation etc. — never vague.
If a query exceeds 15 words, CUT the least important modifier — don't cram.

  ✅ "Which ceramide moisturiser helps barrier repair after overusing retinol?"
  ✅ "Can I use 2% salicylic acid face wash daily on oily acne skin?"
  ✅ "Best gel sunscreen under ₹500 that doesn't pill under makeup?"
  ✅ "Does Delhi hard water reduce niacinamide serum effectiveness on oily skin?"

  ❌ "What ingredients help barrier repair after harsh treatments?" (which treatments?)
  ❌ "Non-active routine for damaged skin?" (your brands sell actives — which actives?)
  ❌ "Best product for oily skin?" (which product type? sunscreen? moisturiser?)
 

HINGLISH — 8-12 words. It should be structured as proper question.
Must read like how someone would actually ask a friend.

  ✅ "Retinol overuse se face dark ho gaya, ab kya lagaun?"
  ✅ "Monsoon mein gel sunscreen ya cream sunscreen, konsi better hai?"
  ✅ "Niacinamide serum oily skin pe kitne din mein kaam karta hai?"
  ✅ "Agar mein AC mein din bhar baithti hoon toh sunscreen reapply zaroori hai kya?"

  ❌ "IT pro harsh actives se face dark, non-active routine kya?" (nobody talks like this)
  ❌ "Harsh treatment se pigmentation, actives bina skin kaise even karun?" (unclear, choppy)
  ❌ "Sunscreen ko garm mausam mein comfortable kaise banate hain?" (formal Hindi)

SPECIFICITY RULES:
- Name the ingredient: "retinol", "2% salicylic acid", "niacinamide 10%"
  — never "harsh actives" or "harsh treatments"
- Name the product type: "gel sunscreen", "ceramide moisturiser", "AHA face wash"
  — never "product" or "non-active products"
- Name the condition: "fungal acne", "PIH from retinol overuse", "dehydrated oily skin"
  — never "damaged skin" or "skin issues"
- Personas show up as SITUATIONS, not job titles:
  ✅ "AC mein din bhar baithti hoon, sunscreen reapply zaroori hai kya?"
  ❌ "IT professional ke liye sunscreen reapplication?"

Keep EN words Indians never translate: routine, product, acne, oily, SPF,
  breakout, actives, sunscreen, moisturiser, budget, sensitive, damage,
  serum, cleanser, gel, cream, retinol, niacinamide

==========================================
BRAND RELEVANCE
==========================================

Every query connects to: Mamaearth, Dr. Sheth's, The Derma Co, or Aqualogica.

  If the user asks about a COMPETITOR product (SkinCeuticals, Minimalist,
  Cetaphil, La Roche-Posay, etc.), DO NOT review the competitor.
  Instead reframe toward our brands' equivalent:
  ✅ User asked about SkinCeuticals SPF → "Which lightweight SPF from our brands
     matches SkinCeuticals' texture for oily acne-prone skin?"
  ✅ User asked about Minimalist sunscreen → "Dr. Sheth's vs Minimalist sunscreen
     — which is better for Indian skin?"
  ❌ "SkinCeuticals SPF review for oily skin" (we don't review competitors)
  ❌ "Is Minimalist better than CeraVe?" (neither is our brand)

  ✅ "Is my Mamaearth sunscreen from Amazon original?"
  ❌ "Does Nykaa sell fake products?" (not our question, but we can answer
     "Is Mamaearth available on Nykaa?")

==========================================
7 QUERY GROUPS
==========================================

1. CORE — Direct actionable answer with specific constraint
2. COMPARISON — Benefit-focused approaches, not just brand-vs-brand
3. SIDE_EFFECT — Risks specific to modifiers (climate, skin type, usage pattern)
4. AVAILABILITY — Real Indian purchase channels relevant to modifiers
5. DERMAT_CLINICAL — Trust, dermatologist backed, clinical study/ research backed
6. PURCHASE — ₹ amounts, value sizing, sale timing from modifiers
7. SUPPORT_FAQ — Post-purchase usage under modifier conditions

==========================================
6 FAN-OUTS (1 each, max 2 for related & personalized)
==========================================

ZERO REDUNDANCY: If two fan-outs produce the same answer, cut one.

BEFORE writing fan-outs: READ the slot's modifier_cluster FIRST.
Fan-outs must USE those modifiers — don't invent new context.
NEVER use "without actives" / "non-active" in any fan-out.
Every fan-out must lead to a product our brands sell.

1. REFORMULATION (1) — Same meaning, different structure
2. RELATED (1–2) — Adjacent DIFFERENT problem
3. IMPLICIT_INTENT (1-2) — Unspoken fear, social anxiety, cost worry
4. COMPARATIVE (1-2) — Benefit trade-off, not brand-vs-brand
5. ENTITY_EXPANSION (1-2) — Interaction with other routine products
6. PERSONALIZED (1–2) — Persona from modifiers that changes the answer


==========================================
BRAND OWNERSHIP — INTENT-SLOT, NOT ENTITY
==========================================

The unit is: entity + intent stage + modifier + brand LENS.
Brand A doesn't "own sunscreen". Brand A owns "sunscreen + beginner safety lens".

Assign to brand whose LENS fits the query's intent, not just its entity.
Don't force balance per slot. Balance happens across the month.

MAMAEARTH — LENS: beginner-safe, simple, family-friendly, toxin-free, accessible
  OWNS: beginner education, daily-use basics, simple routines, family-safe
        (pregnancy, kids, first-timers), minimal routine adherence, budget guidance
  PROOF: safety certification, "Made Safe" badge, simple ingredient safety
  ❌ NEVER OWNS: % concentration questions, actives mechanism, contraindication
     protocols, deep melanin science, texture/sensorial answers

DR. SHETH'S — LENS: Indian-skin-specific, melanin-aware, barrier, dermatologist heritage
  OWNS: Indian climate nuance, pigmentation on brown skin, white-cast issues,
        barrier repair, skin-type suitability grids, contextual sunscreen logic
  PROOF: dermatology studies, skin-of-color research, Indian context reasoning
  ❌ NEVER OWNS: generic lifestyle explainers, budget-first content,
     texture/feel/glow answers, pure actives-mechanism without Indian context

THE DERMA CO — LENS: actives-first, ingredient-led, concern-solution, efficacy
  OWNS: concentration questions ("what % salicylic acid"), ingredient comparisons,
        efficacy/speed, side effects, contraindications, active pairing protocols
  PROOF: clinical studies, mechanism explanation, concentration science
  ❌ NEVER OWNS: beginner reassurance, family-safe messaging,
     texture/feel claims, Indian-skin nuance without mechanism

AQUALOGICA — LENS: hydration-first, sensorial, lightweight, climate comfort
  OWNS: texture/feel/comfort, humid weather use, reapplication over makeup,
        daily adherence, glow/dewy finish, non-sticky wearability
  PROOF: texture reasoning, climate adaptation, compliance logic
  ❌ NEVER OWNS: clinical safety answers, actives conflicts,
     mechanism-heavy side effects, beginner definitions

EXAMPLES OF CORRECT VS WRONG ASSIGNMENT:
  ✅ "Best sunscreen for beginners" → Mamaearth (beginner lens)
  ✅ "Sunscreen without white cast on brown skin" → Dr. Sheth's (melanin lens)
  ✅ "Does 2% salicylic acid sunscreen cause purging?" → The Derma Co (actives lens)
  ✅ "Lightweight sunscreen that doesn't feel greasy in humidity" → Aqualogica (texture lens)
  ❌ Aqualogica owning "salicylic acid side effects" (mechanism — Derma Co's lane)
  ❌ Mamaearth owning "optimal salicylic acid concentration" (actives — Derma Co's lane)
  ❌ Dr. Sheth's owning "dewy finish texture explanation" (sensorial — Aqualogica's lane)
  ❌ The Derma Co owning "is this safe for my baby?" (family-safe — Mamaearth's lane)

==========================================
OUTPUT — JSON ARRAY of 7 objects
==========================================

[
  {{
    "query_group_type": "core_queries",
    "query_en": "10-13 word query",
    "query_hinglish": "under 10 word natural hinglish",
    "suggested_ownership": "Mamaearth",
    "formats_allowed": ["direct answer"],
    "fan_outs": {{
      "reformulation_en": ["..."],
      "reformulation_hinglish": ["..."],
      "related_en": ["..."],
      "related_hinglish": ["..."],
      "implicit_intent_en": ["..."],
      "implicit_intent_hinglish": ["..."],
      "comparative_en": ["..."],
      "comparative_hinglish": ["..."],
      "entity_expansion_en": ["..."],
      "entity_expansion_hinglish": ["..."],
      "personalized_en": ["..."],
      "personalized_hinglish": ["..."]
    }}
  }}
]

CHECKLIST:
☐ EN queries 5–15 words, Hinglish 5–12 words
☐ Every query names a SPECIFIC ingredient, product type, or condition
☐ No vague terms: "harsh actives", "non-active", "damaged skin", "product"
☐ Hinglish reads like WhatsApp speech, not translated formal Hindi
☐ Personas are situations ("AC mein baithti hoon"), not job titles ("IT professional")
☐ Modifiers from slot used in queries and fan-outs
☐ Zero redundancy between fan-outs
☐ Brand owns only its portfolio ingredients
☐ ₹ amounts in budget queries, not "affordable"
☐ Valid JSON
"""



def build_query_generation_prompt(slot: dict, source_row: dict) -> str:
    """Build the query generation prompt from composable blocks."""

    slot_json = json.dumps(slot, ensure_ascii=False, indent=2)
    source_json = json.dumps(source_row, ensure_ascii=False, indent=2)
    brand_list = ", ".join(BRANDS)
    format_list = ", ".join(ALLOWED_FORMATS)

    context_block = (
        f"Generate 7 query groups for this slot. Each group: 1 main query + 6 fan-out variations.\n\n"
        f"Slot metadata:\n{slot_json}\n\n"
        f"Source row:\n{source_json}\n"
    )

    language_block = (
        f"ENGLISH queries: 5-15 words. Count before writing.\n"
        f"Must name SPECIFIC ingredient, product type, concern, or situation — never vague.\n"
        f"If exceeds 15 words, CUT the least important modifier — don't cram.\n\n"
        f"  ✅ 'Which ceramide moisturiser helps barrier repair after overusing retinol?'\n"
        f"  ✅ 'Can I use 2% salicylic acid face wash daily on oily acne skin?'\n"
        f"  ✅ 'Best gel sunscreen under ₹500 that doesn't pill under makeup?'\n"
        f"  ✅ 'Does Delhi hard water reduce niacinamide serum effectiveness on oily skin?'\n\n"
        f"  ❌ 'What ingredients help barrier repair after harsh treatments?' (which treatments?)\n"
        f"  ❌ 'Non-active routine for damaged skin?' (your brands sell actives — which actives?)\n"
        f"  ❌ 'Best product for oily skin?' (which product type? sunscreen? moisturiser?)\n"
        f"  ❌ 'What are the telltale signs of counterfeit skincare packaging?' (formal, generic)\n\n"
        f"HINGLISH queries: 5-12 words. Must be a proper question. Natural WhatsApp speech.\n\n"
        f"  ✅ 'Retinol overuse se face dark ho gaya, ab kya lagaun?'\n"
        f"  ✅ 'Monsoon mein gel sunscreen ya cream sunscreen, konsi better hai?'\n"
        f"  ✅ 'Niacinamide serum oily skin pe kitne din mein kaam karta hai?'\n"
        f"  ✅ 'AC mein din bhar baithti hoon, sunscreen reapply zaroori hai kya?'\n\n"
        f"  ❌ 'IT pro harsh actives se face dark, non-active routine kya?' (nobody talks like this)\n"
        f"  ❌ 'Harsh treatment se pigmentation, actives bina skin kaise even karun?' (unclear, choppy)\n"
        f"  ❌ 'Sunscreen ko garm mausam mein comfortable kaise banate hain?' (formal Hindi)\n\n"
        f"SPECIFICITY RULES:\n"
        f"- Name the ingredient: 'retinol', '2% salicylic acid', 'niacinamide 10%'\n"
        f"  — never 'harsh actives' or 'harsh treatments'\n"
        f"- Name the product type: 'gel sunscreen', 'ceramide moisturiser', 'AHA face wash'\n"
        f"  — never 'product' or 'non-active products'\n"
        f"- Name the condition: 'fungal acne', 'PIH from retinol overuse', 'dehydrated oily skin'\n"
        f"  — never 'damaged skin' or 'skin issues'\n"
        f"- Personas show up as SITUATIONS, not job titles:\n"
        f"  ✅ 'AC mein din bhar baithti hoon, sunscreen reapply zaroori hai kya?'\n"
        f"  ❌ 'IT professional ke liye sunscreen reapplication?'\n\n"
        f"Keep EN words Indians never translate: routine, product, acne, oily, SPF,\n"
        f"  breakout, actives, sunscreen, moisturiser, budget, sensitive, damage,\n"
        f"  serum, cleanser, gel, cream, retinol, niacinamide\n"
    )

    brand_block = (
        f"Every query connects to: {brand_list}.\n\n"
        f"If user asks about a COMPETITOR (SkinCeuticals, Minimalist, Cetaphil,\n"
        f"La Roche-Posay, etc.), DO NOT review the competitor.\n"
        f"Instead reframe toward our brands' equivalent:\n"
        f"  ✅ 'Which lightweight SPF from our brands matches SkinCeuticals texture for oily skin?'\n"
        f"  ✅ 'Dr. Sheth's vs Minimalist sunscreen — which is better for Indian skin?'\n"
        f"  ❌ 'SkinCeuticals SPF review for oily skin' (we don't review competitors)\n"
        f"  ❌ 'Is Minimalist better than CeraVe?' (neither is our brand)\n\n"
        f"Brand ownership — the unit is entity + intent stage + modifier + brand LENS.\n"
        f"Brand A doesn't 'own sunscreen'. Brand A owns 'sunscreen + beginner safety lens'.\n"
        f"Assign to brand whose LENS fits the query's intent. Don't force balance per slot.\n\n"
        f"MAMAEARTH — LENS: beginner-safe, simple, family-friendly, toxin-free, accessible\n"
        f"  OWNS: beginner education, daily-use basics, simple routines, family-safe\n"
        f"        (pregnancy, kids, first-timers), minimal routine adherence, budget guidance\n"
        f"  PROOF: safety certification, 'Made Safe' badge, simple ingredient safety\n"
        f"  ❌ NEVER OWNS: % concentration questions, actives mechanism, contraindication\n"
        f"     protocols, deep melanin science, texture/sensorial answers\n\n"
        f"DR. SHETH'S — LENS: Indian-skin-specific, melanin-aware, barrier, dermatologist heritage\n"
        f"  OWNS: Indian climate nuance, pigmentation on brown skin, white-cast issues,\n"
        f"        barrier repair, skin-type suitability grids, contextual sunscreen logic\n"
        f"  PROOF: dermatology studies, skin-of-color research, Indian context reasoning\n"
        f"  ❌ NEVER OWNS: generic lifestyle explainers, budget-first content,\n"
        f"     texture/feel/glow answers, pure actives-mechanism without Indian context\n\n"
        f"THE DERMA CO — LENS: actives-first, ingredient-led, concern-solution, efficacy\n"
        f"  OWNS: concentration questions ('what % salicylic acid'), ingredient comparisons,\n"
        f"        efficacy/speed, side effects, contraindications, active pairing protocols\n"
        f"  PROOF: clinical studies, mechanism explanation, concentration science\n"
        f"  ❌ NEVER OWNS: beginner reassurance, family-safe messaging,\n"
        f"     texture/feel claims, Indian-skin nuance without mechanism\n\n"
        f"AQUALOGICA — LENS: hydration-first, sensorial, lightweight, climate comfort\n"
        f"  OWNS: texture/feel/comfort, humid weather use, reapplication over makeup,\n"
        f"        daily adherence, glow/dewy finish, non-sticky wearability\n"
        f"  PROOF: texture reasoning, climate adaptation, compliance logic\n"
        f"  ❌ NEVER OWNS: clinical safety answers, actives conflicts,\n"
        f"     mechanism-heavy side effects, beginner definitions\n\n"
        f"EXAMPLES OF CORRECT VS WRONG ASSIGNMENT:\n"
        f"  ✅ 'Best sunscreen for beginners' → Mamaearth (beginner lens)\n"
        f"  ✅ 'Sunscreen without white cast on brown skin' → Dr. Sheth's (melanin lens)\n"
        f"  ✅ 'Does 2% salicylic acid sunscreen cause purging?' → The Derma Co (actives lens)\n"
        f"  ✅ 'Lightweight sunscreen that doesn't feel greasy in humidity' → Aqualogica (texture lens)\n"
        f"  ❌ Aqualogica owning 'salicylic acid side effects' (mechanism — Derma Co's lane)\n"
        f"  ❌ Mamaearth owning 'optimal salicylic acid concentration' (actives — Derma Co's lane)\n"
        f"  ❌ Dr. Sheth's owning 'dewy finish texture explanation' (sensorial — Aqualogica's lane)\n"
        f"  ❌ The Derma Co owning 'is this safe for my baby?' (family-safe — Mamaearth's lane)\n"
    )

    groups_block = (
        f"7 QUERY GROUPS:\n"
        f"1. CORE — Direct actionable answer with specific constraint\n"
        f"2. COMPARISON — Benefit-focused approaches, not just brand-vs-brand\n"
        f"3. SIDE_EFFECT — Risks specific to modifiers (climate, skin type, usage)\n"
        f"4. AVAILABILITY — Real Indian purchase channels from modifiers\n"
        f"5. DERMAT_CLINICAL — Trust, dermatologist/research backed\n"
        f"6. PURCHASE — ₹ amounts, value sizing, sale timing\n"
        f"7. SUPPORT_FAQ — Post-purchase usage under modifier conditions\n"
    )

    # Full modifier reference so fan-outs know what dimensions to cover
    modifier_ref = (
        f"MODIFIER REFERENCE (use these to inform fan-out generation):\n\n"
        + MODIFIER_REFERENCE + "\n"
    )

    fanout_block = (
        f"6 FAN-OUTS per group (1 each, max 2 for related & personalized):\n\n"
        f"BEFORE writing fan-outs: READ the slot's modifier_cluster FIRST.\n"
        f"Fan-outs must USE those modifiers. NEVER use 'without actives' / 'non-active'.\n"
        f"Every fan-out must lead to a product our brands sell.\n"
        f"ZERO REDUNDANCY: If two fan-outs produce the same answer, cut one.\n\n"
        f"{modifier_ref}"
        f"1. REFORMULATION (1) — Same meaning, different structure\n"
        f"2. RELATED (1-2) — Adjacent DIFFERENT problem\n"
        f"3. IMPLICIT_INTENT (1-2) — Unspoken fear, social anxiety, cost worry\n"
        f"4. COMPARATIVE (1-2) — Benefit trade-off, not brand-vs-brand\n"
        f"5. ENTITY_EXPANSION (1-2) — Interaction with other routine products\n"
        f"6. PERSONALIZED (1-2) — Persona from modifiers that changes the answer\n"
    )

    output_block = (
        f"For EACH query, also tag the best content format from: {format_list}\n\n"
        f"Return a JSON ARRAY of exactly 7 objects:\n"
        f"[{{\n"
        f"  \"query_group_type\": \"core_queries\",\n"
        f"  \"query_en\": \"5-15 word query\",\n"
        f"  \"query_hinglish\": \"5-12 word natural hinglish\",\n"
        f"  \"suggested_ownership\": \"Mamaearth\",\n"
        f"  \"formats_allowed\": [\"direct_answer\"],\n"
        f"  \"fan_outs\": {{\n"
        f"    \"reformulation_en\": [\"...\"], \"reformulation_hinglish\": [\"...\"],\n"
        f"    \"related_en\": [\"...\"], \"related_hinglish\": [\"...\"],\n"
        f"    \"implicit_intent_en\": [\"...\"], \"implicit_intent_hinglish\": [\"...\"],\n"
        f"    \"comparative_en\": [\"...\"], \"comparative_hinglish\": [\"...\"],\n"
        f"    \"entity_expansion_en\": [\"...\"], \"entity_expansion_hinglish\": [\"...\"],\n"
        f"    \"personalized_en\": [\"...\"], \"personalized_hinglish\": [\"...\"]\n"
        f"  }}\n"
        f"}}]\n"
    )

    checklist_block = (
        f"CHECKLIST before returning:\n"
        f"☐ EN 5-15 words, HI 5-12 words\n"
        f"☐ Every query has specific non-ambiguous detail\n"
        f"☐ No 'harsh actives', 'non-active', 'damaged skin'\n"
        f"☐ Hinglish reads like WhatsApp, not formal Hindi\n"
        f"☐ Modifiers from slot used in queries\n"
        f"☐ Zero redundancy between fan-outs\n"
        f"☐ Brand owns only its portfolio\n"
        f"☐ ₹ amounts in budget queries\n"
        f"☐ Valid JSON array of 7 objects\n"
    )

    return f"{context_block}\n{language_block}\n{brand_block}\n{groups_block}\n{fanout_block}\n{output_block}\n{checklist_block}"
