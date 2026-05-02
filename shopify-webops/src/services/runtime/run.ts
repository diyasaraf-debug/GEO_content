import { loadState, saveState } from "./state.ts";
import { runWorkflow, applySafeChanges } from "../workflows/workflows.ts";
import { buildDisplacedHistoryEntries, toQueuedSuggestion, upsertQueuedSuggestions } from "../approvals/approvals.ts";
import { createWorkflowRunRecord } from "../audit/history.ts";
import type { Product, RunCategory, RunScope, RunSession, SuggestedChange, WorkflowTrigger } from "../../types.ts";

// Maps a suggestion field + entityType to a run category
const CONTENT_FIELDS = new Set(["title", "descriptionHtml", "seoTitle", "seoDescription"]);
const STRUCTURE_FIELDS = new Set(["sptCategory", "custom.related_products"]);

function fieldCategory(field: string, entityType: string): RunCategory {
  if (entityType === "image") return "data";
  if (entityType === "variant") return "structure"; // variant title rewrites etc.
  // 'breadcrumbs' is a structural metafield but kept as its own category
  // so the UI's Regenerate Breadcrumbs button can fire surgically without
  // flooding the queue with every other product_updated change.
  if (field === "breadcrumbs") return "breadcrumbs";
  if (CONTENT_FIELDS.has(field)) return "content";
  if (STRUCTURE_FIELDS.has(field)) return "structure";
  if (field.includes(".")) return "data"; // namespace.key metafields
  return "data";
}

function triggersForCategories(categories: RunCategory[]): WorkflowTrigger[] {
  const set = new Set<WorkflowTrigger>();
  // Most categories piggyback on product_updated. Adding 'breadcrumbs'
  // here ensures the UI's Regenerate Breadcrumbs button fires the workflow
  // (was previously dropped silently — no trigger mapped to it, run
  // returned `complete` with 0 changes).
  if (categories.some((c) => ["content", "structure", "data", "breadcrumbs"].includes(c))) {
    set.add("product_updated");
  }
  if (categories.includes("data")) {
    set.add("image_uploaded");
  }
  if (categories.includes("advanced")) {
    set.add("nightly_audit");
  }
  return [...set];
}

function selectProducts(state: ReturnType<typeof loadState>, scope: RunScope): Product[] {
  const brandScoped = scope.brand
    ? state.products.filter((p) => p.brand === scope.brand)
    : state.products;

  let selected: Product[];

  if (scope.type === "all") {
    selected = brandScoped;
  } else if (scope.type === "byType") {
    const target = scope.productType.toLowerCase();
    selected = brandScoped.filter(
      (p) => (p.productType?.value ?? "").toLowerCase() === target
    );
  } else {
    const ids = new Set(scope.productIds);
    selected = brandScoped.filter((p) => ids.has(p.id));
  }

  const maxProducts = typeof scope.maxProducts === "number"
    ? Math.max(1, Math.floor(scope.maxProducts))
    : undefined;

  return maxProducts ? selected.slice(0, maxProducts) : selected;
}

function randomId(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export type ExecuteRunProgress = {
  totalProducts: number;
  completedProducts: number;
  currentProductId?: string;
  changesGenerated: number;
  autoApplied: number;
  queued: number;
  errors: number;
};

function isSafeToAutoApply(_change: SuggestedChange, _minConfidence: number): boolean {
  // Risk gate removed (2026-04-30 per user request — "remove risk completely
  // from code"). Every regen suggestion is auto-applied immediately. Risk
  // class and confidence stay on the SuggestedChange for audit/history but
  // no longer block apply. If a class of change ever needs to be re-gated,
  // do it at the workflow definition level rather than re-introducing a
  // global threshold here.
  return true;
}

export async function executeRun(options: {
  scope: RunScope;
  categories: RunCategory[];
  dryRun: boolean;
  minConfidenceForAutoApply?: number;
  actor?: string;
  onProgress?: (progress: ExecuteRunProgress) => void;
}): Promise<RunSession> {
  const minConfidence = options.minConfidenceForAutoApply ?? 85;
  const triggers = triggersForCategories(options.categories);

  let state = loadState();
  const products = selectProducts(state, options.scope);

  const autoApplied: SuggestedChange[] = [];
  const toQueue: SuggestedChange[] = [];
  const errors: Array<{ productId: string; error: string }> = [];
  let totalChanges = 0;
  let ocrBlocked = 0;
  let completedProducts = 0;

  for (const product of products) {
    // Collect all changes for this product across relevant triggers
    const productChanges = new Map<string, SuggestedChange>(); // key = entityId:field

    for (const trigger of triggers) {
      try {
        const result = await runWorkflow(trigger, product, { allProducts: products });

        // Filter to only the categories requested
        const relevant = result.changes.filter((c) =>
          options.categories.includes(fieldCategory(c.field, c.entityType as string))
        );

        // Deduplicate: last trigger wins for the same field
        for (const change of relevant) {
          productChanges.set(`${change.entityId}:${change.field}`, change);
        }

        if (!options.dryRun) {
          state = saveState({
            ...state,
            workflowRuns: [
              createWorkflowRunRecord({
                trigger,
                productId: product.id,
                result,
                queuedCount: 0
              }),
              ...state.workflowRuns
            ].slice(0, 200)
          });
        }
      } catch (err) {
        errors.push({
          productId: product.id,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }

    // ── AI metafield generator (runs only when "data" category is requested) ──
    // For every registry-defined product metafield with fillMethod="ai" that
    // is currently empty on this product, ask Gemini to produce a value
    // grounded in the product context + the registry's `description`. Skip
    // if the model declines (returns empty). Does NOT overwrite existing
    // values (overwritePolicy guards that downstream too).
    if (options.categories.includes("data")) {
      try {
        const { metafieldRegistry } = await import("../../config/metafields.ts");
        const { generateMetafieldValueDraft } = await import("../ai/ai.ts");
        for (const def of metafieldRegistry) {
          if (def.owner !== "product") continue;
          if (def.fillMethod !== "ai") continue;
          const fullKey = `${def.namespace}.${def.key}`;
          const existing = product.metafields[fullKey];
          if (existing?.value !== undefined && existing.value !== "" && existing.value !== null) {
            // Already filled — don't overwrite. (Re-fill should be a separate
            // workflow that respects `overwritePolicy`.)
            continue;
          }
          const draft = await generateMetafieldValueDraft(product, def);
          let value: unknown;
          try { value = JSON.parse(draft.text).value; } catch { continue; }
          if (value === undefined || value === null) continue;
          if (typeof value === "string" && value.trim() === "") continue;
          if (Array.isArray(value) && value.length === 0) continue;
          // JSON-typed metafields (e.g. custom.clinical_results) sometimes
          // get a `{}` from the model when no real data exists. Treat as
          // empty so we don't queue a vacuous suggestion.
          if (typeof value === "object" && !Array.isArray(value) &&
              Object.keys(value as Record<string, unknown>).length === 0) continue;
          const change: SuggestedChange = {
            workflowKey: `ai_metafield_fill:${fullKey}`,
            entityType: "product",
            entityId: product.id,
            field: fullKey,
            currentValue: null,
            proposedValue: value,
            riskClass: "low",
            reviewRequirement: "post_apply_review",
            confidence: draft.confidence,
            rationale: `AI-generated from registry description: ${def.description.slice(0, 140)}`,
            provenance: {
              source: "ai_inference",
              model: draft.model,
              actor: "system"
            }
          } as unknown as SuggestedChange;
          productChanges.set(`${change.entityId}:${change.field}`, change);
        }
      } catch (err) {
        errors.push({
          productId: product.id,
          error: `AI metafield gen failed: ${err instanceof Error ? err.message : String(err)}`
        });
      }
    }

    const changes = [...productChanges.values()];
    totalChanges += changes.length;
    ocrBlocked += changes.filter((c) => c.reviewRequirement === "manual_only").length;

    // Split into auto-apply vs queue for both preview and apply runs so the
    // dry-run summary can report what would happen if the operator confirms.
    const safe: SuggestedChange[] = [];
    const needsReview: SuggestedChange[] = [];

    for (const change of changes) {
      if (isSafeToAutoApply(change, minConfidence)) {
        safe.push(change);
      } else {
        needsReview.push(change);
      }
    }

    if (options.dryRun) {
      autoApplied.push(...safe);
      toQueue.push(...needsReview);
      completedProducts += 1;
      options.onProgress?.({
        totalProducts: products.length,
        completedProducts,
        currentProductId: product.id,
        changesGenerated: totalChanges,
        autoApplied: autoApplied.length,
        queued: toQueue.length,
        errors: errors.length
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      continue;
    }

    // Apply safe changes to the product. We delegate to
    // applyApprovedSuggestion (the same path the human-approve flow uses)
    // so we get full coverage across product metafields / variant titles /
    // image alt text in one place — `applySafeChanges` in workflows.ts
    // historically only knew how to write image alt text, which silently
    // dropped product-metafield writes from the auto-apply path.
    if (safe.length > 0) {
      const { applyApprovedSuggestion } = await import("../approvals/approval-execution.ts");
      for (const change of safe) {
        try {
          await applyApprovedSuggestion(change, {
            brand: (product as { brand?: string }).brand ?? "",
            actor: options.actor ?? "run-auto-apply"
          });
        } catch (err) {
          errors.push({
            productId: product.id,
            error: `auto-apply failed for ${change.field}: ${err instanceof Error ? err.message : String(err)}`
          });
        }
      }
      state = loadState(); // reload — applyApprovedSuggestion saves state internally
      autoApplied.push(...safe);
    }

    // Queue the rest
    if (needsReview.length > 0) {
      const queued = needsReview.map((c) => toQueuedSuggestion(c, `run:${product.id}`));
      const { next, displaced } = upsertQueuedSuggestions(state.approvalQueue, queued);
      const history = buildDisplacedHistoryEntries(displaced, options.actor ?? "run");
      state = saveState({
        ...state,
        approvalQueue: next,
        auditLog: [...history, ...state.auditLog]
      });
      toQueue.push(...needsReview);
    }

    completedProducts += 1;
    options.onProgress?.({
      totalProducts: products.length,
      completedProducts,
      currentProductId: product.id,
      changesGenerated: totalChanges,
      autoApplied: autoApplied.length,
      queued: toQueue.length,
      errors: errors.length
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  const session: RunSession = {
    id: randomId("run"),
    createdAt: new Date().toISOString(),
    scope: options.scope,
    categories: options.categories,
    dryRun: options.dryRun,
    minConfidenceForAutoApply: minConfidence,
    status: errors.length === products.length && products.length > 0 ? "failed" : "complete",
    summary: {
      productsEvaluated: products.length,
      changesGenerated: totalChanges,
      autoApplied: autoApplied.length,
      queued: toQueue.length,
      ocrBlocked,
      errors: errors.length
    },
    ...(errors.length > 0 ? { errors } : {})
  };

  return session;
}
