import type { AIProviderId, UsageMetadata } from "@/engine/factory/factoryTypes";

export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
export const DEFAULT_OLLAMA_MODEL = "qwen2.5:14b";
export const DEFAULT_OPENAI_COMPAT_MODEL = "llama-3.3-70b-versatile";
export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
export const DEFAULT_MOCK_MODEL = "archverse-deterministic-v1";

const GEMINI_API_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/models";

/**
 * Fetch signature compatible with Node's built-in `fetch` and test doubles.
 */
export type ProviderFetchFn = (
  url: string,
  init?: RequestInit
) => Promise<Response>;

export interface ProviderStatusInfo {
  readonly id: AIProviderId;
  readonly label: string;
  readonly configured: boolean;
  readonly defaultModel: string;
  readonly availableModels: readonly string[];
  readonly freeTierNote: string;
}

export interface GenerateJsonParams {
  readonly model: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly jsonSchema?: Record<string, unknown>;
  readonly openApiSchema?: Record<string, unknown>;
  readonly timeoutMs: number;
  readonly maxOutputBytes: number;
  readonly mockFallbackPayload?: unknown;
  readonly signal?: AbortSignal;
}

export interface GenerateJsonResult {
  readonly rawText: string;
  readonly modelId: string;
  readonly usage: UsageMetadata;
}

export interface ContentModelProvider {
  readonly id: AIProviderId;
  readonly label: string;
  readonly defaultModel: string;
  generateJson(params: GenerateJsonParams): Promise<GenerateJsonResult>;
}

export interface ProviderResolutionOptions {
  readonly fetchFn?: ProviderFetchFn;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

const KNOWN_SENSITIVE_ENV_KEYS = [
  "GEMINI_API_KEY",
  "OPENAI_COMPAT_API_KEY",
] as const;

/**
 * Redacts API keys, authorization headers, and token query parameters from
 * error strings before they can surface in logs or exceptions.
 */
function redactSensitiveText(
  rawMessage: string,
  extraSecrets: readonly (string | undefined)[] = []
): string {
  let sanitized = rawMessage
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\b(x-goog-api-key|authorization)\s*[:=]\s*\S+/gi, "$1=[REDACTED]")
    .replace(/([?&](?:api_?key|key|token)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, "[REDACTED_KEY]")
    .replace(/\b(?:sk|gsk|ork)-[0-9A-Za-z_-]{12,}\b/g, "[REDACTED_KEY]");

  for (const secret of extraSecrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 4) {
      sanitized = sanitized.split(trimmed).join("[REDACTED]");
    }
  }

  for (const envKey of KNOWN_SENSITIVE_ENV_KEYS) {
    const envVal = process.env[envKey]?.trim();
    if (envVal && envVal.length >= 4) {
      sanitized = sanitized.split(envVal).join("[REDACTED]");
    }
  }

  return sanitized.slice(0, 600);
}

/**
 * Structured error for model provider failures that never exposes credentials
 * or request authentication headers.
 */
export class ProviderError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(
    message: string,
    status: number,
    code: string,
    retryable = false,
    extraSecrets: readonly (string | undefined)[] = []
  ) {
    super(redactSensitiveText(message, extraSecrets));
    this.name = "ProviderError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function getDefaultFetch(): ProviderFetchFn {
  return (url, init) => globalThis.fetch(url, init);
}

function assertOutputWithinByteLimit(
  text: string,
  maxOutputBytes: number,
  providerLabel: string
): void {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > maxOutputBytes) {
    throw new ProviderError(
      `${providerLabel} output exceeded maximum byte limit (${bytes} > ${maxOutputBytes} bytes).`,
      413,
      "OUTPUT_TOO_LARGE",
      false
    );
  }
}

function extractSafeUpstreamErrorMessage(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return "No error details returned.";
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: string | { message?: string };
      message?: string;
    };
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error.trim();
    }
    if (
      parsed.error &&
      typeof parsed.error === "object" &&
      typeof parsed.error.message === "string" &&
      parsed.error.message.trim()
    ) {
      return parsed.error.message.trim();
    }
    if (typeof parsed.message === "string" && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
    // Non-JSON upstream error body; fall through to truncated plain summary.
  }
  return trimmed.slice(0, 240);
}

async function performProviderFetch(
  fetchFn: ProviderFetchFn,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  providerLabel: string,
  extraSecrets: readonly (string | undefined)[] = [],
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw new ProviderError(
      `${providerLabel} request was aborted.`,
      499,
      "PROVIDER_ABORTED",
      false,
      extraSecrets
    );
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal =
    externalSignal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([timeoutSignal, externalSignal])
      : timeoutSignal;

  try {
    return await fetchFn(url, {
      ...init,
      signal: combinedSignal,
    });
  } catch (error) {
    if (externalSignal?.aborted) {
      throw new ProviderError(
        `${providerLabel} request was aborted.`,
        499,
        "PROVIDER_ABORTED",
        false,
        extraSecrets
      );
    }
    if (
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      throw new ProviderError(
        `${providerLabel} request timed out after ${timeoutMs}ms.`,
        504,
        "PROVIDER_TIMEOUT",
        true,
        extraSecrets
      );
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new ProviderError(
      `${providerLabel} network request failed: ${detail}`,
      503,
      "PROVIDER_NETWORK_ERROR",
      true,
      extraSecrets
    );
  }
}

function buildHttpStatusError(
  status: number,
  bodyText: string,
  providerLabel: string,
  extraSecrets: readonly (string | undefined)[] = []
): ProviderError {
  const detail = extractSafeUpstreamErrorMessage(bodyText);
  if (status === 401 || status === 403) {
    return new ProviderError(
      `${providerLabel} authentication failed (HTTP ${status}). Verify provider credentials.`,
      status,
      "PROVIDER_AUTH_ERROR",
      false,
      extraSecrets
    );
  }
  if (status === 429) {
    return new ProviderError(
      `${providerLabel} rate limit reached (HTTP 429): ${detail}`,
      429,
      "PROVIDER_RATE_LIMITED",
      true,
      extraSecrets
    );
  }
  if (status === 408) {
    return new ProviderError(
      `${providerLabel} request timed out upstream (HTTP 408): ${detail}`,
      408,
      "PROVIDER_TIMEOUT",
      true,
      extraSecrets
    );
  }
  if (status >= 500) {
    return new ProviderError(
      `${providerLabel} upstream error (HTTP ${status}): ${detail}`,
      status,
      "PROVIDER_UPSTREAM_ERROR",
      true,
      extraSecrets
    );
  }
  return new ProviderError(
    `${providerLabel} rejected request (HTTP ${status}): ${detail}`,
    status,
    "PROVIDER_BAD_REQUEST",
    false,
    extraSecrets
  );
}

const MAX_ENVELOPE_OVERHEAD_BYTES = 256 * 1024;
const MIN_ENVELOPE_CAP_BYTES = 1024 * 1024;

async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
  providerLabel: string,
  extraSecrets: readonly (string | undefined)[]
): Promise<string> {
  const effectiveCap = Math.max(
    MIN_ENVELOPE_CAP_BYTES,
    maxBytes * 2 + MAX_ENVELOPE_OVERHEAD_BYTES
  );
  const rawContentLength = response.headers?.get("content-length");
  if (rawContentLength) {
    const parsedLength = Number(rawContentLength.trim());
    if (Number.isFinite(parsedLength) && parsedLength > effectiveCap) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError(
        `${providerLabel} response envelope exceeded maximum byte limit (${parsedLength} > ${effectiveCap} bytes).`,
        413,
        "OUTPUT_TOO_LARGE",
        false,
        extraSecrets
      );
    }
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > effectiveCap) {
            await reader.cancel().catch(() => undefined);
            throw new ProviderError(
              `${providerLabel} response envelope exceeded maximum byte limit (${totalBytes} > ${effectiveCap} bytes).`,
              413,
              "OUTPUT_TOO_LARGE",
              false,
              extraSecrets
            );
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(chunks, totalBytes).toString("utf8");
  }

  const text = await response.text();
  const actualBytes = Buffer.byteLength(text, "utf8");
  if (actualBytes > effectiveCap) {
    throw new ProviderError(
      `${providerLabel} response envelope exceeded maximum byte limit (${actualBytes} > ${effectiveCap} bytes).`,
      413,
      "OUTPUT_TOO_LARGE",
      false,
      extraSecrets
    );
  }
  return text;
}

async function readResponseJson<T>(
  response: Response,
  providerLabel: string,
  extraSecrets: readonly (string | undefined)[] = [],
  maxOutputBytes = 512 * 1024
): Promise<T> {
  const text = await readBoundedResponseText(
    response,
    maxOutputBytes,
    providerLabel,
    extraSecrets
  );
  if (!response.ok) {
    throw buildHttpStatusError(response.status, text, providerLabel, extraSecrets);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError(
      `${providerLabel} returned malformed JSON envelope.`,
      502,
      "PROVIDER_INVALID_ENVELOPE",
      true,
      extraSecrets
    );
  }
}

/**
 * Deterministic offline provider returning the caller-supplied fallback payload
 * at zero API cost.
 */
export class MockProvider implements ContentModelProvider {
  readonly id = "mock" as const;
  readonly label = "Deterministic Offline Mock";
  readonly defaultModel: string;

  constructor(defaultModel = DEFAULT_MOCK_MODEL) {
    this.defaultModel = defaultModel;
  }

  async generateJson(params: GenerateJsonParams): Promise<GenerateJsonResult> {
    if (params.mockFallbackPayload === undefined) {
      throw new ProviderError(
        "MockProvider requires mockFallbackPayload when invoked directly.",
        400,
        "MOCK_PAYLOAD_MISSING",
        false
      );
    }

    const rawText = JSON.stringify(params.mockFallbackPayload);
    assertOutputWithinByteLimit(rawText, params.maxOutputBytes, this.label);

    return {
      rawText,
      modelId: params.model.trim() || this.defaultModel,
      usage: {
        available: false,
        note: "Deterministic offline mock provider (0 API cost).",
      },
    };
  }
}

export interface OllamaProviderConfig {
  readonly baseUrl?: string;
  readonly defaultModel?: string;
  readonly fetchFn?: ProviderFetchFn;
}

interface OllamaChatResponse {
  readonly model?: string;
  readonly message?: {
    readonly role?: string;
    readonly content?: string;
  };
  readonly prompt_eval_count?: number;
  readonly eval_count?: number;
}

/**
 * Local Ollama `/api/chat` provider supporting structured JSON schema formatting.
 */
export class OllamaProvider implements ContentModelProvider {
  readonly id = "ollama" as const;
  readonly label = "Local Ollama";
  readonly defaultModel: string;
  private readonly baseUrl: string;
  private readonly fetchFn: ProviderFetchFn;

  constructor(config: OllamaProviderConfig = {}) {
    const rawBaseUrl =
      config.baseUrl?.trim() ||
      process.env.OLLAMA_BASE_URL?.trim() ||
      DEFAULT_OLLAMA_BASE_URL;
    this.baseUrl = rawBaseUrl.replace(/\/+$/, "");
    this.defaultModel =
      config.defaultModel?.trim() ||
      process.env.OLLAMA_MODEL?.trim() ||
      DEFAULT_OLLAMA_MODEL;
    this.fetchFn = config.fetchFn ?? getDefaultFetch();
  }

  async generateJson(params: GenerateJsonParams): Promise<GenerateJsonResult> {
    const model = params.model.trim() || this.defaultModel;
    const url = `${this.baseUrl}/api/chat`;

    const sendOllamaRequest = (format: unknown) =>
      performProviderFetch(
        this.fetchFn,
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            stream: false,
            format,
            messages: [
              { role: "system", content: params.systemPrompt },
              { role: "user", content: params.userPrompt },
            ],
          }),
        },
        params.timeoutMs,
        this.label,
        [],
        params.signal
      );

    let response = await sendOllamaRequest(params.jsonSchema ?? "json");
    if (response.status === 400 && params.jsonSchema) {
      await response.body?.cancel().catch(() => undefined);
      response = await sendOllamaRequest("json");
    }

    const payload = await readResponseJson<OllamaChatResponse>(
      response,
      this.label,
      [],
      params.maxOutputBytes
    );
    const rawText = payload.message?.content ?? "";
    if (!rawText.trim()) {
      throw new ProviderError(
        "Local Ollama returned an empty message content.",
        502,
        "OLLAMA_EMPTY_RESPONSE",
        true
      );
    }

    assertOutputWithinByteLimit(rawText, params.maxOutputBytes, this.label);

    const promptTokens =
      typeof payload.prompt_eval_count === "number"
        ? payload.prompt_eval_count
        : undefined;
    const completionTokens =
      typeof payload.eval_count === "number" ? payload.eval_count : undefined;
    const hasUsage =
      promptTokens !== undefined || completionTokens !== undefined;

    const usage: UsageMetadata = hasUsage
      ? {
          available: true,
          ...(promptTokens !== undefined ? { promptTokens } : {}),
          ...(completionTokens !== undefined ? { completionTokens } : {}),
          totalTokens: (promptTokens ?? 0) + (completionTokens ?? 0),
          estimatedCostUsd: 0,
          note: "Local Ollama token usage reported (0 API cost).",
        }
      : {
          available: false,
          estimatedCostUsd: 0,
          note: "Local Ollama omitted token usage counts (0 API cost).",
        };

    return {
      rawText,
      modelId: payload.model?.trim() || model,
      usage,
    };
  }
}

export interface OpenAICompatibleProviderConfig {
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly defaultModel?: string;
  readonly fetchFn?: ProviderFetchFn;
}

interface OpenAIChatCompletionResponse {
  readonly model?: string;
  readonly choices?: ReadonlyArray<{
    readonly message?: {
      readonly content?: string | null;
    };
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly total_tokens?: number;
  };
}

/**
 * OpenAI-compatible chat completions provider (Groq, Together, OpenRouter, vLLM, etc.)
 * with automatic fallback from `json_schema` to `json_object` on HTTP 400 schema rejection.
 */
export class OpenAICompatibleProvider implements ContentModelProvider {
  readonly id = "openai-compatible" as const;
  readonly label = "OpenAI-Compatible Endpoint";
  readonly defaultModel: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchFn: ProviderFetchFn;

  constructor(config: OpenAICompatibleProviderConfig = {}) {
    const rawBaseUrl =
      config.baseUrl?.trim() || process.env.OPENAI_COMPAT_BASE_URL?.trim() || "";
    const apiKey =
      config.apiKey?.trim() || process.env.OPENAI_COMPAT_API_KEY?.trim() || "";

    if (!rawBaseUrl || !apiKey) {
      throw new ProviderError(
        "OpenAI-compatible provider is missing OPENAI_COMPAT_BASE_URL or OPENAI_COMPAT_API_KEY.",
        400,
        "PROVIDER_NOT_CONFIGURED",
        false,
        [apiKey]
      );
    }

    this.baseUrl = rawBaseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.defaultModel =
      config.defaultModel?.trim() ||
      process.env.OPENAI_COMPAT_MODEL?.trim() ||
      DEFAULT_OPENAI_COMPAT_MODEL;
    this.fetchFn = config.fetchFn ?? getDefaultFetch();
  }

  private getCompletionsEndpoint(): string {
    return this.baseUrl.endsWith("/chat/completions")
      ? this.baseUrl
      : `${this.baseUrl}/chat/completions`;
  }

  private async sendCompletionRequest(
    model: string,
    params: GenerateJsonParams,
    responseFormat: Record<string, unknown>
  ): Promise<Response> {
    return performProviderFetch(
      this.fetchFn,
      this.getCompletionsEndpoint(),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: responseFormat,
          messages: [
            { role: "system", content: params.systemPrompt },
            { role: "user", content: params.userPrompt },
          ],
        }),
      },
      params.timeoutMs,
      this.label,
      [this.apiKey],
      params.signal
    );
  }

  async generateJson(params: GenerateJsonParams): Promise<GenerateJsonResult> {
    const model = params.model.trim() || this.defaultModel;

    let response: Response;
    if (params.jsonSchema) {
      response = await this.sendCompletionRequest(model, params, {
        type: "json_schema",
        json_schema: {
          name: "archverse_structured_output",
          strict: true,
          schema: params.jsonSchema,
        },
      });

      // Some OpenAI-compatible servers reject `json_schema` with HTTP 400; fall back to `json_object`.
      if (response.status === 400) {
        await response.body?.cancel().catch(() => undefined);
        response = await this.sendCompletionRequest(model, params, {
          type: "json_object",
        });
      }
    } else {
      response = await this.sendCompletionRequest(model, params, {
        type: "json_object",
      });
    }

    const payload = await readResponseJson<OpenAIChatCompletionResponse>(
      response,
      this.label,
      [this.apiKey],
      params.maxOutputBytes
    );

    const firstChoice = payload.choices?.[0];
    const rawText = firstChoice?.message?.content ?? "";
    if (!rawText.trim()) {
      throw new ProviderError(
        "OpenAI-compatible endpoint returned an empty completion.",
        502,
        "OPENAI_COMPAT_EMPTY_RESPONSE",
        true,
        [this.apiKey]
      );
    }

    assertOutputWithinByteLimit(rawText, params.maxOutputBytes, this.label);

    const promptTokens =
      typeof payload.usage?.prompt_tokens === "number"
        ? payload.usage.prompt_tokens
        : undefined;
    const completionTokens =
      typeof payload.usage?.completion_tokens === "number"
        ? payload.usage.completion_tokens
        : undefined;
    const totalTokens =
      typeof payload.usage?.total_tokens === "number"
        ? payload.usage.total_tokens
        : promptTokens !== undefined || completionTokens !== undefined
          ? (promptTokens ?? 0) + (completionTokens ?? 0)
          : undefined;

    const hasUsage =
      promptTokens !== undefined ||
      completionTokens !== undefined ||
      totalTokens !== undefined;

    const usage: UsageMetadata = hasUsage
      ? {
          available: true,
          ...(promptTokens !== undefined ? { promptTokens } : {}),
          ...(completionTokens !== undefined ? { completionTokens } : {}),
          ...(totalTokens !== undefined ? { totalTokens } : {}),
          note: "Token usage reported by OpenAI-compatible endpoint.",
        }
      : {
          available: false,
          note: "OpenAI-compatible endpoint omitted usage metadata.",
        };

    return {
      rawText,
      modelId: payload.model?.trim() || model,
      usage,
    };
  }
}

export interface GeminiRestProviderConfig {
  readonly apiKey?: string;
  readonly defaultModel?: string;
  readonly fetchFn?: ProviderFetchFn;
}

interface GeminiGenerateContentResponse {
  readonly modelVersion?: string;
  readonly candidates?: ReadonlyArray<{
    readonly finishReason?: string;
    readonly content?: {
      readonly parts?: ReadonlyArray<{
        readonly text?: string;
      }>;
    };
  }>;
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly totalTokenCount?: number;
  };
}

/**
 * Google Gemini REST `generateContent` provider authenticating via the
 * `x-goog-api-key` header and enforcing OpenAPI 3.0 `responseSchema`.
 */
export class GeminiRestProvider implements ContentModelProvider {
  readonly id = "gemini" as const;
  readonly label = "Google Gemini REST";
  readonly defaultModel: string;
  private readonly apiKey: string;
  private readonly fetchFn: ProviderFetchFn;

  constructor(config: GeminiRestProviderConfig = {}) {
    const apiKey =
      config.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim() || "";
    if (!apiKey) {
      throw new ProviderError(
        "Gemini REST provider is missing GEMINI_API_KEY.",
        400,
        "PROVIDER_NOT_CONFIGURED",
        false
      );
    }

    this.apiKey = apiKey;
    this.defaultModel =
      config.defaultModel?.trim() ||
      process.env.GEMINI_MODEL?.trim() ||
      DEFAULT_GEMINI_MODEL;
    this.fetchFn = config.fetchFn ?? getDefaultFetch();
  }

  async generateJson(params: GenerateJsonParams): Promise<GenerateJsonResult> {
    const normalizedModel = (params.model.trim() || this.defaultModel).replace(
      /^models\//,
      ""
    );
    const url = `${GEMINI_API_BASE_URL}/${encodeURIComponent(normalizedModel)}:generateContent`;

    const sendGeminiRequest = async (includeSchema: boolean): Promise<Response> => {
      const generationConfig: Record<string, unknown> = {
        responseMimeType: "application/json",
      };
      if (includeSchema && params.openApiSchema) {
        generationConfig.responseSchema = params.openApiSchema;
      }

      return performProviderFetch(
        this.fetchFn,
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: params.systemPrompt }],
            },
            contents: [
              {
                role: "user",
                parts: [{ text: params.userPrompt }],
              },
            ],
            generationConfig,
          }),
        },
        params.timeoutMs,
        this.label,
        [this.apiKey],
        params.signal
      );
    };

    let response = await sendGeminiRequest(Boolean(params.openApiSchema));
    if (response.status === 400 && params.openApiSchema) {
      await response.body?.cancel().catch(() => undefined);
      response = await sendGeminiRequest(false);
    }

    const payload = await readResponseJson<GeminiGenerateContentResponse>(
      response,
      this.label,
      [this.apiKey],
      params.maxOutputBytes
    );

    const firstCandidate = payload.candidates?.[0];
    const rawText =
      firstCandidate?.content?.parts
        ?.map((part) => part.text ?? "")
        .join("") ?? "";

    if (!rawText.trim()) {
      const reason = firstCandidate?.finishReason ?? "UNKNOWN";
      const isSafetyBlocked = reason === "SAFETY" || reason === "RECITATION";
      throw new ProviderError(
        `Gemini returned an empty candidate response (finishReason: ${reason}).`,
        isSafetyBlocked ? 422 : 502,
        "GEMINI_EMPTY_RESPONSE",
        !isSafetyBlocked,
        [this.apiKey]
      );
    }

    assertOutputWithinByteLimit(rawText, params.maxOutputBytes, this.label);

    const promptTokens =
      typeof payload.usageMetadata?.promptTokenCount === "number"
        ? payload.usageMetadata.promptTokenCount
        : undefined;
    const completionTokens =
      typeof payload.usageMetadata?.candidatesTokenCount === "number"
        ? payload.usageMetadata.candidatesTokenCount
        : undefined;
    const totalTokens =
      typeof payload.usageMetadata?.totalTokenCount === "number"
        ? payload.usageMetadata.totalTokenCount
        : promptTokens !== undefined || completionTokens !== undefined
          ? (promptTokens ?? 0) + (completionTokens ?? 0)
          : undefined;

    const hasUsage =
      promptTokens !== undefined ||
      completionTokens !== undefined ||
      totalTokens !== undefined;

    const usage: UsageMetadata = hasUsage
      ? {
          available: true,
          ...(promptTokens !== undefined ? { promptTokens } : {}),
          ...(completionTokens !== undefined ? { completionTokens } : {}),
          ...(totalTokens !== undefined ? { totalTokens } : {}),
          note: "Token usage reported by Gemini REST API.",
        }
      : {
          available: false,
          note: "Gemini REST API omitted usageMetadata.",
        };

    return {
      rawText,
      modelId: payload.modelVersion?.trim() || normalizedModel,
      usage,
    };
  }
}

/**
 * Lists safe provider availability metadata without exposing API keys, URLs, or headers.
 */
export function listProviderStatuses(
  env: Readonly<Record<string, string | undefined>> = process.env
): ProviderStatusInfo[] {
  const ollamaDefaultModel =
    env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;
  const openAiDefaultModel =
    env.OPENAI_COMPAT_MODEL?.trim() || DEFAULT_OPENAI_COMPAT_MODEL;
  const geminiDefaultModel =
    env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  const ollamaConfigured = Boolean(
    env.OLLAMA_BASE_URL?.trim() || env.OLLAMA_MODEL?.trim()
  );
  const openAiConfigured = Boolean(
    env.OPENAI_COMPAT_BASE_URL?.trim() && env.OPENAI_COMPAT_API_KEY?.trim()
  );
  const geminiConfigured = Boolean(env.GEMINI_API_KEY?.trim());

  return [
    {
      id: "mock",
      label: "Deterministic Offline Mock",
      configured: true,
      defaultModel: DEFAULT_MOCK_MODEL,
      availableModels: [DEFAULT_MOCK_MODEL],
      freeTierNote: "Always available offline at zero API cost.",
    },
    {
      id: "ollama",
      label: "Local Ollama",
      configured: ollamaConfigured,
      defaultModel: ollamaDefaultModel,
      availableModels: Array.from(
        new Set([ollamaDefaultModel, "qwen2.5:14b", "llama3.1:8b"])
      ),
      freeTierNote:
        "Runs locally via Ollama at zero API cost (requires local Ollama daemon).",
    },
    {
      id: "openai-compatible",
      label: "OpenAI-Compatible Endpoint",
      configured: openAiConfigured,
      defaultModel: openAiDefaultModel,
      availableModels: Array.from(
        new Set([
          openAiDefaultModel,
          "llama-3.3-70b-versatile",
          "qwen-2.5-32b",
        ])
      ),
      freeTierNote:
        "Compatible with free-tier OpenAI-style endpoints (e.g. Groq, OpenRouter) using your own key.",
    },
    {
      id: "gemini",
      label: "Google Gemini REST",
      configured: geminiConfigured,
      defaultModel: geminiDefaultModel,
      availableModels: Array.from(
        new Set([geminiDefaultModel, "gemini-2.5-flash", "gemini-2.5-pro"])
      ),
      freeTierNote:
        "Uses Google AI Studio free/metered tier via GEMINI_API_KEY.",
    },
  ];
}

/**
 * Resolves a configured `ContentModelProvider`. Defaults cleanly to `"mock"`
 * when no real provider is configured; throws a configuration `ProviderError`
 * if an unconfigured real provider requiring credentials is explicitly requested.
 */
export function resolveModelProvider(
  preferred?: AIProviderId,
  options: ProviderResolutionOptions = {}
): ContentModelProvider {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn;

  if (preferred === "mock") {
    return new MockProvider();
  }

  if (preferred === "ollama") {
    return new OllamaProvider({
      baseUrl: env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_BASE_URL,
      defaultModel: env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL,
      fetchFn,
    });
  }

  if (preferred === "openai-compatible") {
    return new OpenAICompatibleProvider({
      baseUrl: env.OPENAI_COMPAT_BASE_URL?.trim(),
      apiKey: env.OPENAI_COMPAT_API_KEY?.trim(),
      defaultModel:
        env.OPENAI_COMPAT_MODEL?.trim() || DEFAULT_OPENAI_COMPAT_MODEL,
      fetchFn,
    });
  }

  if (preferred === "gemini") {
    return new GeminiRestProvider({
      apiKey: env.GEMINI_API_KEY?.trim(),
      defaultModel: env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
      fetchFn,
    });
  }

  if (preferred !== undefined) {
    throw new ProviderError(
      `Unsupported AI provider "${String(preferred)}".`,
      400,
      "UNKNOWN_PROVIDER",
      false
    );
  }

  if (env.GEMINI_API_KEY?.trim()) {
    return new GeminiRestProvider({
      apiKey: env.GEMINI_API_KEY.trim(),
      defaultModel: env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
      fetchFn,
    });
  }

  if (
    env.OPENAI_COMPAT_BASE_URL?.trim() &&
    env.OPENAI_COMPAT_API_KEY?.trim()
  ) {
    return new OpenAICompatibleProvider({
      baseUrl: env.OPENAI_COMPAT_BASE_URL.trim(),
      apiKey: env.OPENAI_COMPAT_API_KEY.trim(),
      defaultModel:
        env.OPENAI_COMPAT_MODEL?.trim() || DEFAULT_OPENAI_COMPAT_MODEL,
      fetchFn,
    });
  }

  if (env.OLLAMA_BASE_URL?.trim() || env.OLLAMA_MODEL?.trim()) {
    return new OllamaProvider({
      baseUrl: env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_BASE_URL,
      defaultModel: env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL,
      fetchFn,
    });
  }

  return new MockProvider();
}
