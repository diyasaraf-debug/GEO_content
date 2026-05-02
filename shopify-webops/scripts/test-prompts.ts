import { readStateFromDb } from "../src/services/db/database.ts";
import {
  generateTitleDraft,
  generateDescriptionDraft,
  generateSeoTitleDraft,
  generateSeoDescriptionDraft,
  generateImageAltDraft,
  generateImageDescriptionDraft
} from "../src/services/ai/ai.ts";

async function main() {
  const brand = process.argv[2] ?? "aqua-staging";
  const state = readStateFromDb();
  const products = (state.products as any[]).filter((p) => p.brand === brand);
  if (!products.length) {
    console.error(`No products found for brand "${brand}".`);
    process.exit(1);
  }

  const product = products[0];
  const image = product.images?.[0] ?? { id: "none", url: "" };

  console.log(`\n=== Brand: ${brand} ===`);
  console.log(`=== Product: ${product.title?.value ?? product.title}  (${product.handle}) ===`);
  console.log(`=== Vendor: ${product.vendor} ===\n`);

  const t0 = Date.now();
  const [title, desc, seoT, seoD, alt, imgDesc] = await Promise.all([
    generateTitleDraft(product),
    generateDescriptionDraft(product),
    generateSeoTitleDraft(product),
    generateSeoDescriptionDraft(product),
    generateImageAltDraft(product, image),
    generateImageDescriptionDraft(product, image)
  ]);
  const dt = Date.now() - t0;

  const show = (label: string, d: any) => {
    console.log(`[${label}] (${d.provider}, ${d.confidence}%, ${d.text.length}ch)\n  ${d.text}`);
    if (d.complianceWarnings?.length) {
      console.log(`  ⚠ warnings:`);
      for (const w of d.complianceWarnings) {
        console.log(`    - [${w.severity}] ${w.code}: ${w.message}`);
      }
    }
    console.log("");
  };

  show("TITLE", title);
  show("DESCRIPTION", desc);
  show("SEO TITLE", seoT);
  show("SEO DESCRIPTION", seoD);
  show("IMAGE ALT", alt);
  show("IMAGE DESC", imgDesc);

  console.log(`\n=== total ${dt}ms ===`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
