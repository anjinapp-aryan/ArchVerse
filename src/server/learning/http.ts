import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  getOrCreateRequestId,
  logError,
  recordAuthFailure,
  recordRateLimitHit,
} from "@/server/observability";
import { RateLimitError } from "@/server/security/rateLimiter";
import { AuthError } from "./auth";
import { ServiceError } from "./learningService";

export const DEFAULT_MAX_JSON_BODY_BYTES = 256 * 1024;

export interface HandleRouteErrorContext {
  readonly route?: string;
  readonly request?: Request;
  readonly requestId?: string;
}

export function jsonNoStore<T>(
  data: T,
  init?: ResponseInit
): NextResponse<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "no-store");
  }
  return NextResponse.json(data, {
    ...init,
    headers,
  });
}

function createPayloadTooLargeError(): ServiceError {
  return new ServiceError(
    "Request body exceeds maximum allowed size.",
    413,
    "PAYLOAD_TOO_LARGE"
  );
}

async function readBoundedText(
  request: Request,
  maxBytes: number
): Promise<string> {
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const trimmed = rawContentLength.trim();
    if (trimmed.length > 0) {
      const parsedLength = Number(trimmed);
      if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
        throw createPayloadTooLargeError();
      }
    }
  }

  if (request.body && typeof request.body.getReader === "function") {
    const reader = request.body.getReader();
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
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw createPayloadTooLargeError();
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(chunks, totalBytes).toString("utf8");
  }

  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw createPayloadTooLargeError();
  }
  return text;
}

/**
 * Parses a JSON request body while enforcing a strict UTF-8 byte-size ceiling
 * (`413 PAYLOAD_TOO_LARGE` when exceeded, `400 INVALID_JSON` on parse failure).
 */
export async function readJsonBody(
  request: Request,
  maxBytes = DEFAULT_MAX_JSON_BODY_BYTES
): Promise<unknown> {
  const safeMaxBytes =
    Number.isFinite(maxBytes) && maxBytes > 0
      ? Math.trunc(maxBytes)
      : DEFAULT_MAX_JSON_BODY_BYTES;

  let rawText: string;
  try {
    rawText = await readBoundedText(request, safeMaxBytes);
  } catch (error) {
    if (error instanceof ServiceError) {
      throw error;
    }
    throw new ServiceError(
      "Request body must be valid JSON.",
      400,
      "INVALID_JSON"
    );
  }

  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw new ServiceError(
      "Request body must be valid JSON.",
      400,
      "INVALID_JSON"
    );
  }
}

/**
 * Parses an optional JSON request body while enforcing `maxBytes` (`413 PAYLOAD_TOO_LARGE`).
 * Returns `{}` when the body is empty or whitespace-only.
 */
export async function readOptionalJsonBody(
  request: Request,
  maxBytes = DEFAULT_MAX_JSON_BODY_BYTES
): Promise<unknown> {
  const safeMaxBytes =
    Number.isFinite(maxBytes) && maxBytes > 0
      ? Math.trunc(maxBytes)
      : DEFAULT_MAX_JSON_BODY_BYTES;

  let rawText: string;
  try {
    rawText = await readBoundedText(request, safeMaxBytes);
  } catch (error) {
    if (error instanceof ServiceError) {
      throw error;
    }
    throw new ServiceError(
      "Request body must be valid JSON.",
      400,
      "INVALID_JSON"
    );
  }

  if (!rawText.trim()) {
    return {};
  }

  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw new ServiceError(
      "Request body must be valid JSON.",
      400,
      "INVALID_JSON"
    );
  }
}

function resolveRouteLabel(context?: HandleRouteErrorContext): string | undefined {
  if (context?.route) {
    return context.route;
  }
  if (!context?.request) {
    return undefined;
  }
  try {
    return new URL(context.request.url).pathname;
  } catch {
    return undefined;
  }
}

function resolveRequestId(context?: HandleRouteErrorContext): string | undefined {
  if (context?.requestId) {
    return context.requestId;
  }
  if (context?.request) {
    return getOrCreateRequestId(context.request);
  }
  return undefined;
}

export function handleRouteError(
  error: unknown,
  context?: HandleRouteErrorContext
): NextResponse {
  const route = resolveRouteLabel(context);
  const requestId = resolveRequestId(context);

  if (error instanceof RateLimitError) {
    recordRateLimitHit({ scope: error.scope, route });
    return jsonNoStore(
      {
        error: error.message,
        code: error.code,
        retryAfterSec: error.retryAfterSec,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(error.retryAfterSec),
        },
      }
    );
  }

  if (error instanceof AuthError) {
    recordAuthFailure({ reason: error.code, route });
    if (error.status >= 500) {
      logError("auth_configuration_error", {
        requestId,
        route,
        status: error.status,
        code: error.code,
        error,
      });
    }
    return jsonNoStore(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  if (error instanceof ServiceError) {
    if (error.status >= 500) {
      logError("service_route_error", {
        requestId,
        route,
        status: error.status,
        code: error.code,
        error,
      });
    }
    return jsonNoStore(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  if (error instanceof ZodError) {
    return jsonNoStore(
      {
        error: error.issues[0]?.message ?? "Validation failed.",
        code: "VALIDATION_ERROR",
        issues: error.issues,
      },
      { status: 400 }
    );
  }

  logError("unhandled_route_error", {
    requestId,
    route,
    error,
  });
  return jsonNoStore(
    { error: "Internal server error.", code: "INTERNAL_ERROR" },
    { status: 500 }
  );
}
