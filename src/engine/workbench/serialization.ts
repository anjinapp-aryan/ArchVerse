import { describeConfigProblems } from "./validation";
import type {
  ArchitectureDocument,
  WorkbenchConfigKey,
  WorkbenchEdge,
  WorkbenchNodeConfig,
} from "./workbenchTypes";
import {
  ArchitectureDocumentSchema,
  WORKBENCH_CONFIG_KEYS,
  WORKBENCH_LIMITS,
  WORKBENCH_RESERVED_NODE_IDS,
  WORKBENCH_SCHEMA_VERSION,
} from "./workbenchTypes";

export type ParseArchitectureResult =
  | { readonly ok: true; readonly doc: ArchitectureDocument }
  | { readonly ok: false; readonly errors: readonly string[] };

const MAX_ERRORS = 20;

function fail(errors: string[]): ParseArchitectureResult {
  return { ok: false, errors: errors.slice(0, MAX_ERRORS) };
}

function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "document";
  return path.map((part) => (typeof part === "number" ? `[${part}]` : String(part))).join(".").replace(/\.\[/g, "[");
}

function pickConfig(config: WorkbenchNodeConfig): WorkbenchNodeConfig {
  const out: Partial<Record<WorkbenchConfigKey, number>> = {};
  for (const key of WORKBENCH_CONFIG_KEYS) {
    const value = config[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Phase 13 optional edge fields, in canonical order; absent fields stay absent. */
function edgeExtras(edge: Pick<WorkbenchEdge, "weight" | "condition" | "optional" | "timeoutMs">): Partial<WorkbenchEdge> {
  return {
    ...(edge.weight !== undefined ? { weight: edge.weight } : {}),
    ...(edge.condition !== undefined ? { condition: edge.condition } : {}),
    ...(edge.optional !== undefined ? { optional: edge.optional } : {}),
    ...(edge.timeoutMs !== undefined ? { timeoutMs: edge.timeoutMs } : {}),
  };
}

/** Validates untrusted data into an ArchitectureDocument. Graph validity (cycles etc.) is NOT required. */
export function parseArchitectureDocument(raw: unknown): ParseArchitectureResult {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return fail(["The file must contain a single architecture object."]);
  }
  const version = (raw as Record<string, unknown>).schemaVersion;
  if (version !== WORKBENCH_SCHEMA_VERSION) {
    return fail([
      `Unsupported schema version ${typeof version === "undefined" ? "(missing)" : String(version)}; this ArchVerse supports version ${WORKBENCH_SCHEMA_VERSION}.`,
    ]);
  }

  const parsed = ArchitectureDocumentSchema.safeParse(raw);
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
  const nodeIds = new Set<string>();
  const allIds = new Set<string>();
  for (const node of data.nodes) {
    if (allIds.has(node.id)) errors.push(`Duplicate id "${node.id}".`);
    if (WORKBENCH_RESERVED_NODE_IDS.includes(node.id)) {
      errors.push(`Component id "${node.id}" is reserved by the simulation engine; rename it.`);
    }
    allIds.add(node.id);
    nodeIds.add(node.id);
  }
  for (const edge of data.edges) {
    if (allIds.has(edge.id)) errors.push(`Duplicate id "${edge.id}".`);
    allIds.add(edge.id);
    if (!nodeIds.has(edge.source)) errors.push(`Connection "${edge.id}" starts at unknown component "${edge.source}".`);
    if (!nodeIds.has(edge.target)) errors.push(`Connection "${edge.id}" ends at unknown component "${edge.target}".`);
    if (edge.source === edge.target) errors.push(`Connection "${edge.id}" connects a component to itself.`);
  }
  for (const node of data.nodes) errors.push(...describeConfigProblems(node));
  if (errors.length > 0) return fail(errors);

  // Rebuild from parsed values only.
  const doc: ArchitectureDocument = {
    schemaVersion: WORKBENCH_SCHEMA_VERSION,
    id: data.id,
    name: data.name,
    description: data.description,
    ...(data.templateId !== undefined ? { templateId: data.templateId } : {}),
    seed: data.seed,
    nodes: data.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      label: node.label,
      position: { x: node.position.x, y: node.position.y },
      config: pickConfig(node.config),
      ...(node.routing !== undefined ? { routing: node.routing } : {}),
    })),
    edges: data.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      latencyMs: edge.latencyMs,
      ...edgeExtras(edge),
    })),
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
  return { ok: true, doc };
}

/** Parses a JSON string with a byte-size limit, then parseArchitectureDocument. */
export function parseArchitectureJson(text: string): ParseArchitectureResult {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > WORKBENCH_LIMITS.maxDocumentBytes) {
    return fail([
      `The file is too large (${Math.ceil(bytes / 1024)} KB). The limit is ${Math.floor(WORKBENCH_LIMITS.maxDocumentBytes / 1024)} KB.`,
    ]);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail(["The file is not valid JSON. Export an architecture from the workbench and try again."]);
  }
  return parseArchitectureDocument(raw);
}

/** Canonical, stable pretty JSON export. */
export function serializeArchitecture(doc: ArchitectureDocument): string {
  const canonical = {
    schemaVersion: doc.schemaVersion,
    id: doc.id,
    name: doc.name,
    description: doc.description,
    ...(doc.templateId !== undefined ? { templateId: doc.templateId } : {}),
    seed: doc.seed,
    nodes: doc.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      label: node.label,
      position: { x: node.position.x, y: node.position.y },
      config: Object.fromEntries(
        Object.keys(node.config)
          .sort()
          .map((key) => [key, node.config[key as WorkbenchConfigKey]])
      ),
      ...(node.routing !== undefined ? { routing: node.routing } : {}),
    })),
    edges: doc.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      latencyMs: edge.latencyMs,
      ...edgeExtras(edge),
    })),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
  return `${JSON.stringify(canonical, null, 2)}\n`;
}
