/**
 * Bimonthly drift cron — re-evaluates products that webhook handlers have
 * marked stale (`stale_products` table). Runs every 60 days by default;
 * also exposes a manual trigger for ad-hoc runs.
 */
import { runWorkflowForProduct } from "../runtime/runtime.ts";
import { loadState } from "../runtime/state.ts";
import { listStale, clearStale, countStale } from "./stale-flags.ts";

export type DriftRunSummary = {
  startedAt: string;
  completedAt: string;
  staleAtStart: number;
  productsProcessed: number;
  workflowsApplied: number;
  workflowsQueued: number;
  errors: Array<{ productId: string; message: string }>;
};

let _lastRun: DriftRunSummary | null = null;
let _nextRunAt: string | null = null;
let _timer: ReturnType<typeof setTimeout> | null = null;

const DEFAULT_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (monthly)
// Node's setTimeout argument is a 32-bit signed int (max ~24.8 days).
// We schedule in chunks under that limit and re-arm at each tick until we
// reach the real target time.
const MAX_TIMER_MS = 2_000_000_000;

export async function runDriftPass(opts?: { brand?: string; maxProducts?: number }): Promise<DriftRunSummary> {
  const startedAt = new Date().toISOString();
  const stale = listStale({ brand: opts?.brand, limit: opts?.maxProducts ?? 1000 });
  const staleAtStart = stale.length;

  const productsInState = new Set(loadState().products.map((p) => p.id));
  const errors: DriftRunSummary["errors"] = [];
  let applied = 0;
  let queued = 0;
  let processed = 0;

  for (const flag of stale) {
    if (!productsInState.has(flag.productId)) {
      // Product no longer exists in local state — drop the flag.
      clearStale(flag.productId);
      continue;
    }
    try {
      const r = await runWorkflowForProduct("product_updated", flag.productId);
      const auto = r.result.changes.filter((c) => c.reviewRequirement === "auto_apply").length;
      const queue = r.result.changes.length - auto;
      applied += auto;
      queued += queue;
      processed += 1;
      clearStale(flag.productId);
    } catch (e) {
      errors.push({
        productId: flag.productId,
        message: e instanceof Error ? e.message : "unknown",
      });
    }
  }

  const summary: DriftRunSummary = {
    startedAt,
    completedAt: new Date().toISOString(),
    staleAtStart,
    productsProcessed: processed,
    workflowsApplied: applied,
    workflowsQueued: queued,
    errors,
  };
  _lastRun = summary;
  return summary;
}

export function getDriftStatus() {
  return {
    lastRun: _lastRun,
    nextRunAt: _nextRunAt,
    staleCount: countStale(),
    intervalDays: 30,
  };
}

function armTimer(targetMs: number) {
  if (_timer !== null) clearTimeout(_timer);
  const remaining = Math.max(0, targetMs - Date.now());
  const delay = Math.min(remaining, MAX_TIMER_MS);
  _timer = setTimeout(async () => {
    if (Date.now() >= targetMs) {
      console.log("[drift-cron] Running scheduled drift pass…");
      try {
        const r = await runDriftPass();
        console.log(`[drift-cron] Done. ${r.productsProcessed}/${r.staleAtStart} processed · ${r.workflowsApplied} applied · ${r.workflowsQueued} queued · ${r.errors.length} errors`);
      } catch (e) {
        console.error("[drift-cron] Run failed:", e);
      }
      const next = Date.now() + DEFAULT_INTERVAL_MS;
      _nextRunAt = new Date(next).toISOString();
      armTimer(next);
    } else {
      // Not yet at target — re-arm for the remainder.
      armTimer(targetMs);
    }
  }, delay);
}

export function startDriftCron() {
  const target = Date.now() + DEFAULT_INTERVAL_MS;
  _nextRunAt = new Date(target).toISOString();
  armTimer(target);
  console.log(`[drift-cron] Next run at ${_nextRunAt} (every ${DEFAULT_INTERVAL_MS / 86400000} days)`);
}
