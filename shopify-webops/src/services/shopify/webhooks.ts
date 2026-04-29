import { runWorkflowForProduct } from "../runtime/runtime.ts";
import { getStoreByDomain } from "./store-credentials.ts";

type WebhookTopic =
  | "products/create"
  | "products/update"
  | "product_listings/add"
  | "discounts/create";

export async function handleWebhook(
  topic: string,
  payload: Record<string, unknown>,
  shopDomain?: string
) {
  const webhookTopic = topic as WebhookTopic;
  const brand = shopDomain ? getStoreByDomain(shopDomain)?.brand : undefined;

  if (webhookTopic === "products/create" || webhookTopic === "products/update") {
    const adminGraphqlApiId = payload.admin_graphql_api_id;
    if (typeof adminGraphqlApiId === "string") {
      const trigger = webhookTopic === "products/create" ? "product_created" : "product_updated";
      const result = await runWorkflowForProduct(trigger, adminGraphqlApiId);
      return { ...result, brand };
    }
  }

  if (webhookTopic === "discounts/create") {
    return {
      topic,
      brand,
      handled: true,
      note: "Discount webhook received. Hook into KB sync and alerts next."
    };
  }

  return {
    topic,
    brand,
    handled: false
  };
}
