import { parseArchitectureDocument, serializeArchitecture } from "../serialization";
import type { ArchitectureDocument } from "../workbenchTypes";
import {
  EXPERIMENT_LIMITS,
  EXPERIMENT_SCHEMA_VERSION,
  ExperimentRecordSchema,
  type ExperimentListItem,
  type ExperimentRecord,
} from "./experimentTypes";

/** Pure (no DOM, no Three.js). Validation at every untrusted boundary. */

export type ParseExperimentResult =
  | { readonly ok: true; readonly record: ExperimentRecord }
  | { readonly ok: false; readonly errors: readonly string[] };

const MAX_ERRORS = 20;

function fail(errors: string[]): ParseExperimentResult {
  return { ok: false, errors: errors.slice(0, MAX_ERRORS) };
}

function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "experiment";
  return path
    .map((part) => (typeof part === "number" ? `[${part}]` : String(part)))
    .join(".")
    .replace(/\.\[/g, "[");
}

function sortKeys<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, value[key]])
  ) as T;
}

/**
 * Validates untrusted data into an ExperimentRecord. Both architecture
 * snapshots are additionally re-parsed by the Phase 12 semantic parser
 * (duplicate ids, dangling edges, reserved ids, config bounds).
 */
export function parseExperimentRecord(raw: unknown): ParseExperimentResult {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return fail(["The file must contain a single experiment object."]);
  }
  const version = (raw as Record<string, unknown>).schemaVersion;
  if (version !== EXPERIMENT_SCHEMA_VERSION) {
    return fail([
      `Unsupported schema version ${typeof version === "undefined" ? "(missing)" : String(version)}; this ArchVerse supports version ${EXPERIMENT_SCHEMA_VERSION}.`,
    ]);
  }
  const parsed = ExperimentRecordSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(
      parsed.error.issues.map((issue) => {
        const extra =
          issue.code === "unrecognized_keys"
            ? `: ${(issue as { keys?: string[] }).keys?.join(", ") ?? ""}`
            : "";
        return `${formatPath(issue.path)}: ${issue.message}${extra}`;
      })
    );
  }
  const data = parsed.data;
  const errors: string[] = [];

  const baseline = parseArchitectureDocument(data.baseline);
  if (!baseline.ok) errors.push(...baseline.errors.map((e) => `baseline: ${e}`));
  let variant: ArchitectureDocument | undefined;
  if (data.variant !== undefined) {
    const v = parseArchitectureDocument(data.variant);
    if (!v.ok) errors.push(...v.errors.map((e) => `variant: ${e}`));
    else variant = v.doc;
  }
  if (data.variantSummary !== undefined && data.variant === undefined) {
    errors.push("variantSummary: a variant architecture is required.");
  }
  const faultIds = new Set<string>();
  for (const fault of data.faults) {
    if (faultIds.has(fault.id)) errors.push(`Duplicate fault id "${fault.id}".`);
    faultIds.add(fault.id);
  }
  if (errors.length > 0 || !baseline.ok) return fail(errors);

  return {
    ok: true,
    record: {
      ...data,
      // parseArchitectureDocument returns the structurally identical readonly view.
      baseline: baseline.doc as ExperimentRecord["baseline"],
      ...(variant !== undefined ? { variant: variant as ExperimentRecord["baseline"] } : {}),
    },
  };
}

/** Parses JSON text with a byte cap, then parseExperimentRecord. */
export function parseExperimentJson(text: string): ParseExperimentResult {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > EXPERIMENT_LIMITS.maxRecordBytes) {
    return fail([
      `The file is too large (${Math.ceil(bytes / 1024)} KB). The limit is ${Math.floor(EXPERIMENT_LIMITS.maxRecordBytes / 1024)} KB.`,
    ]);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail(["The file is not valid JSON. Export an experiment from the workbench and try again."]);
  }
  return parseExperimentRecord(raw);
}

/** Canonical, stable pretty JSON (fixed top-level order, sorted nested keys). */
export function serializeExperiment(record: ExperimentRecord): string {
  const doc = (d: ArchitectureDocument): unknown => JSON.parse(serializeArchitecture(d));
  const canonical = {
    schemaVersion: record.schemaVersion,
    id: record.id,
    name: record.name,
    notes: record.notes,
    engineVersion: record.engineVersion,
    workload: sortKeys({ ...record.workload }),
    faults: record.faults.map((f) => sortKeys({ ...f })),
    baseline: doc(record.baseline),
    ...(record.variant !== undefined ? { variant: doc(record.variant) } : {}),
    baselineSummary: sortKeys({ ...record.baselineSummary }),
    ...(record.variantSummary !== undefined
      ? { variantSummary: sortKeys({ ...record.variantSummary }) }
      : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  return `${JSON.stringify(canonical, null, 2)}\n`;
}

export function toExperimentListItem(record: ExperimentRecord): ExperimentListItem {
  return {
    id: record.id,
    name: record.name,
    baselineName: record.baseline.name,
    hasVariant: record.variant !== undefined,
    engineVersion: record.engineVersion,
    seed: record.workload.seed,
    updatedAt: record.updatedAt,
    baselineSummary: record.baselineSummary,
    ...(record.variantSummary !== undefined ? { variantSummary: record.variantSummary } : {}),
  };
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, "0");
}

/** Deterministic id from seed text: `exp-<slug>-<hash>`; always matches the id regex. */
export function newExperimentId(seedText: string): string {
  const slug = seedText
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `exp-${slug ? `${slug}-` : ""}${fnv1a(seedText)}`;
}
