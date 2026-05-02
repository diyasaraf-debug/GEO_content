/**
 * API client for the FAQ content pipeline.
 * Talks to FastAPI server reading from SQLite.
 */

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const error = await res.text();
    throw new Error(`API ${res.status}: ${error}`);
  }
  return res.json();
}

// ── Research Rows ──

export async function fetchResearch(opts?: { status?: string; entity?: string; date_from?: string; date_to?: string; limit?: number; offset?: number }) {
  const params = new URLSearchParams();
  if (opts?.status) params.set('status', opts.status);
  if (opts?.entity) params.set('entity', opts.entity);
  if (opts?.date_from) params.set('date_from', opts.date_from);
  if (opts?.date_to) params.set('date_to', opts.date_to);
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.offset) params.set('offset', String(opts.offset));
  const qs = params.toString();
  return request<{ total: number; rows: any[] }>(`/research${qs ? '?' + qs : ''}`);
}

export async function fetchResearchEntities() {
  return request<string[]>(`/research/entities`);
}

export async function fetchBrandMatrix() {
  return request<{ entity: string; intent_stage: string; sub_entity: string; brand: string; count: number }[]>(`/research/brand-matrix`);
}

export async function fetchResearchRow(id: number) {
  return request<any>(`/research/${id}`);
}

export async function updateResearch(id: number, changes: Record<string, any>) {
  return request<any>(`/research/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
}

export async function approveResearch(id: number) {
  return request<any>(`/research/${id}/approve`, { method: 'POST' });
}

export async function rejectResearch(id: number) {
  return request<any>(`/research/${id}/reject`, { method: 'POST' });
}

// ── Queries ──

export async function fetchAllQueries(limit = 100, offset = 0) {
  return request<{ total: number; rows: any[] }>(`/queries?limit=${limit}&offset=${offset}`);
}

export async function fetchResearchWithQueries(opts?: { entity?: string; date_from?: string; date_to?: string; limit?: number; offset?: number }) {
  const params = new URLSearchParams();
  if (opts?.entity) params.set('entity', opts.entity);
  if (opts?.date_from) params.set('date_from', opts.date_from);
  if (opts?.date_to) params.set('date_to', opts.date_to);
  params.set('limit', String(opts?.limit || 50));
  params.set('offset', String(opts?.offset || 0));
  return request<{ total: number; rows: any[] }>(`/research-with-queries?${params}`);
}

export async function fetchQueries(researchId: number) {
  return request<any[]>(`/queries/${researchId}`);
}

export async function updateQuery(queryId: number, changes: Record<string, any>) {
  return request<any>(`/queries/${queryId}`, { method: 'PATCH', body: JSON.stringify(changes) });
}

export async function approveQuery(queryId: number) {
  return request<any>(`/queries/${queryId}/approve`, { method: 'POST' });
}

export async function rejectQuery(queryId: number) {
  return request<any>(`/queries/${queryId}/reject`, { method: 'POST' });
}

// ── Answers ──

export async function fetchAnswers(filters?: { research_id?: number; language?: string; status?: string }) {
  const params = new URLSearchParams();
  if (filters?.research_id) params.set('research_id', String(filters.research_id));
  if (filters?.language) params.set('language', filters.language);
  if (filters?.status) params.set('status', filters.status);
  const qs = params.toString();
  return request<any[]>(`/answers${qs ? '?' + qs : ''}`);
}

export async function fetchAnswer(id: number) {
  return request<any>(`/answers/${id}`);
}

export async function fetchAnswerPair(researchId: number) {
  return request<{ en: any | null; hinglish: any | null }>(`/answers/pair/${researchId}`);
}

export async function updateAnswer(id: number, changes: Record<string, any>) {
  return request<any>(`/answers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
}

export async function approveAnswer(id: number) {
  return request<any>(`/answers/${id}/approve`, { method: 'POST' });
}

export async function rejectAnswer(id: number) {
  return request<any>(`/answers/${id}/reject`, { method: 'POST' });
}

export async function publishAnswer(id: number) {
  return request<{ url: string; handle: string; shopify_article_id: string; brand: string }>(
    `/answers/${id}/publish`,
    { method: 'POST' },
  );
}

export async function publishAnswersBulk(opts: { ids?: number[]; limit?: number }) {
  return request<{ count: number; succeeded: number; results: any[] }>(
    `/answers/publish-bulk`,
    { method: 'POST', body: JSON.stringify(opts) },
  );
}

export async function fetchApprovalStatus() {
  const { ApprovalStatus } = {} as any; // type-only import avoided; value is the shape from types
  return request<import('../types').ApprovalStatus>(`/approval-status`);
}

export async function publishBlog(id: number) {
  return request<{ urls: Record<string, string>; article_ids: Record<string, string>; brand: string; title: string }>(
    `/blog-posts/${id}/publish`,
    { method: 'POST' },
  );
}

export async function publishBlogsBulk(opts: { ids?: number[]; limit?: number }) {
  return request<{ count: number; succeeded: number; results: any[] }>(
    `/blog-posts/publish-bulk`,
    { method: 'POST', body: JSON.stringify(opts) },
  );
}

// ── Sources ──

export async function fetchSources(researchId: number) {
  return request<any[]>(`/sources/${researchId}`);
}

export async function fetchAllSources(limit = 100, offset = 0) {
  return request<{ total: number; rows: any[] }>(`/sources?limit=${limit}&offset=${offset}`);
}

// ── Schemas ──

export async function fetchSchema(answerId: number) {
  return request<any>(`/schemas/${answerId}`);
}

export async function updateSchema(schemaId: number, jsonld: string) {
  return request<any>(`/schemas/${schemaId}`, {
    method: 'PATCH',
    body: JSON.stringify({ jsonld }),
  });
}



// ── Subreddits ──

export async function fetchSubreddits() {
  return request<any[]>(`/subreddits`);
}

export async function addSubreddit(name: string, mode: string = 'weekly') {
  return request<any>(`/subreddits`, {
    method: 'POST',
    body: JSON.stringify({ name, mode }),
  });
}

export async function removeSubreddit(name: string) {
  return request<any>(`/subreddits/${name}`, { method: 'DELETE' });
}

export async function updateSubreddit(name: string, changes: { mode?: string }) {
  return request<any>(`/subreddits/${name}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
}

export async function triggerScrape(opts: {
  subreddits?: { name: string; lookback_days: number; max_posts: number }[];
  scrape_all?: boolean;
  global_lookback_days?: number;
  global_max_posts?: number;
}) {
  return request<any>(`/scrape`, {
    method: 'POST',
    body: JSON.stringify(opts),
  });
}

export async function fetchSubredditPosts(name: string, limit = 20, offset = 0) {
  return request<any>(`/subreddits/${name}/posts?limit=${limit}&offset=${offset}`);
}

// ── Entity Graph ──

export async function fetchEntityGraph() {
  return request<{ nodes: any[]; edges: any[] }>(`/entity-graph`);
}

// ── Blog Posts ──

export async function fetchBlogPosts(opts?: { status?: string; brand?: string; limit?: number; offset?: number }) {
  const params = new URLSearchParams();
  if (opts?.status) params.set('status', opts.status);
  if (opts?.brand) params.set('brand', opts.brand);
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.offset) params.set('offset', String(opts.offset));
  return request<{ total: number; rows: any[] }>(`/blog-posts?${params}`);
}

export async function fetchBlogPost(id: number) {
  return request<any>(`/blog-posts/${id}`);
}

export async function updateBlogPost(id: number, changes: Record<string, any>) {
  return request<any>(`/blog-posts/${id}`, { method: 'PATCH', body: JSON.stringify(changes) });
}

export async function syncBlogTranslations(id: number) {
  return request<any>(`/blog-posts/${id}/sync`, { method: 'POST' });
}

export async function approveBlogPost(id: number) {
  return request<any>(`/blog-posts/${id}/approve`, { method: 'POST' });
}

export async function rejectBlogPost(id: number) {
  return request<any>(`/blog-posts/${id}/reject`, { method: 'POST' });
}

// ── Stats ──

export async function fetchStats() {
  return request<Record<string, number>>(`/stats`);
}

// ── Legacy stubs (used by tabs not yet migrated to new schema) ──

export async function fetchEntities(status?: string) {
  return fetchResearch(status ? { status } : undefined).then(r => r.rows);
}

export async function fetchQueryGroups(_id: string) {
  return [] as any[];
}

export async function fetchRawData(limit = 100, offset = 0, _entity?: string) {
  return { total: 0, columns: [], rows: [] };
}

export async function fetchQueryList(limit = 100, offset = 0) {
  return { total: 0, columns: [], rows: [] };
}

export async function fetchUnderstanding(limit = 50, offset = 0) {
  return { total: 0, rows: [] };
}

// ── Languages ──

import type { Language } from '../types';

export async function fetchLanguages() {
  return request<Language[]>(`/languages`);
}

export async function createLanguage(body: {
  code: string;
  name: string;
  locale_hint: string;
  enabled_faq?: boolean;
  enabled_blog?: boolean;
}) {
  return request<Language>(`/languages`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function updateLanguage(
  code: string,
  body: Partial<{ name: string; locale_hint: string; enabled_faq: boolean; enabled_blog: boolean }>,
) {
  return request<Language>(`/languages/${code}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export async function deleteLanguage(code: string) {
  return request<{ ok: boolean; code: string }>(`/languages/${code}`, {
    method: 'DELETE',
  });
}
