import type { BenchmarkRecord } from "../types.ts";

export const benchmarkRecords: BenchmarkRecord[] = [
  {
    id: "bench_001",
    productId: "prod_001",
    scenario: "title_generation",
    approvedReference: "Brightening Ceramide & Vitamin C Sunscreen - 50g",
    notes: "Benchmark for sunscreen title quality and attribute ordering."
  },
  {
    id: "bench_002",
    productId: "prod_001",
    scenario: "alt_text_generation",
    approvedReference:
      "Ceramide and Vitamin C sunscreen bottle with SPF 50+ label on front pack.",
    notes: "Benchmark for PDP front-pack image."
  },
  {
    id: "bench_003",
    productId: "prod_002",
    scenario: "category_assignment",
    approvedReference: "Beauty & Personal Care > Skin Care > Serums",
    notes: "Benchmark for active-led serum classification."
  },
  {
    id: "bench_004",
    productId: "prod_003",
    scenario: "description_generation",
    approvedReference:
      "<p>A brightening combo designed for daily use with complementary products.</p>",
    notes: "Benchmark for combo product description structure."
  },
  {
    id: "bench_005",
    productId: "prod_001",
    scenario: "clinical_extraction",
    approvedReference: {
      spfValue: "50+",
      paRating: "PA++++"
    },
    notes: "Compliance-reviewed clinical extraction reference."
  }
];
