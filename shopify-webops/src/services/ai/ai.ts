import { spawn } from "node:child_process";
import { resolve } from "node:path";

import type { Product, ProductImage } from "../../types.ts";

type GeminiWorkerResponse = {
  ok: boolean;
  text?: string;
  model?: string;
  error?: string;
};

type AiDraft = {
  text: string;
  provider: "gemini" | "fallback";
  model: string;
  confidence: number;
};

function runGeminiWorker(payload: Record<string, unknown>): Promise<GeminiWorkerResponse> {
  return new Promise((resolvePromise, rejectPromise) => {
    const timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS ?? 4000);
    const scriptPath = resolve(process.cwd(), "python", "gemini_client.py");
    const child = spawn("python3", [scriptPath], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      resolvePromise({
        ok: false,
        error: `Gemini worker timed out after ${timeoutMs}ms.`
      });
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(error);
    });

    child.on("close", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!stdout.trim()) {
        resolvePromise({
          ok: false,
          error: stderr || "Gemini worker returned no output."
        });
        return;
      }

      try {
        resolvePromise(JSON.parse(stdout) as GeminiWorkerResponse);
      } catch (error) {
        rejectPromise(
          new Error(`Failed to parse Gemini worker output: ${String(error)} ${stdout}`)
        );
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

function fallbackTitle(product: Product): AiDraft {
  const base = product.title.value;
  const suffix = product.tags.includes("sunscreen")
    ? " - Daily UV Defense"
    : product.tags.includes("combo")
      ? " - Routine Combo"
      : " - Targeted Care";

  return {
    text: `${base}${suffix}`,
    provider: "fallback",
    model: "heuristic-title-v1",
    confidence: 74
  };
}

function fallbackDescription(product: Product): AiDraft {
  return {
    text: `<p>${product.title.value} is designed for shoppers looking for structured skincare support with clear usage guidance and a cleaner catalog presentation.</p>`,
    provider: "fallback",
    model: "heuristic-description-v1",
    confidence: 72
  };
}

function fallbackAlt(product: Product): AiDraft {
  return {
    text: `${product.title.value} product image for ${product.vendor}`,
    provider: "fallback",
    model: "heuristic-alt-v1",
    confidence: 90
  };
}

function fallbackImageDescription(product: Product): AiDraft {
  return {
    text: `Primary product image for ${product.title.value} showing packaging and hero presentation.`,
    provider: "fallback",
    model: "heuristic-image-description-v1",
    confidence: 89
  };
}

async function tryGemini(
  payload: Record<string, unknown>,
  fallback: AiDraft
): Promise<AiDraft> {
  try {
    const result = await runGeminiWorker(payload);
    if (!result.ok || !result.text?.trim()) {
      return fallback;
    }

    return {
      text: result.text.trim(),
      provider: "gemini",
      model: result.model ?? "gemini",
      confidence: fallback.confidence + 10
    };
  } catch {
    return fallback;
  }
}

export async function generateTitleDraft(product: Product): Promise<AiDraft> {
  return tryGemini(
    {
      prefer_flash: false,
      system:
        "You write concise, AI-readable Shopify product titles for Indian skincare brands. Keep titles factual, human-readable, and specific. Do not invent unsupported claims.",
      prompt: `Product title: ${product.title.value}\nVendor: ${product.vendor}\nTags: ${product.tags.join(", ")}\nCollections: ${product.collections.join(", ")}\nReturn one improved title only.`
    },
    fallbackTitle(product)
  );
}

export async function generateDescriptionDraft(product: Product): Promise<AiDraft> {
  return tryGemini(
    {
      prefer_flash: false,
      system:
        "You draft Shopify product descriptions for skincare. Keep them structured, brand-safe, and concise. Do not invent claims, certifications, or percentages.",
      prompt:
        `Product title: ${product.title.value}\nVendor: ${product.vendor}\nTags: ${product.tags.join(", ")}\nProduct type: ${product.productType?.value ?? "Unknown"}\nSkin concerns: ${JSON.stringify(product.metafields["custom.skin_concerns"]?.value ?? [])}\nReturn short HTML with one paragraph only.`
    },
    fallbackDescription(product)
  );
}

export async function generateSeoTitleDraft(product: Product): Promise<AiDraft> {
  const fallback: AiDraft = {
    text: `${product.title.value} | ${product.vendor}`,
    provider: "fallback",
    model: "heuristic-seo-title-v1",
    confidence: 72
  };
  return tryGemini(
    {
      prefer_flash: true,
      system:
        "You write Shopify product SEO titles for Indian skincare brands. Max 60 characters. Include the product name, key benefit, and brand. No pipes unless necessary. No keyword stuffing.",
      prompt: `Product title: ${product.title.value}\nVendor: ${product.vendor}\nTags: ${product.tags.join(", ")}\nProduct type: ${product.productType?.value ?? ""}\nReturn one SEO title only, under 60 characters.`
    },
    fallback
  );
}

export async function generateSeoDescriptionDraft(product: Product): Promise<AiDraft> {
  const fallback: AiDraft = {
    text: `Shop ${product.title.value} by ${product.vendor}. ${product.tags.slice(0, 3).join(", ")}. Free shipping on orders above ₹299.`,
    provider: "fallback",
    model: "heuristic-seo-description-v1",
    confidence: 70
  };
  return tryGemini(
    {
      prefer_flash: true,
      system:
        "You write Shopify product meta descriptions for Indian skincare brands. 140–160 characters. Include a call to action, key benefit, and brand name. No invented claims.",
      prompt: `Product title: ${product.title.value}\nVendor: ${product.vendor}\nTags: ${product.tags.join(", ")}\nProduct type: ${product.productType?.value ?? ""}\nDescription: ${product.descriptionHtml?.value ? product.descriptionHtml.value.replace(/<[^>]+>/g, " ").trim().slice(0, 200) : "N/A"}\nReturn one meta description only, 140–160 characters.`
    },
    fallback
  );
}

export async function generateImageAltDraft(
  product: Product,
  _image: ProductImage
): Promise<AiDraft> {
  return tryGemini(
    {
      prefer_flash: true,
      system:
        "You write accessible alt text for Shopify product images. Be concise, descriptive, and avoid keyword stuffing.",
      prompt:
        `Product title: ${product.title.value}\nVendor: ${product.vendor}\nTags: ${product.tags.join(", ")}\nReturn one alt text line only based on product context.`
    },
    fallbackAlt(product)
  );
}

export async function generateImageDescriptionDraft(
  product: Product,
  _image: ProductImage
): Promise<AiDraft> {
  return tryGemini(
    {
      prefer_flash: true,
      system:
        "You write internal operational image descriptions for ecommerce image QA. Be factual and concise.",
      prompt:
        `Product title: ${product.title.value}\nVendor: ${product.vendor}\nCollections: ${product.collections.join(", ")}\nReturn one descriptive sentence.`
    },
    fallbackImageDescription(product)
  );
}
