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
import { validateWebhookHmac } from "./services/shopify/shopify-client.ts";
import {
  getShopifyStatus,
  setShopifyMetafield,
  syncStateFromShopify,
  updateShopifyFileAlt,
  updateShopifyInventoryItem,
  updateShopifyProduct
} from "./services/shopify/shopify.ts";
import { handleWebhook } from "./services/shopify/webhooks.ts";
import {
  getBlogRefreshStatus,
  runBlogDateRefresh,
  setBlogRefreshSchedule,
  startBlogRefreshScheduler
} from "./services/blog-refresh/blog-refresh.ts";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const allowedOrigin = process.env.CORS_ORIGIN ?? "http://localhost:5173";

const corsHeaders = {
  "access-control-allow-origin": allowedOrigin,
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-brand"
};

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
  return {
    statusCode,
    body: JSON.stringify(data, null, 2),
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...corsHeaders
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
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

    if (request.method === "OPTIONS") {
      response.writeHead(204, corsHeaders);
      response.end();
      return;
    }

    if (request.method === "GET" && url.pathname === "/health") {
      const result = json({ ok: true, service: "shopify-webops-dashboard" });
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

      const result = json(await runWorkflowForProduct(trigger as never, productId));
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
      const result = json(await queueWorkflowSuggestions(trigger as never, productId));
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

      const result = json(
        await executeRun({
          scope: body.scope as never,
          categories: (body.categories as string[]).filter((c) =>
            ["content", "structure", "data", "advanced"].includes(c)
          ) as never,
          dryRun: body.dryRun === true,
          minConfidenceForAutoApply:
            typeof body.minConfidenceForAutoApply === "number"
              ? body.minConfidenceForAutoApply
              : 85,
          actor: typeof body.actor === "string" ? body.actor : "api"
        })
      );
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
          categoryId: typeof body.categoryId === "string" ? body.categoryId : undefined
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

      const result = json(await handleWebhook(topic ?? "unknown", body, shopDomain));
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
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

server.listen(port, host, () => {
  console.log(`Shopify WebOps backend listening on http://${host}:${port}`);
  startBlogRefreshScheduler();
});
