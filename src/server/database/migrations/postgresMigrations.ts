import type { SchemaMigration } from "../types";

/**
 * PostgreSQL / Neon-compatible ordered forward migrations mirroring all
 * Phase 7–9 SQLite tables, constraints, indexes, and worker lease columns.
 */
export const POSTGRES_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    name: "001_initial_learning_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS learners (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('anonymous', 'account')),
        email TEXT UNIQUE,
        password_hash TEXT,
        display_name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        revoked_at TIMESTAMPTZ
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_learner_id
        ON sessions(learner_id);

      CREATE TABLE IF NOT EXISTS enrollments (
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        path_id TEXT NOT NULL,
        enrolled_at TIMESTAMPTZ NOT NULL,
        last_accessed_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (learner_id, path_id)
      );

      CREATE INDEX IF NOT EXISTS idx_enrollments_learner_id
        ON enrollments(learner_id);

      CREATE TABLE IF NOT EXISTS lesson_progress (
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        lesson_id TEXT NOT NULL,
        path_id TEXT NOT NULL,
        course_id TEXT NOT NULL,
        module_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('not-started', 'in-progress', 'completed')),
        visited_chapter_ids_json JSONB NOT NULL,
        completed_chapter_ids_json JSONB NOT NULL,
        visited_step_ids_json JSONB NOT NULL,
        completed_activity_ids_json JSONB NOT NULL,
        visited_lld_blueprint_ids_json JSONB NOT NULL,
        last_chapter_id TEXT,
        last_time_ms DOUBLE PRECISION,
        started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (learner_id, lesson_id)
      );

      CREATE INDEX IF NOT EXISTS idx_lesson_progress_learner_id
        ON lesson_progress(learner_id);

      CREATE TABLE IF NOT EXISTS assessment_attempts (
        attempt_id TEXT NOT NULL,
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        assessment_id TEXT NOT NULL,
        submission_key TEXT,
        submitted_at TIMESTAMPTZ NOT NULL,
        answers_json JSONB NOT NULL,
        score DOUBLE PRECISION NOT NULL,
        max_score DOUBLE PRECISION NOT NULL,
        score_pct DOUBLE PRECISION NOT NULL,
        passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
        question_results_json JSONB NOT NULL,
        seq_num BIGINT GENERATED ALWAYS AS IDENTITY,
        PRIMARY KEY (learner_id, attempt_id),
        UNIQUE (learner_id, submission_key)
      );

      CREATE INDEX IF NOT EXISTS idx_assessment_attempts_learner_assessment
        ON assessment_attempts(learner_id, assessment_id, submitted_at, seq_num);

      CREATE TABLE IF NOT EXISTS resume_state (
        learner_id TEXT PRIMARY KEY REFERENCES learners(id) ON DELETE CASCADE,
        path_id TEXT NOT NULL,
        course_id TEXT NOT NULL,
        module_id TEXT NOT NULL,
        lesson_id TEXT NOT NULL,
        chapter_id TEXT,
        time_ms DOUBLE PRECISION,
        phase5_lesson_id TEXT,
        lld_blueprint_id TEXT,
        updated_at TIMESTAMPTZ NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "002_phase8_ai_content_factory",
    sql: `
      ALTER TABLE learners ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'learner';

      CREATE TABLE IF NOT EXISTS factory_jobs (
        id TEXT PRIMARY KEY,
        owner_learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        idempotency_key TEXT,
        brief_json JSONB NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        status TEXT NOT NULL,
        current_stage TEXT NOT NULL,
        stages_json JSONB NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        usage_json JSONB NOT NULL,
        active_version_id TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        UNIQUE (owner_learner_id, idempotency_key)
      );

      CREATE INDEX IF NOT EXISTS idx_factory_jobs_owner_updated
        ON factory_jobs(owner_learner_id, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_jobs_status_updated
        ON factory_jobs(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS factory_versions (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES factory_jobs(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        bundle_json JSONB NOT NULL,
        validation_report_json JSONB NOT NULL,
        bundle_hash TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES learners(id),
        created_at TIMESTAMPTZ NOT NULL,
        UNIQUE (job_id, version_number)
      );

      CREATE INDEX IF NOT EXISTS idx_factory_versions_job_version
        ON factory_versions(job_id, version_number DESC);

      CREATE TABLE IF NOT EXISTS factory_review_decisions (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES factory_jobs(id) ON DELETE CASCADE,
        version_id TEXT NOT NULL REFERENCES factory_versions(id) ON DELETE CASCADE,
        reviewer_id TEXT NOT NULL REFERENCES learners(id),
        decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'changes-requested')),
        notes TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_factory_review_decisions_job_created
        ON factory_review_decisions(job_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_review_decisions_version
        ON factory_review_decisions(version_id);

      CREATE TABLE IF NOT EXISTS factory_published_content (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES factory_jobs(id),
        version_id TEXT NOT NULL REFERENCES factory_versions(id),
        slug TEXT NOT NULL,
        target_path_id TEXT NOT NULL,
        target_lesson_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('published', 'rolled-back')),
        published_by TEXT NOT NULL REFERENCES learners(id),
        published_at TIMESTAMPTZ NOT NULL,
        rolled_back_at TIMESTAMPTZ
      );

      CREATE INDEX IF NOT EXISTS idx_factory_published_status_path
        ON factory_published_content(status, target_path_id, published_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_published_lesson
        ON factory_published_content(target_lesson_id, status);

      CREATE INDEX IF NOT EXISTS idx_factory_published_job
        ON factory_published_content(job_id, published_at DESC);

      CREATE TABLE IF NOT EXISTS factory_audit_logs (
        id TEXT PRIMARY KEY,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        job_id TEXT,
        version_id TEXT,
        details_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_factory_audit_logs_job_created
        ON factory_audit_logs(job_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_audit_logs_actor_created
        ON factory_audit_logs(actor_id, created_at DESC);
    `,
  },
  {
    version: 3,
    name: "003_phase9_production_indexes_and_integrity",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_revoked
        ON sessions(expires_at, revoked_at);

      CREATE INDEX IF NOT EXISTS idx_factory_versions_job_version
        ON factory_versions(job_id, version_number DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_published_lesson_status
        ON factory_published_content(target_lesson_id, status, published_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_audit_job_created
        ON factory_audit_logs(job_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_assessment_attempts_learner_submitted
        ON assessment_attempts(learner_id, submitted_at DESC);
    `,
  },
  {
    version: 4,
    name: "004_phase9_worker_leases_and_postgres_readiness",
    sql: `
      ALTER TABLE factory_jobs ADD COLUMN IF NOT EXISTS worker_id TEXT;
      ALTER TABLE factory_jobs ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;
      ALTER TABLE factory_jobs ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ;
      ALTER TABLE factory_jobs ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ;

      CREATE INDEX IF NOT EXISTS idx_factory_jobs_claimable
        ON factory_jobs(status, next_retry_at, created_at);

      CREATE INDEX IF NOT EXISTS idx_factory_jobs_lease_expires
        ON factory_jobs(status, lease_expires_at);
    `,
  },
  {
    version: 5,
    name: "005_phase12_workbench_architectures",
    sql: `
      CREATE TABLE IF NOT EXISTS workbench_architectures (
        id TEXT PRIMARY KEY,
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        document_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_workbench_architectures_learner_updated
        ON workbench_architectures(learner_id, updated_at DESC);
    `,
  },
  {
    version: 6,
    name: "006_phase13_workbench_experiments",
    sql: `
      CREATE TABLE IF NOT EXISTS workbench_experiments (
        id TEXT PRIMARY KEY,
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        engine_version TEXT NOT NULL,
        record JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_workbench_experiments_learner_updated
        ON workbench_experiments(learner_id, updated_at DESC);
    `,
  },
  {
    version: 7,
    name: "007_phase14_challenges",
    sql: `
      CREATE TABLE IF NOT EXISTS challenge_progress (
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        challenge_id TEXT NOT NULL,
        status TEXT NOT NULL,
        best_score INTEGER,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        started_at TIMESTAMPTZ NOT NULL,
        completed_at TIMESTAMPTZ,
        last_attempt_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (learner_id, challenge_id)
      );

      CREATE TABLE IF NOT EXISTS challenge_attempts (
        id TEXT PRIMARY KEY,
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        challenge_id TEXT NOT NULL,
        challenge_version INTEGER NOT NULL,
        assessment_version TEXT NOT NULL,
        status TEXT NOT NULL,
        score INTEGER,
        passed INTEGER NOT NULL,
        document_fingerprint TEXT NOT NULL,
        document_json JSONB NOT NULL,
        result_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_challenge_attempts_learner_challenge_created
        ON challenge_attempts(learner_id, challenge_id, created_at DESC);
    `,
  },
];
