import {
  getDatabaseAdapter,
  parseJsonValue,
  toIsoTimestamp,
} from "@/server/database";
import { ServiceError } from "@/server/learning/learningService";
import { WORKBENCH_ID_PATTERN } from "@/engine/workbench";
import {
  EXPERIMENT_LIMITS,
  parseExperimentRecord,
  serializeExperiment,
  toExperimentListItem,
  type ExperimentListItem,
  type ExperimentRecord,
} from "@/engine/workbench/experiments";
import {
  countExperimentRows,
  deleteOwnedExperimentRow,
  getExperimentRowById,
  listExperimentRows,
  upsertOwnedExperimentRow,
  type ExperimentDbOptions,
  type WorkbenchExperimentRow,
} from "./experimentRepository";

export const MAX_EXPERIMENTS_PER_LEARNER = EXPERIMENT_LIMITS.maxPerLearner;

export function isValidExperimentId(id: string): boolean {
  return WORKBENCH_ID_PATTERN.test(id);
}

/** Re-validates a stored row (schema + architecture semantics); null if corrupt. */
function rowToRecord(row: WorkbenchExperimentRow): ExperimentRecord | null {
  try {
    const raw = parseJsonValue<unknown>(row.record, "record");
    const parsed = parseExperimentRecord(raw);
    if (!parsed.ok || parsed.record.id !== row.id) return null;
    return parsed.record;
  } catch {
    return null;
  }
}

function invalidError(errors: readonly string[]): ServiceError {
  return new ServiceError(
    `Invalid experiment: ${errors.slice(0, 3).join(" ")}`,
    400,
    "INVALID_EXPERIMENT"
  );
}

export async function listExperiments(
  learnerId: string,
  options?: ExperimentDbOptions
): Promise<ExperimentListItem[]> {
  const rows = await listExperimentRows(learnerId, options);
  const out: ExperimentListItem[] = [];
  for (const row of rows) {
    const record = rowToRecord(row);
    if (record) out.push(toExperimentListItem(record));
  }
  return out;
}

export async function getExperiment(
  learnerId: string,
  id: string,
  options?: ExperimentDbOptions
): Promise<ExperimentRecord> {
  if (!isValidExperimentId(id)) {
    throw new ServiceError("Invalid experiment id.", 400, "INVALID_EXPERIMENT_ID");
  }
  const row = await getExperimentRowById(id, getDatabaseAdapter(options));
  if (!row || row.learner_id !== learnerId) {
    throw new ServiceError("Experiment not found.", 404, "EXPERIMENT_NOT_FOUND");
  }
  const record = rowToRecord(row);
  if (!record) {
    throw new ServiceError(
      "This saved experiment could not be read.",
      500,
      "EXPERIMENT_CORRUPT"
    );
  }
  return record;
}

export interface SaveExperimentOptions extends ExperimentDbOptions {
  /** When set, the record id must equal this (PUT /:id). */
  readonly expectedId?: string;
  /** "update" fails with 404 when the row does not exist. */
  readonly mode?: "upsert" | "update";
  readonly nowIso?: string;
}

export async function saveExperiment(
  learnerId: string,
  rawRecord: unknown,
  options: SaveExperimentOptions = {}
): Promise<ExperimentRecord> {
  const parsed = parseExperimentRecord(rawRecord);
  if (!parsed.ok) throw invalidError(parsed.errors);
  const incoming = parsed.record;
  if (options.expectedId !== undefined && incoming.id !== options.expectedId) {
    throw new ServiceError(
      "Experiment id does not match the request path.",
      400,
      "EXPERIMENT_ID_MISMATCH"
    );
  }
  const nowIso = options.nowIso ?? new Date().toISOString();
  const adapter = getDatabaseAdapter(options);

  return adapter.transaction(async (tx) => {
    const existing = await getExperimentRowById(incoming.id, tx);
    if (existing && existing.learner_id !== learnerId) {
      throw new ServiceError(
        "An experiment with this id already exists.",
        409,
        "EXPERIMENT_ID_CONFLICT"
      );
    }
    if (!existing) {
      if (options.mode === "update") {
        throw new ServiceError("Experiment not found.", 404, "EXPERIMENT_NOT_FOUND");
      }
      const count = await countExperimentRows(learnerId, tx);
      if (count >= MAX_EXPERIMENTS_PER_LEARNER) {
        throw new ServiceError(
          `You can save up to ${MAX_EXPERIMENTS_PER_LEARNER} experiments. Delete one to save another.`,
          409,
          "EXPERIMENT_LIMIT_REACHED"
        );
      }
    }

    const createdAtIso = existing
      ? toIsoTimestamp(existing.created_at)
      : Number.isNaN(Date.parse(incoming.createdAt))
        ? nowIso
        : new Date(incoming.createdAt).toISOString();
    const stored: ExperimentRecord = { ...incoming, createdAt: createdAtIso, updatedAt: nowIso };
    const recordJson = serializeExperiment(stored);
    if (new TextEncoder().encode(recordJson).length > EXPERIMENT_LIMITS.maxRecordBytes) {
      throw new ServiceError("The experiment is too large to save.", 413, "EXPERIMENT_TOO_LARGE");
    }
    const reparsed = parseExperimentRecord(JSON.parse(recordJson));
    if (!reparsed.ok) throw invalidError(reparsed.errors);

    const written = await upsertOwnedExperimentRow(tx, {
      id: stored.id,
      learnerId,
      name: stored.name,
      engineVersion: stored.engineVersion,
      recordJson,
      createdAtIso,
      updatedAtIso: nowIso,
    });
    if (!written) {
      throw new ServiceError(
        "An experiment with this id already exists.",
        409,
        "EXPERIMENT_ID_CONFLICT"
      );
    }
    return reparsed.record;
  });
}

export async function deleteExperiment(
  learnerId: string,
  id: string,
  options?: ExperimentDbOptions
): Promise<void> {
  if (!isValidExperimentId(id)) {
    throw new ServiceError("Invalid experiment id.", 400, "INVALID_EXPERIMENT_ID");
  }
  const deleted = await deleteOwnedExperimentRow(id, learnerId, options);
  if (!deleted) {
    throw new ServiceError("Experiment not found.", 404, "EXPERIMENT_NOT_FOUND");
  }
}
