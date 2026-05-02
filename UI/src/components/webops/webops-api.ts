export const WEBOPS_BASE = (import.meta.env.VITE_WEBOPS_URL as string | undefined) ?? 'http://localhost:3000';

export const WEBOPS_BRANDS = ['Aqualogica', "Dr. Sheth's", 'The Derma Co', 'BBlunt', 'aqua-staging'] as const;
export type WebopsBrand = (typeof WEBOPS_BRANDS)[number];
const DEFAULT_WEBOPS_BRAND: WebopsBrand = 'Aqualogica';

const BRAND_STORAGE_KEY = 'contentus.webops.brand';

let _selectedBrand: string = (() => {
  try {
    const stored = localStorage.getItem(BRAND_STORAGE_KEY);
    if (stored && (WEBOPS_BRANDS as readonly string[]).includes(stored)) return stored;
  } catch { /* localStorage unavailable */ }
  return DEFAULT_WEBOPS_BRAND;
})();

export function getSelectedBrand(): string {
  return _selectedBrand;
}

export function setSelectedBrand(brand: string): void {
  _selectedBrand = brand;
  try { localStorage.setItem(BRAND_STORAGE_KEY, brand); } catch { /* ignore */ }
}

/**
 * Routes that do NOT require a brand header (local-only endpoints and
 * the webhook receiver). Everything else gets x-brand auto-injected.
 */
const BRANDLESS_PATHS = new Set<string>([
  '/health',
  // Per-brand product/catalog views now require x-brand:
  // '/api/state', '/api/products', '/api/catalog/health'
  // Still global (no real per-brand data yet):
  '/api/audit-log',
  '/api/operations/summary',
  '/api/approvals/queue',
  '/api/rollbacks',
  '/api/workflows/run',
  '/api/workflows/queue',
  '/api/run',
  '/api/run/status',
  '/api/variants/title',
  '/api/metafields/upsert',
  '/api/state/reset',
  '/api/approvals/edit-by-id',
  '/api/approvals/reject',
  '/api/approvals/reject-by-id',
  '/api/approvals/bulk-reject',
  '/api/blogs/status',
  '/api/blogs/refresh',
  '/api/blogs/schedule'
]);

export async function wapi<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const pathOnly = path.split('?')[0];
  const needsBrand = !BRANDLESS_PATHS.has(pathOnly);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string> | undefined)
  };
  if (needsBrand && _selectedBrand && !headers['x-brand']) {
    headers['x-brand'] = _selectedBrand;
  }

  const res = await fetch(`${WEBOPS_BASE}${path}`, { ...init, headers });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export type ConnStatus = 'loading' | 'online' | 'offline';
export type SubTab = 'operate' | 'review' | 'catalog' | 'kb' | 'config';
export type ConfigTab = 'attributes' | 'templates' | 'rules' | 'automation' | 'integrations' | 'breadcrumbs' | 'tag-mappings';
export type RunCategory = 'content' | 'structure' | 'data' | 'advanced';
export type ContentField = 'meta_title' | 'meta_description' | 'breadcrumbs' | 'image_alt_text';
export type RunOperation = RunCategory | ContentField;
export type RiskClass = 'low' | 'business' | 'compliance' | 'operational';
export type GeminiModel =
  | 'gemini-3.1-pro-preview'
  | 'gemini-2.0-flash'
  | 'gemini-1.5-pro'
  | 'gemini-1.5-flash';
export const DEFAULT_GEMINI_MODEL: GeminiModel = 'gemini-3.1-pro-preview';
export type FillMethod = 'AI' | 'OCR' | 'Manual';
export type Stability = 'one-time' | 'periodic';
export type ComplianceLevel = 'Compliance' | 'Business' | 'Low';
export type WorkflowStatus = 'active' | 'paused';
export type IntegrationStatus = 'connected' | 'missing' | 'unknown';

// ─── Product types ─────────────────────────────────────────────────────────────

export interface ManagedValue<T = string> {
  value: T;
  provenance: { sourceType: string; confidence?: number; generatedAt: string; reviewer?: string };
  reviewed: boolean;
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
  priceInr?: number;
  inventoryQuantity?: number;
  barcode?: string;
}

export interface Product {
  id: string;
  handle: string;
  brand?: string;
  title: ManagedValue<string>;
  descriptionHtml?: ManagedValue<string>;
  seoTitle?: ManagedValue<string>;
  seoDescription?: ManagedValue<string>;
  vendor: string;
  productType?: ManagedValue<string>;
  sptCategory?: ManagedValue<string>;
  status: 'active' | 'draft' | 'archived';
  tags: string[];
  collections: string[];
  images: ProductImage[];
  variants: Variant[];
  metafields: Record<string, ManagedValue | undefined>;
}

// ─── Queue / review types ──────────────────────────────────────────────────────

export interface QueueItem {
  id: string;
  status: string;
  createdAt: string;
  workflowKey?: string;
  suggestion: {
    entityId: string;
    entityType: string;
    field: string;
    currentValue: unknown;
    proposedValue: unknown;
    riskClass: RiskClass;
    confidence: number;
    reviewRequirement: string;
    rationale: string;
  };
}

export interface ProductQueueGroup {
  productId: string;
  productTitle: string;
  productType: string;
  itemCount: number;
  avgConfidence: number;
  items: QueueItem[];
}

export interface FillRateEntry {
  productId: string;
  productHandle: string;
  productTitle: string;
  productType: string | null;
  status: string;
  pendingApprovals: number;
  fillRate: {
    overall: number;
    content: { filled: number; total: number; percent: number };
    images: { filled: number; total: number; percent: number };
    variants: { filled: number; total: number; percent: number };
    metafields: { filled: number; total: number; percent: number };
  };
}

// ─── Run types ─────────────────────────────────────────────────────────────────

export interface RunSession {
  id: string;
  createdAt: string;
  scope: { type: string; brand?: string; maxProducts?: number; productType?: string; productIds?: string[] };
  categories: string[];
  dryRun: boolean;
  minConfidenceForAutoApply: number;
  status: 'complete' | 'failed';
  summary: {
    productsEvaluated: number;
    changesGenerated: number;
    autoApplied: number;
    queued: number;
    ocrBlocked: number;
    errors: number;
  };
  errors?: Array<{ productId: string; error: string }>;
}

export interface AsyncRunStatus {
  id: string;
  state: 'running' | 'complete' | 'failed';
  createdAt: string;
  updatedAt: string;
  scope: { type: string; brand?: string; maxProducts?: number; productType?: string; productIds?: string[] };
  categories: string[];
  dryRun: boolean;
  progress: {
    totalProducts: number;
    completedProducts: number;
    currentProductId?: string;
    changesGenerated: number;
    autoApplied: number;
    queued: number;
    errors: number;
  };
  result?: RunSession;
  error?: string;
}

export interface OperationsSummary {
  queue: {
    pending: number;
    applied: number;
    rejected: number;
    byRiskClass: Record<string, number>;
    byField: Record<string, number>;
    oldestPendingAt: string | null;
  };
  rollbacks: { total: number };
  workflowRuns: {
    total: number;
    latest: Array<{
      id: string;
      trigger: string;
      productId?: string;
      createdAt: string;
      changeCount: number;
      queuedCount: number;
    }>;
  };
}

// ─── Config types ──────────────────────────────────────────────────────────────

export interface MetafieldDef {
  id: string;
  key: string;
  namespace: 'custom' | 'shopify';
  valueType: string;
  fillMethod: FillMethod;
  frontendVisible: boolean;
  usedIn: string[];
  stability: Stability;
}

// Live registry response from GET /api/metafields/registry (lowercase fillMethod
// to match backend; UI capitalizes on display).
export type LiveFillMethod = 'ai' | 'ocr' | 'manual';

export interface MetafieldRegistryRow {
  namespace: string;
  key: string;
  owner: 'product' | 'variant' | 'image' | 'page';
  type: string;
  label: string;
  description: string;
  allowedValues?: string[];
  overwritePolicy: 'never_overwrite_manual' | 'allow_if_empty' | 'allow_if_auto';
  visibility: {
    visibleOnStorefront: boolean;
    visibleInInternalUi: boolean;
    schemaEligible: boolean;
    kbEligible: boolean;
    agenticCatalogEligible: boolean;
  };
  lockState: 'auto_managed' | 'manual_lock' | 'compliance_lock';
  fillMethod: LiveFillMethod;
  fillRate: { filled: number; total: number; percent: number };
  usedIn: string[];
  stability: Stability;
}

export interface MetafieldRegistryResponse {
  brand: string;
  rows: MetafieldRegistryRow[];
  generatedAt: string;
}

export interface ContentTemplate {
  id: string;
  name: string;
  version: string;
  productTypes: string[];
  fieldCount: number;
  updatedAt: string;
}

export interface FillRule {
  field: string;
  gate: 'AI' | 'OCR';
  compliance: ComplianceLevel;
  desc: string;
}

export interface ProductTypeRule {
  type: string;
  rules: FillRule[];
}

export interface AutomationWorkflow {
  id: string;
  name: string;
  triggerType: 'cron' | 'webhook';
  trigger: string;
  status: WorkflowStatus;
  lastRun?: string;
  ops: string[];
}

export interface IntegrationInfo {
  id: string;
  name: string;
  envKey: string;
  status: IntegrationStatus;
  lastSync?: string;
  icon: string;
  canTest: boolean;
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

export function fmtVal(v: unknown, maxLen = 120): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.length > maxLen ? v.slice(0, maxLen - 1) + '…' : v;
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) {
    const preview = (v as unknown[]).slice(0, 3).map(String).join(', ');
    return v.length > 3 ? `${preview} +${v.length - 3}` : preview;
  }
  return JSON.stringify(v).slice(0, maxLen);
}

export function timeAgo(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  const m = Math.floor(d / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function confColor(n: number) {
  if (n >= 85) return { bg: 'bg-emerald-100', text: 'text-emerald-700', bar: 'bg-emerald-500' };
  if (n >= 70) return { bg: 'bg-amber-100', text: 'text-amber-700', bar: 'bg-amber-400' };
  return { bg: 'bg-red-100', text: 'text-red-600', bar: 'bg-red-400' };
}

export const RISK_COLORS: Record<string, string> = {
  low:         'bg-emerald-100 text-emerald-700',
  business:    'bg-blue-100 text-blue-700',
  compliance:  'bg-purple-100 text-purple-700',
  operational: 'bg-amber-100 text-amber-700',
};
