import type { Product } from "../types.ts";

export type ComplianceWarning = {
  code: string;
  message: string;
  severity: "hard" | "soft";
};

type ClaimGate = {
  code: string;
  pattern: RegExp;
  requiredMetafield?: string;
  requiredValueEquals?: string;
  message: string;
  severity: "hard" | "soft";
};

const CLAIM_GATES: ClaimGate[] = [
  {
    code: "spf_claim_unverified",
    pattern: /\bSPF\s?\d{1,3}\b/i,
    requiredMetafield: "custom.spf_tested",
    requiredValueEquals: "true",
    message: "Output references SPF but `custom.spf_tested` is not set to true.",
    severity: "hard"
  },
  {
    code: "clinical_claim_unsourced",
    pattern: /\b(clinical(ly)? (proven|tested|shown)|clinical study|clinical trial)\b/i,
    requiredMetafield: "custom.clinical_sources",
    message: "Output claims clinical evidence but `custom.clinical_sources` is empty.",
    severity: "hard"
  },
  {
    code: "dermat_tested_unsourced",
    pattern: /\bdermatologist(-|\s)?(tested|approved|recommended)\b/i,
    requiredMetafield: "custom.dermat_tested",
    requiredValueEquals: "true",
    message: "Output claims dermatologist endorsement but `custom.dermat_tested` is not set to true.",
    severity: "hard"
  },
  {
    code: "invented_percentage",
    pattern: /\b\d{1,2}%\s+(reduction|improvement|increase|decrease|fewer|more)\b/i,
    requiredMetafield: "custom.efficacy_studies",
    message: "Output cites a specific efficacy percentage; require `custom.efficacy_studies` to back it.",
    severity: "hard"
  },
  {
    code: "award_unverified",
    pattern: /\b(award[\s-]winning|best[\s-]in[\s-]class|#1\s+selling|no\.?\s?1\s+selling)\b/i,
    requiredMetafield: "custom.awards",
    message: "Output references awards or ranking; require `custom.awards` metafield.",
    severity: "hard"
  },
  {
    code: "cure_language",
    pattern: /\b(cures|heals|treats|eliminates)\s+(acne|eczema|psoriasis|rosacea)\b/i,
    message: "Medical cure language ('cures/heals/treats') is not permitted for cosmetic products.",
    severity: "hard"
  },
  {
    code: "pregnancy_claim",
    pattern: /\b(safe\s+(during|for|in)\s+pregnancy|pregnancy[-\s]safe)\b/i,
    requiredMetafield: "custom.pregnancy_safe",
    requiredValueEquals: "true",
    message: "Pregnancy-safety claim requires `custom.pregnancy_safe=true`.",
    severity: "hard"
  },
  {
    code: "fda_approval",
    pattern: /\bFDA[-\s]?approved\b/i,
    message: "Cosmetic products are generally not FDA-approved; do not claim it.",
    severity: "hard"
  }
];

export type BrandSoftRule = {
  code: string;
  vendorMatches: RegExp;
  pattern: RegExp;
  message: string;
};

const BRAND_SOFT_RULES: BrandSoftRule[] = [
  {
    code: "dermaco_missing_mechanism",
    vendorMatches: /derma\s?co/i,
    pattern: /.{20,}/,
    message: "Derma Co copy should reference mechanism of action (e.g., keratolysis, tyrosinase inhibition) when discussing actives."
  },
  {
    code: "drsheths_missing_indian_context",
    vendorMatches: /sheth/i,
    pattern: /.{40,}/,
    message: "Dr. Sheth's copy should reference Indian skin, Indian climate, or melanin-rich skin context."
  }
];

export function metafieldValue(product: Product, key: string): string | null {
  const mf = product.metafields[key];
  if (!mf) return null;
  const v = mf.value as unknown;
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return (v as unknown[]).length ? JSON.stringify(v) : null;
  return String(v);
}

export function runComplianceChecks(output: string, product: Product): ComplianceWarning[] {
  const warnings: ComplianceWarning[] = [];
  const plain = output.replace(/<[^>]+>/g, " ");

  for (const gate of CLAIM_GATES) {
    if (!gate.pattern.test(plain)) continue;

    if (!gate.requiredMetafield) {
      warnings.push({ code: gate.code, message: gate.message, severity: gate.severity });
      continue;
    }

    const actual = metafieldValue(product, gate.requiredMetafield);
    if (gate.requiredValueEquals !== undefined) {
      if (String(actual).toLowerCase() !== gate.requiredValueEquals.toLowerCase()) {
        warnings.push({ code: gate.code, message: gate.message, severity: gate.severity });
      }
    } else if (!actual) {
      warnings.push({ code: gate.code, message: gate.message, severity: gate.severity });
    }
  }

  for (const rule of BRAND_SOFT_RULES) {
    if (!rule.vendorMatches.test(product.vendor)) continue;
    if (!rule.pattern.test(plain)) continue;
    if (rule.code === "dermaco_missing_mechanism") {
      const hasMechanism = /\b(keratolysis|tyrosinase|inhibit|inflammation pathway|cuticle|comedone|mechanism|biosynthesis|receptor|pathway)\b/i.test(plain);
      if (!hasMechanism) warnings.push({ code: rule.code, message: rule.message, severity: "soft" });
    } else if (rule.code === "drsheths_missing_indian_context") {
      const hasIndianCtx = /\b(indian\s+(skin|climate|weather|context)|melanin[-\s]rich|humid|monsoon|indian\s+heritage|dermat)\b/i.test(plain);
      if (!hasIndianCtx) warnings.push({ code: rule.code, message: rule.message, severity: "soft" });
    }
  }

  return warnings;
}

export function runIngredientConflictCheck(output: string, product: Product): ComplianceWarning[] {
  const warnings: ComplianceWarning[] = [];
  const declared = metafieldValue(product, "custom.ingredient_list");
  if (!declared) return warnings;

  const declaredSet = new Set(
    declared
      .toLowerCase()
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );

  const HERO_INGREDIENTS = [
    "retinol", "retinoid", "bakuchiol",
    "salicylic acid", "glycolic acid", "lactic acid", "mandelic acid", "azelaic acid", "kojic acid",
    "niacinamide", "vitamin c", "ascorbic acid", "vitamin e", "tocopherol",
    "hyaluronic acid", "ceramide", "ceramides", "peptide", "peptides",
    "centella asiatica", "cica", "alpha arbutin", "arbutin", "tranexamic acid",
    "benzoyl peroxide", "zinc pyrithione",
    "keratin", "argan oil", "tea tree", "rosehip oil"
  ];

  const plain = output.replace(/<[^>]+>/g, " ").toLowerCase();
  for (const ingredient of HERO_INGREDIENTS) {
    const regex = new RegExp(`\\b${ingredient.replace(/\s+/g, "\\s+")}\\b`, "i");
    if (regex.test(plain)) {
      const present = Array.from(declaredSet).some((d) => d.includes(ingredient));
      if (!present) {
        warnings.push({
          code: "ingredient_not_in_formula",
          message: `Output mentions "${ingredient}" but it is not listed in the product's declared ingredients.`,
          severity: "hard"
        });
      }
    }
  }

  return warnings;
}
