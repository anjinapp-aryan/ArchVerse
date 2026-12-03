import { z } from "zod";
import type { AIProviderId, UsageMetadata } from "@/engine/factory/factoryTypes";
import { findUnsafeStringsInPayload } from "@/engine/factory/sanitizer";
import { recordAiProviderCall } from "@/server/observability";
import {
  type ContentModelProvider,
  ProviderError,
  resolveModelProvider,
} from "./providers";

export const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024;
export const DEFAULT_GENERATION_TIMEOUT_MS = 45_000;
const MAX_BOUNDED_RETRIES = 5;

export interface GenerationRequest<T> {
  readonly providerId?: AIProviderId;
  readonly model?: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly schemaName: string;
  readonly schema: z.ZodType<T>;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly mockSeed?: number;
}

export interface GenerationResponse<T> {
  readonly data: T;
  readonly providerId: AIProviderId;
  readonly modelId: string;
  readonly usage: UsageMetadata;
  readonly rawJsonBytes: number;
  readonly repairAttempts: number;
}

export interface GenerateStructuredOptions<T> {
  readonly providerOverride?: ContentModelProvider;
  readonly mockBuilder?: (seed: number) => T | unknown;
  readonly maxRetries?: number;
  readonly transientRetryDelayMs?: number;
  readonly signal?: AbortSignal;
}

function stripOpenApiDisallowedKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripOpenApiDisallowedKeys(item));
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(obj)) {
      if (
        key === "$schema" ||
        key === "additionalProperties" ||
        key === "prefixItems" ||
        key === "additionalItems"
      ) {
        continue;
      }
      cleaned[key] = stripOpenApiDisallowedKeys(entry);
    }
    if (Array.isArray(obj.prefixItems)) {
      cleaned.type = "array";
      cleaned.minItems = obj.prefixItems.length;
      cleaned.maxItems = obj.prefixItems.length;
      cleaned.items = stripOpenApiDisallowedKeys(obj.prefixItems[0] ?? {});
    }
    return cleaned;
  }
  return value;
}

/**
 * Converts a Zod schema into an OpenAPI 3.0 response schema compatible with
 * Gemini `generationConfig.responseSchema` by recursively stripping `$schema`
 * and `additionalProperties`.
 */
export function toOpenApiResponseSchema<T>(
  schema: z.ZodType<T>
): Record<string, unknown> {
  const raw = z.toJSONSchema(schema, {
    target: "openapi-3.0",
    unrepresentable: "any",
  });
  const stripped = stripOpenApiDisallowedKeys(raw);
  if (
    stripped !== null &&
    typeof stripped === "object" &&
    !Array.isArray(stripped)
  ) {
    return stripped as Record<string, unknown>;
  }
  return {};
}

function toProviderJsonSchema<T>(schema: z.ZodType<T>): Record<string, unknown> {
  const raw = z.toJSONSchema(schema, {
    unrepresentable: "any",
  }) as Record<string, unknown>;
  const { $schema: _omitted, ...rest } = raw;
  return rest;
}

/**
 * Extracts a JSON payload string from raw model output, unwrapping markdown
 * code fences cleanly and enforcing the byte size limit.
 */
export function extractJsonString(
  rawText: string,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES
): string {
  const rawBytes = Buffer.byteLength(rawText, "utf8");
  if (rawBytes > maxOutputBytes) {
    throw new ProviderError(
      `Model output exceeded maximum allowed size (${rawBytes} > ${maxOutputBytes} bytes).`,
      413,
      "OUTPUT_TOO_LARGE",
      false
    );
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new ProviderError(
      "Model returned an empty response instead of JSON.",
      502,
      "EMPTY_JSON_OUTPUT",
      true
    );
  }

  // Unwrap outer markdown code fence when the response begins with ```.
  if (trimmed.startsWith("```")) {
    const firstNewline = trimmed.indexOf("\n");
    const lastFence = trimmed.lastIndexOf("```");
    if (firstNewline !== -1 && lastFence > firstNewline) {
      const unwrapped = trimmed.slice(firstNewline + 1, lastFence).trim();
      if (unwrapped) {
        return unwrapped;
      }
    }
  }

  // Already starts like JSON; return directly so embedded backticks inside strings stay intact.
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return trimmed;
  }

  // Handle prose wrapping a fenced JSON block.
  const fencedStart = trimmed.search(/```(?:json)?\s*\r?\n/i);
  if (fencedStart !== -1) {
    const lineEnd = trimmed.indexOf("\n", fencedStart);
    const lastFence = trimmed.lastIndexOf("```");
    if (lineEnd !== -1 && lastFence > lineEnd) {
      const inner = trimmed.slice(lineEnd + 1, lastFence).trim();
      if (inner) {
        return inner;
      }
    }
  }

  // Fallback: locate outermost JSON object or array delimiters around commentary.
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1).trim();
  }

  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return trimmed.slice(firstBracket, lastBracket + 1).trim();
  }

  return trimmed;
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "root";
      return `- ${path}: ${issue.message}`;
    })
    .join("\n");
}

function buildRepairPrompt(
  originalPrompt: string,
  schemaName: string,
  attempt: number,
  maxRetries: number,
  validationFeedback: string
): string {
  return [
    originalPrompt,
    "",
    `[VALIDATION REPAIR ATTEMPT ${attempt}/${maxRetries}]`,
    `Your previous response did not satisfy schema "${schemaName}" or safety constraints.`,
    "Return ONLY a single valid JSON payload fixing the errors below. Do not include HTML tags, script tags, event handlers, unsafe URIs, or markdown prose.",
    validationFeedback,
  ].join("\n");
}

/**
 * Generates a schema-validated, sanitized structured object from the selected
 * AI provider. Skips external calls when `provider.id === "mock"` and a
 * `mockBuilder` is provided, and performs bounded repair retries on parse,
 * safety, or Zod validation failures.
 */
export async function generateStructuredObject<T>(
  request: GenerationRequest<T>,
  options: GenerateStructuredOptions<T> = {}
): Promise<GenerationResponse<T>> {
  const provider =
    options.providerOverride ?? resolveModelProvider(request.providerId);
  const model = request.model?.trim() || provider.defaultModel;
  const timeoutMs = request.timeoutMs ?? DEFAULT_GENERATION_TIMEOUT_MS;
  const maxOutputBytes = request.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const maxRetries = Math.max(
    0,
    Math.min(options.maxRetries ?? 2, MAX_BOUNDED_RETRIES)
  );
  const mockSeed = request.mockSeed ?? 0;

  if (provider.id === "mock" && options.mockBuilder) {
    const builtPayload = options.mockBuilder(mockSeed);
    const unsafePaths = findUnsafeStringsInPayload(builtPayload);
    if (unsafePaths.length > 0) {
      throw new ProviderError(
        `Mock payload for "${request.schemaName}" contains unsafe markup or script syntax at: ${unsafePaths.join(", ")}.`,
        422,
        "UNSAFE_GENERATED_CONTENT",
        false
      );
    }

    const validated = request.schema.parse(builtPayload);
    const serialized = JSON.stringify(validated);
    const rawJsonBytes = Buffer.byteLength(serialized, "utf8");
    if (rawJsonBytes > maxOutputBytes) {
      throw new ProviderError(
        `Mock output exceeded maximum byte limit (${rawJsonBytes} > ${maxOutputBytes} bytes).`,
        413,
        "OUTPUT_TOO_LARGE",
        false
      );
    }

    return {
      data: validated,
      providerId: provider.id,
      modelId: model,
      usage: {
        available: false,
        note: "Deterministic offline mock provider (0 API cost).",
      },
      rawJsonBytes,
      repairAttempts: 0,
    };
  }

  const jsonSchema = toProviderJsonSchema(request.schema);
  const openApiSchema = toOpenApiResponseSchema(request.schema);
  const transientRetryDelayMs =
    options?.transientRetryDelayMs !== undefined
      ? Math.max(0, options.transientRetryDelayMs)
      : 150;

  let lastValidationFeedback = "";

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const effectiveUserPrompt =
      attempt === 0
        ? request.userPrompt
        : buildRepairPrompt(
            request.userPrompt,
            request.schemaName,
            attempt,
            maxRetries,
            lastValidationFeedback
          );

    let providerResult: Awaited<ReturnType<ContentModelProvider["generateJson"]>>;
    const callStartedMs = performance.now();
    try {
      providerResult = await provider.generateJson({
        model,
        systemPrompt: request.systemPrompt,
        userPrompt: effectiveUserPrompt,
        jsonSchema,
        openApiSchema,
        timeoutMs,
        maxOutputBytes,
        signal: options.signal,
      });
      recordAiProviderCall({
        providerId: provider.id,
        modelId: providerResult.modelId,
        durationMs: performance.now() - callStartedMs,
        success: true,
      });
    } catch (error) {
      const errCode =
        error instanceof ProviderError ? error.code : "PROVIDER_UNHANDLED";
      recordAiProviderCall({
        providerId: provider.id,
        modelId: model,
        durationMs: performance.now() - callStartedMs,
        success: false,
        errorCode: errCode,
      });
      if (options.signal?.aborted) {
        throw error;
      }
      if (
        error instanceof ProviderError &&
        error.retryable &&
        attempt < maxRetries
      ) {
        lastValidationFeedback = error.message;
        if (transientRetryDelayMs > 0) {
          await new Promise((resolve) =>
            setTimeout(resolve, transientRetryDelayMs * (attempt + 1))
          );
        }
        continue;
      }
      throw error;
    }

    let extractedJson: string;
    try {
      extractedJson = extractJsonString(providerResult.rawText, maxOutputBytes);
    } catch (error) {
      if (error instanceof ProviderError && error.code === "OUTPUT_TOO_LARGE") {
        throw error;
      }
      lastValidationFeedback =
        error instanceof Error ? error.message : "Empty or invalid output.";
      if (attempt < maxRetries) {
        continue;
      }
      if (error instanceof ProviderError) {
        throw error;
      }
      throw new ProviderError(
        `Failed to extract JSON for "${request.schemaName}": ${lastValidationFeedback}`,
        502,
        "INVALID_JSON_OUTPUT",
        false
      );
    }

    const rawJsonBytes = Buffer.byteLength(extractedJson, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(extractedJson);
    } catch (error) {
      const parseMessage =
        error instanceof Error ? error.message : "Malformed JSON";
      lastValidationFeedback = `JSON parse error: ${parseMessage}`;
      if (attempt < maxRetries) {
        continue;
      }
      throw new ProviderError(
        `Model produced invalid JSON for "${request.schemaName}" after ${attempt + 1} attempt(s): ${parseMessage}`,
        422,
        "JSON_PARSE_FAILED",
        false
      );
    }

    const unsafePaths = findUnsafeStringsInPayload(parsed);
    if (unsafePaths.length > 0) {
      lastValidationFeedback = `Unsafe markup, script, or URI scheme detected at: ${unsafePaths.join(", ")}`;
      if (attempt < maxRetries) {
        continue;
      }
      throw new ProviderError(
        `Generated content for "${request.schemaName}" rejected due to unsafe markup at: ${unsafePaths.join(", ")}.`,
        422,
        "UNSAFE_GENERATED_CONTENT",
        false
      );
    }

    const validation = request.schema.safeParse(parsed);
    if (!validation.success) {
      lastValidationFeedback = formatZodIssues(validation.error);
      if (attempt < maxRetries) {
        continue;
      }
      throw new ProviderError(
        `Schema validation failed for "${request.schemaName}" after ${attempt + 1} attempt(s):\n${lastValidationFeedback}`,
        422,
        "SCHEMA_VALIDATION_FAILED",
        false
      );
    }

    return {
      data: validation.data,
      providerId: provider.id,
      modelId: providerResult.modelId,
      usage: providerResult.usage,
      rawJsonBytes,
      repairAttempts: attempt,
    };
  }

  throw new ProviderError(
    `Structured generation exhausted retry budget for "${request.schemaName}".`,
    422,
    "SCHEMA_VALIDATION_FAILED",
    false
  );
}
