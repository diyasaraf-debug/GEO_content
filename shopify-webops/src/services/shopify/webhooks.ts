import { runWorkflowForProduct } from "../runtime/runtime.ts";
import { getStoreByDomain } from "./store-credentials.ts";
import { replaceProductsForBrand } from "../db/database.ts";
import { loadState, saveState } from "../runtime/state.ts";
import { createAuditEntry } from "../audit/audit.ts";
import { markStale, clearStale } from "../drift/stale-flags.ts";
import { syncSingleProductFromShopify } from "./shopify.ts";
import type { AuditAction, AuditLogEntry } from "../../types.ts";

type WebhookTopic =
  | "products/create"
  | "products/update"
  | "products/delete"
  | "product_listings/add"
  | "product_listings/remove"
  | "collections/create"
  | "collections/update"
  | "collections/delete"
  | "inventory_levels/update"
  | "inventory_levels/connect"
  | "inventory_levels/disconnect"
  | "discounts/create"
  | "discounts/update"
  | "discounts/delete"
  | "app/uninstalled";

function logEntry(entry: AuditLogEntry) {
  const state = loadState();
  saveState({ ...state, auditLog: [entry, ...state.auditLog].slice(0, 500) });
}

function recordWebhook(opts: {
  action?: AuditAction;
  topic: string;
  brand?: string;
  entityType: AuditLogEntry["entityType"];
  entityId: string;
  message: string;
  status?: AuditLogEntry["status"];
}) {
  logEntry(
    createAuditEntry({
      action: opts.action ?? "webhook_received",
      entityType: opts.entityType,
      entityId: opts.entityId,
      status: opts.status ?? "success",
      message: opts.message,
      actor: `shopify:${opts.topic}`,
      shopifyApplied: false
    })
  );
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/**
 * Ensures the product exists in local state. If missing, pulls it from
 * Shopify via syncSingleProductFromShopify. Returns true if the product is
 * usable downstream, false otherwise (no brand context, sync failed, etc.).
 */
async function ensureProductInState(productId: string, brand?: string): Promise<boolean> {
  const state = loadState();
  if (state.products.some((p) => p.id === productId)) return true;
  if (!brand) return false;
  try {
    await syncSingleProductFromShopify(brand, productId);
  } catch {
    return false;
  }
  const after = loadState();
  return after.products.some((p) => p.id === productId);
}

export async function handleWebhook(
  topic: string,
  payload: Record<string, unknown>,
  shopDomain?: string
) {
  const webhookTopic = topic as WebhookTopic;
  const brand = shopDomain ? getStoreByDomain(shopDomain)?.brand : undefined;

  // ─── Products ────────────────────────────────────────────────────────────────

  if (webhookTopic === "products/create" || webhookTopic === "products/update") {
    const adminGraphqlApiId = asString(payload.admin_graphql_api_id);
    if (!adminGraphqlApiId) {
      return { topic, brand, handled: false, note: "Missing admin_graphql_api_id." };
    }
    const trigger = webhookTopic === "products/create" ? "product_created" : "product_updated";

    // CRITICAL FIX: products/create webhook arrives with a product ID we don't
    // have in local state yet. Sync from Shopify first, then run workflow.
    // Also handles updates for products created before our app was installed.
    const inState = await ensureProductInState(adminGraphqlApiId, brand);
    if (!inState) {
      recordWebhook({
        topic, brand,
        entityType: "product",
        entityId: adminGraphqlApiId,
        status: "failed",
        message: brand
          ? `Could not sync product ${adminGraphqlApiId} from Shopify — workflow skipped.`
          : `No brand context (unknown shop domain "${shopDomain ?? "?"}") — workflow skipped.`,
      });
      return { topic, brand, handled: false, note: "product not in state and sync failed" };
    }

    // C2 / C3: run the primary enrichment workflow (titles, descriptions,
    // SEO, metafields, schema, breadcrumbs).
    let primary: Awaited<ReturnType<typeof runWorkflowForProduct>> | null = null;
    try {
      primary = await runWorkflowForProduct(trigger, adminGraphqlApiId);
    } catch (err) {
      recordWebhook({
        topic, brand,
        entityType: "product",
        entityId: adminGraphqlApiId,
        status: "failed",
        message: `Workflow ${trigger} failed: ${err instanceof Error ? err.message : "unknown"}`,
      });
      return { topic, brand, handled: false, error: err instanceof Error ? err.message : "unknown" };
    }

    // C1: also fan out the image_uploaded workflow on every create/update —
    // it's a no-op for images that already have alt text, and catches
    // newly-added images on update payloads (Shopify fires products/update
    // when you upload media; there is no separate `image_uploaded` topic).
    let imageResult: Awaited<ReturnType<typeof runWorkflowForProduct>> | null = null;
    try {
      imageResult = await runWorkflowForProduct("image_uploaded", adminGraphqlApiId);
    } catch {
      // image workflow failure should not block the primary path; logged
      // by the workflow runner already.
    }

    // C3: mark the product stale so the bimonthly drift cron re-evaluates it.
    if (webhookTopic === "products/update") {
      markStale(adminGraphqlApiId, { brand, reason: "products/update webhook" });
    }

    return {
      ...primary,
      imageWorkflow: imageResult ? {
        changes: imageResult.result.changes.length,
        issues: imageResult.result.issues,
      } : null,
      brand,
    };
  }

  if (webhookTopic === "products/delete" && brand) {
    const deletedId = asString(payload.admin_graphql_api_id)
      ?? (payload.id ? `gid://shopify/Product/${payload.id}` : undefined);
    if (deletedId) {
      const state = loadState();
      const remaining = (state.products as any[])
        .filter((p) => p.brand === brand && p.id !== deletedId);
      replaceProductsForBrand(brand, remaining as any);

      // Cascading cleanup: drop any pending approval queue entries that
      // referenced this product or its images, and clear the stale flag so
      // the drift cron doesn't try to re-evaluate a deleted product.
      const deletedProduct = state.products.find((p) => p.id === deletedId);
      const imageIds = new Set(deletedProduct?.images.map((i) => i.id) ?? []);
      const cleanedQueue = state.approvalQueue.filter((q) => {
        if (q.suggestion.entityId === deletedId) return false;
        if (imageIds.has(q.suggestion.entityId)) return false;
        return true;
      });
      const droppedCount = state.approvalQueue.length - cleanedQueue.length;
      if (droppedCount > 0) {
        const refreshed = loadState();
        saveState({ ...refreshed, approvalQueue: cleanedQueue });
      }
      clearStale(deletedId);

      recordWebhook({
        topic, brand,
        entityType: "product",
        entityId: deletedId,
        message: `Product deleted on ${shopDomain ?? brand} — removed from state, ${droppedCount} approval-queue entries dropped, stale flag cleared.`
      });
    }
    return { topic, brand, handled: true };
  }

  // ─── Collections ─────────────────────────────────────────────────────────────

  if (
    webhookTopic === "collections/create" ||
    webhookTopic === "collections/update" ||
    webhookTopic === "collections/delete"
  ) {
    const collectionId = asString(payload.admin_graphql_api_id)
      ?? (payload.id ? `gid://shopify/Collection/${payload.id}` : "unknown");
    const collectionTitle = asString(payload.title) ?? collectionId;
    const action = webhookTopic.split("/")[1];
    recordWebhook({
      topic, brand,
      entityType: "catalog",
      entityId: collectionId,
      message: `Collection ${action}: "${collectionTitle}". Local membership cache will refresh on next product sync.`
    });
    return { topic, brand, handled: true };
  }

  // ─── Inventory ───────────────────────────────────────────────────────────────

  if (
    webhookTopic === "inventory_levels/update" ||
    webhookTopic === "inventory_levels/connect" ||
    webhookTopic === "inventory_levels/disconnect"
  ) {
    const inventoryItemId = asString(payload.inventory_item_id)
      ?? (payload.inventory_item_id ? String(payload.inventory_item_id) : "unknown");
    const available = asNumber(payload.available);
    const action = webhookTopic.split("/")[1];

    let updatedVariantId: string | undefined;
    if (webhookTopic === "inventory_levels/update" && available !== undefined && brand) {
      // Inventory webhook payload uses numeric inventory_item_id; our local
      // variant.inventoryItemId is the gid:// form. Try both shapes.
      const targetGid = inventoryItemId.startsWith("gid://")
        ? inventoryItemId
        : `gid://shopify/InventoryItem/${inventoryItemId}`;
      const state = loadState();
      const next = state.products.map((product) => {
        if (product.brand !== brand) return product;
        const idx = product.variants.findIndex(
          (v) => v.inventoryItemId === targetGid || v.inventoryItemId === inventoryItemId
        );
        if (idx === -1) return product;
        const variants = [...product.variants];
        variants[idx] = { ...variants[idx], inventoryQuantity: available };
        updatedVariantId = variants[idx].id;
        return { ...product, variants };
      });
      if (updatedVariantId) {
        saveState({ ...state, products: next });
      }
    }

    recordWebhook({
      topic, brand,
      entityType: "variant",
      entityId: updatedVariantId ?? inventoryItemId,
      message: updatedVariantId
        ? `Inventory ${action} for variant ${updatedVariantId} → ${available}.`
        : `Inventory ${action} for inventory_item_id=${inventoryItemId}${available !== undefined ? ` (available=${available})` : ""}. Variant not in local state.`
    });
    return { topic, brand, handled: true };
  }

  // ─── Discounts ───────────────────────────────────────────────────────────────

  if (
    webhookTopic === "discounts/create" ||
    webhookTopic === "discounts/update" ||
    webhookTopic === "discounts/delete"
  ) {
    const discountId = asString(payload.admin_graphql_api_id)
      ?? (payload.id ? `gid://shopify/Discount/${payload.id}` : "unknown");
    const title = asString(payload.title) ?? asString(payload.code) ?? discountId;
    const action = webhookTopic.split("/")[1];
    recordWebhook({
      topic, brand,
      entityType: "catalog",
      entityId: discountId,
      message: `Discount ${action}: "${title}". KB sync trigger pending (BUILD_PLAN §11 blocked).`
    });
    return { topic, brand, handled: true };
  }

  // ─── App lifecycle ───────────────────────────────────────────────────────────

  if (webhookTopic === "app/uninstalled") {
    recordWebhook({
      action: "app_uninstalled",
      topic, brand,
      entityType: "workflow",
      entityId: shopDomain ?? brand ?? "unknown",
      status: "success",
      message: `App uninstalled on ${shopDomain ?? "unknown shop"}. Env-based credentials must be cleared manually.`
    });
    return { topic, brand, handled: true };
  }

  return { topic, brand, handled: false };
}
