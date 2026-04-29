import { metafieldRegistry } from "../../config/metafields.ts";
import { createAuditEntry } from "../audit/audit.ts";
import { createRollbackSnapshot } from "../audit/history.ts";
import { createManagedValue } from "../shared/provenance.ts";
import {
  deleteShopifyMetafield,
  updateShopifyFileAlt,
  updateShopifyProduct,
  setShopifyMetafield
} from "../shopify/shopify.ts";
import { buildRuntimeSnapshot } from "../runtime/runtime.ts";
import { loadState, saveState } from "../runtime/state.ts";
import type { AuditLogEntry, Product, QueuedSuggestion, SuggestedChange } from "../../types.ts";

type ApprovalExecutionResult = {
  applied: boolean;
  shopifyApplied: boolean;
  message: string;
};

type ShopifyRollbackResult = {
  shopifyApplied: boolean;
  message: string;
};

function getPreviousValue(state: ReturnType<typeof loadState>, suggestion: SuggestedChange) {
  if (suggestion.entityType === "product") {
    const product = state.products.find((item) => item.id === suggestion.entityId);
    if (!product) return undefined;
    if (suggestion.field === "title") return product.title.value;
    if (suggestion.field === "descriptionHtml") return product.descriptionHtml?.value ?? null;
    if (suggestion.field === "sptCategory") return product.sptCategory?.value ?? null;
    if (suggestion.field === "seoTitle") return product.seoTitle?.value ?? null;
    if (suggestion.field === "seoDescription") return product.seoDescription?.value ?? null;
    if (suggestion.field.includes(".")) return product.metafields[suggestion.field]?.value ?? null;
  }

  if (suggestion.entityType === "image") {
    const product = state.products.find((item) =>
      item.images.some((image) => image.id === suggestion.entityId)
    );
    const image = product?.images.find((item) => item.id === suggestion.entityId);
    if (!image) return undefined;
    if (suggestion.field === "altText") return image.altText?.value ?? null;
    if (suggestion.field === "description") return image.description?.value ?? null;
  }

  return undefined;
}

function serializeMetafieldValue(value: unknown): string {
  if (Array.isArray(value) || typeof value === "object") {
    return JSON.stringify(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

function getMetafieldType(key: string) {
  const [namespace, metafieldKey] = key.split(".");
  return metafieldRegistry.find(
    (definition) => definition.namespace === namespace && definition.key === metafieldKey
  )?.type;
}

function applyLocalProductChange(product: Product, suggestion: SuggestedChange): Product {
  if (suggestion.field === "title") {
    return {
      ...product,
      title: createManagedValue(String(suggestion.proposedValue), "manual_verified", product.id, {
        reviewed: true
      })
    };
  }

  if (suggestion.field === "descriptionHtml") {
    return {
      ...product,
      descriptionHtml: createManagedValue(
        String(suggestion.proposedValue),
        "manual_verified",
        product.id,
        { reviewed: true }
      )
    };
  }

  if (suggestion.field === "sptCategory") {
    return {
      ...product,
      sptCategory: createManagedValue(String(suggestion.proposedValue), "manual_verified", product.id, {
        reviewed: true
      })
    };
  }

  if (suggestion.field === "seoTitle") {
    return {
      ...product,
      seoTitle: createManagedValue(String(suggestion.proposedValue), "manual_verified", product.id, {
        reviewed: true
      })
    };
  }

  if (suggestion.field === "seoDescription") {
    return {
      ...product,
      seoDescription: createManagedValue(String(suggestion.proposedValue), "manual_verified", product.id, {
        reviewed: true
      })
    };
  }

  if (suggestion.field.includes(".")) {
    return {
      ...product,
      metafields: {
        ...product.metafields,
        [suggestion.field]: createManagedValue(
          suggestion.proposedValue as never,
          "manual_verified",
          product.id,
          { reviewed: true }
        )
      }
    };
  }

  return product;
}

async function pushSuggestionToShopify(
  brand: string,
  suggestion: SuggestedChange
): Promise<ApprovalExecutionResult> {
  if (suggestion.entityType === "product" && suggestion.field === "title") {
    await updateShopifyProduct(brand, {
      id: suggestion.entityId,
      title: String(suggestion.proposedValue)
    });
    return { applied: true, shopifyApplied: true, message: "Applied title change to Shopify." };
  }

  if (suggestion.entityType === "product" && suggestion.field === "descriptionHtml") {
    await updateShopifyProduct(brand, {
      id: suggestion.entityId,
      descriptionHtml: String(suggestion.proposedValue)
    });
    return {
      applied: true,
      shopifyApplied: true,
      message: "Applied description change to Shopify."
    };
  }

  if (suggestion.entityType === "image" && suggestion.field === "altText") {
    await updateShopifyFileAlt(brand, {
      id: suggestion.entityId,
      alt: String(suggestion.proposedValue)
    });
    return { applied: true, shopifyApplied: true, message: "Applied image alt text to Shopify." };
  }

  if (suggestion.entityType === "product" && suggestion.field.includes(".")) {
    const [namespace, key] = suggestion.field.split(".");
    const type = getMetafieldType(suggestion.field);

    if (!type) {
      return {
        applied: true,
        shopifyApplied: false,
        message: "Applied locally. Shopify metafield push skipped because type is unknown."
      };
    }

    await setShopifyMetafield(brand, {
      ownerId: suggestion.entityId,
      namespace,
      key,
      type,
      value: serializeMetafieldValue(suggestion.proposedValue)
    });

    return { applied: true, shopifyApplied: true, message: "Applied metafield change to Shopify." };
  }

  if (suggestion.entityType === "product" && suggestion.field === "seoTitle") {
    await updateShopifyProduct(brand, {
      id: suggestion.entityId,
      seoTitle: String(suggestion.proposedValue)
    });
    return { applied: true, shopifyApplied: true, message: "Applied SEO title to Shopify." };
  }

  if (suggestion.entityType === "product" && suggestion.field === "seoDescription") {
    await updateShopifyProduct(brand, {
      id: suggestion.entityId,
      seoDescription: String(suggestion.proposedValue)
    });
    return { applied: true, shopifyApplied: true, message: "Applied SEO meta description to Shopify." };
  }

  if (suggestion.entityType === "product" && suggestion.field === "sptCategory") {
    return {
      applied: true,
      shopifyApplied: false,
      message:
        "Applied locally. Shopify category push skipped because the suggestion does not yet include a category ID."
    };
  }

  return {
    applied: true,
    shopifyApplied: false,
    message: "Applied locally. No Shopify mutation mapped for this suggestion yet."
  };
}

export async function applyApprovedSuggestion(
  suggestion: SuggestedChange,
  options: { brand: string; actor?: string; queueId?: string }
) {
  const state = loadState();
  let changed = false;

  const nextProducts = state.products.map((product) => {
    if (product.id !== suggestion.entityId && !product.images.some((image) => image.id === suggestion.entityId)) {
      return product;
    }

    if (suggestion.entityType === "product" && product.id === suggestion.entityId) {
      changed = true;
      return applyLocalProductChange(product, suggestion);
    }

    if (suggestion.entityType === "image") {
      const imageExists = product.images.some((image) => image.id === suggestion.entityId);
      if (!imageExists) return product;
      changed = true;
      return {
        ...product,
        images: product.images.map((image) => {
          if (image.id !== suggestion.entityId) return image;
          if (suggestion.field === "altText") {
            return {
              ...image,
              altText: createManagedValue(
                String(suggestion.proposedValue),
                "manual_verified",
                image.id,
                { reviewed: true }
              )
            };
          }
          if (suggestion.field === "description") {
            return {
              ...image,
              description: createManagedValue(
                String(suggestion.proposedValue),
                "manual_verified",
                image.id,
                { reviewed: true }
              )
            };
          }
          return image;
        })
      };
    }

    return product;
  });

  if (!changed) {
    const auditEntry = createAuditEntry({
      action: "approval_applied",
      entityType: suggestion.entityType,
      entityId: suggestion.entityId,
      field: suggestion.field,
      status: "failed",
      message: "Suggested entity not found in local state.",
      actor: options?.actor,
      suggestion,
      shopifyApplied: false
    });

    const failedState = saveState({
      ...state,
      auditLog: [auditEntry, ...state.auditLog]
    });

    return {
      result: { applied: false, shopifyApplied: false, message: auditEntry.message },
      auditEntry,
      snapshot: await buildRuntimeSnapshot(failedState)
    };
  }

  let execution: ApprovalExecutionResult;
  try {
    execution = await pushSuggestionToShopify(options.brand, suggestion);
  } catch (error) {
    execution = {
      applied: true,
      shopifyApplied: false,
      message: `Applied locally. Shopify push failed: ${error instanceof Error ? error.message : String(error)}`
    };
  }

  const auditEntry: AuditLogEntry = createAuditEntry({
    action: "approval_applied",
    entityType: suggestion.entityType,
    entityId: suggestion.entityId,
    field: suggestion.field,
    status: execution.shopifyApplied || execution.applied ? "success" : "failed",
    message: execution.message,
    actor: options?.actor,
    suggestion,
    shopifyApplied: execution.shopifyApplied
  });

  const rollbackSnapshot = createRollbackSnapshot({
    actor: options?.actor,
    entityType: suggestion.entityType,
    entityId: suggestion.entityId,
    field: suggestion.field,
    previousValue: getPreviousValue(state, suggestion),
    queueId: options?.queueId,
    auditEntryId: auditEntry.id
  });

  const nextState = saveState({
    ...state,
    products: nextProducts,
    auditLog: [auditEntry, ...state.auditLog],
    rollbackSnapshots: [rollbackSnapshot, ...state.rollbackSnapshots].slice(0, 500),
    approvalQueue: state.approvalQueue.map((item) =>
      item.id === options?.queueId
        ? { ...item, status: "applied", updatedAt: auditEntry.timestamp }
        : item
    )
  });

  return {
    result: execution,
    auditEntry,
    snapshot: await buildRuntimeSnapshot(nextState)
  };
}

export async function rollbackAppliedChange(
  rollbackId: string,
  options: { brand: string; actor?: string }
) {
  const state = loadState();
  const rollbackSnapshot = state.rollbackSnapshots.find((item) => item.id === rollbackId);
  if (!rollbackSnapshot) {
    throw new Error(`Rollback snapshot ${rollbackId} not found.`);
  }

  let changed = false;
  const nextProducts = state.products.map((product) => {
    if (rollbackSnapshot.entityType === "product" && product.id === rollbackSnapshot.entityId) {
      changed = true;
      if (rollbackSnapshot.field === "title") {
        return {
          ...product,
          title: createManagedValue(
            String(rollbackSnapshot.previousValue ?? ""),
            "manual_verified",
            product.id,
            { reviewed: true }
          )
        };
      }
      if (rollbackSnapshot.field === "descriptionHtml") {
        return {
          ...product,
          descriptionHtml:
            rollbackSnapshot.previousValue == null
              ? undefined
              : createManagedValue(
                  String(rollbackSnapshot.previousValue),
                  "manual_verified",
                  product.id,
                  { reviewed: true }
                )
        };
      }
      if (rollbackSnapshot.field === "sptCategory") {
        return {
          ...product,
          sptCategory:
            rollbackSnapshot.previousValue == null
              ? undefined
              : createManagedValue(
                  String(rollbackSnapshot.previousValue),
                  "manual_verified",
                  product.id,
                  { reviewed: true }
                )
        };
      }
      if (rollbackSnapshot.field === "seoTitle") {
        return {
          ...product,
          seoTitle:
            rollbackSnapshot.previousValue == null
              ? undefined
              : createManagedValue(
                  String(rollbackSnapshot.previousValue),
                  "manual_verified",
                  product.id,
                  { reviewed: true }
                )
        };
      }
      if (rollbackSnapshot.field === "seoDescription") {
        return {
          ...product,
          seoDescription:
            rollbackSnapshot.previousValue == null
              ? undefined
              : createManagedValue(
                  String(rollbackSnapshot.previousValue),
                  "manual_verified",
                  product.id,
                  { reviewed: true }
                )
        };
      }
      if (rollbackSnapshot.field?.includes(".")) {
        const nextMetafields = { ...product.metafields };
        if (rollbackSnapshot.previousValue == null) {
          delete nextMetafields[rollbackSnapshot.field];
        } else {
          nextMetafields[rollbackSnapshot.field] = createManagedValue(
            rollbackSnapshot.previousValue as never,
            "manual_verified",
            product.id,
            { reviewed: true }
          );
        }
        return { ...product, metafields: nextMetafields };
      }
    }

    if (rollbackSnapshot.entityType === "image") {
      const imageExists = product.images.some((image) => image.id === rollbackSnapshot.entityId);
      if (!imageExists) return product;
      changed = true;
      return {
        ...product,
        images: product.images.map((image) => {
          if (image.id !== rollbackSnapshot.entityId) return image;
          if (rollbackSnapshot.field === "altText") {
            return {
              ...image,
              altText:
                rollbackSnapshot.previousValue == null
                  ? undefined
                  : createManagedValue(
                      String(rollbackSnapshot.previousValue),
                      "manual_verified",
                      image.id,
                      { reviewed: true }
                    )
            };
          }
          if (rollbackSnapshot.field === "description") {
            return {
              ...image,
              description:
                rollbackSnapshot.previousValue == null
                  ? undefined
                  : createManagedValue(
                      String(rollbackSnapshot.previousValue),
                      "manual_verified",
                      image.id,
                      { reviewed: true }
                    )
            };
          }
          return image;
        })
      };
    }

    return product;
  });

  const auditEntry = createAuditEntry({
    action: "manual_update",
    entityType: rollbackSnapshot.entityType,
    entityId: rollbackSnapshot.entityId,
    field: rollbackSnapshot.field,
    status: changed ? "success" : "failed",
    message: changed ? "Applied rollback snapshot locally." : "Rollback target not found.",
    actor: options?.actor,
    shopifyApplied: false
  });

  let shopifyRollback: ShopifyRollbackResult = {
    shopifyApplied: false,
    message: "Shopify rollback skipped."
  };

  if (changed) {
    try {
      if (rollbackSnapshot.entityType === "product" && rollbackSnapshot.field === "title") {
        await updateShopifyProduct(options.brand, {
          id: rollbackSnapshot.entityId,
          title: String(rollbackSnapshot.previousValue ?? "")
        });
        shopifyRollback = {
          shopifyApplied: true,
          message: "Rolled back title in Shopify."
        };
      } else if (
        rollbackSnapshot.entityType === "product" &&
        rollbackSnapshot.field === "descriptionHtml"
      ) {
        await updateShopifyProduct(options.brand, {
          id: rollbackSnapshot.entityId,
          descriptionHtml: String(rollbackSnapshot.previousValue ?? "")
        });
        shopifyRollback = {
          shopifyApplied: true,
          message: "Rolled back description in Shopify."
        };
      } else if (
        rollbackSnapshot.entityType === "product" &&
        rollbackSnapshot.field?.includes(".")
      ) {
        const [namespace, key] = rollbackSnapshot.field.split(".");
        const type = getMetafieldType(rollbackSnapshot.field);

        if (rollbackSnapshot.previousValue == null) {
          await deleteShopifyMetafield(options.brand, {
            ownerId: rollbackSnapshot.entityId,
            namespace,
            key
          });
          shopifyRollback = {
            shopifyApplied: true,
            message: "Deleted metafield in Shopify during rollback."
          };
        } else if (type) {
          await setShopifyMetafield(options.brand, {
            ownerId: rollbackSnapshot.entityId,
            namespace,
            key,
            type,
            value: serializeMetafieldValue(rollbackSnapshot.previousValue)
          });
          shopifyRollback = {
            shopifyApplied: true,
            message: "Restored metafield value in Shopify during rollback."
          };
        } else {
          shopifyRollback = {
            shopifyApplied: false,
            message: "Skipped Shopify metafield rollback because metafield type is unknown."
          };
        }
      } else if (
        rollbackSnapshot.entityType === "image" &&
        rollbackSnapshot.field === "altText"
      ) {
        if (rollbackSnapshot.previousValue == null) {
          shopifyRollback = {
            shopifyApplied: false,
            message:
              "Skipped Shopify alt rollback because clearing alt text is unreliable via fileUpdate."
          };
        } else {
          await updateShopifyFileAlt(options.brand, {
            id: rollbackSnapshot.entityId,
            alt: String(rollbackSnapshot.previousValue)
          });
          shopifyRollback = {
            shopifyApplied: true,
            message: "Rolled back image alt text in Shopify."
          };
        }
      }
    } catch (error) {
      shopifyRollback = {
        shopifyApplied: false,
        message: `Local rollback applied. Shopify rollback failed: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  const rollbackAuditEntry = createAuditEntry({
    action: "manual_update",
    entityType: rollbackSnapshot.entityType,
    entityId: rollbackSnapshot.entityId,
    field: rollbackSnapshot.field,
    status:
      changed && shopifyRollback.shopifyApplied ? "success" : changed ? "skipped" : "failed",
    message: changed
      ? shopifyRollback.message || "Applied rollback snapshot locally."
      : "Rollback target not found.",
    actor: options?.actor,
    shopifyApplied: shopifyRollback.shopifyApplied
  });

  const nextState = saveState({
    ...state,
    products: nextProducts,
    auditLog: [rollbackAuditEntry, auditEntry, ...state.auditLog]
  });

  return {
    auditEntry: rollbackAuditEntry,
    rollbackSnapshot,
    snapshot: await buildRuntimeSnapshot(nextState)
  };
}

export async function rejectSuggestedChange(
  suggestion: SuggestedChange,
  options?: { actor?: string; reason?: string; queueId?: string }
) {
  const state = loadState();
  const auditEntry = createAuditEntry({
    action: "approval_rejected",
    entityType: suggestion.entityType,
    entityId: suggestion.entityId,
    field: suggestion.field,
    status: "skipped",
    message: options?.reason ?? "Suggestion rejected.",
    actor: options?.actor,
    suggestion,
    shopifyApplied: false
  });

  const nextState = saveState({
    ...state,
    auditLog: [auditEntry, ...state.auditLog],
    approvalQueue: state.approvalQueue.map((item) =>
      item.id === options?.queueId
        ? { ...item, status: "rejected", updatedAt: auditEntry.timestamp }
        : item
    )
  });

  return {
    auditEntry,
    snapshot: await buildRuntimeSnapshot(nextState)
  };
}

export async function applyQueuedSuggestionById(
  queueId: string,
  options: { brand: string; actor?: string }
) {
  const state = loadState();
  const queued = state.approvalQueue.find((item) => item.id === queueId);
  if (!queued) {
    throw new Error(`Queued suggestion ${queueId} not found.`);
  }
  if (queued.status !== "pending") {
    throw new Error(`Queued suggestion ${queueId} is already ${queued.status}.`);
  }

  return applyApprovedSuggestion(queued.suggestion, {
    brand: options.brand,
    actor: options.actor,
    queueId
  });
}

export async function editQueuedSuggestionById(
  queueId: string,
  updates: {
    proposedValue?: unknown;
    rationale?: string;
    confidence?: number;
  },
  options?: { actor?: string }
) {
  const state = loadState();
  const queued = state.approvalQueue.find((item) => item.id === queueId);
  if (!queued) {
    throw new Error(`Queued suggestion ${queueId} not found.`);
  }
  if (queued.status !== "pending") {
    throw new Error(`Queued suggestion ${queueId} is already ${queued.status}.`);
  }

  const updatedSuggestion: SuggestedChange = {
    ...queued.suggestion,
    proposedValue:
      updates.proposedValue === undefined ? queued.suggestion.proposedValue : updates.proposedValue,
    rationale: updates.rationale ?? queued.suggestion.rationale,
    confidence: updates.confidence ?? queued.suggestion.confidence,
    provenance: {
      ...queued.suggestion.provenance,
      reviewer: options?.actor ?? queued.suggestion.provenance.reviewer,
      approvedAt: undefined
    }
  };

  const auditEntry = createAuditEntry({
    action: "manual_update",
    entityType: queued.suggestion.entityType,
    entityId: queued.suggestion.entityId,
    field: queued.suggestion.field,
    status: "success",
    message: "Queued suggestion edited before approval.",
    actor: options?.actor,
    suggestion: updatedSuggestion,
    shopifyApplied: false
  });

  const nextState = saveState({
    ...state,
    auditLog: [auditEntry, ...state.auditLog],
    approvalQueue: state.approvalQueue.map((item) =>
      item.id === queueId
        ? {
            ...item,
            updatedAt: auditEntry.timestamp,
            suggestion: updatedSuggestion
          }
        : item
    )
  });

  return {
    queueItem: nextState.approvalQueue.find((item) => item.id === queueId),
    auditEntry,
    snapshot: await buildRuntimeSnapshot(nextState)
  };
}

export async function rejectQueuedSuggestionById(
  queueId: string,
  options?: { actor?: string; reason?: string }
) {
  const state = loadState();
  const queued = state.approvalQueue.find((item) => item.id === queueId);
  if (!queued) {
    throw new Error(`Queued suggestion ${queueId} not found.`);
  }
  if (queued.status !== "pending") {
    throw new Error(`Queued suggestion ${queueId} is already ${queued.status}.`);
  }

  return rejectSuggestedChange(queued.suggestion, {
    actor: options?.actor,
    reason: options?.reason,
    queueId
  });
}

export async function bulkApplyQueuedSuggestions(
  queueIds: string[],
  options: { brand: string; actor?: string }
) {
  const results = [];
  const state = loadState();
  const queueMap = new Map(state.approvalQueue.map((item) => [item.id, item]));

  for (const queueId of queueIds) {
    const queued = queueMap.get(queueId);
    if (!queued) {
      throw new Error(`Queued suggestion ${queueId} not found.`);
    }
    if (queued.status !== "pending") {
      throw new Error(`Queued suggestion ${queueId} is already ${queued.status}.`);
    }

    results.push(
      await applyApprovedSuggestion(queued.suggestion, {
        brand: options.brand,
        actor: options.actor,
        queueId
      })
    );
  }
  return results;
}

export async function bulkApplySafe(options: {
  brand: string;
  minConfidence?: number;
  actor?: string;
}) {
  const minConfidence = options.minConfidence ?? 85;
  const state = loadState();

  const safeItems = state.approvalQueue.filter(
    (item) =>
      item.status === "pending" &&
      item.suggestion.riskClass !== "compliance" &&
      item.suggestion.reviewRequirement !== "manual_only" &&
      item.suggestion.confidence >= minConfidence
  );

  const results = [];
  for (const item of safeItems) {
    results.push(
      await applyApprovedSuggestion(item.suggestion, {
        brand: options.brand,
        actor: options.actor ?? "bulk-safe",
        queueId: item.id
      })
    );
  }

  const remaining = loadState().approvalQueue.filter(
    (i) => i.status === "pending"
  ).length;

  return {
    applied: results.length,
    skipped: state.approvalQueue.filter((i) => i.status === "pending").length - safeItems.length,
    remaining
  };
}

export async function bulkRejectQueuedSuggestions(
  queueIds: string[],
  options?: { actor?: string; reason?: string }
) {
  const results = [];
  const state = loadState();
  const queueMap = new Map(state.approvalQueue.map((item) => [item.id, item]));

  for (const queueId of queueIds) {
    const queued = queueMap.get(queueId);
    if (!queued) {
      throw new Error(`Queued suggestion ${queueId} not found.`);
    }
    if (queued.status !== "pending") {
      throw new Error(`Queued suggestion ${queueId} is already ${queued.status}.`);
    }

    results.push(
      await rejectSuggestedChange(queued.suggestion, {
        actor: options?.actor,
        reason: options?.reason,
        queueId
      })
    );
  }
  return results;
}
