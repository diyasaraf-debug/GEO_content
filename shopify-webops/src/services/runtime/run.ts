import { loadState, saveState } from "./state.ts";
import { runWorkflow, applySafeChanges } from "../workflows/workflows.ts";
import { toQueuedSuggestion, upsertQueuedSuggestions } from "../approvals/approvals.ts";
import { createWorkflowRunRecord } from "../audit/history.ts";
import type { Product, RunCategory, RunScope, RunSession, SuggestedChange, WorkflowTrigger } from "../../types.ts";

// Maps a suggestion field + entityType to a run category
const CONTENT_FIELDS = new Set(["title", "descriptionHtml", "seoTitle", "seoDescription"]);
const STRUCTURE_FIELDS = new Set(["sptCategory"]);

function fieldCategory(field: string, entityType: string): RunCategory {
  if (entityType === "image") return "data";
  if (CONTENT_FIELDS.has(field)) return "content";
  if (STRUCTURE_FIELDS.has(field)) return "structure";
  if (field.includes(".")) return "data"; // namespace.key metafields
  return "data";
}

function triggersForCategories(categories: RunCategory[]): WorkflowTrigger[] {
  const set = new Set<WorkflowTrigger>();
  if (categories.some((c) => ["content", "structure", "data"].includes(c))) {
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
  if (scope.type === "all") return state.products;
  if (scope.type === "byType") {
    const target = scope.productType.toLowerCase();
    return state.products.filter(
      (p) => (p.productType?.value ?? "").toLowerCase() === target
    );
  }
  const ids = new Set(scope.productIds);
  return state.products.filter((p) => ids.has(p.id));
}

function randomId(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function isSafeToAutoApply(change: SuggestedChange, minConfidence: number): boolean {
  return (
    change.riskClass !== "compliance" &&
    change.reviewRequirement !== "manual_only" &&
    change.reviewRequirement !== "pre_apply_approval" &&
    change.confidence >= minConfidence
  );
}

export async function executeRun(options: {
  scope: RunScope;
  categories: RunCategory[];
  dryRun: boolean;
  minConfidenceForAutoApply?: number;
  actor?: string;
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

  for (const product of products) {
    // Collect all changes for this product across relevant triggers
    const productChanges = new Map<string, SuggestedChange>(); // key = entityId:field

    for (const trigger of triggers) {
      try {
        const result = await runWorkflow(trigger, product);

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

    const changes = [...productChanges.values()];
    totalChanges += changes.length;
    ocrBlocked += changes.filter((c) => c.reviewRequirement === "manual_only").length;

    if (options.dryRun) continue;

    // Split into auto-apply vs queue
    const safe: SuggestedChange[] = [];
    const needsReview: SuggestedChange[] = [];

    for (const change of changes) {
      if (isSafeToAutoApply(change, minConfidence)) {
        safe.push(change);
      } else {
        needsReview.push(change);
      }
    }

    // Apply safe changes to the product in local state
    if (safe.length > 0) {
      const mockResult = {
        workflowKey: `run:${product.id}`,
        trigger: "product_updated" as WorkflowTrigger,
        changes: safe,
        issues: []
      };
      const updatedProduct = applySafeChanges({ ...product }, mockResult);
      state = saveState({
        ...state,
        products: state.products.map((p) => (p.id === updatedProduct.id ? updatedProduct : p))
      });
      autoApplied.push(...safe);
    }

    // Queue the rest
    if (needsReview.length > 0) {
      const queued = needsReview.map((c) => toQueuedSuggestion(c, `run:${product.id}`));
      state = saveState({
        ...state,
        approvalQueue: upsertQueuedSuggestions(state.approvalQueue, queued)
      });
      toQueue.push(...needsReview);
    }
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
