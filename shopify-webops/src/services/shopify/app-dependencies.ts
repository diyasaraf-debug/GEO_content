import type { AppDependency, BrandStore } from "../../types.ts";

export function inspectAppDependencies(store: BrandStore): AppDependency[] {
  const dependencies: AppDependency[] = [];

  if (store.apps.knowledgeBase) {
    dependencies.push({
      appName: store.apps.knowledgeBase,
      domain: "knowledge_base",
      suspectedFields: ["chatbot.description", "custom.routine_labels"],
      status: "needs_review"
    });
  }

  if (store.apps.chatbot) {
    dependencies.push({
      appName: store.apps.chatbot,
      domain: "chatbot",
      suspectedFields: ["chatbot.description", "custom.what_it_does"],
      status: "needs_review"
    });
  }

  if (store.apps.reviews) {
    dependencies.push({
      appName: store.apps.reviews,
      domain: "reviews",
      suspectedFields: ["aggregateRating", "reviewCount"],
      status: "active"
    });
  }

  dependencies.push({
    appName: "Combined Listings",
    domain: "bundles",
    suspectedFields: ["recommended_products", "complementary_products"],
    status: "needs_review"
  });

  return dependencies;
}
