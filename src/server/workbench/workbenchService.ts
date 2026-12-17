import {
  getDatabaseAdapter,
  parseJsonValue,
  toIsoTimestamp,
} from "@/server/database";
import { ServiceError } from "@/server/learning/learningService";
import {
  parseArchitectureDocument,
  serializeArchitecture,
  WORKBENCH_ID_PATTERN,
  type ArchitectureDocument,
} from "@/engine/workbench";
import {
  countWorkbenchRows,
  deleteOwnedWorkbenchRow,
  getWorkbenchRowById,
  listWorkbenchRows,
  upsertOwnedWorkbenchRow,
  type WorkbenchArchitectureRow,
  type WorkbenchDbOptions,
} from "./workbenchRepository";

export const MAX_ARCHITECTURES_PER_LEARNER = 50;

export interface ArchitectureSummary {
  readonly id: string;
  readonly name: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly templateId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function isValidArchitectureId(id: string): boolean {
  return WORKBENCH_ID_PATTERN.test(id);
}

/** Re-validates a stored row; returns null if corrupt or inconsistent. */
function rowToDocument(row: WorkbenchArchitectureRow): ArchitectureDocument | null {
  try {
    const raw = parseJsonValue<unknown>(row.document_json, "document_json");
    const parsed = parseArchitectureDocument(raw);
    if (!parsed.ok || parsed.doc.id !== row.id) return null;
    return parsed.doc;
  } catch {
    return null;
  }
}

function toSummary(doc: ArchitectureDocument): ArchitectureSummary {
  return {
    id: doc.id,
    name: doc.name,
    nodeCount: doc.nodes.length,
    edgeCount: doc.edges.length,
    ...(doc.templateId !== undefined ? { templateId: doc.templateId } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function listArchitectures(
  learnerId: string,
  options?: WorkbenchDbOptions
): Promise<ArchitectureSummary[]> {
  const rows = await listWorkbenchRows(learnerId, options);
  const out: ArchitectureSummary[] = [];
  for (const row of rows) {
    const doc = rowToDocument(row);
    if (doc) out.push(toSummary(doc));
  }
  return out;
}

export async function getArchitecture(
  learnerId: string,
  id: string,
  options?: WorkbenchDbOptions
): Promise<ArchitectureDocument> {
  if (!isValidArchitectureId(id)) {
    throw new ServiceError("Invalid architecture id.", 400, "INVALID_ARCHITECTURE_ID");
  }
  const row = await getWorkbenchRowById(id, getDatabaseAdapter(options));
  if (!row || row.learner_id !== learnerId) {
    throw new ServiceError("Architecture not found.", 404, "ARCHITECTURE_NOT_FOUND");
  }
  const doc = rowToDocument(row);
  if (!doc) {
    throw new ServiceError(
      "This saved architecture could not be read.",
      500,
      "ARCHITECTURE_CORRUPT"
    );
  }
  return doc;
}

function invalidDocumentError(errors: readonly string[]): ServiceError {
  return new ServiceError(
    `Invalid architecture: ${errors.slice(0, 3).join(" ")}`,
    400,
    "INVALID_ARCHITECTURE"
  );
}

export interface SaveArchitectureOptions extends WorkbenchDbOptions {
  /** When set, the document id must equal this (PUT /:id). */
  readonly expectedId?: string;
  /** "update" fails with 404 when the row does not exist. */
  readonly mode?: "upsert" | "update";
  readonly nowIso?: string;
}

export async function saveArchitecture(
  learnerId: string,
  rawDocument: unknown,
  options: SaveArchitectureOptions = {}
): Promise<ArchitectureDocument> {
  const parsed = parseArchitectureDocument(rawDocument);
  if (!parsed.ok) throw invalidDocumentError(parsed.errors);
  const incoming = parsed.doc;
  if (options.expectedId !== undefined && incoming.id !== options.expectedId) {
    throw new ServiceError(
      "Architecture id does not match the request path.",
      400,
      "ARCHITECTURE_ID_MISMATCH"
    );
  }
  const nowIso = options.nowIso ?? new Date().toISOString();
  const adapter = getDatabaseAdapter(options);

  return adapter.transaction(async (tx) => {
    const existing = await getWorkbenchRowById(incoming.id, tx);
    if (existing && existing.learner_id !== learnerId) {
      throw new ServiceError(
        "An architecture with this id already exists.",
        409,
        "ARCHITECTURE_ID_CONFLICT"
      );
    }
    if (!existing) {
      if (options.mode === "update") {
        throw new ServiceError("Architecture not found.", 404, "ARCHITECTURE_NOT_FOUND");
      }
      const count = await countWorkbenchRows(learnerId, tx);
      if (count >= MAX_ARCHITECTURES_PER_LEARNER) {
        throw new ServiceError(
          `You can save up to ${MAX_ARCHITECTURES_PER_LEARNER} architectures. Delete one to save another.`,
          409,
          "ARCHITECTURE_LIMIT_REACHED"
        );
      }
    }

    const createdAtIso = existing
      ? toIsoTimestamp(existing.created_at)
      : Number.isNaN(Date.parse(incoming.createdAt))
        ? nowIso
        : new Date(incoming.createdAt).toISOString();
    const stored: ArchitectureDocument = {
      ...incoming,
      createdAt: createdAtIso,
      updatedAt: nowIso,
    };
    // Round-trip through the canonical serializer, then re-validate.
    const documentJson = serializeArchitecture(stored);
    const reparsed = parseArchitectureDocument(JSON.parse(documentJson));
    if (!reparsed.ok) throw invalidDocumentError(reparsed.errors);

    const written = await upsertOwnedWorkbenchRow(tx, {
      id: stored.id,
      learnerId,
      name: stored.name,
      schemaVersion: stored.schemaVersion,
      documentJson,
      createdAtIso,
      updatedAtIso: nowIso,
    });
    if (!written) {
      throw new ServiceError(
        "An architecture with this id already exists.",
        409,
        "ARCHITECTURE_ID_CONFLICT"
      );
    }
    return reparsed.doc;
  });
}

export async function deleteArchitecture(
  learnerId: string,
  id: string,
  options?: WorkbenchDbOptions
): Promise<void> {
  if (!isValidArchitectureId(id)) {
    throw new ServiceError("Invalid architecture id.", 400, "INVALID_ARCHITECTURE_ID");
  }
  const deleted = await deleteOwnedWorkbenchRow(id, learnerId, options);
  if (!deleted) {
    throw new ServiceError("Architecture not found.", 404, "ARCHITECTURE_NOT_FOUND");
  }
}
