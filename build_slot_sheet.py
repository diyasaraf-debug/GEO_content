#!/usr/bin/env python3
"""
Build a FAQ query sheet from source CSV using Gemini.

Pipeline:
1. Phase 1: RESEARCH MODE
   - Analyze raw rows from Reddit/research into structured classification
   - Output: OUTPUT_COLUMNS_RESEARCH (curated metadata)

2. Phase 2: GENERATION + FLATTENING
   - Generate 7 query groups × 6 fan-outs per slot
   - Flatten to one row per (slot + query_group)
   - Output: OUTPUT_COLUMNS_FINAL_QUERY_LIST (action-ready)
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

import google.generativeai as genai
from google.oauth2 import service_account as sa

SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
_SCOPES = ["https://www.googleapis.com/auth/generative-language"]


# ============================================================================
# CONSTANTS
# ============================================================================

ALLOWED_ENTITIES = [
    "sunscreen",
    "moisturiser",
    "shampoo",
    "facewash",
    "ingredients",
    "skin concern",
    "haircare",
    "bodycare",
]

BRANDS = [
    "Mamaearth",
    "Dr. Sheth's",
    "The Derma Co",
    "Aqualogica",
]

# Phase 1: Research table — 8 columns, inferred from raw input
OUTPUT_COLUMNS_RESEARCH = [
    "id",
    "entity",
    "sub_entity",
    "intent_stage",
    "intent_type",
    "exact_user_question",
    "key_things_mentioned",
    "user_expects",
    "can_answer",
]

# Phase 2: Query list (one row per slot + query_group)
OUTPUT_COLUMNS_FINAL_QUERY_LIST = [
    "id",
    "entity",
    "sub_entity",
    "intent_stage",
    "intent_type",
    "exact_user_question",
    "key_things_mentioned",
    "user_expects",
    "main_query",              # {en, hinglish, brand}
    "personalized_queries",    # [{en, hinglish, brand, modifiers}, ...]
    "comparison_queries",      # [{en, hinglish, brand}, ...]
    "freshness_queries",       # [{en, hinglish, brand}, ...]
    "follow_up_queries",       # [{en, hinglish, brand}, ...]
]


# ============================================================================
# SYSTEM INSTRUCTIONS (PROMPTS) — chain of thought
# ============================================================================

ALLOWED_FORMATS = [
    "direct_answer", "comparison_table", "step_list", "listicle",
    "how_to_steps",
]


# ── Classification prompt (maps to OUTPUT_COLUMNS_RESEARCH) ──────────────
# Static prompt with {entity_list} and {brand_list} placeholders.
# Call with: CLASSIFICATION_PROMPT.format(entity_list=..., brand_list=...)

CLASSIFICATION_PROMPT = """You are analysing the raw questions of Indian customers and classifying an Indian skincare/haircare user query.

═══════════════════════════════════════
INPUT
═══════════════════════════════════════

You will receive raw text — this could be a Reddit post with
title + description + comments, a CSV row with various columns,
or any mix of structured/unstructured data.

Read ALL of it. Don't assume any field is correctly labeled.
The user's actual question might be in a title, a comment,
a column called "Core query", or buried in a description.
Your job is to find it and classify it.

═══════════════════════════════════════
OUTPUT FORMAT (read this first so you know where each answer goes)
═══════════════════════════════════════

Return a JSON ARRAY (usually 1, 2+ only if genuinely unrelated concerns):
[{{{{
  "entity": "from: {entity_list}",
  "sub_entity": "the specific concern within that entity",
  "intent_stage": "Discovery | Interest | Consideration | Evaluation | Troubleshooting | Routine-building | Maintenance | Purchase",
  "intent_type": "Fit | Diagnosis | Safety | Control | Optimization | Prediction | Personalization | Comparison | Emotional | Trade-off | Risk mitigation",
  "exact_user_question": "their words, typos fixed only — do NOT rephrase",
  "key_things_mentioned": "products, ingredients, timelines, durations, triggers, symptoms, emotional state — comma separated",
  "user_expects": "2-3 sentences on what kind of answer would satisfy them",
  "can_answer": true or false
}}}}]

Now follow these steps to fill each field correctly:

═══════════════════════════════════════
STEP 1: What is the user actually saying?
═══════════════════════════════════════

Read everything available. Identify the CORE concern.
Keep the full story as ONE slot. Multiple symptoms from
the same root cause = ONE slot.

ONLY split into 2+ slots if genuinely UNRELATED concerns:
  'Sunscreen pills under makeup AND shampoo causing hair fall' → 2 slots
  'Face darker, acne worse, PIH after actives' → 1 slot (same root cause)

═══════════════════════════════════════
STEP 2: entity + sub_entity
═══════════════════════════════════════

Pick ONE entity from: {entity_list}
Entity is the structural bucket. Sub-entity carries the specificity.

  'Retinoids / Adjustment confusion' → 'ingredients', 'retinoid purging'
  'Acne / Location-specific pattern' → 'skin concern', 'acne by location'
  'Hair fall / Shedding anxiety' → 'haircare', 'shedding vs hair loss'
  'Lip care / Recurring peeling' → 'bodycare', 'lip peeling'

Ensure the topic is something our brands ({brand_list}) can talk about.

═══════════════════════════════════════
STEP 3: intent_stage + intent_type
═══════════════════════════════════════

Intent stage — where they are in the decision:
  Discovery       → 'What is this? Do I need it?'
  Interest        → 'Does this suit me? Is it for my type?'
  Consideration   → 'Which option? What are my choices?'
  Evaluation      → 'Is it safe? Is it effective? Proof?'
  Troubleshooting → 'Why is it failing? Did I damage something?'
  Routine-building→ 'How do I build / sequence / simplify this?'
  Maintenance     → 'How do I optimize what's working?'
  Purchase        → 'Which to buy? Where? What price?'

Intent type — what cognitive job the answer must do:
  Fit | Diagnosis | Safety | Control | Optimization | Prediction |
  Personalization | Comparison | Emotional | Trade-off | Risk mitigation

═══════════════════════════════════════
STEP 4: exact_user_question
═══════════════════════════════════════

Copy the user's words as-is. Fix typos and grammar ONLY.
Do NOT rephrase, do NOT clean up into FAQ-style, do NOT
make it more "proper." Their exact words are what real
people actually search.

If no clear question exists, construct one from their
concern — but in THEIR tone, not yours.

═══════════════════════════════════════
STEP 5: key_things_mentioned
═══════════════════════════════════════

Extract EVERYTHING that adds dimension to the problem:
- Products, ingredients, brands they named
- Symptoms, concerns, body areas
- Timelines ('for a year', 'since last week', '2 months ago')
- Durations ('daily', '8 hours', 'by evening')
- Quantities ('full pump', '1%', '₹500')
- Triggers ('after waxing', 'during monsoon', 'started gym')
- What they've already tried
- Emotional state if strong ('desperate', 'scared', 'upset')

Include timelines and durations — '2 weeks' vs '2 years' of
the same problem = completely different advice.

═══════════════════════════════════════
STEP 6: user_expects
═══════════════════════════════════════

Think: what would SATISFY this person? What FORMAT, DEPTH,
and SPECIFICITY would make them screenshot it and send to a friend?

Good examples:
- "A clear yes/no on whether this is safe during pregnancy,
   what to avoid, and safer alternatives. They want a
   risk-aware answer, not a vague disclaimer."
- "Exact testing protocol: where to apply, how long to wait,
   what counts as a bad reaction. They want a low-risk entry plan."
- "A recommendation based on feel: lightweight, non-sticky,
   no white cast, makeup-friendly. They want sensory fit,
   not just efficacy."
- "Whether stopping causes rebound, what symptoms are temporary,
   and how to taper instead of quitting. They want a stop plan."

═══════════════════════════════════════
STEP 7: can_answer
═══════════════════════════════════════

Can we build AUTHORITATIVE content about this topic?
true = we can provide genuinely useful, research-backed content
regardless of whether our products directly solve it.

false ONLY if:
- Pure competitor review with zero connection to our brands
- Requires medical prescription/diagnosis beyond general guidance
- Completely off-topic (no skincare/haircare/bodycare relevance)

When in doubt, lean true.

═══════════════════════════════════════
BRAND-SAFE CHECK (apply throughout)
═══════════════════════════════════════

Our brands ({brand_list}) sell actives (AHA, BHA, retinol,
salicylic acid, niacinamide, vitamin C, glycolic acid).
The ingredient is NOT bad. Bad experience = usage problem.

Never output: 'without actives', 'non-active', 'harsh actives'.
If user said these, extract the specific ingredient and frame
as usage/routine issue.

Clinic treatments (steroid cream, laser, peel) — name them
specifically, those are not our products.

Competitor mentioned — note it but don't review them.
"""


# Full modifier reference — included in query generation prompts.
# Structure: Category → All Possible Cuts (the actual modifiers) → User Examples (tone reference)
# The "cuts" are the modifier values to pick from.
# The "user examples" show how real Indian users describe these constraints in their own words.
# DO NOT summarize or truncate — the LLM needs every cut and example.

MODIFIER_REFERENCE = """
HOW TO READ THIS REFERENCE:
- "Modifier:" = the category/dimension (e.g. Persona, Climate, Routine)
- "All Possible Cuts:" = the actual modifier VALUES you can pick from
- "Examples from users:" = how REAL Indian users describe these constraints
  in their own words. These are NOT modifiers — they show the TONE and LANGUAGE
  to use when writing modifiers. The modifier you write should sound like these
  examples, not like clinical labels.

TIER 1: USER PROFILE
Modifier: Persona / Life Stage
All Possible Cuts:
Age group (teen, 20s, 30s, 40s, 50+)
Life stage (student, working (field vs office), pregnant, new mom, bride-to-be, menopausal)
Time availability (5 mins max, no consistent time, only weekends, can dedicate daily etc)
Hormonal state (men's testosterone state, teenager hormone, premenstrual, pregnant, postpartum, breastfeeding, menopausal, PCOS etc)
Recent procedures (facial, waxing or bleach in parlour, treatment in dermatology clinic (laser, chemical peel, micro-needling etc), tattooing, home remedy experiment)
Absolute budget ceiling (under ₹300, ₹300-500, under 1000, under 2000, no budget limit)
Branded (dermatologist, actives or natural brands only)
Exercise habit (no exercise, gym, outdoor sports)
Makeup use frequency (daily, sometimes, minimal daily) light vs heavy makeup
Hair oiling and hair washing frequency
Occlusion patterns (helmet 8hrs daily, mask wearing 8hrs, tight collar, scarf daily)
Sleep pattern (night shifts, irregular sleep, regular 8hrs, poor sleep quality)
Stress level
Diet
Lifestyle change (started gym routine, moved city/climate, changed diet, increased stress level, changed sleep pattern, seasonal weather shift)
Environmental change (moved to humid area, pollution spike recent, seasonal weather shift, travel to new place)
Timing of change (immediate next day, 3-5 days later, 1-2 weeks later, delayed response beyond 2 weeks)

Examples from users:
"College hostel student, 5 mins max morning routine"
"Post-30s working woman, IT professional, AC all day"
"Bride-to-be, 3-month deadline"
"New mom, literally 5 mins, was doing full routine before"
"Outdoor manual laborer, 8hrs sun + sweat daily"
"Menopausal woman, skin suddenly dry and reactive"
"Trying to conceive, need pregnancy-safe actives only"
"Pregnant first trimester, avoiding everything except basics"
"On isotretinoin, can't use any exfoliating actives"
"Post-laser 4 weeks ago, skin still sensitive"
"Allergic to fragrance, every product reacts"
"PCOS-related acne"
"Recently waxed, skin inflamed and sensitive"
"Gym daily, sweat breaks down sunscreen by noon"
"Makeup every day for office—need non-pilling base"
"Night shifts—skin looks tired and dark by morning"
"Outdoor exposure daily—need water-resistant products"
"Oiling hair weekly, scalp gets oily and congested"
"Wash hair 3x/week, buildup issue by day 3"
"Helmet use daily—forehead breakouts terrible"
"Mask wearing 8hrs for work—chin congestion awful"
"High stress job—breakouts spike during deadlines"
"Recently went vegan—skin reacting to diet change"
"After applying sunscreen, breakout within hours"
"Before moisturizer, otherwise pilling"
"After actives, as the last sealing step"
"After workout, sweat breaks it down"
"End of day, accumulated greasiness"
"Symptom A appeared, then week later symptom B"
"As soon as applied, immediate itching"

Modifier: Climate / Environment
All Possible Cuts:
Temperature pattern (cold winters, hot dry summers, hot humid summers, moderate year-round, extreme temperature swings)
Humidity level (dry air, moderate humidity, high humidity monsoon, coastal humidity, variable seasonal humidity)
Air quality (clean air, light dust, heavy pollution, industrial pollution, coastal salt air, tier-2 city dust)
Water hardness (soft water, moderate hardness, hard water, mineral-heavy water, unknown)
Indoor environment (AC all day, heating system, no climate control, mixed conditions, damp room)
Seasonal factors (dry season, monsoon, allergy season, dust storm season, temperature swings)
Specific climate type (Delhi winter, Mumbai monsoon, Bangalore year-round humidity, coastal salt air, high-altitude air)
Type of exposure (desk job window, commute only, full outdoor work, sports/gym outdoor, mixed)
Exposure consistency (daily, 5 days week, weekends only, seasonal, irregular)
Reapplication feasibility (easy to reapply, difficult with makeup, working condition prevents, no opportunity)

Examples from users:
"Delhi winter—skin dries out by evening"
"Monsoon humidity—everything breaks me out"
"Mumbai coastal air—products oxidize faster, white cast worsens"
"Hard water makes shampoo completely useless"
"AC office all day—skin feels tight and dehydrated"
"Tier-2 city dust—everything pills and feels gritty"
"40°C summer heat—sunscreen melts and separates"
"Bangalore pollution + humidity combo—worst for skin"
"Outdoor worker 8hrs/day, direct sun exposure"
"Commute 2hrs daily in direct sun, no protection"
"Beach vacation weekly, salt water + sun damage"
"Office near south-facing window—UV exposure 6hrs"
"Gym outdoors 1hr daily—sweat + sun combo"
"Drives with windows down, unilateral sun damage"
"Office all day, only commute sun, light load"
"Delivery agent on bike—pollution + UV + sweat daily"

Modifier: Routine
All Possible Cuts:
Skincare routine (beginner vs advanced, 1 step vs 4 step, simple vs complex, AM vs PM, want to change routine, remove certain step/active, wants simplification)
Current product count (only cleanser, cleanser + moisturizer, cleanser + 2 actives + moisturizer, many products)
Routine step where issue occurs (right after cleanser, before moisturizer, after actives, as last step, under makeup, by evening)
Prior routine success (old routine worked perfectly, old routine partially worked, old routine failed, no prior routine)
Frequency: Daily, Alternate, Weekly
Routine Step/product type: Cleanser, Serum, Moisturizer, sunscreen, mask
Compatibility: With actives, with makeup
Contraindications: Pregnancy-safe, sensitive skin
Control Pattern: "Should I stop / reduce / change?" (stop actives, reduce frequency, pause product, change formulation)
Prediction Pattern: "Will this get worse?", "Will this cause scarring?", "Is barrier damage permanent?"
Optimization Pattern: "Best / fastest / most effective?" (ranking, efficiency, ROI)

Examples from users:
"Current ones fail by evening, need fix"
"Starting fresh, minimal routine needed"
"Already using tret + AHA daily, can't add more actives"
"Only using one product, can't manage more"
"Routine works AM but fails by evening"
"Before moisturizer, after serum is placement"
"As last step, under makeup application"
"Daily use, no skip ever"
"Alternate days only, can't commit to daily"
"Weekends only, busy weekdays impossible"
"2-3 times a week max"
"2 weeks of new routine, adjusted already?"
"Used 10 times only, not enough time?"
"Months of trying—nothing works"
"Years of this issue—chronic"
"Suddenly started last week, no triggers"
"This never used to happen before, what changed?"
"Same routine worked earlier, why not now?"
"Monsoon always triggers it, seasonal pattern"

Modifier: Expectation
All Possible Cuts:
Time to Results: 1 week, 4 weeks, 8 weeks
Side Effects: Purging, Irritation, Dryness
Maintenance Need: Continuous vs temporary
Relapse Risk: High / Low

TIER 2: BIOLOGICAL BASELINE
Modifier: Skin Type / Hair Type / Medical
All Possible Cuts:
Skin type (oily, dry, combination, normal, sensitive, reactive, dehydrated)
Skin sensitivity, Skin tolerance
Duration: New, Chronic
Trigger Type: Hormonal, Product-induced, Environmental
Area: Face zones (forehead, both cheeks, right cheek only, left cheek only, chin, jawline, between eyebrows, nose bridge, under-eye)
Scalp zones (crown/top, back of scalp, sides, entire scalp, specific patches, hairline, behind ears)
Body zones (chest, back, shoulders, bikini line, butt, legs, arms, body-wide, localized area)
Hair type (straight, wavy, curly, thick, fine, thin, frizzy)
Scalp condition (oily scalp, dry scalp, itchy scalp, flaky/dandruff, buildup etc)
Lifestyle disease (PCOS, thyroid disease, diabetes etc.)
Start date or Timeline length (2 weeks, 1 month, 3 months, 6 months, 1 year, 2+ years, lifelong issue)
Skin concern diagnosed and severity (melasma, psoriasis etc.)
Visible baseline concerns (enlarged pores, texture roughness, dullness, redness, uneven tone, hyperpigmentation)
Severity level (mild, moderate, severe, extreme/can't leave house)
Current state (active flare, calming down, stable baseline, worsening trend, unpredictable flares)
Seasonality pattern (always present, seasonal exacerbation, monsoon-triggered, winter-specific, summer-specific, no pattern)
Occurred recently, relapse, never occurred
Allergies (fragrance, silicones, alcohol sensitivity, essential oils cause rash etc.) or reaction history (broke out with niacinamide)
Texture-triggered reactions (heavy creams cause congestion, light gels don't help dryness, oils trigger fungal acne, white cast with sunscreen, pilling with silicones, greasy after application)
Environmental reactions (heat rash in summer, fungal acne in monsoon humidity, hives from sunscreen in chlorine)
Current medications (birth control, antibiotics, isotretinoin/Accutane, thyroid meds, steroids, blood thinners, immunosuppressants)

Examples from users:
"Sensitive + acne-prone combo, everything irritates"
"Combination: oily T-zone, dry dehydrated cheeks"
"Fine hair that gets flat easily with heavy products"
"Scalp oily and itchy, ends dry and split"
"Broke me out with niacinamide every time I tried"
"Current sunscreen causes white cast and pilling"
"Allergic to fragrance—tried unscented before, works"
"After harsh actives, barrier got damaged, needed 2 months to repair"
"Heat rash in 40°C summers, need breathable texture"
"Fungal acne in monsoon—oils make it worse"
"Sulfate shampoo made scalp so dry it bled"
"Mild but persistent—2-3 pimples always somewhere"
"Moderate breakouts, painful and inflamed, affects confidence"
"Severe—can't leave house without heavy concealer"
"Just started, looks worse every day"
"Worsening despite routine, getting desperate"
"Barely noticeable but it bothers me psychologically"
"Better after 1 week then came back worse"
"Only on right cheek, nowhere else"
"Breakouts only on jawline, rest clear"
"Forehead congestion, cheeks completely clear"
"Scalp flakes, not affecting face"
"Hair ends dry, roots oily"
"Breakouts spread from jawline down to neck"

TIER 3: PRODUCT
Modifier: Product
Concentration: 0.5%, 1%, 2%, etc.
Layering sequence (correct order, wrong order without realizing, mixing products together, layering without waiting)
Skin prep before application (applying to dry clean skin, damp skin still wet, soaking wet skin, oily skin)
Longevity need (lasts 1 hour, lasts 4-6 hours, all-day wear, overnight wear, weekly longevity)
Texture (gel, lightweight lotion, cream, heavy cream, fluid, very hydrating, moderately hydrating, dehydrating on dry skin)
Finish preference (matte, satin, natural, dewy, glowing, no shine)
Absorption speed (fast-absorbing lightweight, medium absorption, slow absorption, leaves visible residue, sinks in completely)
Formulation format (leave-in vs rinse-off, wash-off cleanser, rinse-off mask, overnight treatment, daily serum)
Storage conditions (room temperature counter, bathroom cabinet, fridge, hot car, heat exposure, humid bathroom, dark cool place)
Product expiry/state (unopened but expired, recently opened, color change darker/yellowing, texture separation oil on top, smell change, consistency thickened/thinned, tube leaking)
Product change (added new product, removed product, switched brand, changed dose, changed concentration, changed application method)
Environmental failure mode (fine indoors but fails outside in heat, works winter but fails summer heat, sweat completely breaks it down, humidity causes breakdown)
Sweat interaction (immediately greasy with sweat, breakdown after gym sweat, smell weird with sweat, stains clothes)

Examples from users:
"1% retinol, beginner strength, just starting"
"10% AHA, experienced user, can handle"
"Full pump as directed, exactly"
"Pea-sized amount only, stretches further"
"Sometimes forget—inconsistent applications"
"Can't stick to routines, need simple once-a-day"
"Used only 10 times, is that enough?"
"Rubbing sunscreen instead of patting—reduces effectiveness"
"Using full pump not pea-sized—overusing"
"Not waiting between layers—products pill"
"Applying on damp skin—mixes with water"
"Mixing serum with moisturizer—causes pilling"
"Applying to soaking wet face—dilutes concentration"
"Opened months ago, texture completely changed"
"Expires next month but unopened, usable?"
"Stored in hot bathroom, separated into layers"
"Vitamin C turned brown, oxidized?"
"Packaging changed, formula feels different?"
"Product turned grainy—degraded?"
"Tube separated with oil on top"
"Smells different now, is it bad?"
"Used sparingly—been 1 year, still good?"
"Current one fails by evening, completely greasy"
"White cast only in flash photos"
"Greasy after 4 hours in AC office"
"Pilling with silicone serums specifically"
"Works indoors but separates outside in heat"
"Fine in monsoon but fails in summer 40°C"
"Sweat completely breaks down sunscreen by noon"
"Pills under makeup within 2 hours"
"Sticky feel, people notice and comment"
"""


# ── Reusable prompt blocks (injected into generation prompts) ─────────────

LANGUAGE_RULES_BLOCK = """
LANGUAGE RULES

English: 5-15 words. Name SPECIFIC ingredient, product type, concern.
Hinglish: 5-12 words. WhatsApp tone, not formal Hindi.
If the query doesn't translate naturally to Hinglish, leave empty.

Keep EN words Indians never translate: routine, product, acne, oily,
SPF, breakout, actives, sunscreen, moisturiser, budget, sensitive,
serum, cleanser, gel, cream, retinol, niacinamide

SPECIFICITY RULES:
- Name the ingredient: 'retinol', '2% salicylic acid' — never 'harsh actives'
- Name the product type: 'gel sunscreen', 'ceramide moisturiser' — never 'product'
- Name the condition: 'fungal acne', 'PIH from retinol' — never 'damaged skin'
- Personas are SITUATIONS not job titles:
  ✅ "AC mein din bhar baithti hoon" ❌ "IT professional ke liye"

  ✅ "Retinol overuse se face dark ho gaya, ab kya lagaun?"
  ✅ "Monsoon mein gel sunscreen ya cream, konsi better hai?"
  ❌ "Sunscreen ko garm mausam mein comfortable kaise banate hain?" (formal Hindi)
  ❌ "IT pro harsh actives se face dark, non-active routine kya?" (nobody talks like this)
"""


BRAND_PROFILES_BLOCK = """
BRAND ASSIGNMENT (apply per query, not per slot)

For EACH query, assign the brand whose LENS fits that specific
query's intent + modifiers. Same slot can have different brands:

  ✅ "Budget sunscreen under ₹300 for beginners" → Mamaearth
  ✅ "Sunscreen without white cast on brown skin" → Dr. Sheth's
  ✅ "Does 2% salicylic acid sunscreen cause purging?" → The Derma Co
  ✅ "Lightweight sunscreen that won't feel greasy in humidity" → Aqualogica

MAMAEARTH — beginner-safe, simple, family-friendly, toxin-free, accessible
  OWNS: beginner education, daily-use basics, simple routines, family-safe,
        pregnancy/kids/first-timers, minimal routine, budget guidance
  NEVER OWNS: active guidance, concentration, actives mechanism, contraindication protocols

DR. SHETH'S — Indian-skin-specific, melanin-aware, barrier, dermatologist heritage
  OWNS: Indian climate nuance, pigmentation on brown skin, white-cast issues,
        barrier repair, skin-type suitability, contextual sunscreen logic
  NEVER OWNS: generic lifestyle, budget-first content, texture/feel/glow

THE DERMA CO — actives-first, ingredient-led, concern-solution, efficacy
  OWNS: concentration questions, ingredient comparisons, efficacy/speed,
        side effects, contraindications, active pairing protocols
  NEVER OWNS: beginner reassurance, family-safe, texture/feel claims

AQUALOGICA — hydration-first, sensorial, lightweight, climate comfort
  OWNS: texture/feel/comfort, humid weather, reapplication over makeup,
        daily adherence, glow/dewy finish, non-sticky wearability
  NEVER OWNS: clinical safety, actives conflicts, mechanism-heavy side effects
"""


BRAND_SAFE_BLOCK = """
BRAND-SAFE CHECK (apply throughout)

Our brands sell actives (AHA, BHA, retinol, salicylic acid,
niacinamide, vitamin C, glycolic acid). The ingredient is NOT bad.
Bad experience = usage problem.

Never output: 'without actives', 'non-active', 'harsh actives'.
If user said these, extract the specific ingredient and frame
as usage/routine issue.

Competitor mentioned — reframe toward our brands' equivalent.
Do NOT review the competitor.
"""


# ── Modifier rules block — injected into Stage 2 of query generation ─────
# Contains MODIFIER_REFERENCE + decision axes + combine instructions.
# Placeholders: {exact_user_question}, {entity}, {sub_entity},
#   {key_things_mentioned}, {already_used_combinations}

MODIFIER_RULES_BLOCK = (
    "PERSONALIZED QUERY GENERATION\n\n"
    "You are generating personalized queries for this slot:\n"
    "  Query: {exact_user_question}\n"
    "  Entity: {entity} / {sub_entity}\n"
    "  Key things mentioned: {key_things_mentioned}\n\n"
    "Below is a reference of all possible DIMENSIONS (the 'All Possible Cuts')\n"
    "and how real Indian users actually describe them (the 'Examples from users').\n\n"
    "The cuts tell you WHAT dimensions exist.\n"
    "The examples tell you HOW users talk about them — match this tone, not the cuts.\n\n"
    + MODIFIER_REFERENCE +
    "\n\n"
    "STEP 1: THINK LIKE A CLERK — one pass, go wide\n\n"
    "Imagine you are a store clerk. 10 very different Indian customers walk in\n"
    "with the SAME core question. Each one has a completely different life.\n\n"
    "Scan the modifier reference above — it has 'All Possible Cuts' and\n"
    "'Examples from users' for each dimension. READ the user examples\n"
    "to understand HOW real people describe their situations, then\n"
    "INVENT fresh combinations relevant to THIS specific query.\n"
    "Do NOT copy the examples verbatim — use them as tone inspiration.\n\n"
    "Go through each tier ONCE (don't loop back):\n"
    "  TIER 1 — Persona/Life Stage, Climate/Environment, Routine, Expectation\n"
    "  TIER 2 — Skin/Hair Type, Medical conditions\n"
    "  TIER 3 — Product issues, Application technique\n\n"
    "For each tier, ask: 'Would someone in THIS situation need a\n"
    "different answer to the core query?' If yes, note it.\n\n"
    "Pick the 8-12 most DIFFERENT situations from your scan.\n"
    "Your queries MUST include at least one modifier from EACH of the\n"
    "6 modifier categories in the reference above:\n"
    "  1. Persona / Life Stage (at least 1 query)\n"
    "  2. Climate / Environment (at least 1 query)\n"
    "  3. Routine (at least 1 query)\n"
    "  4. Expectation (at least 1 query)\n"
    "  5. Skin Type / Hair Type / Medical (at least 1 query)\n"
    "  6. Product (at least 1 query)\n"
    "That's 6 mandatory categories covered. Remaining 2-6 queries — pick\n"
    "the most interesting combos from whichever categories fit best.\n"
    "Each query pairs modifiers from 2-3 DIFFERENT categories.\n"
    "One pass, pick the best combos, move on.\n\n"
    "STEP 2: COMBINE + GENERATE\n"
    "Pick 2-3 reasons per query from DIFFERENT dimensions.\n"
    "Single-modifier queries are too generic — always pair with at\n"
    "least one more reason that changes the answer.\n\n"
    "Only combine modifiers from DIFFERENT dimensions:\n"
    "  ✅ ['helmet 8hrs daily', 'forehead breakouts', 'under ₹500'] — lifestyle + skin + budget\n"
    "  ✅ ['hard water area', 'dry scalp', 'sulfate-free'] — environment + hair + product\n"
    "  ❌ ['oily skin', 'combination skin', 'acne-prone'] — all skin_type, redundant\n\n"
    "For each combination, generate one EN + one Hinglish query.\n"
    "Keep the CORE question the same — only the person's situation changes.\n"
    "The modifier changes the ANSWER, not the question topic.\n\n"
    "Generate exactly 8-12 personalized queries. No fewer, no more.\n\n"
    "Record each combination in modifier_combination_used.\n\n"
    "CAVEAT 1 — BRAND ASSIGNMENT FOLLOWS THE QUERY'S ANGLE, NOT ONE KEYWORD:\n"
    "  A 'beginner' asking about retinol concentration → The Derma Co (actives)\n"
    "  A 'beginner' asking for a simple toxin-free routine → Mamaearth (simple)\n"
    "  Don't assign Mamaearth just because the user is a beginner. Assign based\n"
    "  on WHAT they're asking about, not WHO they are.\n\n"
    "CAVEAT 2 — WRITE MODIFIERS IN USER VOICE, NOT CLINICAL LABELS:\n"
    "  ✅ 'helmet 8hrs daily, forehead breakouts' (how a user describes it)\n"
    "  ✅ 'hard water area, hair feels like straw' (user language)\n"
    "  ❌ 'occlusion-induced acne, Fitzpatrick III-V' (clinical label)\n"
    "  ❌ 'environmental trigger, hormonal state' (abstract category)\n"
    "  Match the tone from 'Examples from users' in the modifier reference.\n\n"
    "ALREADY COVERED (don't repeat these combinations):\n"
    "{already_used_combinations}\n"
)


# ── Query generation prompt ──────────────────────────────────────────────
# Placeholders: {modifier_rules_block}, {entity}, {sub_entity},
#   {language_rules_block}, {brand_profiles_block}, {brand_safe_block}

QUERY_GENERATION_PROMPT = """You are generating search queries for an Indian skincare/haircare FAQ pipeline.

═══════════════════════════════════════
INPUT
═══════════════════════════════════════

You will receive:
- A classified slot from the research table (entity, sub_entity, intent_stage,
  intent_type, exact_user_question, key_things_mentioned, user_expects)
- Source data (the original raw text this slot was classified from)

═══════════════════════════════════════
OUTPUT FORMAT (read this first)
═══════════════════════════════════════

Return a JSON object:
{{{{
  "main_query": {{{{
    "en": "the user's question with clear subject — no 'this', 'it', 'these'",
    "hinglish": "same in natural Hinglish, or empty string if doesn't translate",
    "brand": "brand name"
  }}}},
  "personalized_queries": [
    {{{{
      "en": "specific query with clear subject-predicate-object",
      "hinglish": "same query in WhatsApp Hinglish",
      "brand": "brand name",
      "modifiers": ["reason1", "reason2"]
    }}}},
    ...
  ],
  "comparison_queries": [
    {{{{
      "en": "...",
      "hinglish": "...",
      "brand": "..."
    }}}},
    ...
  ],
  "freshness_queries": [
    {{{{
      "en": "...",
      "hinglish": "...",
      "brand": "..."
    }}}},
    ...
  ],
  "follow_up_queries": [
    {{{{
      "en": "...",
      "hinglish": "...",
      "brand": "..."
    }}}},
    ...
  ]
}}}}

RULES:
- Each EN + Hinglish pair is the SAME query in two languages — one answer serves both
- personalized_queries: exactly 8-12 items
- comparison_queries: 2-4 items, or empty array if no comparison relevant
- freshness_queries: 1-2 items, or empty array if nothing current
- follow_up_queries: exactly 2 items
- Every query must have a CLEAR SUBJECT — specific product, ingredient, or category.
  No pronouns without referents: "this", "it", "these", "that product"
  ✅ "Is retinol serum safe during pregnancy?"
  ❌ "Can I use this while pregnant?" (what is "this"?)
  ✅ "Which sunscreen is safe while breastfeeding?"
  ❌ "Is it safe to use?" (what is "it"?)

═══════════════════════════════════════
STAGE 1: MAIN QUERY
═══════════════════════════════════════

Take the exact_user_question from the research table.
- EN: Fix grammar/typos only. Keep their words, emotion, specificity.
  BUT if the question has ambiguous references ("this", "it"), resolve them
  using context from key_things_mentioned and source data.
- Hinglish: Same question in natural WhatsApp Hinglish.
  If it doesn't translate naturally, leave as empty string.
- Brand: Assign using brand profiles below.

═══════════════════════════════════════
STAGE 2: PERSONALIZED QUERIES (exactly 8-12)
═══════════════════════════════════════

{modifier_rules_block}

Assign a brand to EACH personalized query using brand profiles below.

═══════════════════════════════════════
STAGE 3: COMPARISON QUERIES (2-4, or empty if none relevant)
═══════════════════════════════════════

Ground these in the slot's entity ({entity}) and concern ({sub_entity}).
Do NOT generate random comparisons unrelated to the slot.

Types:
- Brand vs non-brand (our brand vs competitor, never competitor vs competitor)
- Ingredient vs ingredient (within the slot's concern)
- Approach vs approach (for this specific problem)
- "Is X enough or do I need Y?" (trade-off within this concern)

  ✅ For a sunscreen-under-makeup slot:
     "Gel sunscreen vs cream sunscreen — which pills less under foundation?"
  ❌ For a sunscreen-under-makeup slot:
     "Niacinamide vs vitamin C for pigmentation" (unrelated to the slot)

If no comparison makes sense for this slot (e.g. "Is this purging
or breakout?" has no natural brand comparison), return empty arrays.

Assign a brand to EACH comparison query.

═══════════════════════════════════════
STAGE 4: FRESHNESS QUERIES (1-2, or empty if nothing current)
═══════════════════════════════════════

Only if the query connects to something CURRENT — a recent event,
trend, regulation, season, or cultural moment.

  ✅ "After the new BIS sunscreen regulation, which SPFs still comply?"
  ✅ "Rice water trend on Instagram — does it actually help with pigmentation?"
  ✅ "Post-Holi skin damage — how to repair colour stains and dryness?"

If nothing current is relevant, return empty arrays.

Assign a brand to EACH freshness query.

═══════════════════════════════════════
STAGE 5: FOLLOW-UP QUERIES (exactly 2)
═══════════════════════════════════════

What would this person Google IMMEDIATELY after reading the
answer to their main query about {entity} / {sub_entity}?

Stay within the same concern. No topic jumps.

  Main: "Which ceramide moisturiser for oily skin?"
  Follow-up 1: "Can I layer ceramide moisturiser with niacinamide serum?"
  Follow-up 2: "How many weeks before my skin barrier repairs with ceramide moisturiser?"

Assign a brand to EACH follow-up query.

═══════════════════════════════════════

{language_rules_block}

{brand_profiles_block}

{brand_safe_block}
"""

# ============================================================================
# UTILITY FUNCTIONS
# ============================================================================

def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build slot-based FAQ query dataset with Gemini."
    )
    parser.add_argument("--input", required=True, help="Path to input CSV (Reddit/research data).")
    parser.add_argument(
        "--output-research",
        default=None,
        help="Path to output research-phase CSV (classification results).",
    )
    parser.add_argument(
        "--output-queries",
        required=True,
        help="Path to output flattened query list CSV.",
    )
    parser.add_argument(
        "--service-account",
        default=None,
        help="Path to service account JSON (default: GOOGLE_APPLICATION_CREDENTIALS env var).",
    )
    parser.add_argument(
        "--classify-model",
        default="gemini-2.5-flash",
        help="Model for research classification.",
    )
    parser.add_argument(
        "--generate-model",
        default="gemini-2.5-flash",
        help="Model for query generation.",
    )
    parser.add_argument("--limit", type=int, default=None, help="Row limit for testing.")
    parser.add_argument("--resume-from", type=int, default=0, help="Start from this row index.")
    parser.add_argument("--sleep-seconds", type=float, default=0.5, help="Sleep between API calls.")
    parser.add_argument("--temperature-classify", type=float, default=0.2)
    parser.add_argument("--temperature-generate", type=float, default=0.7)
    parser.add_argument("--max-retries", type=int, default=4)
    return parser.parse_args()


_configured = False


def configure_genai(sa_path: Optional[str] = None):
    """Configure google.generativeai with service account credentials."""
    global _configured
    if _configured:
        return
    path = sa_path or SERVICE_ACCOUNT_PATH
    credentials = sa.Credentials.from_service_account_file(path, scopes=_SCOPES)
    genai.configure(credentials=credentials)
    _configured = True


def sanitize_json_text(text: str) -> str:
    """Extract JSON from markdown/text wrapper."""
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def call_json_model(
    model: str,
    system_instruction: str,
    user_payload: str,
    temperature: float,
    max_retries: int,
) -> Any:
    """Call Generative AI model and parse JSON response."""
    configure_genai()
    last_error: Optional[Exception] = None

    for attempt in range(1, max_retries + 1):
        try:
            m = genai.GenerativeModel(model, system_instruction=system_instruction)
            response = m.generate_content(
                user_payload,
                generation_config=genai.GenerationConfig(
                    temperature=temperature,
                    response_mime_type="application/json",
                ),
            )
            text = sanitize_json_text(response.text or "")
            try:
                return json.loads(text)
            except json.JSONDecodeError as je:
                print(f"  JSON parse error: {je}. Raw text: {text[:200]}...", file=sys.stderr)
                last_error = je
                # Retry — model might return valid JSON on next attempt
        except Exception as exc:
            last_error = exc
        if attempt < max_retries:
            wait_time = min(2 ** attempt, 10)
            print(
                f"  [attempt {attempt}/{max_retries}] Retrying in {wait_time}s... ({type(last_error).__name__})",
                file=sys.stderr,
            )
            time.sleep(wait_time)

    raise RuntimeError(
        f"Model call failed after {max_retries} attempts: {last_error}"
    ) from last_error


def normalize_text(value: Optional[str]) -> str:
    return (value or "").strip()


def slugify(value: str) -> str:
    value = value.lower()
    value = re.sub(r"[^a-z0-9]+", "-", value)
    return value.strip("-")[:40] or "slot"


def build_slot_id(entity: str, intent_stage: str, sub_entity: str, row_index: int) -> str:
    entity_token = slugify(entity).replace("-", "_").upper()[:10]
    intent_token = slugify(intent_stage).replace("-", "_").upper()[:10]
    sub_token = slugify(sub_entity).replace("-", "_").upper()[:18]
    return f"{entity_token}-{intent_token}-{sub_token}-{row_index:04d}"


def ensure_list_of_strings(value: Any) -> List[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, str):
        return [part.strip() for part in value.split("|") if part.strip()]
    return [str(value).strip()]


# ============================================================================
# PHASE 1: RESEARCH CLASSIFICATION
# ============================================================================

def _normalize_research_row(raw: Dict[str, Any], row_index: int, original_row: Dict[str, str]) -> Dict[str, Any]:
    """Normalize one LLM classification result into the 8-column research table format.

    Preserves the user's original words verbatim in exact_user_question.
    """
    entity = normalize_text(raw.get("entity", "")).lower()
    if entity not in ALLOWED_ENTITIES:
        entity = "skin concern"

    sub_entity = normalize_text(raw.get("sub_entity", "")) or "general"
    intent_stage = normalize_text(raw.get("intent_stage", ""))
    intent_type = normalize_text(raw.get("intent_type", ""))

    # exact_user_question: preserve verbatim from input — title + description
    # The LLM may return a cleaned version, but we also keep the raw original
    llm_question = normalize_text(raw.get("exact_user_question", ""))

    # Build verbatim original from whatever input fields exist
    original_title = normalize_text(
        original_row.get("title", "") or original_row.get("Exact user tone (EN)", "")
        or original_row.get("Example user asks (EN / Hinglish)", "")
        or original_row.get("core_query", "") or original_row.get("Core query", "")
        or original_row.get("user_tone_en", "")
    )
    original_desc = normalize_text(
        original_row.get("description", "") or original_row.get("selftext", "")
    )

    # Use LLM's version if it has one, but append original verbatim if different
    if llm_question:
        exact_question = llm_question
    elif original_title:
        exact_question = original_title
    else:
        exact_question = ""

    # If there's a description and it's different from the question, append it
    if original_desc and original_desc not in exact_question:
        exact_question = f"{exact_question} — {original_desc[:200]}" if exact_question else original_desc[:300]

    key_things = normalize_text(raw.get("key_things_mentioned", ""))
    user_expects = normalize_text(raw.get("user_expects", ""))

    # can_answer: default True — only False for pure competitor reviews,
    # medical-prescription-only, or completely off-topic
    can_answer_raw = raw.get("can_answer", True)
    if isinstance(can_answer_raw, str):
        can_answer = can_answer_raw.lower() not in ("false", "no", "0")
    else:
        can_answer = bool(can_answer_raw)

    return {
        "id": row_index,
        "entity": entity,
        "sub_entity": sub_entity,
        "intent_stage": intent_stage,
        "intent_type": intent_type,
        "exact_user_question": exact_question,
        "key_things_mentioned": key_things,
        "user_expects": user_expects,
        "can_answer": can_answer,
    }


def classify_row(
    row: Dict[str, str],
    row_index: int,
    model: str,
    temperature: float,
    max_retries: int,
) -> List[Dict[str, Any]]:
    """Classify a raw data row into the 8-column research table.

    Input can be anything — a pre-processed CSV row with correct/incorrect/missing
    fields, or a raw Reddit post with just title + description + comments.
    The LLM reads ALL available fields, infers what's correct, and outputs
    the 8 research columns.

    Returns a LIST (usually 1 item, 2+ if genuinely unrelated concerns).
    """
    # Dump ALL available fields so the LLM can see everything
    payload = json.dumps(
        {
            "task": "Classify this user query into the research table format.",
            "raw_data": row,
        },
        ensure_ascii=False,
        indent=2,
    )

    prompt = CLASSIFICATION_PROMPT.format(
        entity_list=" | ".join(ALLOWED_ENTITIES),
        brand_list=", ".join(BRANDS),
    )

    result = call_json_model(
        model=model,
        system_instruction=prompt,
        user_payload=payload,
        temperature=temperature,
        max_retries=max_retries,
    )

    # Handle both single dict and array responses
    if isinstance(result, dict):
        result = [result]
    if not isinstance(result, list):
        result = []

    rows = []
    for raw in result:
        if isinstance(raw, dict) and (raw.get("exact_user_question") or raw.get("entity")):
            rows.append(_normalize_research_row(raw, row_index, row))

    # Fallback: if LLM returned nothing, create minimal row from input
    if not rows:
        rows.append(_normalize_research_row({}, row_index, row))

    return rows


def build_research_row(classified: Dict[str, Any]) -> Dict[str, Any]:
    """Build output row for research CSV. Returns the classified 8 columns."""
    return classified


# ============================================================================
# PHASE 2: QUERY GENERATION & FLATTENING
# ============================================================================

def normalize_query_result(result: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize LLM query generation output into paired {en, hinglish, brand} format.

    Each query type becomes a list of objects with en + hinglish + brand together,
    so answer generation knows they're the same query in two languages.
    """
    def _brand(val: Any) -> str:
        val = normalize_text(str(val or ""))
        return val if val in BRANDS else ""

    def _normalize_query_obj(obj: Any) -> Optional[Dict[str, str]]:
        """Normalize one {en, hinglish, brand, ...} object."""
        if not isinstance(obj, dict):
            return None
        en = normalize_text(str(obj.get("en", "")))
        if not en:
            return None
        return {
            "en": en,
            "hinglish": normalize_text(str(obj.get("hinglish", ""))),
            "brand": _brand(obj.get("brand", "")),
        }

    def _normalize_personalized_obj(obj: Any) -> Optional[Dict[str, Any]]:
        """Normalize one personalized query with modifiers."""
        base = _normalize_query_obj(obj)
        if not base:
            return None
        modifiers = obj.get("modifiers", []) if isinstance(obj, dict) else []
        if isinstance(modifiers, list):
            modifiers = [normalize_text(str(m)) for m in modifiers if normalize_text(str(m))]
        else:
            modifiers = []
        base["modifiers"] = modifiers
        return base

    def _normalize_query_list(items: Any, normalizer=_normalize_query_obj) -> List[Dict]:
        """Normalize a list of query objects, filtering out invalid ones."""
        if not isinstance(items, list):
            return []
        return [n for n in (normalizer(item) for item in items) if n]

    # Main query
    main_raw = result.get("main_query", {})
    if not isinstance(main_raw, dict):
        main_raw = {}
    main_query = {
        "en": normalize_text(str(main_raw.get("en", ""))),
        "hinglish": normalize_text(str(main_raw.get("hinglish", ""))),
        "brand": _brand(main_raw.get("brand", "")),
    }

    return {
        "main_query": main_query,
        "personalized_queries": _normalize_query_list(
            result.get("personalized_queries"), _normalize_personalized_obj
        ),
        "comparison_queries": _normalize_query_list(result.get("comparison_queries")),
        "freshness_queries": _normalize_query_list(result.get("freshness_queries")),
        "follow_up_queries": _normalize_query_list(result.get("follow_up_queries")),
    }


def generate_slot_queries(
    slot: Dict[str, Any],
    row: Dict[str, str],
    model: str,
    temperature: float,
    max_retries: int,
    already_used_combinations: str = "",
) -> Dict[str, Any]:
    """Generate all query types for one slot using the new prompt structure.

    Returns a single dict with main, personalized, comparison, freshness,
    and follow-up queries in EN + Hinglish + brand.
    """
    entity = slot.get("entity", "")
    sub_entity = slot.get("sub_entity", "")
    exact_q = slot.get("exact_user_question", "")
    key_things = slot.get("key_things_mentioned", "")

    # Build modifier rules block with slot context
    modifier_block = MODIFIER_RULES_BLOCK.format(
        exact_user_question=exact_q,
        entity=entity,
        sub_entity=sub_entity,
        key_things_mentioned=key_things,
        already_used_combinations=already_used_combinations or "(none yet — you have full freedom)",
    )

    # Build full prompt
    prompt = QUERY_GENERATION_PROMPT.format(
        modifier_rules_block=modifier_block,
        entity=entity,
        sub_entity=sub_entity,
        language_rules_block=LANGUAGE_RULES_BLOCK,
        brand_profiles_block=BRAND_PROFILES_BLOCK,
        brand_safe_block=BRAND_SAFE_BLOCK.format(brand_list=", ".join(BRANDS)),
    )

    payload = json.dumps(
        {
            "task": "Generate queries for this slot.",
            "slot": slot,
            "source_row": row,
        },
        ensure_ascii=False,
        indent=2,
    )

    result = call_json_model(
        model=model,
        system_instruction=prompt,
        user_payload=payload,
        temperature=temperature,
        max_retries=max_retries,
    )

    if not isinstance(result, dict):
        return normalize_query_result({})

    return normalize_query_result(result)


def build_query_output_row(
    slot: Dict[str, Any],
    queries: Dict[str, Any],
) -> Dict[str, Any]:
    """Build one output row combining research slot + generated queries.

    Paired query objects are JSON-encoded for CSV storage.
    """
    return {
        "id": slot.get("id", ""),
        "entity": slot.get("entity", ""),
        "sub_entity": slot.get("sub_entity", ""),
        "intent_stage": slot.get("intent_stage", ""),
        "intent_type": slot.get("intent_type", ""),
        "exact_user_question": slot.get("exact_user_question", ""),
        "key_things_mentioned": slot.get("key_things_mentioned", ""),
        "user_expects": slot.get("user_expects", ""),
        "main_query": json.dumps(queries.get("main_query", {}), ensure_ascii=False),
        "personalized_queries": json.dumps(queries.get("personalized_queries", []), ensure_ascii=False),
        "comparison_queries": json.dumps(queries.get("comparison_queries", []), ensure_ascii=False),
        "freshness_queries": json.dumps(queries.get("freshness_queries", []), ensure_ascii=False),
        "follow_up_queries": json.dumps(queries.get("follow_up_queries", []), ensure_ascii=False),
    }


# ============================================================================
# FILE I/O
# ============================================================================

def load_rows(path: str) -> List[Dict[str, str]]:
    with open(path, newline="", encoding="utf-8-sig") as handle:
        return list(csv.DictReader(handle))


def write_csv(path: str, rows: Iterable[Dict[str, Any]], columns: List[str]) -> None:
    out_path = Path(path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


# ============================================================================
# MAIN PIPELINE
# ============================================================================

def process_rows(args: argparse.Namespace) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Process all rows: classify + generate + flatten."""
    configure_genai(args.service_account)
    input_rows = load_rows(args.input)

    start = max(args.resume_from, 0)
    end = len(input_rows) if args.limit is None else min(len(input_rows), start + args.limit)

    research_outputs: List[Dict[str, Any]] = []
    query_outputs: List[Dict[str, Any]] = []

    for row_index in range(start, end):
        row = input_rows[row_index]

        # Phase 1: Classify (may return multiple slots per row)
        print(f"[{row_index}] Classifying row...", file=sys.stderr)
        slots = classify_row(
            row=row,
            row_index=row_index,
            model=args.classify_model,
            temperature=args.temperature_classify,
            max_retries=args.max_retries,
        )
        print(f"  → {len(slots)} slot(s) extracted", file=sys.stderr)
        time.sleep(args.sleep_seconds)

        for slot in slots:
            research_outputs.append(build_research_row(slot))

            # Phase 2: Generate queries per slot
            print(f"[{row_index}] Generating queries for slot...", file=sys.stderr)
            queries = generate_slot_queries(
                slot=slot,
                row=row,
                model=args.generate_model,
                temperature=args.temperature_generate,
                max_retries=args.max_retries,
            )
            time.sleep(args.sleep_seconds)

            # Build output row
            output_row = build_query_output_row(slot, queries)
            query_outputs.append(output_row)

        print(
            f"[done] row={row_index} entity={slot.get('entity', '')} "
            f"personalized={len(queries.get('personalized_queries_en', []))}",
            file=sys.stderr,
        )

    return research_outputs, query_outputs


def main() -> int:
    args = parse_args()

    print("Starting FAQ query generation pipeline...", file=sys.stderr)
    research_outputs, query_outputs = process_rows(args)

    if args.output_research:
        write_csv(args.output_research, research_outputs, OUTPUT_COLUMNS_RESEARCH)
        print(
            f"Wrote {len(research_outputs)} research rows to {args.output_research}",
            file=sys.stderr,
        )

    write_csv(args.output_queries, query_outputs, OUTPUT_COLUMNS_FINAL_QUERY_LIST)
    print(
        f"Wrote {len(query_outputs)} query rows to {args.output_queries}",
        file=sys.stderr,
    )

    # Brand distribution summary across all slots in this run
    from collections import Counter
    brand_counts = Counter(
        r.get("suggested_ownership", "") for r in query_outputs
        if r.get("suggested_ownership")
    )
    total = sum(brand_counts.values()) or 1
    print("\n── Brand Distribution (this run) ──", file=sys.stderr)
    for brand in BRANDS:
        count = brand_counts.get(brand, 0)
        pct = count * 100 / total
        bar = "█" * int(pct / 5)
        print(f"  {brand:<16} {count:>3} ({pct:4.1f}%) {bar}", file=sys.stderr)
    missing = [b for b in BRANDS if brand_counts.get(b, 0) == 0]
    if missing:
        print(
            f"  ⚠ No assignments: {', '.join(missing)} — review if topic mix is too narrow",
            file=sys.stderr,
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
