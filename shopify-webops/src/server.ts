import { createServer } from "node:http";

import {
  buildRuntimeSnapshot,
  resetRuntimeState,
  runWorkflowForProduct,
  updateVariantTitle,
  upsertMetafield
} from "./services/runtime/runtime.ts";
import {
  applyApprovedSuggestion,
  applyQueuedSuggestionById,
  bulkApplyQueuedSuggestions,
  bulkApplySafe,
  bulkRejectQueuedSuggestions,
  editQueuedSuggestionById,
  rejectQueuedSuggestionById,
  rejectSuggestedChange,
  rollbackAppliedChange
} from "./services/approvals/approval-execution.ts";
import { executeRun } from "./services/runtime/run.ts";
import { getAsyncRunStatus, startAsyncRun } from "./services/runtime/run-tracker.ts";
import { validateWebhookHmac } from "./services/shopify/shopify-client.ts";
import {
  addProductsToCollection,
  adjustShopifyInventory,
  bulkCreateShopifyVariants,
  bulkDeleteShopifyVariants,
  bulkUpdateShopifyVariants,
  addFixedPricesToList,
  createAutomaticBasicDiscount,
  createCodeBasicDiscount,
  createPriceList,
  createPublication,
  createMetafieldDefinition,
  createMetaobject,
  createProductMedia,
  createShopifyCollection,
  createStagedUploads,
  deleteProductMedia,
  deleteShopifyProduct,
  getShopifyStatus,
  removeProductsFromCollection,
  setShopifyMetafield,
  syncSingleProductFromShopify,
  syncStateFromShopify,
  updateMetaobject,
  updateProductMedia,
  updatePublication,
  updateShopifyCollection,
  updateShopifyFileAlt,
  updateShopifyInventoryItem,
  updateShopifyProduct
} from "./services/shopify/shopify.ts";
import { clearAllCache, clearCacheForBrand, clearCacheForProduct } from "./services/ai/ai-cache.ts";
import { handleWebhook } from "./services/shopify/webhooks.ts";
import {
  getBlogRefreshStatus,
  runBlogDateRefresh,
  setBlogRefreshSchedule,
  startBlogRefreshScheduler
} from "./services/blog-refresh/blog-refresh.ts";
import {
  searchTaxonomyCategories,
  listTaxonomyChildren,
  suggestTaxonomyForProduct
} from "./services/catalog/taxonomy.ts";
import {
  listMetafieldDefinitions,
  listMetaobjectDefinitions
} from "./services/metafields/metafield-definitions.ts";
import { extractClinicalClaimsFromImage } from "./services/ai/ai.ts";
import { queryAuditLog, pruneAuditLog } from "./services/db/database.ts";
import { buildOperationCounts } from "./services/runtime/operation-counts.ts";
import {
  generateKbForProduct,
  generateKbForCategory,
  generateKbForBrand,
  listKbDrafts,
  exportKbAsCsv
} from "./services/kb/kb-generator.ts";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
// Default-allow every common Vite/CRA dev port on localhost. Set
// CORS_ORIGIN env var to override (comma-separated). Without 5175 in here
// the FAQ pipeline UI (on 5175 because Meta Ad's UI took 5173 first) gets
// CORS-blocked when calling WebOps endpoints.
const configuredOrigins = (process.env.CORS_ORIGIN ??
  [
    "http://localhost:5173", "http://127.0.0.1:5173",
    "http://localhost:5174", "http://127.0.0.1:5174",
    "http://localhost:5175", "http://127.0.0.1:5175",
    "http://localhost:3000", "http://127.0.0.1:3000",
  ].join(","))
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

function corsHeadersFor(request: Parameters<typeof createServer>[0]) {
  const requestOrigin = request.headers.origin;
  const allowOrigin = requestOrigin && configuredOrigins.includes(requestOrigin)
    ? requestOrigin
    : configuredOrigins[0] ?? "http://localhost:5173";

  return {
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type, x-brand"
  };
}

let currentRequestForJson: Parameters<typeof createServer>[0] | null = null;

function readBrand(
  request: Parameters<typeof createServer>[0],
  body?: Record<string, unknown>,
  searchParams?: URLSearchParams
): string | null {
  const header = request.headers["x-brand"];
  if (typeof header === "string" && header.trim()) return header.trim();
  if (Array.isArray(header) && header[0]) return header[0].trim();
  if (body && typeof body.brand === "string" && body.brand.trim()) return body.brand.trim();
  const q = searchParams?.get("brand");
  if (q && q.trim()) return q.trim();
  return null;
}

function json(data: unknown, statusCode = 200) {
  const request = currentRequestForJson;
  return {
    statusCode,
    body: JSON.stringify(data, null, 2),
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(request ? corsHeadersFor(request) : {
        "access-control-allow-origin": configuredOrigins[0] ?? "http://localhost:5173",
        "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
        "access-control-allow-headers": "content-type, x-brand"
      })
    }
  };
}

function notFound() {
  return json({ error: "Not found" }, 404);
}

function badRequest(message: string) {
  return json({ error: message }, 400);
}

async function readBody(request: Parameters<typeof createServer>[0]) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const rawBody = Buffer.concat(chunks);
  if (rawBody.length === 0) return { rawBody, json: {} as Record<string, unknown> };
  return {
    rawBody,
    json: JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>
  };
}

const server = createServer(async (request, response) => {
  try {
    currentRequestForJson = request;
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

    if (request.method === "OPTIONS") {
      response.writeHead(204, corsHeadersFor(request));
      response.end();
      return;
    }

    if (request.method === "GET" && url.pathname === "/health") {
      const result = json({ ok: true, service: "shopify-webops-dashboard" });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/health") {
      // Liveness + readiness in one check. Returns 200 only when every
      // critical precondition holds — used by manual ops + future
      // launchd-side healthcheck. If this returns non-200, blog-refresh
      // and any brand-scoped run will fail; restart the server.
      const brands = ["AQUALOGICA", "DRSHETHS", "THEDERMACO", "BBLUNT"];
      const missing: string[] = [];
      for (const b of brands) {
        for (const k of ["DOMAIN", "CLIENT_ID", "CLIENT_SECRET"]) {
          if (!process.env[`SHOPIFY_${b}_${k}`]) missing.push(`SHOPIFY_${b}_${k}`);
        }
      }
      const status = missing.length === 0 ? "ok" : "degraded";
      const result = json(
        { status, missing_env: missing, brands_loaded: brands.length - new Set(missing.map((m) => m.split("_")[1])).size },
        missing.length === 0 ? 200 : 503
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/state") {
      const brand = readBrand(request, undefined, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or ?brand= query.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json(
        await buildRuntimeSnapshot(undefined, { includeWorkflowPreview: true, brand })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/approvals/queue") {
      if (url.searchParams.get("groupBy") === "product") {
        const { getProductGroupedQueue } = await import("./services/runtime/runtime.ts");
        const statusParam = url.searchParams.get("status");
        const result = json(
          getProductGroupedQueue(
            statusParam === "pending" || statusParam === "applied" || statusParam === "rejected"
              ? statusParam
              : undefined
          )
        );
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const { listApprovalQueue } = await import("./services/runtime/runtime.ts");
      const result = json(
        listApprovalQueue({
          status:
            typeof url.searchParams.get("status") === "string"
              ? (url.searchParams.get("status") as never)
              : undefined,
          entityId: url.searchParams.get("entityId") ?? undefined,
          field: url.searchParams.get("field") ?? undefined,
          workflowKey: url.searchParams.get("workflowKey") ?? undefined,
          riskClass:
            typeof url.searchParams.get("riskClass") === "string"
              ? (url.searchParams.get("riskClass") as never)
              : undefined,
          reviewRequirement:
            typeof url.searchParams.get("reviewRequirement") === "string"
              ? (url.searchParams.get("reviewRequirement") as never)
              : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/rollbacks") {
      const { listRollbackSnapshots } = await import("./services/runtime/runtime.ts");
      const result = json(
        listRollbackSnapshots({
          entityId: url.searchParams.get("entityId") ?? undefined,
          entityType:
            typeof url.searchParams.get("entityType") === "string"
              ? (url.searchParams.get("entityType") as never)
              : undefined,
          field: url.searchParams.get("field") ?? undefined,
          actor: url.searchParams.get("actor") ?? undefined,
          queueId: url.searchParams.get("queueId") ?? undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/products") {
      const brand = readBrand(request, undefined, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or ?brand= query.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const { loadState } = await import("./services/runtime/state.ts");
      const products = loadState().products.filter((p) => p.brand === brand);
      const result = json(products);
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/catalog/health") {
      const brand = readBrand(request, undefined, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or ?brand= query.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const { getProductFillRates } = await import("./services/runtime/runtime.ts");
      const result = json(getProductFillRates(brand));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/audit-log") {
      const { listAuditLog } = await import("./services/runtime/runtime.ts");
      const limitParam = url.searchParams.get("limit");
      const offsetParam = url.searchParams.get("offset");
      const shopifyAppliedParam = url.searchParams.get("shopifyApplied");
      const result = json(
        listAuditLog({
          action: url.searchParams.get("action") ?? undefined,
          entityId: url.searchParams.get("entityId") ?? undefined,
          entityType: url.searchParams.get("entityType") ?? undefined,
          field: url.searchParams.get("field") ?? undefined,
          status: url.searchParams.get("status") ?? undefined,
          shopifyApplied:
            shopifyAppliedParam === "true" ? true : shopifyAppliedParam === "false" ? false : undefined,
          limit: limitParam ? Number(limitParam) : undefined,
          offset: offsetParam ? Number(offsetParam) : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/operations/summary") {
      const { getOperationsSummary } = await import("./services/runtime/runtime.ts");
      const result = json(getOperationsSummary());
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    // ─── Tag Mappings ─────────────────────────────────────────────────────────
    if (request.method === "GET" && url.pathname === "/api/tag-mappings") {
      const { listTagMappings } = await import("./services/metafields/tag-mappings.ts");
      const result = json({ mappings: listTagMappings() });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/tag-mappings") {
      const { json: body } = await readBody(request);
      if (typeof body.tagPrefix !== "string" || typeof body.targetField !== "string"
          || !body.tagPrefix.trim() || !body.targetField.trim()) {
        const result = badRequest("tagPrefix and targetField are required.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const { createTagMapping } = await import("./services/metafields/tag-mappings.ts");
      const created = createTagMapping({
        tagPrefix: body.tagPrefix,
        targetField: body.targetField,
        example: typeof body.example === "string" ? body.example : "",
        active: typeof body.active === "boolean" ? body.active : true,
      });
      const result = json({ mapping: created });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "PUT" && url.pathname.startsWith("/api/tag-mappings/")) {
      const id = url.pathname.split("/").pop() ?? "";
      const { json: body } = await readBody(request);
      const { updateTagMapping } = await import("./services/metafields/tag-mappings.ts");
      const updated = updateTagMapping(id, {
        tagPrefix: typeof body.tagPrefix === "string" ? body.tagPrefix : undefined,
        targetField: typeof body.targetField === "string" ? body.targetField : undefined,
        example: typeof body.example === "string" ? body.example : undefined,
        active: typeof body.active === "boolean" ? body.active : undefined,
      });
      if (!updated) {
        const result = json({ error: `Mapping ${id} not found.` }, 404);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json({ mapping: updated });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "DELETE" && url.pathname.startsWith("/api/tag-mappings/")) {
      const id = url.pathname.split("/").pop() ?? "";
      const { deleteTagMapping } = await import("./services/metafields/tag-mappings.ts");
      const ok = deleteTagMapping(id);
      const result = json({ deleted: ok }, ok ? 200 : 404);
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    // ─── Drift cron (status + manual trigger) ─────────────────────────────────
    if (request.method === "GET" && url.pathname === "/api/drift/status") {
      const { getDriftStatus } = await import("./services/drift/drift-cron.ts");
      const result = json(getDriftStatus());
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/drift/run") {
      const { json: body } = await readBody(request);
      const { runDriftPass } = await import("./services/drift/drift-cron.ts");
      try {
        const summary = await runDriftPass({
          brand: typeof body.brand === "string" ? body.brand : undefined,
          maxProducts: typeof body.maxProducts === "number" ? body.maxProducts : undefined,
        });
        const result = json(summary);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      } catch (err) {
        const result = json(
          { error: err instanceof Error ? err.message : "drift run failed" },
          500
        );
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      }
      return;
    }

    // ─── Workflows view (read + toggle) ───────────────────────────────────────
    if (request.method === "GET" && url.pathname === "/api/workflows") {
      const { listWorkflows } = await import("./services/workflows/workflow-state.ts");
      const result = json({ workflows: listWorkflows() });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "PUT" && url.pathname.startsWith("/api/workflows/")) {
      const key = url.pathname.split("/").pop() ?? "";
      const { json: body } = await readBody(request);
      if (typeof body.enabled !== "boolean") {
        const result = badRequest("Body must include `enabled: boolean`.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const { setWorkflowEnabled } = await import("./services/workflows/workflow-state.ts");
      const updated = setWorkflowEnabled(key as never, body.enabled);
      if (!updated) {
        const result = json({ error: `Unknown workflow key: ${key}` }, 404);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json({ workflow: updated });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    // ─── Content Templates ────────────────────────────────────────────────────
    if (request.method === "GET" && url.pathname === "/api/content-templates") {
      const { listTemplates } = await import("./services/ai/content-templates.ts");
      const result = json({ templates: listTemplates() });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/content-templates") {
      const { json: body } = await readBody(request);
      const validFields = ["title", "descriptionHtml", "seoTitle", "seoDescription", "altText"];
      if (typeof body.productType !== "string" || !body.productType.trim()
          || typeof body.field !== "string" || !validFields.includes(body.field)
          || typeof body.scaffold !== "string" || !body.scaffold.trim()) {
        const result = badRequest(`productType, field (one of ${validFields.join(", ")}), and scaffold are required.`);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const { createTemplate } = await import("./services/ai/content-templates.ts");
      const created = createTemplate({
        productType: body.productType,
        field: body.field,
        scaffold: body.scaffold,
        notes: typeof body.notes === "string" ? body.notes : "",
        active: typeof body.active === "boolean" ? body.active : true,
      });
      const result = json({ template: created });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "PUT" && url.pathname.startsWith("/api/content-templates/")) {
      const id = url.pathname.split("/").pop() ?? "";
      const { json: body } = await readBody(request);
      const validFields = ["title", "descriptionHtml", "seoTitle", "seoDescription", "altText"];
      const { updateTemplate } = await import("./services/ai/content-templates.ts");
      const updated = updateTemplate(id, {
        productType: typeof body.productType === "string" ? body.productType : undefined,
        field: typeof body.field === "string" && validFields.includes(body.field) ? body.field : undefined,
        scaffold: typeof body.scaffold === "string" ? body.scaffold : undefined,
        notes: typeof body.notes === "string" ? body.notes : undefined,
        active: typeof body.active === "boolean" ? body.active : undefined,
      });
      if (!updated) {
        const result = json({ error: `Template ${id} not found.` }, 404);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json({ template: updated });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "DELETE" && url.pathname.startsWith("/api/content-templates/")) {
      const id = url.pathname.split("/").pop() ?? "";
      const { deleteTemplate } = await import("./services/ai/content-templates.ts");
      const ok = deleteTemplate(id);
      const result = json({ deleted: ok }, ok ? 200 : 404);
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/collections") {
      const brand = readBrand(request, undefined, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or ?brand= query.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      try {
        const { listShopifyCollections } = await import("./services/shopify/shopify.ts");
        const collections = await listShopifyCollections(brand);
        const result = json({ brand, collections, generatedAt: new Date().toISOString() });
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      } catch (err) {
        const result = json(
          { error: err instanceof Error ? err.message : "Failed to list collections", brand, collections: [] },
          200
        );
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      }
      return;
    }

    // POST creates a user-defined metafield: stores locally + pushes
    // metafieldDefinitionCreate to Shopify (best-effort; local row stored
    // even if Shopify push fails so the operator can retry).
    if (request.method === "POST" && url.pathname === "/api/metafields/registry") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);

      if (typeof body.namespace !== "string" || !body.namespace.trim()
          || typeof body.key !== "string" || !body.key.trim()
          || typeof body.type !== "string" || !body.type.trim()
          || typeof body.label !== "string" || !body.label.trim()) {
        const result = badRequest("namespace, key, type, and label are required.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const owner = (typeof body.owner === "string" ? body.owner : "product") as
        "product" | "variant" | "image" | "page";
      const ownerTypeMap = {
        product: "PRODUCT", variant: "PRODUCTVARIANT", image: "PRODUCT", page: "PRODUCT",
      } as const;

      const { createUserMetafield } = await import("./services/metafields/user-metafields.ts");
      let shopifyId: string | undefined;
      let shopifyError: string | undefined;

      if (brand) {
        try {
          const result = await createMetafieldDefinition(brand, {
            name: body.label,
            namespace: body.namespace,
            key: body.key,
            description: typeof body.description === "string" ? body.description : "",
            type: body.type,
            ownerType: ownerTypeMap[owner],
            visibleToStorefrontApi: !!body.visibility?.visibleOnStorefront,
          }) as {
            metafieldDefinitionCreate?: {
              createdDefinition?: { id: string };
              userErrors?: Array<{ field: string[]; message: string; code?: string }>;
            };
          };
          const errs = result.metafieldDefinitionCreate?.userErrors ?? [];
          // Swallow TAKEN — definition already exists in Shopify, that's fine.
          const fatal = errs.filter((e) => e.code !== "TAKEN");
          if (fatal.length > 0) {
            shopifyError = fatal.map((e) => e.message).join("; ");
          } else {
            shopifyId = result.metafieldDefinitionCreate?.createdDefinition?.id;
          }
        } catch (e) {
          shopifyError = e instanceof Error ? e.message : "Shopify push failed";
        }
      } else {
        shopifyError = "no brand context — local-only insert";
      }

      const created = createUserMetafield({
        namespace: body.namespace,
        key: body.key,
        owner,
        type: body.type,
        label: body.label,
        description: body.description,
        allowedValues: Array.isArray(body.allowedValues) ? body.allowedValues : undefined,
        overwritePolicy: body.overwritePolicy,
        lockState: body.lockState,
        fillMethod: body.fillMethod,
        visibility: body.visibility,
        shopifyDefinitionId: shopifyId,
      });

      const result = json({ definition: created, shopifyDefinitionId: shopifyId, shopifyError });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "DELETE" && url.pathname.startsWith("/api/metafields/registry/")) {
      const id = url.pathname.split("/").pop() ?? "";
      const { deleteUserMetafield } = await import("./services/metafields/user-metafields.ts");
      const ok = deleteUserMetafield(id);
      const result = json({ deleted: ok }, ok ? 200 : 404);
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/metafields/suggestions") {
      const brand = readBrand(request, undefined, url.searchParams) ?? undefined;
      const { detectMetafieldSuggestions } = await import("./services/metafields/metafield-suggestions.ts");
      const result = json({
        brand: brand ?? "all",
        suggestions: detectMetafieldSuggestions(brand),
        generatedAt: new Date().toISOString(),
      });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/metafields/registry") {
      const brand = readBrand(request, undefined, url.searchParams) ?? undefined;
      const { buildMetafieldRegistryView } = await import("./services/metafields/metafield-registry-view.ts");
      const result = json(buildMetafieldRegistryView(brand));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/workflows/run") {
      const { json: body } = await readBody(request);
      const trigger = body.trigger;
      const productId = body.productId;

      if (typeof trigger !== "string" || typeof productId !== "string") {
        const result = badRequest("Expected string values for trigger and productId.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await runWorkflowForProduct(trigger as never, productId, {
          imageId: typeof body.imageId === "string" ? body.imageId : undefined,
          forceRegenerateAlt: body.forceRegenerateAlt === true
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/workflows/queue") {
      const { json: body } = await readBody(request);
      const trigger = body.trigger;
      const productId = body.productId;

      if (typeof trigger !== "string" || typeof productId !== "string") {
        const result = badRequest("Expected string values for trigger and productId.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const { queueWorkflowSuggestions } = await import("./services/runtime/runtime.ts");
      const result = json(
        await queueWorkflowSuggestions(trigger as never, productId, {
          imageId: typeof body.imageId === "string" ? body.imageId : undefined,
          forceRegenerateAlt: body.forceRegenerateAlt === true
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/run") {
      const { json: body } = await readBody(request);
      if (!body.scope || !Array.isArray(body.categories)) {
        const result = badRequest("Expected scope object and categories array.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const categories = (body.categories as string[]).filter((c) =>
        ["content", "structure", "data", "advanced", "breadcrumbs"].includes(c)
      ) as never;
      const payload = {
        scope: body.scope as never,
        categories,
        dryRun: body.dryRun === true,
        minConfidenceForAutoApply:
          typeof body.minConfidenceForAutoApply === "number"
            ? body.minConfidenceForAutoApply
            : 85,
        actor: typeof body.actor === "string" ? body.actor : "api"
      };

      const result = body.async === true
        ? json(startAsyncRun(payload), 202)
        : json(await executeRun(payload));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/run/status") {
      const id = url.searchParams.get("id");
      if (!id) {
        const result = badRequest("Missing run id.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const status = getAsyncRunStatus(id);
      if (!status) {
        const result = json({ error: `Run ${id} not found.` }, 404);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json(status);
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/variants/title") {
      const { json: body } = await readBody(request);
      const { productId, variantId, title } = body;

      if (
        typeof productId !== "string" ||
        typeof variantId !== "string" ||
        typeof title !== "string"
      ) {
        const result = badRequest("Expected string values for productId, variantId, and title.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(await updateVariantTitle(productId, variantId, title));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/metafields/upsert") {
      const { json: body } = await readBody(request);
      const { productId, key, value } = body;

      if (typeof productId !== "string" || typeof key !== "string") {
        const result = badRequest("Expected string values for productId and key.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(await upsertMetafield(productId, key, value as never));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/state/reset") {
      const result = json(await resetRuntimeState());
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/apply") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      if (
        typeof body !== "object" ||
        body === null ||
        typeof body.entityId !== "string" ||
        typeof body.field !== "string" ||
        typeof body.entityType !== "string"
      ) {
        const result = badRequest("Expected a full suggestion payload.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await applyApprovedSuggestion(body as never, {
          brand,
          actor: typeof body.actor === "string" ? body.actor : "api"
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/apply-by-id") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      if (typeof body.queueId !== "string") {
        const result = badRequest("Expected queueId.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await applyQueuedSuggestionById(body.queueId, {
          brand,
          actor: typeof body.actor === "string" ? body.actor : "api"
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/edit-by-id") {
      const { json: body } = await readBody(request);
      if (typeof body.queueId !== "string") {
        const result = badRequest("Expected queueId.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await editQueuedSuggestionById(
          body.queueId,
          {
            proposedValue: body.proposedValue,
            rationale: typeof body.rationale === "string" ? body.rationale : undefined,
            confidence: typeof body.confidence === "number" ? body.confidence : undefined
          },
          {
            actor: typeof body.actor === "string" ? body.actor : "api"
          }
        )
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/reject") {
      const { json: body } = await readBody(request);
      if (
        typeof body !== "object" ||
        body === null ||
        typeof body.entityId !== "string" ||
        typeof body.field !== "string" ||
        typeof body.entityType !== "string"
      ) {
        const result = badRequest("Expected a full suggestion payload.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await rejectSuggestedChange(body as never, {
          actor: typeof body.actor === "string" ? body.actor : "api",
          reason: typeof body.reason === "string" ? body.reason : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/reject-by-id") {
      const { json: body } = await readBody(request);
      if (typeof body.queueId !== "string") {
        const result = badRequest("Expected queueId.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await rejectQueuedSuggestionById(body.queueId, {
          actor: typeof body.actor === "string" ? body.actor : "api",
          reason: typeof body.reason === "string" ? body.reason : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/bulk-apply") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      if (!Array.isArray(body.queueIds)) {
        const result = badRequest("Expected queueIds array.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const queueIds = body.queueIds.filter((item): item is string => typeof item === "string");
      const result = json(
        await bulkApplyQueuedSuggestions(queueIds, {
          brand,
          actor: typeof body.actor === "string" ? body.actor : "api"
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/bulk-reject") {
      const { json: body } = await readBody(request);
      if (!Array.isArray(body.queueIds)) {
        const result = badRequest("Expected queueIds array.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const queueIds = body.queueIds.filter((item): item is string => typeof item === "string");
      const result = json(
        await bulkRejectQueuedSuggestions(queueIds, {
          actor: typeof body.actor === "string" ? body.actor : "api",
          reason: typeof body.reason === "string" ? body.reason : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/bulk-apply-safe") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json(
        await bulkApplySafe({
          brand,
          minConfidence:
            typeof body.minConfidence === "number" ? body.minConfidence : 85,
          actor: typeof body.actor === "string" ? body.actor : "api"
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/approvals/rollback") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      if (typeof body.rollbackId !== "string") {
        const result = badRequest("Expected rollbackId.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await rollbackAppliedChange(body.rollbackId, {
          brand,
          actor: typeof body.actor === "string" ? body.actor : "api"
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/shopify/status") {
      const brand = readBrand(request, undefined, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or ?brand= query.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json(await getShopifyStatus(brand));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    // Lightweight reachability check for the Integrations panel.
    // A brand is "connected" if Shopify returned a non-empty scopes list
    // (means OAuth + GraphQL succeeded).
    if (request.method === "GET" && url.pathname === "/api/shopify/health") {
      const brand = readBrand(request, undefined, url.searchParams);
      try {
        if (brand) {
          const status = await getShopifyStatus(brand);
          const connected = (status?.scopes?.length ?? 0) > 0;
          const result = json({ ok: connected, brand, scopeCount: status?.scopes?.length ?? 0 });
          response.writeHead(result.statusCode, result.headers);
          response.end(result.body);
          return;
        }
        const { loadStoreCredentials } = await import("./services/shopify/store-credentials.ts");
        const stores = loadStoreCredentials();
        const checks = await Promise.all(stores.map(async (s) => {
          try {
            const status = await getShopifyStatus(s.brand);
            const connected = (status?.scopes?.length ?? 0) > 0;
            return { brand: s.brand, connected, scopeCount: status?.scopes?.length ?? 0 };
          } catch (err) {
            return { brand: s.brand, connected: false, error: err instanceof Error ? err.message : "unknown" };
          }
        }));
        const ok = checks.some((c) => c.connected);
        const result = json({ ok, brands: checks });
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      } catch (err) {
        const result = json({ ok: false, error: err instanceof Error ? err.message : "unknown" }, 200);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/gemini/health") {
      const { geminiHealth } = await import("./services/ai/ai.ts");
      const t0 = Date.now();
      const r = await geminiHealth();
      const result = json({ ...r, latencyMs: Date.now() - t0 });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/kb/health") {
      const brand = readBrand(request, undefined, url.searchParams) ?? undefined;
      try {
        const drafts = listKbDrafts(brand ? { brand } : undefined);
        const byScope = drafts.reduce<Record<string, number>>((acc, d) => {
          acc[d.scopeType] = (acc[d.scopeType] ?? 0) + 1;
          return acc;
        }, {});
        const result = json({ ok: true, brand: brand ?? "all", draftCount: drafts.length, byScope });
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      } catch (err) {
        const result = json({ ok: false, error: err instanceof Error ? err.message : "unknown" }, 200);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      }
      return;
    }

    // KB push to Shopify. Real surface (Knowledge Base app) has no public API
    // (BUILD_PLAN §11). Until a metaobject schema is set up, we return a
    // structured "blocked" response instead of silently 404'ing the UI.
    if (request.method === "POST" && url.pathname === "/api/kb/push") {
      const brand = readBrand(request, undefined, url.searchParams) ?? undefined;
      const drafts = listKbDrafts(brand ? { brand } : undefined);
      const result = json({
        pushed: 0,
        skipped: drafts.length,
        blocked: true,
        reason:
          "KB push requires Shopify metaobject schema setup (Knowledge Base app has no public API per BUILD_PLAN §11). " +
          "Drafts are visible at /api/kb/list. Resolve by creating a metaobject definition (e.g., faq_pair) and wiring this endpoint to metaobjectCreate."
      });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/sync") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json(await syncStateFromShopify(brand));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/product/update") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      if (typeof body.id !== "string") {
        const result = badRequest("Expected product id.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await updateShopifyProduct(brand, {
          id: body.id,
          title: typeof body.title === "string" ? body.title : undefined,
          descriptionHtml:
            typeof body.descriptionHtml === "string" ? body.descriptionHtml : undefined,
          productType: typeof body.productType === "string" ? body.productType : undefined,
          vendor: typeof body.vendor === "string" ? body.vendor : undefined,
          tags: Array.isArray(body.tags)
            ? body.tags.filter((tag): tag is string => typeof tag === "string")
            : undefined,
          categoryId: typeof body.categoryId === "string" ? body.categoryId : undefined,
          seoTitle: typeof body.seoTitle === "string" ? body.seoTitle : undefined,
          seoDescription: typeof body.seoDescription === "string" ? body.seoDescription : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/metafield/set") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      if (
        typeof body.ownerId !== "string" ||
        typeof body.namespace !== "string" ||
        typeof body.key !== "string" ||
        typeof body.type !== "string" ||
        typeof body.value !== "string"
      ) {
        const result = badRequest("Expected ownerId, namespace, key, type, and value.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await setShopifyMetafield(brand, {
          ownerId: body.ownerId,
          namespace: body.namespace,
          key: body.key,
          type: body.type,
          value: body.value
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/file/alt") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      if (typeof body.id !== "string" || typeof body.alt !== "string") {
        const result = badRequest("Expected file id and alt text.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(await updateShopifyFileAlt(brand, { id: body.id, alt: body.alt }));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/inventory-item/update") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const result = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      if (typeof body.id !== "string") {
        const result = badRequest("Expected inventory item id.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      const result = json(
        await updateShopifyInventoryItem(brand, {
          id: body.id,
          countryCodeOfOrigin:
            typeof body.countryCodeOfOrigin === "string" ? body.countryCodeOfOrigin : undefined,
          harmonizedSystemCode:
            typeof body.harmonizedSystemCode === "string"
              ? body.harmonizedSystemCode
              : undefined,
          tracked: typeof body.tracked === "boolean" ? body.tracked : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    // ─── Phase 2 routes ──────────────────────────────────────────────────

    const brandScopedShopifyPost = async (
      handler: (brand: string, body: Record<string, unknown>) => Promise<unknown>,
      requireFields: string[] = []
    ): Promise<void> => {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const r = badRequest("Missing brand. Pass via x-brand header or body.brand.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      for (const field of requireFields) {
        if (body[field] === undefined || body[field] === null) {
          const r = badRequest(`Missing required field: ${field}`);
          response.writeHead(r.statusCode, r.headers);
          response.end(r.body);
          return;
        }
      }
      const result = json(await handler(brand, body));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
    };

    if (request.method === "POST" && url.pathname === "/api/shopify/variants/bulk-update") {
      await brandScopedShopifyPost(
        (brand, body) =>
          bulkUpdateShopifyVariants(brand, {
            productId: body.productId as string,
            variants: body.variants as any[]
          }),
        ["productId", "variants"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/variants/bulk-create") {
      await brandScopedShopifyPost(
        (brand, body) =>
          bulkCreateShopifyVariants(brand, {
            productId: body.productId as string,
            variants: body.variants as any[]
          }),
        ["productId", "variants"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/variants/bulk-delete") {
      await brandScopedShopifyPost(
        (brand, body) =>
          bulkDeleteShopifyVariants(brand, {
            productId: body.productId as string,
            variantsIds: body.variantsIds as string[]
          }),
        ["productId", "variantsIds"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/inventory/adjust") {
      await brandScopedShopifyPost(
        (brand, body) =>
          adjustShopifyInventory(brand, {
            reason: body.reason as string,
            name: (body.name as "available" | "on_hand") ?? "available",
            referenceDocumentUri:
              typeof body.referenceDocumentUri === "string" ? body.referenceDocumentUri : undefined,
            changes: body.changes as any[]
          }),
        ["reason", "changes"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/collection/create") {
      await brandScopedShopifyPost((brand, body) => createShopifyCollection(brand, body as any));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/collection/update") {
      await brandScopedShopifyPost(
        (brand, body) => updateShopifyCollection(brand, body as any),
        ["id"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/collection/add-products") {
      await brandScopedShopifyPost(
        (brand, body) =>
          addProductsToCollection(brand, {
            id: body.id as string,
            productIds: body.productIds as string[]
          }),
        ["id", "productIds"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/collection/remove-products") {
      await brandScopedShopifyPost(
        (brand, body) =>
          removeProductsFromCollection(brand, {
            id: body.id as string,
            productIds: body.productIds as string[]
          }),
        ["id", "productIds"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/media/staged-upload") {
      await brandScopedShopifyPost(
        (brand, body) => createStagedUploads(brand, { input: body.input as any[] }),
        ["input"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/media/create") {
      await brandScopedShopifyPost(
        (brand, body) =>
          createProductMedia(brand, {
            productId: body.productId as string,
            media: body.media as any[]
          }),
        ["productId", "media"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/media/update") {
      await brandScopedShopifyPost(
        (brand, body) =>
          updateProductMedia(brand, {
            productId: body.productId as string,
            media: body.media as any[]
          }),
        ["productId", "media"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/media/delete") {
      await brandScopedShopifyPost(
        (brand, body) =>
          deleteProductMedia(brand, {
            productId: body.productId as string,
            mediaIds: body.mediaIds as string[]
          }),
        ["productId", "mediaIds"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/metafield-definition/create") {
      await brandScopedShopifyPost(
        (brand, body) => createMetafieldDefinition(brand, body as any),
        ["name", "namespace", "key", "type", "ownerType"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/metaobject/create") {
      await brandScopedShopifyPost(
        (brand, body) =>
          createMetaobject(brand, {
            type: body.type as string,
            handle: typeof body.handle === "string" ? body.handle : undefined,
            fields: body.fields as any[]
          }),
        ["type", "fields"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/metaobject/update") {
      await brandScopedShopifyPost(
        (brand, body) =>
          updateMetaobject(brand, {
            id: body.id as string,
            fields: body.fields as any[]
          }),
        ["id", "fields"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/product/sync") {
      await brandScopedShopifyPost(
        (brand, body) => syncSingleProductFromShopify(brand, body.productId as string),
        ["productId"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/ai-cache/clear") {
      const { json: body } = await readBody(request);
      let out: { cleared: number };
      if (typeof body.productId === "string") {
        out = clearCacheForProduct(body.productId);
      } else if (typeof body.brand === "string") {
        out = clearCacheForBrand(body.brand);
      } else {
        out = clearAllCache();
      }
      const result = json(out);
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/product/delete") {
      await brandScopedShopifyPost(
        (brand, body) => deleteShopifyProduct(brand, { id: body.id as string }),
        ["id"]
      );
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/shopify/taxonomy/search") {
      const brand = readBrand(request, undefined, url.searchParams);
      const search = url.searchParams.get("q");
      if (!brand) {
        const r = badRequest("Missing brand.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      if (!search) {
        const r = badRequest("Missing q parameter.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      const first = Number(url.searchParams.get("first") ?? 20);
      const result = json(await searchTaxonomyCategories(brand, search, first));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/shopify/taxonomy/children") {
      const brand = readBrand(request, undefined, url.searchParams);
      if (!brand) {
        const r = badRequest("Missing brand.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      const childrenOf = url.searchParams.get("childrenOf");
      const first = Number(url.searchParams.get("first") ?? 50);
      const result = json(await listTaxonomyChildren(brand, childrenOf, first));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/taxonomy/suggest") {
      await brandScopedShopifyPost(
        (brand, body) =>
          suggestTaxonomyForProduct(brand, {
            title: body.title as string,
            productType: (body.productType as string | null | undefined) ?? null,
            tags: (body.tags as string[]) ?? []
          }),
        ["title"]
      );
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/shopify/metafield-definitions") {
      const brand = readBrand(request, undefined, url.searchParams);
      if (!brand) {
        const r = badRequest("Missing brand.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      const ownerType = (url.searchParams.get("ownerType") as any) ?? "PRODUCT";
      const result = json(await listMetafieldDefinitions(brand, ownerType));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/shopify/metaobject-definitions") {
      const brand = readBrand(request, undefined, url.searchParams);
      if (!brand) {
        const r = badRequest("Missing brand.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      const result = json(await listMetaobjectDefinitions(brand));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/operations/counts") {
      const brand = readBrand(request, undefined, url.searchParams);
      const { loadState } = await import("./services/runtime/state.ts");
      const state = loadState();
      const products = brand
        ? (state.products as any[]).filter((p) => p.brand === brand)
        : (state.products as any[]);
      const result = json(buildOperationCounts(brand ?? "all", products as any));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/audit-log/query") {
      const result = json(
        queryAuditLog({
          brand: url.searchParams.get("brand") ?? undefined,
          action: url.searchParams.get("action") ?? undefined,
          entityId: url.searchParams.get("entityId") ?? undefined,
          since: url.searchParams.get("since") ?? undefined,
          until: url.searchParams.get("until") ?? undefined,
          limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/audit-log/prune") {
      const { json: body } = await readBody(request);
      const days = typeof body.retentionDays === "number" ? body.retentionDays : 90;
      const result = json(pruneAuditLog(days));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    // ─── Markets / Currency (§9) ──────────────────────────────────────────

    if (request.method === "POST" && url.pathname === "/api/shopify/price-list/create") {
      await brandScopedShopifyPost(
        (brand, body) => createPriceList(brand, body as any),
        ["name", "currency", "parent"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/price-list/fixed-prices-add") {
      await brandScopedShopifyPost(
        (brand, body) =>
          addFixedPricesToList(brand, {
            priceListId: body.priceListId as string,
            prices: body.prices as any[]
          }),
        ["priceListId", "prices"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/publication/create") {
      await brandScopedShopifyPost(
        (brand, body) => createPublication(brand, body as any)
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/publication/update") {
      await brandScopedShopifyPost(
        (brand, body) => updatePublication(brand, body.id as string, body as any),
        ["id"]
      );
      return;
    }

    // ─── Discounts (§10) ──────────────────────────────────────────────────

    if (request.method === "POST" && url.pathname === "/api/shopify/discount/automatic-basic/create") {
      await brandScopedShopifyPost(
        (brand, body) => createAutomaticBasicDiscount(brand, body as any),
        ["title", "startsAt", "customerGets"]
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/shopify/discount/code-basic/create") {
      await brandScopedShopifyPost(
        (brand, body) => createCodeBasicDiscount(brand, body as any),
        ["title", "code", "startsAt", "customerGets"]
      );
      return;
    }

    // ─── Knowledge Base (§11) ─────────────────────────────────────────────

    if (request.method === "POST" && url.pathname === "/api/kb/generate/product") {
      const { json: body } = await readBody(request);
      if (typeof body.productId !== "string") {
        const r = badRequest("Missing productId.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      const result = json({ qa: await generateKbForProduct(body.productId) });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/kb/generate/category") {
      const { json: body } = await readBody(request);
      const brand = readBrand(request, body, url.searchParams);
      if (!brand || typeof body.categoryKey !== "string") {
        const r = badRequest("Missing brand or categoryKey.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      const result = json({ qa: await generateKbForCategory(brand, body.categoryKey) });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/kb/generate/brand") {
      const body = (await readBody(request)).json;
      const brand = readBrand(request, body, url.searchParams);
      if (!brand) {
        const r = badRequest("Missing brand.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      const result = json({ qa: await generateKbForBrand(brand) });
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/kb/entity-graph") {
      const brand = readBrand(request, undefined, url.searchParams) ?? undefined;
      const { buildKbEntityGraphView } = await import("./services/kb/kb-entity-graph.ts");
      const result = json(await buildKbEntityGraphView(brand));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/kb/list") {
      const result = json(
        listKbDrafts({
          brand: url.searchParams.get("brand") ?? undefined,
          scopeType: (url.searchParams.get("scopeType") as any) ?? undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/kb/export.csv") {
      const csv = exportKbAsCsv({
        brand: url.searchParams.get("brand") ?? undefined,
        scopeType: (url.searchParams.get("scopeType") as any) ?? undefined
      });
      response.writeHead(200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": "attachment; filename=\"kb-drafts.csv\"",
        ...corsHeadersFor(request)
      });
      response.end(csv);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/ocr/clinical") {
      const { json: body } = await readBody(request);
      if (typeof body.imageUrl !== "string" || !body.imageUrl) {
        const r = badRequest("Missing imageUrl.");
        response.writeHead(r.statusCode, r.headers);
        response.end(r.body);
        return;
      }
      const result = json(
        await extractClinicalClaimsFromImage(body.imageUrl, {
          productTitle: typeof body.productTitle === "string" ? body.productTitle : undefined,
          vendor: typeof body.vendor === "string" ? body.vendor : undefined
        })
      );
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/blogs/status") {
      const result = json(getBlogRefreshStatus());
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/blogs/refresh") {
      const result = json(await runBlogDateRefresh());
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }


    if (request.method === "POST" && url.pathname === "/api/blogs/schedule") {
      const { json: body } = await readBody(request);
      if (typeof body.enabled !== "boolean") {
        const result = badRequest("Expected boolean enabled field.");
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }
      const result = json(setBlogRefreshSchedule(body.enabled as boolean));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
      return;
    }

    if (request.method === "POST" && url.pathname === "/webhooks/shopify") {
      const { rawBody, json: body } = await readBody(request);
      const hmacHeader = request.headers["x-shopify-hmac-sha256"];
      const topicHeader = request.headers["x-shopify-topic"];
      const shopDomainHeader = request.headers["x-shopify-shop-domain"];

      const hmacValue = Array.isArray(hmacHeader) ? hmacHeader[0] : hmacHeader;
      const topic = Array.isArray(topicHeader) ? topicHeader[0] : topicHeader;
      const shopDomain = Array.isArray(shopDomainHeader) ? shopDomainHeader[0] : shopDomainHeader;

      if (!validateWebhookHmac(rawBody, hmacValue)) {
        const result = json({ error: "Invalid Shopify webhook HMAC." }, 401);
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
        return;
      }

      // Always return 200 even on internal errors so Shopify doesn't retry
      // the webhook 19 times over 48h. Failures are recorded to audit log
      // by handleWebhook itself; surface them in the response body.
      try {
        const result = json(await handleWebhook(topic ?? "unknown", body, shopDomain));
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      } catch (err) {
        const result = json(
          {
            handled: false,
            topic,
            error: err instanceof Error ? err.message : "Unknown webhook error",
          },
          200
        );
        response.writeHead(result.statusCode, result.headers);
        response.end(result.body);
      }
      return;
    }

    const result = notFound();
    response.writeHead(result.statusCode, result.headers);
    response.end(result.body);
  } catch (error) {
    const result = json(
      {
        error: error instanceof Error ? error.message : "Unknown server error"
      },
      500
    );
    response.writeHead(result.statusCode, result.headers);
    response.end(result.body);
  }
});

// ── Startup hygiene: fail-fast on missing required env vars ──────────────
// We've twice silently shipped a server that listened on :3000 but had no
// SHOPIFY_*_CLIENT_ID / _CLIENT_SECRET in env. The result: blog-refresh
// crons fail with "No Shopify store credentials configured" for days.
// Catching this at boot turns a silent multi-day outage into an immediate
// process exit + log line, before anyone schedules anything.
function validateStartupEnv() {
  const brands = ["AQUALOGICA", "DRSHETHS", "THEDERMACO", "BBLUNT"];
  const missing: string[] = [];
  for (const b of brands) {
    for (const k of ["DOMAIN", "CLIENT_ID", "CLIENT_SECRET"]) {
      const name = `SHOPIFY_${b}_${k}`;
      if (!process.env[name]) missing.push(name);
    }
  }
  if (missing.length > 0) {
    console.error(
      `[startup] FATAL: ${missing.length} required env vars missing:\n  ` +
        missing.join("\n  ") +
        `\n[startup] Hint: ensure 'npm start' loads .env (use --env-file=.env) ` +
        `and that shopify-webops/.env contains the SHOPIFY_<BRAND>_* keys.`
    );
    process.exit(2);
  }
  console.log(
    `[startup] env hygiene OK — ${brands.length} brands have all 3 SHOPIFY_* vars`
  );
}

validateStartupEnv();

server.listen(port, host, () => {
  console.log(`Shopify WebOps backend listening on http://${host}:${port}`);
  startBlogRefreshScheduler();
  import("./services/drift/drift-cron.ts").then((m) => m.startDriftCron());
});
