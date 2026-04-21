import { createHmac, timingSafeEqual } from "node:crypto";

import {
  ShopifyConfigError,
  ShopifyGraphQLError,
  brandGraphql,
  storeGraphql
} from "./store-credentials.ts";

export { ShopifyConfigError, ShopifyGraphQLError };

/** Explicit-credential call. Used when caller already has domain+token. */
export async function adminGraphql<T>(
  domain: string,
  token: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  return storeGraphql<T>(domain, token, query, variables);
}

/** Brand-keyed call. Resolves credentials + refreshes token automatically. */
export async function adminGraphqlFor<T>(
  brand: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  return brandGraphql<T>(brand, query, variables);
}

export async function getShopifyConnectionStatus(brand: string) {
  const data = await brandGraphql<{
    currentAppInstallation: {
      accessScopes: Array<{ handle: string }>;
    } | null;
  }>(
    brand,
    `#graphql
    query CurrentAppInstallationScopes {
      currentAppInstallation {
        accessScopes {
          handle
        }
      }
    }
    `
  );

  return {
    configured: true,
    brand,
    scopes: data.currentAppInstallation?.accessScopes.map((scope) => scope.handle) ?? []
  };
}

/**
 * Validates a Shopify webhook HMAC using SHOPIFY_WEBHOOK_SECRET.
 * Webhooks are the one place that still uses a single shared secret because
 * Shopify signs with the app's secret, not per-store.
 */
export function validateWebhookHmac(rawBody: Buffer, hmacHeader?: string | null) {
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET;
  if (!secret || !hmacHeader) return false;

  const digest = createHmac("sha256", secret).update(rawBody).digest("base64");
  const left = Buffer.from(digest, "base64");
  const right = Buffer.from(hmacHeader, "base64");

  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
