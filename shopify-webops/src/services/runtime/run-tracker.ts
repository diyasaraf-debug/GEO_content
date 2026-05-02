import type { RunCategory, RunScope, RunSession } from "../../types.ts";
import { executeRun, type ExecuteRunProgress } from "./run.ts";

type AsyncRunState = "running" | "complete" | "failed";

export type AsyncRunStatus = {
  id: string;
  state: AsyncRunState;
  createdAt: string;
  updatedAt: string;
  scope: RunScope;
  categories: RunCategory[];
  dryRun: boolean;
  progress: ExecuteRunProgress;
  result?: RunSession;
  error?: string;
};

const runs = new Map<string, AsyncRunStatus>();
const MAX_COMPLETED_RUNS = 50;

function randomId(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function trimCompletedRuns() {
  const completed = [...runs.values()]
    .filter((run) => run.state !== "running")
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  while (completed.length > MAX_COMPLETED_RUNS) {
    const oldest = completed.shift();
    if (oldest) runs.delete(oldest.id);
  }
}

export function getAsyncRunStatus(id: string): AsyncRunStatus | null {
  return runs.get(id) ?? null;
}

export function startAsyncRun(input: {
  scope: RunScope;
  categories: RunCategory[];
  dryRun: boolean;
  minConfidenceForAutoApply?: number;
  actor?: string;
}): AsyncRunStatus {
  const id = randomId("run_async");
  const now = new Date().toISOString();
  const initial: AsyncRunStatus = {
    id,
    state: "running",
    createdAt: now,
    updatedAt: now,
    scope: input.scope,
    categories: input.categories,
    dryRun: input.dryRun,
    progress: {
      totalProducts: 0,
      completedProducts: 0,
      changesGenerated: 0,
      autoApplied: 0,
      queued: 0,
      errors: 0
    }
  };
  runs.set(id, initial);

  void executeRun({
    ...input,
    onProgress(progress) {
      const current = runs.get(id);
      if (!current) return;
      runs.set(id, {
        ...current,
        updatedAt: new Date().toISOString(),
        progress
      });
    }
  })
    .then((result) => {
      const current = runs.get(id);
      if (!current) return;
      runs.set(id, {
        ...current,
        state: "complete",
        updatedAt: new Date().toISOString(),
        progress: {
          totalProducts: result.summary.productsEvaluated,
          completedProducts: result.summary.productsEvaluated,
          changesGenerated: result.summary.changesGenerated,
          autoApplied: result.summary.autoApplied,
          queued: result.summary.queued,
          errors: result.summary.errors
        },
        result
      });
      trimCompletedRuns();
    })
    .catch((error) => {
      const current = runs.get(id);
      if (!current) return;
      runs.set(id, {
        ...current,
        state: "failed",
        updatedAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error)
      });
      trimCompletedRuns();
    });

  return initial;
}
