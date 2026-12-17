import type { ArchitectureDocument } from "@/engine/workbench/workbenchTypes";

export interface ArchitectureSummaryDTO {
  readonly id: string;
  readonly name: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly templateId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export class WorkbenchApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "WorkbenchApiError";
    this.status = status;
    this.code = code;
  }
}

const BASE = "/api/workbench/architectures";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new WorkbenchApiError("Network error. Check your connection and try again.", 0);
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const obj = (payload ?? {}) as { error?: unknown; code?: unknown };
    throw new WorkbenchApiError(
      typeof obj.error === "string" ? obj.error : `Request failed (${response.status}).`,
      response.status,
      typeof obj.code === "string" ? obj.code : undefined
    );
  }
  return payload as T;
}

export async function listArchitectures(): Promise<ArchitectureSummaryDTO[]> {
  const data = await request<{ architectures: ArchitectureSummaryDTO[] }>(BASE);
  return data.architectures;
}

export async function getArchitecture(id: string): Promise<ArchitectureDocument> {
  const data = await request<{ document: ArchitectureDocument }>(`${BASE}/${encodeURIComponent(id)}`);
  return data.document;
}

/** Create-or-update the caller's own architecture; returns the stored document. */
export async function saveArchitecture(document: ArchitectureDocument): Promise<ArchitectureDocument> {
  const data = await request<{ document: ArchitectureDocument }>(BASE, {
    method: "POST",
    body: JSON.stringify({ document }),
  });
  return data.document;
}

export async function removeArchitecture(id: string): Promise<void> {
  await request<{ ok: true }>(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
}
