import type { ExperimentListItem, ExperimentRecord } from "@/engine/workbench/experiments/experimentTypes";
import { WorkbenchApiError } from "./workbenchApi";

const BASE = "/api/workbench/experiments";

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

export async function listExperiments(): Promise<ExperimentListItem[]> {
  const data = await request<{ experiments: ExperimentListItem[] }>(BASE);
  return data.experiments;
}

export async function getExperiment(id: string): Promise<ExperimentRecord> {
  const data = await request<{ record: ExperimentRecord }>(`${BASE}/${encodeURIComponent(id)}`);
  return data.record;
}

/** Create-or-update the caller's own experiment; returns the stored record. */
export async function saveExperiment(record: ExperimentRecord): Promise<ExperimentRecord> {
  const data = await request<{ record: ExperimentRecord }>(BASE, {
    method: "POST",
    body: JSON.stringify({ record }),
  });
  return data.record;
}

export async function deleteExperiment(id: string): Promise<void> {
  await request<{ ok: true }>(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
}
