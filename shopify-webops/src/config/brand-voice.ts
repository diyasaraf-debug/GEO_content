export type CopyExample = {
  field: "title" | "description" | "seo_title" | "meta_description";
  text: string;
};

export type BrandVoice = {
  canonical: string;
  category: "skincare" | "haircare";
  tone: string;
  mustDo: string;
  avoid: string;
  heroIngredients: string[];
  copyExamples: CopyExample[];
};

export const BRAND_VOICE: Record<string, BrandVoice> = {
  "Aqualogica": {
    canonical: "Aqualogica",
    category: "skincare",
    tone: "fresh, practical, sensorial, wearability-focused, young-adult-friendly, climate-smart",
    mustDo: "focus on texture and feel (gel, lightweight, non-sticky, dewy), hydration science, daily wearability, reapplication ease, climate comfort (humid weather, sweat-proof, monsoon-ready). Explain WHY a texture works for a climate/skin type with dermatology reasoning.",
    avoid: "heavy medicalized safety language, complex contraindication protocols, mechanism-only copy with no sensorial context",
    heroIngredients: ["hyaluronic acid", "coconut water", "cica", "niacinamide"],
    copyExamples: [
      {
        field: "description",
        text: "<p>A featherlight gel-cream that sinks in without a film — cica and hyaluronic acid pull moisture from humid air into the skin, so hydration holds through Mumbai afternoons without trapping sweat under a heavy layer.</p>"
      },
      {
        field: "seo_title",
        text: "Hydrating Gel Moisturiser – Monsoon-Ready | Aqualogica"
      },
      {
        field: "meta_description",
        text: "A lightweight cica + hyaluronic acid gel that holds hydration through humid days without stickiness. Daily wear, monsoon-ready. Shop Aqualogica now."
      },
      {
        field: "title",
        text: "Cica + Hyaluronic Acid Hydrating Gel Moisturiser"
      }
    ]
  },
  "Dr. Sheth's": {
    canonical: "Dr. Sheth's",
    category: "skincare",
    tone: "deep dermatology expertise but approachable, Indian-skin-aware, nuanced clinical reasoning",
    mustDo: "include Indian climate context, Indian skin and hair concern depth, melanin-rich skin behavior. Reference dermatology heritage and 20+ years of Indian skin understanding. Use suitability grids and decision trees when useful.",
    avoid: "pure sensorial-first framing, overly generic lifestyle advice, budget-first copy without clinical depth",
    heroIngredients: ["ceramides", "niacinamide", "centella asiatica", "haldi (turmeric)", "cica"],
    copyExamples: [
      {
        field: "description",
        text: "<p>Formulated for melanin-rich Indian skin, this serum pairs 5% niacinamide with centella asiatica. Sustained application over 8–12 weeks evens pigmentation and calms post-inflammatory marks without the irritation common with stronger actives.</p>"
      },
      {
        field: "seo_title",
        text: "Niacinamide Serum for Indian Skin | Dr. Sheth's"
      },
      {
        field: "meta_description",
        text: "A dermat-led niacinamide + cica serum for Indian skin tones. Addresses pigmentation and post-acne marks over 8–12 weeks. Shop Dr. Sheth's."
      },
      {
        field: "title",
        text: "5% Niacinamide Serum with Centella for Pigmentation"
      }
    ]
  },
  "The Derma Co": {
    canonical: "The Derma Co",
    category: "skincare",
    tone: "direct, precise, rooted in Indian context, mechanism-aware, evidence-heavy, clinical confidence",
    mustDo: "explain actives at concentration level (what % works, why), mechanism of action simply, efficacy timelines, contraindications, active pairing protocols. Include protocol steps with timing.",
    avoid: "soft generic reassurance without reasoning, vague ingredient claims, family-safe messaging without mechanism",
    heroIngredients: ["salicylic acid", "retinol", "hyaluronic acid", "niacinamide", "glycolic acid", "azelaic acid", "vitamin C"],
    copyExamples: [
      {
        field: "description",
        text: "<p>A 2% salicylic acid face wash targeting active acne through follicular keratolysis. Use AM and PM; visible reduction in comedones in 4–6 weeks with consistent protocol. Pair with a ceramide moisturiser to offset dryness.</p>"
      },
      {
        field: "seo_title",
        text: "2% Salicylic Acid Face Wash – Acne Protocol | Derma Co"
      },
      {
        field: "meta_description",
        text: "2% salicylic acid face wash: follicular keratolysis reduces comedones in 4–6 weeks. Mechanism-led acne protocol. Shop The Derma Co."
      },
      {
        field: "title",
        text: "2% Salicylic Acid Anti-Acne Face Wash"
      }
    ]
  },
  "BBlunt": {
    canonical: "BBlunt",
    category: "haircare",
    tone: "salon-expert, confident, style-forward, professional haircare authority",
    mustDo: "focus on hair texture, styling, salon-grade results at home, damage repair, colour care. Reference professional hairstylist perspective. Address Indian hair types (thick, coarse, wavy, frizzy) and Indian climate impact on hair.",
    avoid: "skincare-first framing, overly clinical dermatology language for hair concerns",
    heroIngredients: ["keratin", "argan oil", "quinoa", "rice protein"],
    copyExamples: [
      {
        field: "description",
        text: "<p>A salon-grade keratin serum that seals frizz at the cuticle — built for thick Indian hair fighting monsoon humidity. Finish styling with heat protection up to 230°C; a few drops deliver the smooth blow-out feel without weighing hair down.</p>"
      },
      {
        field: "seo_title",
        text: "Keratin Hair Serum – Anti-Frizz Salon Finish | BBlunt"
      },
      {
        field: "meta_description",
        text: "Salon-grade keratin serum seals frizz and protects styling up to 230°C. Made for thick Indian hair and Indian humidity. Shop BBlunt."
      },
      {
        field: "title",
        text: "Keratin Anti-Frizz Hair Serum with Argan Oil"
      }
    ]
  }
};

const VENDOR_ALIASES: Record<string, string> = {
  "aqualogica": "Aqualogica",
  "aqualogicaprod": "Aqualogica",
  "aqualogica prod": "Aqualogica",
  "aqualogicadev": "Aqualogica",
  "aqualogica dev": "Aqualogica",
  "aqualogica staging": "Aqualogica",
  "aqua-staging": "Aqualogica",
  "dr. sheth's": "Dr. Sheth's",
  "dr sheth's": "Dr. Sheth's",
  "dr sheths": "Dr. Sheth's",
  "drsheths": "Dr. Sheth's",
  "dr-sheths": "Dr. Sheth's",
  "the derma co": "The Derma Co",
  "the derma co.": "The Derma Co",
  "thedermaco": "The Derma Co",
  "derma co": "The Derma Co",
  "dermaco": "The Derma Co",
  "bblunt": "BBlunt",
  "b:blunt": "BBlunt",
  "b-blunt": "BBlunt",
  "bblunt-com": "BBlunt"
};

export function resolveBrandVoice(vendor: string | undefined | null): BrandVoice | null {
  if (!vendor) return null;
  const direct = BRAND_VOICE[vendor];
  if (direct) return direct;
  const norm = vendor.trim().toLowerCase();
  const canonical = VENDOR_ALIASES[norm];
  return canonical ? BRAND_VOICE[canonical] ?? null : null;
}
