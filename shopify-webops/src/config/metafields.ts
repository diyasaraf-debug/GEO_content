import type { MetafieldDefinition } from "../types.ts";

export const metafieldRegistry: MetafieldDefinition[] = [
  {
    namespace: "custom",
    key: "skin_concerns",
    owner: "product",
    type: "list.single_line_text_field",
    label: "Skin Concerns",
    description: "Customer-facing list of concerns the product addresses.",
    overwritePolicy: "allow_if_empty",
    visibility: {
      visibleOnStorefront: true,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: true,
      agenticCatalogEligible: true
    },
    lockState: "auto_managed"
  },
  {
    namespace: "custom",
    key: "routine_labels",
    owner: "product",
    type: "list.single_line_text_field",
    label: "Routine Labels",
    description: "Routine step labels such as AM, PM, treatment.",
    overwritePolicy: "allow_if_empty",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: true,
      agenticCatalogEligible: true
    },
    lockState: "auto_managed"
  },
  {
    namespace: "custom",
    key: "time_of_use",
    owner: "product",
    type: "single_line_text_field",
    label: "Time Of Use",
    description: "Recommended routine time.",
    allowedValues: ["AM Only", "PM Only", "AM + PM"],
    overwritePolicy: "allow_if_empty",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: true,
      agenticCatalogEligible: true
    },
    lockState: "auto_managed"
  },
  {
    namespace: "custom",
    key: "free_from",
    owner: "product",
    type: "list.single_line_text_field",
    label: "Free From",
    description: "Controlled free-from claim values.",
    allowedValues: [
      "Parabens",
      "Sulphates",
      "Phthalates",
      "Mineral Oil",
      "Fragrance",
      "Silicones",
      "Alcohol",
      "Artificial Colourants"
    ],
    overwritePolicy: "allow_if_empty",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: true,
      agenticCatalogEligible: true
    },
    lockState: "manual_lock"
  },
  {
    namespace: "custom",
    key: "pregnancy_safe",
    owner: "product",
    type: "boolean",
    label: "Pregnancy Safe",
    description: "Compliance-sensitive flag requiring review.",
    overwritePolicy: "never_overwrite_manual",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: true,
      agenticCatalogEligible: true
    },
    lockState: "compliance_lock"
  },
  {
    namespace: "custom",
    key: "sensitivity_warnings",
    owner: "product",
    type: "list.single_line_text_field",
    label: "Sensitivity Warnings",
    description: "Warnings that can power PDPs, KB, and schema.",
    overwritePolicy: "allow_if_auto",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: true,
      agenticCatalogEligible: true
    },
    lockState: "compliance_lock"
  },
  {
    namespace: "custom",
    key: "clinical_results",
    owner: "product",
    type: "json",
    label: "Clinical Results",
    description: "Structured clinical extraction draft only.",
    overwritePolicy: "never_overwrite_manual",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: false,
      agenticCatalogEligible: true
    },
    lockState: "compliance_lock"
  },
  {
    namespace: "shopify",
    key: "suitable-for-skin-type",
    owner: "product",
    type: "list.single_line_text_field",
    label: "Suitable For Skin Type",
    description: "Native Shopify metafield unlocked by category assignment.",
    overwritePolicy: "allow_if_empty",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: true,
      agenticCatalogEligible: true
    },
    lockState: "auto_managed"
  },
  {
    namespace: "custom",
    key: "external_pdp_url",
    owner: "product",
    type: "url",
    label: "External PDP URL",
    description: "Direct link to the product's online store page. Required for Shopify Agentic Storefronts (Agentic Plan).",
    overwritePolicy: "allow_if_empty",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: true,
      kbEligible: false,
      agenticCatalogEligible: true
    },
    lockState: "auto_managed"
  },
  {
    namespace: "internal",
    key: "image_description",
    owner: "image",
    type: "multi_line_text_field",
    label: "Image Description",
    description: "Operational image description used by alt generation and QA.",
    overwritePolicy: "allow_if_empty",
    visibility: {
      visibleOnStorefront: false,
      visibleInInternalUi: true,
      schemaEligible: false,
      kbEligible: false,
      agenticCatalogEligible: false
    },
    lockState: "auto_managed"
  }
];
