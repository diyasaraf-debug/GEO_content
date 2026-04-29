import type { ManagedValue, SourceType } from "../../types.ts";

export function createManagedValue<T>(
  value: T,
  sourceType: SourceType,
  sourceObjectId: string,
  options?: {
    confidence?: number;
    modelVersion?: string;
    promptVersion?: string;
    reviewed?: boolean;
  }
): ManagedValue<T> {
  return {
    value,
    reviewed: options?.reviewed ?? false,
    provenance: {
      sourceType,
      sourceObjectId,
      confidence: options?.confidence,
      modelVersion: options?.modelVersion,
      promptVersion: options?.promptVersion,
      generatedAt: new Date().toISOString()
    }
  };
}
