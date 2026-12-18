import {
  getDatabaseAdapter,
  type DatabaseConnectionOptions,
  type DatabaseQueryRunner,
} from "@/server/database";

export interface WorkbenchExperimentRow {
  readonly id: string;
  readonly learner_id: string;
  readonly name: string;
  readonly engine_version: string;
  readonly record: unknown;
  readonly created_at: unknown;
  readonly updated_at: unknown;
}

export type ExperimentDbOptions = DatabaseConnectionOptions;

const COLUMNS = "id, learner_id, name, engine_version, record, created_at, updated_at";

export async function listExperimentRows(
  learnerId: string,
  options?: ExperimentDbOptions
): Promise<WorkbenchExperimentRow[]> {
  return getDatabaseAdapter(options).queryAll<WorkbenchExperimentRow>(
    `SELECT ${COLUMNS} FROM workbench_experiments
     WHERE learner_id = ?
     ORDER BY updated_at DESC, id ASC`,
    [learnerId]
  );
}

/** Returns the row regardless of owner; callers MUST check `learner_id`. */
export async function getExperimentRowById(
  id: string,
  runner: DatabaseQueryRunner
): Promise<WorkbenchExperimentRow | null> {
  return runner.queryOne<WorkbenchExperimentRow>(
    `SELECT ${COLUMNS} FROM workbench_experiments WHERE id = ?`,
    [id]
  );
}

export async function countExperimentRows(
  learnerId: string,
  runner: DatabaseQueryRunner
): Promise<number> {
  const row = await runner.queryOne<{ count: number | string }>(
    "SELECT COUNT(*) AS count FROM workbench_experiments WHERE learner_id = ?",
    [learnerId]
  );
  return Number(row?.count ?? 0);
}

/** Atomic ownership-safe upsert; returns false when the id belongs to someone else. */
export async function upsertOwnedExperimentRow(
  runner: DatabaseQueryRunner,
  input: {
    readonly id: string;
    readonly learnerId: string;
    readonly name: string;
    readonly engineVersion: string;
    readonly recordJson: string;
    readonly createdAtIso: string;
    readonly updatedAtIso: string;
  }
): Promise<boolean> {
  const result = await runner.execute(
    `INSERT INTO workbench_experiments
       (id, learner_id, name, engine_version, record, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       name = excluded.name,
       engine_version = excluded.engine_version,
       record = excluded.record,
       updated_at = excluded.updated_at
     WHERE workbench_experiments.learner_id = excluded.learner_id`,
    [
      input.id,
      input.learnerId,
      input.name,
      input.engineVersion,
      input.recordJson,
      input.createdAtIso,
      input.updatedAtIso,
    ]
  );
  return result.changes > 0;
}

export async function deleteOwnedExperimentRow(
  id: string,
  learnerId: string,
  options?: ExperimentDbOptions
): Promise<boolean> {
  const result = await getDatabaseAdapter(options).execute(
    "DELETE FROM workbench_experiments WHERE id = ? AND learner_id = ?",
    [id, learnerId]
  );
  return result.changes > 0;
}
