import type { BenchmarkRecord, BenchmarkSummary } from "../../types.ts";

export function summarizeBenchmarks(records: BenchmarkRecord[]): BenchmarkSummary {
  const scenarios = records.reduce<Record<string, number>>((acc, record) => {
    acc[record.scenario] = (acc[record.scenario] ?? 0) + 1;
    return acc;
  }, {});

  return {
    totalRecords: records.length,
    scenarios,
    notes: records.map((record) => record.notes)
  };
}
