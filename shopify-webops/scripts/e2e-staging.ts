// End-to-end on aqua-staging:
// 1. pick a product
// 2. run content workflow → suggestions land in approval queue
// 3. approve one → approval-execution pushes to Shopify
// 4. re-sync → verify value landed

const BASE = "http://localhost:3000";
const BRAND = "aqua-staging";

async function req(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-brand": BRAND,
      ...(headers ?? {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  try {
    return { status: res.status, json: JSON.parse(text) };
  } catch {
    return { status: res.status, json: text };
  }
}

function log(label: string, data: unknown) {
  console.log(`\n=== ${label} ===`);
  console.log(typeof data === "string" ? data : JSON.stringify(data, null, 2).slice(0, 1500));
}

async function main() {
  // Step 1 — confirm products synced
  const state = await req("GET", "/api/state");
  const brandProducts = ((state.json as any).products ?? []).filter((p: any) => p.brand === BRAND);
  log("products for aqua-staging", { count: brandProducts.length, firstId: brandProducts[0]?.id });
  if (!brandProducts.length) throw new Error("no aqua-staging products in state — run sync first");

  const pick = brandProducts[0];
  console.log(`\nPicked: ${pick.title?.value ?? pick.title} (${pick.id})`);

  // Step 2 — queue workflow suggestions for this product
  const wf = await req("POST", "/api/workflows/queue", {
    trigger: "product_updated",
    productId: pick.id
  });
  log("workflow queue result", {
    status: wf.status,
    changeCount: (wf.json as any)?.result?.changes?.length ?? (wf.json as any)?.changes?.length,
    issues: (wf.json as any)?.result?.issues ?? (wf.json as any)?.issues
  });

  // Step 3 — read approval queue
  const queue = await req("GET", "/api/approvals/queue");
  const raw = queue.json as any;
  const items: any[] = Array.isArray(raw) ? raw : (raw.items ?? raw.queue ?? []);
  const pickIdSuffix = pick.id.split("/").pop();
  const pending = items.filter(
    (i: any) => i.status === "pending" && String(i.suggestion?.entityId ?? "").includes(pickIdSuffix)
  );
  log("pending items for picked product", {
    total: Array.isArray(items) ? items.length : (items.items?.length ?? 0),
    forThisProduct: pending.length,
    first: pending[0]
  });

  if (!pending.length) {
    console.log("\nNo pending approvals produced by workflow run — skipping approval test.");
    return;
  }

  // Step 4 — approve one
  const toApprove = pending[0];
  console.log(`\nApproving: ${toApprove.id} (field=${toApprove.suggestion.field}, proposed="${String(toApprove.suggestion.proposedValue).slice(0, 80)}")`);
  const apply = await req("POST", "/api/approvals/apply-by-id", {
    queueId: toApprove.id,
    brand: BRAND,
    actor: "e2e-test"
  });
  log("approval apply result", apply);

  // Step 5 — partial re-sync: just this product, not all 197
  console.log("\nPartial re-sync (single product) to verify the write landed...");
  const sync = await req("POST", "/api/shopify/product/sync", { productId: pick.id });
  log("partial sync result", {
    status: sync.status,
    productId: (sync.json as any)?.productId
  });

  const state2 = await req("GET", "/api/state");
  const prodAfter = ((state2.json as any).products ?? []).find((p: any) => p.id === pick.id);
  log("product after apply+sync", {
    id: prodAfter?.id,
    title: prodAfter?.title?.value,
    seoTitle: prodAfter?.seoTitle?.value,
    seoDescription: prodAfter?.seoDescription?.value?.slice(0, 160),
    firstImageAlt: prodAfter?.images?.[0]?.altText?.value
  });
}

main().catch((e) => {
  console.error("E2E failed:", e);
  process.exit(1);
});
