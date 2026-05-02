import { readFileSync } from "node:fs";
import { GoogleAuth } from "google-auth-library";

const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-3.1-pro-preview";
const GEMINI_FLASH_MODEL = process.env.GEMINI_FLASH_MODEL ?? "gemini-2.5-flash";
const SERVICE_ACCOUNT_PATH =
  process.env.GOOGLE_APPLICATION_CREDENTIALS ??
  "/Users/diyasaraf/Downloads/gso-dashboard-creds.json";
const SCOPES = ["https://www.googleapis.com/auth/generative-language"];

export type GeminiPayload = {
  system?: string;
  prompt: string;
  prefer_flash?: boolean;
  model?: string;
  image_urls?: string[];
  response_mime_type?: string;
  response_schema?: unknown;
};

export type GeminiResponse =
  | { ok: true; text: string; model: string }
  | { ok: false; error: string };

let authClient: GoogleAuth | null = null;

function getAuth(): GoogleAuth {
  if (authClient) return authClient;
  const creds = JSON.parse(readFileSync(SERVICE_ACCOUNT_PATH, "utf8"));
  authClient = new GoogleAuth({
    credentials: {
      client_email: creds.client_email,
      private_key: creds.private_key
    },
    scopes: SCOPES
  });
  return authClient;
}

async function fetchImageAsInlineData(url: string, timeoutMs = 15000): Promise<{ mimeType: string; data: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`image fetch ${res.status} for ${url}`);
    const contentType = res.headers.get("content-type") ?? "image/jpeg";
    const buf = Buffer.from(await res.arrayBuffer());
    return { mimeType: contentType.split(";")[0], data: buf.toString("base64") };
  } finally {
    clearTimeout(timer);
  }
}

export async function generateWithGemini(payload: GeminiPayload): Promise<GeminiResponse> {
  const model =
    payload.model ?? (payload.prefer_flash ? GEMINI_FLASH_MODEL : GEMINI_MODEL);

  try {
    const auth = getAuth();
    const accessToken = await auth.getAccessToken();
    if (!accessToken) return { ok: false, error: "Failed to obtain access token." };

    const parts: Array<Record<string, unknown>> = [];

    if (payload.image_urls?.length) {
      for (const url of payload.image_urls) {
        try {
          const inline = await fetchImageAsInlineData(url);
          parts.push({ inline_data: inline });
        } catch (e) {
          return { ok: false, error: `Failed to fetch image ${url}: ${String(e)}` };
        }
      }
    }

    parts.push({ text: payload.prompt });

    const body: Record<string, unknown> = {
      contents: [{ role: "user", parts }]
    };

    if (payload.system) {
      body.system_instruction = { parts: [{ text: payload.system }] };
    }

    const generationConfig: Record<string, unknown> = {};
    if (payload.response_mime_type) generationConfig.response_mime_type = payload.response_mime_type;
    if (payload.response_schema) generationConfig.response_schema = payload.response_schema;
    if (Object.keys(generationConfig).length) body.generationConfig = generationConfig;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify(body)
    });

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    };

    if (!res.ok) {
      return { ok: false, error: json.error?.message ?? `Gemini REST ${res.status}` };
    }

    const firstCandidate = json.candidates?.[0];
    const text = firstCandidate?.content?.parts?.map((p) => p.text ?? "").join("").trim();
    if (!text) return { ok: false, error: "Empty Gemini response." };

    return { ok: true, text, model };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}
