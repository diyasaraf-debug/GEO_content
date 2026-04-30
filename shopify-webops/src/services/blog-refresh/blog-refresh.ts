import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  loadStoreCredentials,
  refreshStoreToken,
  storeGraphql
} from "../shopify/store-credentials.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type BlogArticle = {
  id: string;
  gid: string;
  title: string;
  handle: string;
  blogTitle: string;
  blogHandle: string;
  blogGid: string;
  brand: string;
  domain: string;
  articleUrl: string;
  originalPublishedAt: string;
  publishedAt: string;
  newPublishedAt?: string;
  updated?: boolean;
  error?: string;
};

export type BlogRefreshRun = {
  id: string;
  startedAt: string;
  completedAt: string | null;
  status: "running" | "completed" | "failed";
  articlesFound: number;
  articlesUpdated: number;
  error?: string;
  articles: BlogArticle[];
};

export type BlogRefreshConfig = {
  enabled: boolean;
  cronHourIst: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  runs: BlogRefreshRun[];
};

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function getConfigPath(): string {
  if (process.env.SQLITE_PATH) {
    return join(process.env.SQLITE_PATH, "..", "blog-refresh.json");
  }
  return join(process.cwd(), "storage", "blog-refresh.json");
}

function loadConfig(): BlogRefreshConfig {
  const path = getConfigPath();
  if (!existsSync(path)) {
    return {
      enabled: false,
      cronHourIst: 7,
      lastRunAt: null,
      nextRunAt: null,
      runs: []
    };
  }
  return JSON.parse(readFileSync(path, "utf8")) as BlogRefreshConfig;
}

function saveConfig(config: BlogRefreshConfig): BlogRefreshConfig {
  const path = getConfigPath();
  const dir = join(path, "..");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(path, JSON.stringify(config, null, 2), "utf8");
  return config;
}

// ---------------------------------------------------------------------------
// GraphQL
// ---------------------------------------------------------------------------

const BLOGS_QUERY = `#graphql
query GetBlogs($first: Int!, $after: String) {
  blogs(first: $first, after: $after) {
    nodes {
      id
      title
      handle
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}`;

const BLOG_ARTICLES_QUERY = `#graphql
query GetBlogArticles($blogId: ID!, $first: Int!, $after: String) {
  blog(id: $blogId) {
    id
    title
    articles(first: $first, after: $after) {
      nodes {
        id
        title
        handle
        publishedAt
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}`;

type BlogsQueryResponse = {
  blogs: {
    nodes: { id: string; title: string; handle: string }[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

type BlogArticlesQueryResponse = {
  blog: {
    id: string;
    title: string;
    articles: {
      nodes: {
        id: string;
        title: string;
        handle: string;
        publishedAt: string | null;
      }[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  } | null;
};


// ---------------------------------------------------------------------------
// Shopify helpers
// ---------------------------------------------------------------------------

async function fetchAllBlogsForStore(
  domain: string,
  token: string
): Promise<{ id: string; title: string; handle: string }[]> {
  const blogs: { id: string; title: string; handle: string }[] = [];
  let after: string | null = null;
  while (true) {
    const data: BlogsQueryResponse = await storeGraphql<BlogsQueryResponse>(domain, token, BLOGS_QUERY, {
      first: 20,
      after
    });
    blogs.push(...data.blogs.nodes);
    after = data.blogs.pageInfo.hasNextPage ? data.blogs.pageInfo.endCursor : null;
    if (!after) break;
  }
  return blogs;
}

async function fetchArticlesForBlog(
  domain: string,
  token: string,
  blogGid: string,
  blogTitle: string,
  blogHandle: string,
  brand: string,
  sinceDate: Date
): Promise<BlogArticle[]> {
  const articles: BlogArticle[] = [];
  let after: string | null = null;
  while (true) {
    const data: BlogArticlesQueryResponse = await storeGraphql<BlogArticlesQueryResponse>(
      domain, token, BLOG_ARTICLES_QUERY, { blogId: blogGid, first: 100, after }
    );
    if (!data.blog) break;
    for (const article of data.blog.articles.nodes) {
      if (!article.publishedAt) continue;
      if (new Date(article.publishedAt) >= sinceDate) {
        articles.push({
          id: article.id.split("/").pop()!,
          gid: article.id,
          title: article.title,
          handle: article.handle,
          blogTitle,
          blogHandle,
          blogGid,
          brand,
          domain,
          articleUrl: `https://${domain}/blogs/${blogHandle}/${article.handle}`,
          originalPublishedAt: article.publishedAt,
          publishedAt: article.publishedAt
        });
      }
    }
    after = data.blog.articles.pageInfo.hasNextPage
      ? data.blog.articles.pageInfo.endCursor
      : null;
    if (!after) break;
  }
  return articles;
}

async function refreshArticleDate(
  domain: string,
  token: string,
  article: BlogArticle,
  newDate: string
): Promise<{ success: boolean; error?: string }> {
  const res = await fetch(
    `https://${domain}/admin/api/2024-10/articles/${article.id}.json`,
    {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-shopify-access-token": token
      },
      body: JSON.stringify({ article: { id: article.id, published_at: newDate } })
    }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    return { success: false, error: `HTTP ${res.status}: ${text}` };
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Public: run refresh across all configured stores
// ---------------------------------------------------------------------------

export async function runBlogDateRefresh(days = 7): Promise<BlogRefreshRun> {
  const runId = `blog-run-${Date.now()}`;
  const startedAt = new Date().toISOString();
  const newDate = new Date().toISOString();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const config = loadConfig();

  // Build per-GID history: earliest originalPublishedAt + most recent newPublishedAt
  const earliestKnown = new Map<string, string>();
  const latestUpdated = new Map<string, string>();
  for (const pastRun of config.runs) {
    for (const a of pastRun.articles) {
      const gid = a.gid;
      // Track earliest original date
      const candidate = a.originalPublishedAt ?? a.publishedAt;
      if (candidate) {
        const prev = earliestKnown.get(gid);
        if (!prev || candidate < prev) earliestKnown.set(gid, candidate);
      }
      // Track most recent newPublishedAt
      if (a.newPublishedAt) {
        const prev = latestUpdated.get(gid);
        if (!prev || a.newPublishedAt > prev) latestUpdated.set(gid, a.newPublishedAt);
      }
    }
  }

  const run: BlogRefreshRun = {
    id: runId,
    startedAt,
    completedAt: null,
    status: "running",
    articlesFound: 0,
    articlesUpdated: 0,
    articles: []
  };
  config.runs = [run, ...config.runs].slice(0, 50);
  config.lastRunAt = startedAt;
  saveConfig(config);

  try {
    // Defensive: explicitly skip non-Shopify brands. Today loadStoreCredentials
    // only returns brands defined in BRAND_DEFINITIONS (which doesn't include
    // Mamaearth — it's on WordPress) so this is belt-and-suspenders. Listed
    // by name so any future BRAND_DEFINITIONS edit can't accidentally
    // re-include them.
    const NON_SHOPIFY_BRANDS = new Set(["Mamaearth"]);
    const stores = loadStoreCredentials().filter((s) => !NON_SHOPIFY_BRANDS.has(s.brand));
    if (stores.length === 0) throw new Error("No Shopify store credentials configured.");

    for (const store of stores) {
      let token = store.token;
      try {
        token = await refreshStoreToken(store);
        console.log(`[blog-refresh] Token refreshed for ${store.brand}`);
      } catch (e) {
        console.warn(`[blog-refresh] Token refresh failed for ${store.brand}, using cached token`);
      }

      const sinceDate = new Date();
      sinceDate.setDate(sinceDate.getDate() - days);
      const blogs = await fetchAllBlogsForStore(store.domain, token);
      const articles: BlogArticle[] = [];
      for (const blog of blogs) {
        const found = await fetchArticlesForBlog(store.domain, token, blog.id, blog.title, blog.handle, store.brand, sinceDate);
        articles.push(...found);
      }

      // Path filter: only refresh articles whose URL contains /news/ or
      // /faq/. Other blog paths (vendor partnerships, archived series,
      // legacy categories) are left untouched.
      const URL_FILTER_RE = /\/(news|faq)\//i;
      const beforeFilter = articles.length;
      const kept = articles.filter((a) => URL_FILTER_RE.test(a.articleUrl));
      const dropped = beforeFilter - kept.length;
      if (dropped > 0) {
        console.log(
          `[blog-refresh] ${store.brand}: filtered out ${dropped} of ${beforeFilter} articles (kept only /news/ or /faq/ paths)`,
        );
      }
      articles.length = 0;
      articles.push(...kept);

      // Preserve original published date from history
      for (const article of articles) {
        article.originalPublishedAt = earliestKnown.get(article.gid) ?? article.publishedAt;
      }

      run.articlesFound += articles.length;

      for (const article of articles) {
        const lastUpdated = latestUpdated.get(article.gid);
        const isNew = !lastUpdated;
        const lastUpdatedWithinWindow = lastUpdated && new Date(lastUpdated) >= sevenDaysAgo;

        if (!isNew && !lastUpdatedWithinWindow) {
          // Already refreshed more than 7 days ago — leave Shopify date unchanged
          article.updated = false;
          article.error = "skipped: last update older than 7 days";
          run.articles.push(article);
          continue;
        }

        const result = await refreshArticleDate(store.domain, token, article, newDate);
        article.newPublishedAt = newDate;
        article.updated = result.success;
        article.error = result.error;
        if (result.success) run.articlesUpdated++;
        run.articles.push(article);
      }

      console.log(`[blog-refresh] ${store.brand}: ${articles.length} articles processed`);
    }

    run.status = "completed";
    run.completedAt = new Date().toISOString();
  } catch (err) {
    run.status = "failed";
    run.completedAt = new Date().toISOString();
    run.error = err instanceof Error ? err.message : "Unknown error";
  }

  const updatedConfig = loadConfig();
  updatedConfig.runs = [run, ...updatedConfig.runs.filter((r) => r.id !== runId)].slice(0, 50);
  updatedConfig.lastRunAt = run.completedAt ?? startedAt;
  saveConfig(updatedConfig);

  return run;
}

// ---------------------------------------------------------------------------
// Public: schedule config
// ---------------------------------------------------------------------------

export function getBlogRefreshStatus(): BlogRefreshConfig {
  return loadConfig();
}

export function setBlogRefreshSchedule(enabled: boolean): BlogRefreshConfig {
  const config = loadConfig();
  config.enabled = enabled;
  if (enabled) {
    const next = getNextRunAt(config.cronHourIst);
    config.nextRunAt = next.toISOString();
    const saved = saveConfig(config);
    scheduleNextRun();
    return saved;
  } else {
    config.nextRunAt = null;
    if (_schedulerTimer !== null) {
      clearTimeout(_schedulerTimer);
      _schedulerTimer = null;
    }
    return saveConfig(config);
  }
}

// ---------------------------------------------------------------------------
// Scheduler — 7 AM IST (UTC+5:30), timezone-safe
// ---------------------------------------------------------------------------

function getNextRunAt(hourIst: number): Date {
  const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
  const nowMs = Date.now();

  // Express current moment in IST epoch-space (for UTC date math)
  const nowInIst = new Date(nowMs + IST_OFFSET_MS);
  const y = nowInIst.getUTCFullYear();
  const m = nowInIst.getUTCMonth();
  const d = nowInIst.getUTCDate();

  // Today's target in UTC
  let targetUtcMs = Date.UTC(y, m, d, hourIst, 0, 0, 0) - IST_OFFSET_MS;

  // Already past it today? Push to tomorrow
  if (nowMs >= targetUtcMs) {
    targetUtcMs += 24 * 60 * 60 * 1000;
  }

  return new Date(targetUtcMs);
}

let _schedulerTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleNextRun(): void {
  const config = loadConfig();
  if (!config.enabled) return;

  const next = getNextRunAt(config.cronHourIst);
  const msUntilNext = next.getTime() - Date.now();

  if (_schedulerTimer !== null) clearTimeout(_schedulerTimer);

  _schedulerTimer = setTimeout(async () => {
    const currentConfig = loadConfig();
    if (!currentConfig.enabled) return;

    console.log("[blog-refresh] Running scheduled blog date refresh...");
    const run = await runBlogDateRefresh();
    console.log(
      `[blog-refresh] Done. ${run.articlesUpdated}/${run.articlesFound} articles updated.`
    );

    // Update nextRunAt and reschedule
    const afterConfig = loadConfig();
    afterConfig.nextRunAt = getNextRunAt(afterConfig.cronHourIst).toISOString();
    saveConfig(afterConfig);

    scheduleNextRun();
  }, msUntilNext);

  // Persist next run time
  const fresh = loadConfig();
  fresh.nextRunAt = next.toISOString();
  saveConfig(fresh);

  console.log(
    `[blog-refresh] Next run at ${next.toISOString()} (in ${Math.round(msUntilNext / 60_000)} min)`
  );
}

export function startBlogRefreshScheduler(): void {
  const config = loadConfig();
  if (config.enabled) scheduleNextRun();
}
