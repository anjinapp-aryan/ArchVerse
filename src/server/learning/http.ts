import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "./auth";
import { ServiceError } from "./learningService";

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

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ServiceError(
      "Request body must be valid JSON.",
      400,
      "INVALID_JSON"
    );
  }
}

export function handleRouteError(error: unknown): NextResponse {
  if (error instanceof AuthError) {
    return jsonNoStore(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  if (error instanceof ServiceError) {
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

  console.error("[ArchVerse Learning API] Unexpected route error:", error);
  return jsonNoStore(
    { error: "Internal server error.", code: "INTERNAL_ERROR" },
    { status: 500 }
  );
}
