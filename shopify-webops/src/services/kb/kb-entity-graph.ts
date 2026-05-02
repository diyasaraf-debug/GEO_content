/**
 * KB entity-graph join — pulls the FAQ pipeline's /api/entity-graph
 * (entity → research → answer) and projects it onto Shopify products by
 * matching productType ↔ entity (category-level mapping).
 *
 * Lives alongside the existing Gemini-generated KB drafts (kb-generator.ts);
 * UI surfaces both with a source label.
 */
import { loadState } from "../runtime/state.ts";
import type { Product } from "../../types.ts";

const FAQ_PIPELINE_URL = process.env.FAQ_PIPELINE_URL ?? "http://localhost:8000";

type GraphNode = {
  id: string;
  label: string;
  type: "entity" | "research" | "answer";
  group?: string;
  query?: string;
  status?: string;
};

type GraphEdge = {
  source: string;
  target: string;
  type: "contains" | "answered_by";
};

type EntityGraphResponse = {
  nodes: GraphNode[];
  edges: GraphEdge[];
};

export type EntityQuestion = {
  researchId: string;
  subEntity: string;
  question: string;
  intentStage: string;
  answerCount: number;
};

export type EntityProductMatch = {
  productId: string;
  productHandle: string;
  productTitle: string;
  productType: string | null;
  entity: string;
  questions: EntityQuestion[];
};

export type KbEntityGraphResponse = {
  brand: string;
  source: "entity_graph";
  fetchedAt: string;
  pipelineUrl: string;
  reachable: boolean;
  entitiesAvailable: number;
  productsCovered: number;
  matches: EntityProductMatch[];
  unmatchedProductTypes: string[];
  message?: string;
};

function selectProducts(brand?: string): Product[] {
  const all = loadState().products;
  return brand ? all.filter((p) => p.brand === brand) : all;
}

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

async function fetchEntityGraph(): Promise<EntityGraphResponse | null> {
  try {
    const res = await fetch(`${FAQ_PIPELINE_URL}/api/entity-graph`, {
      // FAQ pipeline can be slow on cold start.
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return (await res.json()) as EntityGraphResponse;
  } catch {
    return null;
  }
}

export async function buildKbEntityGraphView(brand?: string): Promise<KbEntityGraphResponse> {
  const fetchedAt = new Date().toISOString();
  const products = selectProducts(brand);

  const graph = await fetchEntityGraph();
  if (!graph) {
    return {
      brand: brand ?? "all",
      source: "entity_graph",
      fetchedAt,
      pipelineUrl: FAQ_PIPELINE_URL,
      reachable: false,
      entitiesAvailable: 0,
      productsCovered: 0,
      matches: [],
      unmatchedProductTypes: [],
      message: `FAQ pipeline at ${FAQ_PIPELINE_URL} not reachable. Ensure it's running on port 8000.`,
    };
  }

  // Index entities → research questions
  const entityNodes = graph.nodes.filter((n) => n.type === "entity");
  const researchNodes = graph.nodes.filter((n) => n.type === "research");
  const answerNodes = graph.nodes.filter((n) => n.type === "answer");

  // Map research node id → its parent entity label.
  const researchToEntity = new Map<string, string>();
  for (const e of graph.edges) {
    if (e.type !== "contains") continue;
    const entityId = e.source;
    const researchId = e.target;
    const entityNode = entityNodes.find((n) => n.id === entityId);
    if (entityNode) researchToEntity.set(researchId, entityNode.label);
  }

  // Map research node id → answer count
  const researchAnswerCount = new Map<string, number>();
  for (const e of graph.edges) {
    if (e.type !== "answered_by") continue;
    researchAnswerCount.set(e.source, (researchAnswerCount.get(e.source) ?? 0) + 1);
  }
  // Some answer nodes may not have edges; count via answer.research_id labels.
  void answerNodes;

  // Build entity → questions map
  const entityToQuestions = new Map<string, EntityQuestion[]>();
  for (const r of researchNodes) {
    const entity = researchToEntity.get(r.id);
    if (!entity) continue;
    const list = entityToQuestions.get(entity) ?? [];
    list.push({
      researchId: r.id.replace(/^research:/, ""),
      subEntity: r.label,
      question: r.query ?? r.label,
      intentStage: r.group ?? "",
      answerCount: researchAnswerCount.get(r.id) ?? 0,
    });
    entityToQuestions.set(entity, list);
  }

  // Build normalized lookup so productType "Sunscreen" matches entity "Sunscreen" / "sunscreens" / "Sun screen" etc.
  const entityByNorm = new Map<string, string>();
  for (const entity of entityToQuestions.keys()) {
    entityByNorm.set(normalize(entity), entity);
  }

  // Join with products
  const matches: EntityProductMatch[] = [];
  const unmatchedTypes = new Set<string>();
  let covered = 0;
  for (const product of products) {
    const productType = product.productType?.value ?? null;
    if (!productType) continue;
    const norm = normalize(productType);
    const entity = entityByNorm.get(norm);
    if (!entity) {
      unmatchedTypes.add(productType);
      continue;
    }
    const questions = entityToQuestions.get(entity) ?? [];
    if (questions.length === 0) continue;
    matches.push({
      productId: product.id,
      productHandle: product.handle,
      productTitle: product.title.value,
      productType,
      entity,
      questions,
    });
    covered += 1;
  }

  return {
    brand: brand ?? "all",
    source: "entity_graph",
    fetchedAt,
    pipelineUrl: FAQ_PIPELINE_URL,
    reachable: true,
    entitiesAvailable: entityToQuestions.size,
    productsCovered: covered,
    matches,
    unmatchedProductTypes: [...unmatchedTypes].sort(),
  };
}
