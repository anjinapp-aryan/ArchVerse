import { SQLITE_MIGRATIONS } from "@/server/database/migrations/sqliteMigrations";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  validateGeneratedBundle,
  type ContentBrief,
  type GeneratedContentBundle,
} from "@/engine/factory";
import {
  getActivePublishedContentByLessonId,
  getFactoryJobById,
  getFactoryVersionById,
  insertFactoryAuditLog,
  insertFactoryJob,
  insertFactoryVersion,
  insertPublishedContent,
  insertReviewDecision,
  listFactoryAuditLogsForJob,
  listReviewDecisionsForJob,
} from "@/server/factory/factoryRepository";
import { buildMockContentBundle } from "@/server/factory";
import {
  ARCHVERSE_PERSISTED_TABLES,
  closeAllDatabases,
  closeDatabaseAtPath,
  getDatabase,
  getDatabaseDiagnostics,
  getPersistedProgressState,
  insertAssessmentAttempt,
  LEARNING_MIGRATIONS,
  listAppliedMigrations,
  registerAccount,
  resetDatabaseForTests,
  runLearningMigrations,
  upsertEnrollment,
  upsertLessonProgress,
  upsertResumeState,
} from "@/server/learning";
import {
  backupSqliteDatabase,
  restoreSqliteDatabase,
  verifyDatabaseBackup,
} from "@/server/learning/backup";

function sha256Hex(filePath: string): string {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function buildSampleBrief(): ContentBrief {
  return {
    topic: "Distributed Rate Limiter Architecture",
    domain: "distributed-systems",
    difficulty: "intermediate",
    targetPathId: "path-distributed-systems",
    learningObjectives: [
      "Compare centralized Redis token buckets vs local leaky buckets",
      "Trace gateway burst absorption and backpressure signals",
    ],
    prerequisiteConcepts: ["HTTP Proxying", "Redis"],
    targetDurationMinutes: 25,
    technicalDepth: "practical",
    desiredConcepts: ["Token Bucket", "Redis Lua Atomic", "Edge Gateway"],
    scope: {
      includeHld: true,
      includeLld: true,
      includeSimulation: true,
      includeExperiments: true,
      includeAssessments: true,
    },
    constraints: ["Keep topology clean and deterministic"],
  };
}

/** Migration expectations derive from the registry, not from a hand-maintained count. */
const EXPECTED_VERSIONS = SQLITE_MIGRATIONS.map((m) => m.version);
const LATEST_VERSION = EXPECTED_VERSIONS[EXPECTED_VERSIONS.length - 1];

describe("Phase 9 Database Migrations, Diagnostics & Backup/Restore Recovery", () => {
  const originalDbPath = process.env.ARCHVERSE_DB_PATH;
  const originalSecret = process.env.ARCHVERSE_SESSION_SECRET;
  const tempDirs: string[] = [];

  function makeTempDir(prefix = "archverse-p9-"): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  beforeEach(async () => {
    process.env.ARCHVERSE_DB_PATH = ":memory:";
    process.env.ARCHVERSE_SESSION_SECRET =
      "phase9-test-secret-0123456789abcdef0123456789";
    await resetDatabaseForTests(":memory:");
  });

  afterEach(() => {
    closeAllDatabases();
    for (const dir of tempDirs.splice(0, tempDirs.length)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    if (originalDbPath === undefined) {
      delete process.env.ARCHVERSE_DB_PATH;
    } else {
      process.env.ARCHVERSE_DB_PATH = originalDbPath;
    }
    if (originalSecret === undefined) {
      delete process.env.ARCHVERSE_SESSION_SECRET;
    } else {
      process.env.ARCHVERSE_SESSION_SECRET = originalSecret;
    }
  });

  it("applies Migrations 1->2->3->4 idempotently, configures busy_timeout=5000, foreign keys, and Phase 9 indexes", () => {
    const tmpDir = makeTempDir();
    const dbPath = path.join(tmpDir, "migrations.db");

    const db = getDatabase(dbPath);
    runLearningMigrations(db);
    runLearningMigrations(db);

    const migrations = listAppliedMigrations(dbPath);
    expect(migrations.map((m) => m.version)).toEqual(EXPECTED_VERSIONS);
    expect(migrations.map((m) => [m.version, m.name])).toEqual([
      [1, "001_initial_learning_schema"],
      [2, "002_phase8_ai_content_factory"],
      [3, "003_phase9_production_indexes_and_integrity"],
      [4, "004_phase9_worker_leases_and_postgres_readiness"],
      [5, "005_phase12_workbench_architectures"],
      [6, "006_phase13_workbench_experiments"],
      [7, "007_phase14_challenges"],
    ]);

    const timeoutRow = db.prepare("PRAGMA busy_timeout;").get() as {
      timeout: number;
    };
    expect(timeoutRow.timeout).toBe(5000);

    const fkRow = db.prepare("PRAGMA foreign_keys;").get() as {
      foreign_keys: number;
    };
    expect(fkRow.foreign_keys).toBe(1);

    // Foreign key enforcement rejects orphan rows
    expect(() =>
      db
        .prepare(
          `INSERT INTO enrollments (learner_id, path_id, enrolled_at, last_accessed_at)
           VALUES ('missing-learner', 'path-distributed-systems', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
        )
        .run()
    ).toThrow(/FOREIGN KEY constraint failed/i);

    const indexRows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name ASC"
      )
      .all() as Array<{ name: string }>;
    const indexNames = new Set(indexRows.map((row) => row.name));

    for (const expectedIndex of [
      "idx_sessions_expires_revoked",
      "idx_factory_versions_job_version",
      "idx_factory_published_lesson_status",
      "idx_factory_audit_job_created",
      "idx_assessment_attempts_learner_submitted",
    ]) {
      expect(indexNames.has(expectedIndex)).toBe(true);
    }

    const diagnostics = getDatabaseDiagnostics(dbPath);
    expect(diagnostics.appliedMigrations.map((m) => m.version)).toEqual(EXPECTED_VERSIONS);
    expect(diagnostics.journalMode).toBe("wal");
    expect(diagnostics.foreignKeysEnabled).toBe(true);
    expect(diagnostics.busyTimeoutMs).toBe(5000);
    expect(diagnostics.integrityCheckOk).toBe(true);
    for (const table of ARCHVERSE_PERSISTED_TABLES) {
      expect(typeof diagnostics.tableRowCounts[table]).toBe("number");
    }
    expect(diagnostics.tableRowCounts.schema_migrations).toBe(EXPECTED_VERSIONS.length);
  });

  it("upgrades an existing v1+v2 database cleanly to Migration 4 without data loss", () => {
    const tmpDir = makeTempDir();
    const legacyDbPath = path.join(tmpDir, "legacy-v2.db");

    // Seed a database with only Migrations 1 & 2 applied
    const rawDb = new DatabaseSync(legacyDbPath);
    try {
      rawDb.exec("PRAGMA foreign_keys = ON;");
      rawDb.exec(`
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      for (const migration of LEARNING_MIGRATIONS.slice(0, 2)) {
        rawDb.exec(migration.sql);
        rawDb
          .prepare(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
          )
          .run(migration.version, migration.name, "2026-01-01T00:00:00.000Z");
      }
      rawDb
        .prepare(
          `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
           VALUES ('learner-legacy', 'account', 'legacy@archverse.dev', 'scrypt$aa$bb', 'Legacy User', 'author', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
        )
        .run();
    } finally {
      rawDb.close();
    }

    const upgradedDb = getDatabase(legacyDbPath);
    expect(upgradedDb.isOpen).toBe(true);
    const diagnostics = getDatabaseDiagnostics(legacyDbPath);
    expect(diagnostics.appliedMigrations.map((m) => m.version)).toEqual(EXPECTED_VERSIONS);
    expect(diagnostics.appliedMigrations[2]?.name).toBe(
      "003_phase9_production_indexes_and_integrity"
    );
    expect(diagnostics.appliedMigrations[3]?.name).toBe(
      "004_phase9_worker_leases_and_postgres_readiness"
    );
    expect(diagnostics.tableRowCounts.learners).toBe(1);
    expect(diagnostics.integrityCheckOk).toBe(true);
  });

  it("performs online WAL-safe backup and full end-to-end recovery across Phase 7 & Phase 8 tables", async () => {
    const tmpDir = makeTempDir();
    const sourceDbPath = path.join(tmpDir, "source", "archverse-learning.db");
    const backupPath = path.join(tmpDir, "backups", "archverse-backup.db");
    const restoredDbPath = path.join(tmpDir, "restored", "archverse-restored.db");

    // 1. Populate Phase 7 tables (learner, session, enrollment, lesson progress, resume, assessment attempt)
    const authResult = await registerAccount(
      {
        email: "recovery.author@archverse.dev",
        password: "RecoveryPassword123!",
        displayName: "Recovery Architect",
      },
      { dbPath: sourceDbPath }
    );
    const learnerId = authResult.learner.id;

    // Upgrade learner role to admin for review/publish fidelity check
    const sourceDb = getDatabase(sourceDbPath);
    sourceDb
      .prepare("UPDATE learners SET role = 'admin' WHERE id = ?")
      .run(learnerId);

    await upsertEnrollment(
      learnerId,
      {
        pathId: "path-distributed-systems",
        enrolledAtIso: "2026-02-01T10:00:00.000Z",
        lastAccessedAtIso: "2026-02-01T10:15:00.000Z",
      },
      sourceDbPath
    );

    await upsertLessonProgress(
      learnerId,
      {
        lessonId: "lesson-ds-request-journey",
        pathId: "path-distributed-systems",
        courseId: "course-ds-foundations",
        moduleId: "mod-ds-traffic",
        status: "in-progress",
        visitedChapterIds: ["ch-1", "ch-2"],
        completedChapterIds: ["ch-1"],
        visitedStepIds: ["step-1"],
        completedActivityIds: ["act-1"],
        visitedLldBlueprintIds: ["lld-gateway"],
        lastChapterId: "ch-2",
        lastTimeMs: 18500,
        startedAtIso: "2026-02-01T10:02:00.000Z",
        updatedAtIso: "2026-02-01T10:12:00.000Z",
      },
      sourceDbPath
    );

    await upsertResumeState(
      learnerId,
      {
        pathId: "path-distributed-systems",
        courseId: "course-ds-foundations",
        moduleId: "mod-ds-traffic",
        lessonId: "lesson-ds-request-journey",
        chapterId: "ch-2",
        timeMs: 18500,
        updatedAtIso: "2026-02-01T10:12:00.000Z",
      },
      sourceDbPath
    );

    await insertAssessmentAttempt(
      learnerId,
      {
        attemptId: "attempt-p9-1",
        assessmentId: "assess-ds-request-lifecycle-synthesis",
        submissionKey: "sub-p9-1",
        submittedAtIso: "2026-02-01T10:20:00.000Z",
        answers: { q1: ["opt-a"] },
        score: 10,
        maxScore: 10,
        scorePct: 100,
        passed: true,
        questionResults: [
          {
            questionId: "q1",
            format: "single-choice",
            selectedOptionIds: ["opt-a"],
            correctOptionIds: ["opt-a"],
            isCorrect: true,
            pointsEarned: 10,
            pointsPossible: 10,
            explanation: "Gateway handles edge termination.",
            optionFeedback: [
              {
                optionId: "opt-a",
                label: "API Gateway",
                selected: true,
                isCorrectOption: true,
              },
              {
                optionId: "opt-b",
                label: "Replica Database",
                selected: false,
                isCorrectOption: false,
              },
            ],
          },
        ],
      },
      sourceDbPath
    );

    // 2. Populate Phase 8 factory tables (job, immutable version, review decision, published content, audit log)
    const jobId = "job-p9-1";
    const versionId = "ver-p9-1";
    const decisionId = "rev-p9-1";
    const publishedId = "pub-p9-1";
    const auditId = "aud-p9-1";

    const brief = buildSampleBrief();
    const bundle: GeneratedContentBundle = buildMockContentBundle(brief, {
      jobId,
      versionNumber: 1,
    });
    const validationReport = validateGeneratedBundle(bundle);
    expect(validationReport.publicationBlocked).toBe(false);

    await insertFactoryJob(
      {
        id: jobId,
        ownerLearnerId: learnerId,
        idempotencyKey: "idem-p9-1",
        brief,
        providerId: "mock",
        modelId: "mock-architect-v1",
        status: "published",
        currentStage: "quality-review",
        stages: [
          {
            stageId: "brief-analysis",
            status: "completed",
            attemptCount: 1,
            startedAtIso: "2026-02-01T10:21:00.000Z",
            completedAtIso: "2026-02-01T10:21:01.000Z",
            durationMs: 1000,
            artifactIds: ["art-1"],
          },
        ],
        retryCount: 0,
        usage: {
          available: true,
          promptTokens: 1200,
          completionTokens: 2400,
          totalTokens: 3600,
          estimatedCostUsd: 0.01,
          note: "Mock provider usage",
        },
        activeVersionId: versionId,
        createdAtIso: "2026-02-01T10:21:00.000Z",
        updatedAtIso: "2026-02-01T10:25:00.000Z",
      },
      { dbPath: sourceDbPath }
    );

    await insertFactoryVersion(
      {
        id: versionId,
        jobId,
        versionNumber: 1,
        bundle,
        validationReport,
        bundleHash: sha256Hex(sourceDbPath),
        createdByLearnerId: learnerId,
        createdAtIso: "2026-02-01T10:22:00.000Z",
      },
      { dbPath: sourceDbPath }
    );

    await insertReviewDecision(
      {
        id: decisionId,
        jobId,
        versionId,
        reviewerLearnerId: learnerId,
        decision: "approved",
        notes: "Verified topology, HLD ports, and simulation telemetry.",
        createdAtIso: "2026-02-01T10:23:00.000Z",
      },
      { dbPath: sourceDbPath }
    );

    await insertPublishedContent(
      {
        id: publishedId,
        jobId,
        versionId,
        slug: bundle.slug,
        targetPathId: bundle.curriculumPlan.targetPathId,
        targetLessonId: bundle.lessonDefinition.id,
        status: "published",
        publishedByLearnerId: learnerId,
        publishedAtIso: "2026-02-01T10:24:00.000Z",
      },
      { dbPath: sourceDbPath }
    );

    await insertFactoryAuditLog(
      {
        id: auditId,
        actorLearnerId: learnerId,
        action: "factory.publish",
        jobId,
        versionId,
        details: { publishedId, slug: bundle.slug },
        createdAtIso: "2026-02-01T10:24:05.000Z",
      },
      { dbPath: sourceDbPath }
    );

    // Ensure source diagnostics contain zero sensitive PII/tokens
    const sourceDiag = getDatabaseDiagnostics(sourceDbPath);
    expect(sourceDiag.tableRowCounts).toEqual({
      learners: 1,
      sessions: 1,
      enrollments: 1,
      lesson_progress: 1,
      assessment_attempts: 1,
      resume_state: 1,
      factory_jobs: 1,
      factory_versions: 1,
      factory_review_decisions: 1,
      factory_published_content: 1,
      factory_audit_logs: 1,
      workbench_architectures: 0,
      workbench_experiments: 0,
      challenge_progress: 0,
      challenge_attempts: 0,
      schema_migrations: EXPECTED_VERSIONS.length,
    });
    const diagSerialized = JSON.stringify(sourceDiag);
    expect(diagSerialized).not.toContain("recovery.author@archverse.dev");
    expect(diagSerialized).not.toContain(authResult.sessionToken);

    // 3. Online WAL-safe backup while source DB is open
    const backupResult = backupSqliteDatabase(backupPath, { sourceDbPath });
    expect(backupResult.valid).toBe(true);
    expect(backupResult.integrityCheckOk).toBe(true);
    expect(backupResult.schemaVersion).toBe(LATEST_VERSION);
    expect(backupResult.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(backupResult.sha256).toBe(sha256Hex(backupPath));
    expect(backupResult.tableRowCounts).toEqual(sourceDiag.tableRowCounts);

    const verifyResult = verifyDatabaseBackup(backupPath);
    expect(verifyResult.sha256).toBe(backupResult.sha256);
    expect(verifyResult.tableRowCounts).toEqual(sourceDiag.tableRowCounts);

    // 4. Close source DB and restore into an isolated target DB file
    closeAllDatabases();
    const restoreResult = restoreSqliteDatabase(backupPath, restoredDbPath);
    expect(restoreResult.sha256).toBe(backupResult.sha256);
    expect(restoreResult.diagnostics.foreignKeysEnabled).toBe(true);
    expect(restoreResult.diagnostics.integrityCheckOk).toBe(true);
    expect(restoreResult.diagnostics.busyTimeoutMs).toBe(5000);
    expect(restoreResult.tableRowCounts).toEqual(sourceDiag.tableRowCounts);

    // 5. Verify EVERY persisted record across Phase 7 & Phase 8 in restored DB
    const restoredProgress = await getPersistedProgressState(
      learnerId,
      restoredDbPath
    );
    expect(restoredProgress.enrollments["path-distributed-systems"]).toBeDefined();
    expect(
      restoredProgress.lessonProgress["lesson-ds-request-journey"]?.lastTimeMs
    ).toBe(18500);
    expect(restoredProgress.lastResumeTarget?.lessonId).toBe(
      "lesson-ds-request-journey"
    );
    expect(restoredProgress.attempts).toHaveLength(1);
    expect(restoredProgress.attempts[0]?.attemptId).toBe("attempt-p9-1");
    expect(restoredProgress.attempts[0]?.passed).toBe(true);

    const restoredDb = getDatabase(restoredDbPath);
    const sessionRow = restoredDb
      .prepare("SELECT learner_id, revoked_at FROM sessions WHERE learner_id = ?")
      .get(learnerId) as { learner_id: string; revoked_at: string | null } | undefined;
    expect(sessionRow?.learner_id).toBe(learnerId);
    expect(sessionRow?.revoked_at).toBeNull();

    const restoredJob = await getFactoryJobById(jobId, { dbPath: restoredDbPath });
    expect(restoredJob?.status).toBe("published");
    expect(restoredJob?.activeVersionId).toBe(versionId);

    const restoredVersion = await getFactoryVersionById(versionId, {
      dbPath: restoredDbPath,
    });
    expect(restoredVersion?.bundle.slug).toBe(bundle.slug);
    expect(restoredVersion?.validationReport.publicationBlocked).toBe(false);

    const restoredDecisions = await listReviewDecisionsForJob(jobId, {
      dbPath: restoredDbPath,
    });
    expect(restoredDecisions).toHaveLength(1);
    expect(restoredDecisions[0]?.decision).toBe("approved");

    const restoredPublished = await getActivePublishedContentByLessonId(
      bundle.lessonDefinition.id,
      { dbPath: restoredDbPath }
    );
    expect(restoredPublished?.publication.id).toBe(publishedId);
    expect(restoredPublished?.version.id).toBe(versionId);

    const restoredAuditLogs = await listFactoryAuditLogsForJob(jobId, {
      dbPath: restoredDbPath,
    });
    expect(restoredAuditLogs).toHaveLength(1);
    expect(restoredAuditLogs[0]?.action).toBe("factory.publish");

    const fkViolations = restoredDb.prepare("PRAGMA foreign_key_check;").all();
    expect(fkViolations).toHaveLength(0);
  });

  it("safely rejects missing, corrupt, and under-migrated backup files without overwriting existing DB", async () => {
    const tmpDir = makeTempDir();
    const missingPath = path.join(tmpDir, "does-not-exist.db");
    const corruptTextPath = path.join(tmpDir, "corrupt-text.db");
    const corruptBtreePath = path.join(tmpDir, "corrupt-btree.db");
    const oldSchemaPath = path.join(tmpDir, "old-schema-v2.db");
    const liveDbPath = path.join(tmpDir, "live-protected.db");

    // Seed live target DB that must remain intact when restore fails
    const reg = await registerAccount(
      {
        email: "protected@archverse.dev",
        password: "ProtectedPassword123!",
        displayName: "Protected Learner",
      },
      { dbPath: liveDbPath }
    );
    closeDatabaseAtPath(liveDbPath);

    // 1. Missing backup file
    expect(() => verifyDatabaseBackup(missingPath)).toThrow(/does not exist/i);
    expect(() => restoreSqliteDatabase(missingPath, liveDbPath)).toThrow(
      /does not exist/i
    );

    // 2. Non-SQLite corrupt text file
    fs.writeFileSync(corruptTextPath, "corrupted non-sqlite payload", "utf8");
    expect(() => verifyDatabaseBackup(corruptTextPath)).toThrow();
    expect(() => restoreSqliteDatabase(corruptTextPath, liveDbPath)).toThrow();

    // 3. Valid SQLite file truncated / byte-corrupted in B-tree payload
    const validDbPath = path.join(tmpDir, "valid-source.db");
    await registerAccount(
      {
        email: "temp@archverse.dev",
        password: "TempPassword123!",
        displayName: "Temp",
      },
      { dbPath: validDbPath }
    );
    const validBackupPath = path.join(tmpDir, "valid-backup.db");
    backupSqliteDatabase(validBackupPath, { sourceDbPath: validDbPath });
    const bytes = fs.readFileSync(validBackupPath);
    // Corrupt bytes near the end of the SQLite database file while preserving header
    const corruptedBytes = Buffer.from(bytes);
    for (let i = Math.floor(corruptedBytes.length * 0.6); i < corruptedBytes.length; i += 1) {
      corruptedBytes[i] = (corruptedBytes[i]! ^ 0xff) & 0xff;
    }
    fs.writeFileSync(corruptBtreePath, corruptedBytes);
    expect(() => verifyDatabaseBackup(corruptBtreePath)).toThrow();
    expect(() => restoreSqliteDatabase(corruptBtreePath, liveDbPath)).toThrow();

    // 4. Old schema (only Migrations 1 & 2) rejected by default minSchemaVersion = 3
    const oldDb = new DatabaseSync(oldSchemaPath);
    try {
      oldDb.exec(`
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      for (const m of LEARNING_MIGRATIONS.slice(0, 2)) {
        oldDb.exec(m.sql);
        oldDb
          .prepare(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
          )
          .run(m.version, m.name, "2026-01-01T00:00:00.000Z");
      }
    } finally {
      oldDb.close();
    }
    expect(() => verifyDatabaseBackup(oldSchemaPath)).toThrow(/schema version/i);
    expect(() => restoreSqliteDatabase(oldSchemaPath, liveDbPath)).toThrow(
      /schema version/i
    );

    // Live DB must still be intact with original learner
    const diag = getDatabaseDiagnostics(liveDbPath);
    expect(diag.integrityCheckOk).toBe(true);
    expect(diag.tableRowCounts.learners).toBe(1);
    const row = getDatabase(liveDbPath)
      .prepare("SELECT email FROM learners WHERE id = ?")
      .get(reg.learner.id) as { email: string } | undefined;
    expect(row?.email).toBe("protected@archverse.dev");
  });

  it("runs scripts/db-backup-restore.mjs CLI end-to-end (backup, verify, restore) with zero build step", async () => {
    const tmpDir = makeTempDir();
    const sourceDbPath = path.join(tmpDir, "cli-source.db");
    const backupPath = path.join(tmpDir, "cli-backup.db");
    const restoredDbPath = path.join(tmpDir, "cli-restored.db");
    const cliPath = path.resolve(process.cwd(), "scripts", "db-backup-restore.mjs");

    const reg = await registerAccount(
      {
        email: "cli.operator@archverse.dev",
        password: "CliPassword123!",
        displayName: "CLI Operator",
      },
      { dbPath: sourceDbPath }
    );
    await upsertEnrollment(
      reg.learner.id,
      {
        pathId: "path-distributed-systems",
        enrolledAtIso: "2026-03-01T08:00:00.000Z",
        lastAccessedAtIso: "2026-03-01T08:05:00.000Z",
      },
      sourceDbPath
    );
    closeDatabaseAtPath(sourceDbPath);

    const backupStdout = execFileSync(
      process.execPath,
      [cliPath, "backup", "--out", backupPath, "--db", sourceDbPath],
      { encoding: "utf8" }
    );
    const backupJson = JSON.parse(backupStdout) as {
      valid: boolean;
      sha256: string;
      schemaVersion: number;
      tableRowCounts: Record<string, number>;
    };
    expect(backupJson.valid).toBe(true);
    expect(backupJson.schemaVersion).toBe(LATEST_VERSION);
    expect(backupJson.tableRowCounts.learners).toBe(1);
    expect(backupJson.tableRowCounts.enrollments).toBe(1);

    const verifyStdout = execFileSync(
      process.execPath,
      [cliPath, "verify", "--in", backupPath],
      { encoding: "utf8" }
    );
    const verifyJson = JSON.parse(verifyStdout) as {
      valid: boolean;
      sha256: string;
    };
    expect(verifyJson.valid).toBe(true);
    expect(verifyJson.sha256).toBe(backupJson.sha256);

    const restoreStdout = execFileSync(
      process.execPath,
      [cliPath, "restore", "--in", backupPath, "--to", restoredDbPath],
      { encoding: "utf8" }
    );
    const restoreJson = JSON.parse(restoreStdout) as {
      restored: boolean;
      foreignKeysEnabled: boolean;
      integrityCheckOk: boolean;
      tableRowCounts: Record<string, number>;
    };
    expect(restoreJson.restored).toBe(true);
    expect(restoreJson.foreignKeysEnabled).toBe(true);
    expect(restoreJson.integrityCheckOk).toBe(true);
    expect(restoreJson.tableRowCounts.learners).toBe(1);
    expect(restoreJson.tableRowCounts.enrollments).toBe(1);

    // Verify restored DB via TypeScript repository
    const restoredProgress = await getPersistedProgressState(
      reg.learner.id,
      restoredDbPath
    );
    expect(restoredProgress.enrollments["path-distributed-systems"]).toBeDefined();

    // CLI fails with non-zero exit code on missing backup
    const badRun = spawnSync(
      process.execPath,
      [cliPath, "verify", "--in", path.join(tmpDir, "missing.db")],
      { encoding: "utf8" }
    );
    expect(badRun.status).not.toBe(0);
    expect(badRun.stderr).toContain("[db-backup-restore]");
  });
});
