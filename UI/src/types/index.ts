// Matches SQLite slots table
export interface Entity {
  slot_id: string;
  entity: string;
  sub_entity: string;
  brand_owner: string;
  intent_stage: string;
  secondary_job: string;
  primary_query: string;
  modifier_cluster: string[] | string;
  risk_level: string;
  answer_format: string;
  evidence_required: string;
  status: string;
  created_at: string;
  updated_at: string;
}

// Matches SQLite answers table
export interface PipelineItem {
  id: number;
  slot_id: string;
  language: string;
  canonical_answer_id: number | null;
  translation_group: string;
  title: string;
  seo_slug: string;
  answer_markdown: string;
  citation_notes: string;
  source_ids_json: string;
  entity_tags_json: string;
  related_slugs_json: string;
  review_status: string;
  review_notes: string;
  generated_by_model: string;
  published_url: string | null;
  shopify_article_id: string | null;
  author_name: string;
  author_url: string;
  geo_region: string;
  created_at: string;
  updated_at: string;
  // Joined fields from slots
  primary_query?: string;
  entity?: string;
  sub_entity?: string;
  slot_brand?: string;
}

// Matches SQLite sources table
export interface Source {
  id: number;
  slot_id: string;
  source_type: string;
  title: string;
  url: string;
  authority_level: string;
  notes: string;
  created_at: string;
}

// Matches SQLite schema_documents table
export interface SchemaDocument {
  id: number;
  answer_id: number;
  schema_type: string;
  language: string;
  jsonld: Record<string, unknown>;
  generation_notes: string;
  created_at: string;
  updated_at: string;
}

export type TabId = 'reddit' | 'raw-data' | 'entity-map' | 'pipeline' | 'blog' | 'blog-refresh' | 'webops' | 'languages';

export interface Language {
  code: string;
  name: string;
  locale_hint: string;
  enabled_faq: number;
  enabled_blog: number;
  is_seed: number;
  created_at?: string;
  updated_at?: string;
}

// Daily approval state per content type — drives ApprovalProgressBar
export interface ApprovalBucket {
  cap: number;
  manual: number;
  auto: number;
  total: number;
  remaining: number;
}
export interface ApprovalStatus {
  date: string;
  cutoff_hhmm: string;
  query: ApprovalBucket;
  blog: ApprovalBucket;
  answer: ApprovalBucket;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error';
  message: string;
}
