import {
  getDatabaseAdapter,
  type DatabaseConnectionOptions,
  type DatabaseQueryRunner,
} from "@/server/database";

export interface WorkbenchArchitectureRow {
  readonly id: string;
  readonly learner_id: string;
  readonly name: string;
  readonly schema_version: number;
  readonly document_json: unknown;
  readonly created_at: unknown;
  readonly updated_at: unknown;
}

export type WorkbenchDbOptions = DatabaseConnectionOptions;

const COLUMNS =
  "id, learner_id, name, schema_version, document_json, created_at, updated_at";

export async function listWorkbenchRows(
  learnerId: string,
  options?: WorkbenchDbOptions
): Promise<WorkbenchArchitectureRow[]> {
  return getDatabaseAdapter(options).queryAll<WorkbenchArchitectureRow>(
    `SELECT ${COLUMNS} FROM workbench_architectures
     WHERE learner_id = ?
     ORDER BY updated_at DESC, id ASC`,
    [learnerId]
  );
}

/** Returns the row regardless of owner; callers MUST check `learner_id`. */
export async function getWorkbenchRowById(
  id: string,
  runner: DatabaseQueryRunner
): Promise<WorkbenchArchitectureRow | null> {
  return runner.queryOne<WorkbenchArchitectureRow>(
    `SELECT ${COLUMNS} FROM workbench_architectures WHERE id = ?`,
    [id]
  );
}

export async function countWorkbenchRows(
  learnerId: string,
  runner: DatabaseQueryRunner
): Promise<number> {
  const row = await runner.queryOne<{ count: number | string }>(
    "SELECT COUNT(*) AS count FROM workbench_architectures WHERE learner_id = ?",
    [learnerId]
  );
  return Number(row?.count ?? 0);
}

/**
 * Atomic ownership-safe upsert. The conflict branch only fires for rows owned
 * by the same learner; returns false when the id belongs to someone else.
 */
export async function upsertOwnedWorkbenchRow(
  runner: DatabaseQueryRunner,
  input: {
    readonly id: string;
    readonly learnerId: string;
    readonly name: string;
    readonly schemaVersion: number;
    readonly documentJson: string;
    readonly createdAtIso: string;
    readonly updatedAtIso: string;
  }
): Promise<boolean> {
  const result = await runner.execute(
    `INSERT INTO workbench_architectures
       (id, learner_id, name, schema_version, document_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       name = excluded.name,
       schema_version = excluded.schema_version,
       document_json = excluded.document_json,
       updated_at = excluded.updated_at
     WHERE workbench_architectures.learner_id = excluded.learner_id`,
    [
      input.id,
      input.learnerId,
      input.name,
      input.schemaVersion,
      input.documentJson,
      input.createdAtIso,
      input.updatedAtIso,
    ]
  );
  return result.changes > 0;
}

export async function deleteOwnedWorkbenchRow(
  id: string,
  learnerId: string,
  options?: WorkbenchDbOptions
): Promise<boolean> {
  const result = await getDatabaseAdapter(options).execute(
    "DELETE FROM workbench_architectures WHERE id = ? AND learner_id = ?",
    [id, learnerId]
  );
  return result.changes > 0;
}
