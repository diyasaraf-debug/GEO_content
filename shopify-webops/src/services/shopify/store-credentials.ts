/**
 * Shared multi-store credential + GraphQL layer.
 *
 * Contentus operates 4 Shopify stores (Aqualogica, Dr. Sheth's, The Derma Co,
 * BBlunt). Credentials live in env as SHOPIFY_<BRAND>_DOMAIN / _CLIENT_ID /
 * _CLIENT_SECRET / _TOKEN. Access tokens are auto-refreshed before each run
 * via the OAuth client_credentials flow.
 */

export type StoreCredentials = {
  brand: string;
  domain: string;
  clientId: string;
  clientSecret: string;
  token: string;
};

export class ShopifyConfigError extends Error {}
export class ShopifyGraphQLError extends Error {}

type BrandEnvKey = "AQUALOGICA" | "DRSHETHS" | "THEDERMACO" | "BBLUNT" | "AQUASTAGING";

const BRAND_DEFINITIONS: Array<{ brand: string; envKey: BrandEnvKey }> = [
  { brand: "Aqualogica", envKey: "AQUALOGICA" },
  { brand: "Dr. Sheth's", envKey: "DRSHETHS" },
  { brand: "The Derma Co", envKey: "THEDERMACO" },
  { brand: "BBlunt", envKey: "BBLUNT" },
  // Aqualogica dev/staging store — full WebOps sandbox; content pipeline
  // does NOT target this store. Approval-gated like all other brands.
  { brand: "aqua-staging", envKey: "AQUASTAGING" }
];

export const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION ?? "2025-10";

export function loadStoreCredentials(): StoreCredentials[] {
  return BRAND_DEFINITIONS.map(({ brand, envKey }) => ({
    brand,
    domain: process.env[`SHOPIFY_${envKey}_DOMAIN`] ?? "",
    clientId: process.env[`SHOPIFY_${envKey}_CLIENT_ID`] ?? "",
    clientSecret: process.env[`SHOPIFY_${envKey}_CLIENT_SECRET`] ?? "",
    token: process.env[`SHOPIFY_${envKey}_TOKEN`] ?? ""
  })).filter((s) => s.domain && s.clientId && s.clientSecret);
}

export function getStoreByBrand(brand: string): StoreCredentials | undefined {
  return loadStoreCredentials().find(
    (s) => s.brand.toLowerCase() === brand.toLowerCase()
  );
}

export function getStoreByDomain(domain: string): StoreCredentials | undefined {
  return loadStoreCredentials().find(
    (s) => s.domain.toLowerCase() === domain.toLowerCase()
  );
}

export async function refreshStoreToken(store: StoreCredentials): Promise<string> {
  const res = await fetch(
    `https://${store.domain}/admin/oauth/access_token?grant_type=client_credentials&client_id=${store.clientId}&client_secret=${store.clientSecret}`,
    { method: "POST" }
  );
  if (!res.ok) {
    throw new ShopifyConfigError(
      `Token refresh failed for ${store.brand}: ${res.status}`
    );
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

/**
 * Resolves a brand name to fresh {domain, token}. Refreshes the token via
 * OAuth; on refresh failure, falls back to the cached env token.
 */
export async function resolveCredentials(
  brand: string
): Promise<{ domain: string; token: string; brand: string }> {
  const store = getStoreByBrand(brand);
  if (!store) {
    throw new ShopifyConfigError(
      `No credentials configured for brand "${brand}". Known brands: ${BRAND_DEFINITIONS.map((b) => b.brand).join(", ")}.`
    );
  }
  let token = store.token;
  try {
    token = await refreshStoreToken(store);
  } catch {
    // fall back to cached token if refresh fails
  }
  return { domain: store.domain, token, brand: store.brand };
}

type ThrottleStatus = {
  currentlyAvailable: number;
  maximumAvailable: number;
  restoreRate: number;
};

type GraphqlEnvelope<T> = {
  data?: T;
  errors?: Array<{ message: string; extensions?: { code?: string; documentation?: string } }>;
  extensions?: {
    cost?: {
      requestedQueryCost?: number;
      actualQueryCost?: number;
      throttleStatus?: ThrottleStatus;
    };
  };
};

const MAX_THROTTLE_RETRIES = 5;

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export async function storeGraphql<T>(
  domain: string,
  token: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  let attempt = 0;
  // Small additive backoff for non-throttle 5xx retries.
  const baseBackoffMs = 500;

  while (true) {
    const res = await fetch(
      `https://${domain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-shopify-access-token": token
        },
        body: JSON.stringify({ query, variables })
      }
    );

    const payload = (await res.json()) as GraphqlEnvelope<T>;
    const throttled = payload.errors?.some((e) => e.extensions?.code === "THROTTLED");

    if (throttled && attempt < MAX_THROTTLE_RETRIES) {
      const throttleStatus = payload.extensions?.cost?.throttleStatus;
      const requested = payload.extensions?.cost?.requestedQueryCost ?? 0;
      let waitSeconds = 1;
      if (throttleStatus) {
        const deficit = Math.max(0, requested - throttleStatus.currentlyAvailable);
        waitSeconds = Math.max(0.5, deficit / Math.max(1, throttleStatus.restoreRate));
      }
      const jitter = Math.random() * 250;
      await sleep(Math.round(waitSeconds * 1000 + jitter));
      attempt++;
      continue;
    }

    if (!res.ok && res.status >= 500 && attempt < MAX_THROTTLE_RETRIES) {
      await sleep(baseBackoffMs * (attempt + 1) + Math.random() * 200);
      attempt++;
      continue;
    }

    if (!res.ok || payload.errors?.length) {
      throw new ShopifyGraphQLError(
        payload.errors?.map((e) => e.message).join("; ") ??
          `Shopify GraphQL ${res.status}`
      );
    }

    if (!payload.data) throw new ShopifyGraphQLError("GraphQL response missing data");
    return payload.data;
  }
}

/** Shortcut: resolve credentials + run a GraphQL call for a given brand. */
export async function brandGraphql<T>(
  brand: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  const { domain, token } = await resolveCredentials(brand);
  return storeGraphql<T>(domain, token, query, variables);
}
