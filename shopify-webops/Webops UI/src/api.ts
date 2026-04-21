// Central API client — all backend endpoints typed and collected here.
// The Vite dev proxy rewrites /api/* → http://localhost:3000/api/*

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error((err as { error?: string }).error ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Shared backend types
// ---------------------------------------------------------------------------

export interface SuggestedChange {
  entityType: string;
  entityId: string;
  field: string;
  currentValue: unknown;
  proposedValue: unknown;
  riskClass: string;
  confidence: number;
  reviewRequirement: string;
  rationale: string;
  provenance: {
    sourceType: string;
    sourceObjectId: string;
    modelVersion?: string;
    confidence?: number;
    generatedAt: string;
  };
}

export interface QueuedSuggestion {
  id: string;
  status: 'pending' | 'applied' | 'rejected';
  createdAt: string;
  updatedAt: string;
  workflowKey?: string;
  suggestion: SuggestedChange;
}

export interface ProductGroup {
  productId: string;
  productTitle: string;
  productType: string;
  itemCount: number;
  avgConfidence: number;
  items: QueuedSuggestion[];
}

export interface FillRateStat {
  filled: number;
  total: number;
  percent: number;
}

export interface ProductFillRate {
  productId: string;
  productHandle: string;
  productTitle: string;
  productType: string | null;
  status: 'active' | 'draft' | 'archived';
  pendingApprovals: number;
  fillRate: {
    overall: number;
    content: FillRateStat;
    images: FillRateStat;
    variants: FillRateStat;
    metafields: FillRateStat;
  };
  issues: string[];
}

export interface OperationsSummary {
  approvalQueue: {
    total: number;
    pending: number;
    applied: number;
    rejected: number;
  };
  rollbacks: { total: number };
  workflowRuns: { total: number; last24h: number };
}

export interface ShopifyStatus {
  configured: boolean;
  scopes: string[];
}

export interface RunResult {
  id: string;
  createdAt: string;
  status: string;
  summary: {
    productsEvaluated: number;
    changesGenerated: number;
    autoApplied: number;
    queued: number;
    ocrBlocked: number;
    errors: number;
  };
}

export interface ManagedValue<T = string | boolean | number | string[]> {
  value: T;
  reviewed: boolean;
  provenance: {
    sourceType: string;
    sourceObjectId: string;
    generatedAt: string;
    confidence?: number;
  };
}

export interface ProductImage {
  id: string;
  url: string;
  altText?: ManagedValue<string>;
  description?: ManagedValue<string>;
  imageType?: string;
}

export interface Variant {
  id: string;
  title: string;
  sku?: string;
  weightGrams?: ManagedValue<number>;
  priceInr?: number;
  inventoryQuantity?: number;
  barcode?: string;
}

export interface Product {
  id: string;
  handle: string;
  title: ManagedValue<string>;
  descriptionHtml?: ManagedValue<string>;
  seoTitle?: ManagedValue<string>;
  seoDescription?: ManagedValue<string>;
  vendor: string;
  productType?: ManagedValue<string>;
  sptCategory?: ManagedValue<string>;
  tags: string[];
  collections: string[];
  status: 'active' | 'draft' | 'archived';
  images: ProductImage[];
  variants: Variant[];
  metafields: Record<string, ManagedValue | undefined>;
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

export function getApprovalQueue(params?: {
  groupBy?: 'product';
  status?: 'pending' | 'applied' | 'rejected';
}) {
  const q = new URLSearchParams();
  if (params?.groupBy) q.set('groupBy', params.groupBy);
  if (params?.status) q.set('status', params.status);
  const qs = q.toString();
  return apiFetch<ProductGroup[]>(`/api/approvals/queue${qs ? `?${qs}` : ''}`);
}

export function getApprovalQueueFlat(status?: 'pending' | 'applied' | 'rejected') {
  const q = new URLSearchParams();
  if (status) q.set('status', status);
  return apiFetch<QueuedSuggestion[]>(`/api/approvals/queue${q.toString() ? `?${q}` : ''}`);
}

export function getCatalogHealth() {
  return apiFetch<ProductFillRate[]>('/api/catalog/health');
}

export function getProducts() {
  return apiFetch<Product[]>('/api/products');
}

export function getOperationsSummary() {
  return apiFetch<OperationsSummary>('/api/operations/summary');
}

export function getShopifyStatus() {
  return apiFetch<ShopifyStatus>('/api/shopify/status');
}

// Approvals
export function applyById(queueId: string) {
  return apiFetch('/api/approvals/apply-by-id', {
    method: 'POST',
    body: JSON.stringify({ queueId, actor: 'ui' }),
  });
}

export function rejectById(queueId: string, reason?: string) {
  return apiFetch('/api/approvals/reject-by-id', {
    method: 'POST',
    body: JSON.stringify({ queueId, reason, actor: 'ui' }),
  });
}

export function editById(queueId: string, proposedValue: unknown, rationale?: string) {
  return apiFetch('/api/approvals/edit-by-id', {
    method: 'POST',
    body: JSON.stringify({ queueId, proposedValue, rationale, actor: 'ui' }),
  });
}

export function bulkApply(queueIds: string[]) {
  return apiFetch('/api/approvals/bulk-apply', {
    method: 'POST',
    body: JSON.stringify({ queueIds, actor: 'ui' }),
  });
}

export function bulkReject(queueIds: string[], reason?: string) {
  return apiFetch('/api/approvals/bulk-reject', {
    method: 'POST',
    body: JSON.stringify({ queueIds, reason, actor: 'ui' }),
  });
}

export function bulkApplySafe(minConfidence = 85) {
  return apiFetch('/api/approvals/bulk-apply-safe', {
    method: 'POST',
    body: JSON.stringify({ minConfidence, actor: 'ui' }),
  });
}

// Shopify
export function syncShopify() {
  return apiFetch<{ syncedCount: number; pagesFetched: number }>('/api/shopify/sync', {
    method: 'POST',
  });
}

export function updateShopifyMetafield(input: {
  ownerId: string;
  namespace: string;
  key: string;
  type: string;
  value: string;
}) {
  return apiFetch('/api/shopify/metafield/set', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateShopifyFileAlt(id: string, alt: string) {
  return apiFetch('/api/shopify/file/alt', {
    method: 'POST',
    body: JSON.stringify({ id, alt }),
  });
}

// Runs
export function executeRun(params: {
  scope: { type: 'all' } | { type: 'byType'; productType: string } | { type: 'byProduct'; productIds: string[] };
  categories: ('content' | 'structure' | 'data' | 'advanced')[];
  dryRun?: boolean;
  minConfidenceForAutoApply?: number;
}) {
  return apiFetch<RunResult>('/api/run', {
    method: 'POST',
    body: JSON.stringify({ ...params, actor: 'ui' }),
  });
}

// Workflow
export function queueWorkflowForProduct(trigger: string, productId: string) {
  return apiFetch('/api/workflows/queue', {
    method: 'POST',
    body: JSON.stringify({ trigger, productId }),
  });
}

// ---------------------------------------------------------------------------
// Blog date refresh
// ---------------------------------------------------------------------------

export interface BlogArticle {
  id: string;
  gid: string;
  title: string;
  handle: string;
  blogTitle: string;
  blogGid: string;
  publishedAt: string;
  newPublishedAt?: string;
  updated?: boolean;
  error?: string;
}

export interface BlogRefreshRun {
  id: string;
  startedAt: string;
  completedAt: string | null;
  status: 'running' | 'completed' | 'failed';
  articlesFound: number;
  articlesUpdated: number;
  error?: string;
  articles: BlogArticle[];
}

export interface BlogRefreshConfig {
  enabled: boolean;
  cronHourIst: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  runs: BlogRefreshRun[];
}

export function getBlogRefreshStatus() {
  return apiFetch<BlogRefreshConfig>('/api/blogs/status');
}

export function triggerBlogRefresh() {
  return apiFetch<BlogRefreshRun>('/api/blogs/refresh', { method: 'POST' });
}

export function setBlogSchedule(enabled: boolean) {
  return apiFetch<BlogRefreshConfig>('/api/blogs/schedule', {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  });
}
