import { inspectAppDependencies } from "../shopify/app-dependencies.ts";
import {
  buildDisplacedHistoryEntries,
  filterQueuedSuggestions,
  groupApprovals,
  toQueuedSuggestion,
  upsertQueuedSuggestions
} from "../approvals/approvals.ts";
import { summarizeBenchmarks } from "../shared/benchmark.ts";
import { buildBreadcrumbs } from "../catalog/breadcrumbs.ts";
import { buildCatalogHealth } from "../catalog/catalog-health.ts";
import { buildCatalogMappingSummary } from "../catalog/catalog-mapping.ts";
import { auditVariants, recommendCatalogStructure } from "../catalog/catalog-ops.ts";
import { buildKnowledgeBaseDrafts } from "../kb/kb.ts";
import { buildOrganizationSchema, buildProductSchema } from "../catalog/schema.ts";
import { createWorkflowRunRecord } from "../audit/history.ts";
import {
  getStateStorageInfo,
  loadState,
  resetState,
  saveState,
  type PersistedState
} from "./state.ts";
import { validateProducts } from "../shared/validation.ts";
import { workflowDefinitions } from "../workflows/workflow-definitions.ts";
import { applySafeChanges, runWorkflow } from "../workflows/workflows.ts";
import { benchmarkRecords } from "../../data/benchmark.ts";
import { metafieldRegistry } from "../../config/metafields.ts";
import { dashboardModules } from "../../platform/modules.ts";
import { createManagedValue } from "../shared/provenance.ts";
import type {
  ApprovalQueueFilters,
  Product,
  RollbackFilters,
  RollbackSnapshot,
  WorkflowTrigger
} from "../../types.ts";

function findProduct(state: PersistedState, productId: string): Product {
  const product = state.products.find((candidate) => candidate.id === productId);
  if (!product) {
    throw new Error(`Product ${productId} not found.`);
  }
  return product;
}

function filterRollbackSnapshots(
  snapshots: RollbackSnapshot[],
  filters?: RollbackFilters
) {
  if (!filters) return snapshots;

  return snapshots.filter((snapshot) => {
    if (filters.entityId && snapshot.entityId !== filters.entityId) return false;
    if (filters.entityType && snapshot.entityType !== filters.entityType) return false;
    if (filters.field && snapshot.field !== filters.field) return false;
    if (filters.actor && snapshot.actor !== filters.actor) return false;
    if (filters.queueId && snapshot.queueId !== filters.queueId) return false;
    return true;
  });
}

export async function buildRuntimeSnapshot(
  state = loadState(),
  options: { includeWorkflowPreview?: boolean; brand?: string } = {}
) {
  // If a brand is specified, scope all product-derived views to that brand.
  // Other per-brand state (approvals, audit, rollbacks, runs) stays global for
  // now — those are empty against real Shopify data until workflows run.
  const brandProducts = options.brand
    ? state.products.filter((p) => p.brand === options.brand)
    : state.products;

  const workflowPreview = options.includeWorkflowPreview
    ? await Promise.all(brandProducts.map((product) => runWorkflow("product_created", product)))
    : [];

  return {
    brand: options.brand,
    brandStore: state.brandStore,
    dashboardModules,
    metafieldRegistry,
    workflowDefinitions,
    appDependencies: inspectAppDependencies(state.brandStore),
    benchmarkSummary: summarizeBenchmarks(benchmarkRecords),
    storage: getStateStorageInfo(),
    products: brandProducts,
    catalogHealth: buildCatalogHealth(brandProducts),
    catalogMappingSummary: buildCatalogMappingSummary(brandProducts),
    workflowPreview,
    approvalQueues: groupApprovals(state.approvalQueue.filter((item) => item.status === "pending")),
    approvalQueue: state.approvalQueue,
    workflowRuns: state.workflowRuns.slice(0, 50),
    variantAudit: auditVariants(brandProducts),
    catalogRecommendations: recommendCatalogStructure(brandProducts),
    knowledgeBaseDrafts: buildKnowledgeBaseDrafts(brandProducts),
    validationIssues: validateProducts(brandProducts),
    auditLog: state.auditLog.slice(0, 50),
    rollbackSnapshots: state.rollbackSnapshots.slice(0, 50),
    breadcrumbPreview: brandProducts[0] ? buildBreadcrumbs(brandProducts[0]) : [],
    productSchema: brandProducts[0] ? buildProductSchema(brandProducts[0]) : null,
    organizationSchema: buildOrganizationSchema(state.brandStore.brandName)
  };
}

export async function runWorkflowForProduct(
  trigger: WorkflowTrigger,
  productId: string,
  options?: { imageId?: string; forceRegenerateAlt?: boolean }
) {
  const state = loadState();
  const product = findProduct(state, productId);
  const result = await runWorkflow(trigger, product, undefined, options);
  const updatedProduct = applySafeChanges(product, result);

  const queuedSuggestions = result.changes
    .filter((change) => change.reviewRequirement !== "auto_apply")
    .map((change) => toQueuedSuggestion(change, result.workflowKey));

  const upsert1 = upsertQueuedSuggestions(state.approvalQueue, queuedSuggestions);
  const history1 = buildDisplacedHistoryEntries(upsert1.displaced, "workflow");
  const nextState = saveState({
    ...state,
    products: state.products.map((candidate) =>
      candidate.id === updatedProduct.id ? updatedProduct : candidate
    ),
    approvalQueue: upsert1.next,
    auditLog: [...history1, ...state.auditLog],
    workflowRuns: [
      createWorkflowRunRecord({
        trigger,
        productId,
        result,
        queuedCount: queuedSuggestions.length
      }),
      ...state.workflowRuns
    ].slice(0, 200)
  });

  return {
    result,
    snapshot: await buildRuntimeSnapshot(nextState)
  };
}

export async function queueWorkflowSuggestions(
  trigger: WorkflowTrigger,
  productId: string,
  options?: { imageId?: string; forceRegenerateAlt?: boolean }
) {
  const state = loadState();
  const product = findProduct(state, productId);
  const result = await runWorkflow(trigger, product, undefined, options);
  const queuedSuggestions = result.changes
    .filter((change) => change.reviewRequirement !== "auto_apply")
    .map((change) => toQueuedSuggestion(change, result.workflowKey));

  const upsert2 = upsertQueuedSuggestions(state.approvalQueue, queuedSuggestions);
  const history2 = buildDisplacedHistoryEntries(upsert2.displaced, "workflow");
  const nextState = saveState({
    ...state,
    approvalQueue: upsert2.next,
    auditLog: [...history2, ...state.auditLog],
    workflowRuns: [
      createWorkflowRunRecord({
        trigger,
        productId,
        result,
        queuedCount: queuedSuggestions.length
      }),
      ...state.workflowRuns
    ].slice(0, 200)
  });

  return {
    queued: queuedSuggestions.length,
    queueIds: queuedSuggestions.map((item) => item.id),
    snapshot: await buildRuntimeSnapshot(nextState)
  };
}

export async function updateVariantTitle(productId: string, variantId: string, title: string) {
  const state = loadState();
  const nextState = saveState({
    ...state,
    products: state.products.map((product) => {
      if (product.id !== productId) return product;
      return {
        ...product,
        variants: product.variants.map((variant) =>
          variant.id === variantId ? { ...variant, title } : variant
        )
      };
    })
  });

  return buildRuntimeSnapshot(nextState);
}

export async function upsertMetafield(
  productId: string,
  key: string,
  value: string | boolean | number | string[]
) {
  const state = loadState();
  const nextState = saveState({
    ...state,
    products: state.products.map((product) => {
      if (product.id !== productId) return product;
      return {
        ...product,
        metafields: {
          ...product.metafields,
          [key]: createManagedValue(value, "manual_verified", productId, {
            reviewed: true
          })
        }
      };
    })
  });

  return buildRuntimeSnapshot(nextState);
}

export async function resetRuntimeState() {
  const nextState = resetState();
  return buildRuntimeSnapshot(nextState);
}

export function listApprovalQueue(filters?: ApprovalQueueFilters) {
  const state = loadState();
  return filterQueuedSuggestions(state.approvalQueue, filters);
}

export function getProductGroupedQueue(status?: "pending" | "applied" | "rejected") {
  const state = loadState();

  // Build product lookup and image→product map
  const productMap = new Map(state.products.map((p) => [p.id, p]));
  const imageToProduct = new Map<string, string>();
  for (const product of state.products) {
    for (const image of product.images) {
      imageToProduct.set(image.id, product.id);
    }
  }

  const items = status
    ? state.approvalQueue.filter((i) => i.status === status)
    : state.approvalQueue;

  // Group by product
  const groups = new Map<
    string,
    { productId: string; productTitle: string; productType: string; items: typeof items }
  >();

  for (const item of items) {
    const productId =
      item.suggestion.entityType === "image"
        ? (imageToProduct.get(item.suggestion.entityId) ?? item.suggestion.entityId)
        : item.suggestion.entityId;

    if (!groups.has(productId)) {
      const product = productMap.get(productId);
      groups.set(productId, {
        productId,
        productTitle: product?.title.value ?? productId,
        productType: product?.productType?.value ?? "Unknown",
        items: []
      });
    }
    groups.get(productId)!.items.push(item);
  }

  return [...groups.values()].map((group) => {
    const confidenceSum = group.items.reduce(
      (sum, i) => sum + i.suggestion.confidence,
      0
    );
    return {
      productId: group.productId,
      productTitle: group.productTitle,
      productType: group.productType,
      itemCount: group.items.length,
      avgConfidence:
        group.items.length > 0
          ? Math.round(confidenceSum / group.items.length)
          : 0,
      items: group.items
    };
  });
}

export function getProductFillRates(brand?: string) {
  const state = loadState();
  const products = brand ? state.products.filter((p) => p.brand === brand) : state.products;

  return products.map((product) => {
    // Content: descriptionHtml, seoTitle, seoDescription (title always exists)
    const contentFields = [
      product.descriptionHtml?.value,
      product.seoTitle?.value,
      product.seoDescription?.value
    ];
    const contentFilled = contentFields.filter(Boolean).length;

    // Images: altText filled
    const imageTotal = product.images.length;
    const imageFilled = product.images.filter((i) => i.altText?.value).length;

    // Variants: non-Default Title
    const variantTotal = product.variants.length;
    const variantFilled = product.variants.filter(
      (v) => v.title && v.title !== "Default Title"
    ).length;

    // Metafields: any filled vs total keys in registry
    const metafieldKeys = Object.keys(product.metafields);
    const metafieldFilled = metafieldKeys.filter(
      (k) => product.metafields[k]?.value !== undefined
    ).length;

    // Pending approvals for this product
    const imageIds = new Set(product.images.map((i) => i.id));
    const pendingCount = state.approvalQueue.filter(
      (item) =>
        item.status === "pending" &&
        (item.suggestion.entityId === product.id ||
          imageIds.has(item.suggestion.entityId))
    ).length;

    const totalFields = 3 + imageTotal + variantTotal + Math.max(metafieldKeys.length, 1);
    const totalFilled = contentFilled + imageFilled + variantFilled + metafieldFilled;
    const overallPercent = Math.round((totalFilled / totalFields) * 100);

    return {
      productId: product.id,
      productHandle: product.handle,
      productTitle: product.title.value,
      productType: product.productType?.value ?? null,
      status: product.status,
      pendingApprovals: pendingCount,
      fillRate: {
        overall: overallPercent,
        content: {
          filled: contentFilled,
          total: 3,
          percent: Math.round((contentFilled / 3) * 100)
        },
        images: {
          filled: imageFilled,
          total: imageTotal,
          percent: imageTotal > 0 ? Math.round((imageFilled / imageTotal) * 100) : 0
        },
        variants: {
          filled: variantFilled,
          total: variantTotal,
          percent: variantTotal > 0 ? Math.round((variantFilled / variantTotal) * 100) : 0
        },
        metafields: {
          filled: metafieldFilled,
          total: metafieldKeys.length,
          percent:
            metafieldKeys.length > 0
              ? Math.round((metafieldFilled / metafieldKeys.length) * 100)
              : 0
        }
      }
    };
  });
}

export function listAuditLog(filters?: {
  action?: string;
  entityId?: string;
  entityType?: string;
  field?: string;
  status?: string;
  shopifyApplied?: boolean;
  limit?: number;
  offset?: number;
}) {
  const state = loadState();
  let entries = state.auditLog;

  if (filters?.action) entries = entries.filter((e) => e.action === filters.action);
  if (filters?.entityId) entries = entries.filter((e) => e.entityId === filters.entityId);
  if (filters?.entityType) entries = entries.filter((e) => e.entityType === filters.entityType);
  if (filters?.field) entries = entries.filter((e) => e.field === filters.field);
  if (filters?.status) entries = entries.filter((e) => e.status === filters.status);
  if (filters?.shopifyApplied !== undefined)
    entries = entries.filter((e) => e.shopifyApplied === filters.shopifyApplied);

  const total = entries.length;
  const offset = filters?.offset ?? 0;
  const limit = filters?.limit ?? 100;
  return { total, offset, limit, entries: entries.slice(offset, offset + limit) };
}

export function listRollbackSnapshots(filters?: RollbackFilters) {
  const state = loadState();
  return filterRollbackSnapshots(state.rollbackSnapshots, filters);
}

export function getOperationsSummary() {
  const state = loadState();
  const pendingQueue = state.approvalQueue.filter((item) => item.status === "pending");
  const appliedQueue = state.approvalQueue.filter((item) => item.status === "applied");
  const rejectedQueue = state.approvalQueue.filter((item) => item.status === "rejected");

  const byRiskClass = pendingQueue.reduce<Record<string, number>>((acc, item) => {
    const key = item.suggestion.riskClass;
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});

  const byField = pendingQueue.reduce<Record<string, number>>((acc, item) => {
    const key = item.suggestion.field;
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});

  return {
    queue: {
      pending: pendingQueue.length,
      applied: appliedQueue.length,
      rejected: rejectedQueue.length,
      byRiskClass,
      byField,
      oldestPendingAt: pendingQueue[0]?.createdAt ?? null
    },
    rollbacks: {
      total: state.rollbackSnapshots.length,
      latestAt: state.rollbackSnapshots[0]?.createdAt ?? null
    },
    workflowRuns: {
      total: state.workflowRuns.length,
      latest: state.workflowRuns.slice(0, 10)
    }
  };
}
