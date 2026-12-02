# ArchVerse — Phase 7: Learning Platform & Multi-Domain Curriculum

**Phase Status:** Complete (uncommitted working tree on `main`)  
**Key Subsystems:** `src/engine/learning/`, `src/server/learning/`, `src/app/api/**`, `src/components/learning/`, `src/app/learn/**`, `/dashboard`, `/account`, `/login`, `/register`

---

## 1. Architecture Overview

Phase 7 extends ArchVerse from single-session 3D simulations and LLD inspection into a multi-domain curriculum platform backed by server-side persistence, anonymous-to-registered account upgrades, server-graded assessments, and bidirectional 3D workspace synchronization while keeping **Free Exploration** (`/`, `/lesson`) unrestricted.

```text
Browser ("use client")                         Next.js App Router API (Node 24)
──────────────────────                         ───────────────────────────────
PathDiscoveryView / PathDetailView             /api/learning/paths, /enroll
CourseDetailView  / LessonDetailView   ────▶   /api/learning/progress
AssessmentRunner                       ────▶   /api/learning/assessments/[id], /submit
DashboardView     / AccountView        ────▶   /api/learning/dashboard, /api/auth/*
LessonPersistenceSync (3D Workbench)   ◀───▶   learningService -> learningRepository
                                                            │
Imports ONLY answer-free:                                   ▼
  publicCurriculum.ts                          Built-in node:sqlite (DatabaseSync)
  progressEngine.ts                            WAL + foreign_keys + schema_migrations
  learningTypes.ts / learningSchema.ts         learners, sessions, enrollments,
                                               lesson_progress, assessment_attempts,
Zero answer keys in .next/static/chunks        resume_state
```

---

## 2. Pure TypeScript Curriculum & Assessment Domain (`src/engine/learning/`)

All domain modules under `src/engine/learning/` remain 100% pure TypeScript (`zod@4.6.7` only) with zero `react`, `next`, `three`, `zustand`, `node:sqlite`, or browser DOM imports:

- **`learningTypes.ts` & `learningSchema.ts`:**
  - Hierarchy: `LearningPath` -> `CurriculumCourse` -> `CurriculumModule` -> `CurriculumLessonDefinition` -> chapters & `LearningActivity` records (`interactive-3d-lesson`, `lld-exploration`, `simulation-experiment`, `assessment`, `concept-reading`).
  - Cycle-free prerequisite DAG validation via DFS across paths, courses, and lessons, plus cross-reference validation against Phase 5 (`REQUEST_JOURNEY_LESSON`) and Phase 6 (`LLD_BLUEPRINT_CATALOGUE`).
  - ISO-8601 datetime schema validation (`IsoDatetimeStringSchema`) and strict exclusion of client-controlled `markCompleted`, `attemptId`, or spoofed timestamps.
- **`publicCurriculum.ts` vs `standaloneAssessments.ts` & `learningCatalog.ts` (Anti-Spoiler Bundle Isolation):**
  - Client UI components import ONLY from `publicCurriculum.ts` (`LEARNING_PATHS` + `PUBLIC_ASSESSMENT_SUMMARIES` containing zero `questions`, `correctOptionIds`, `explanation`, or `feedback`) and `progressEngine.ts`.
  - Authoritative standalone answers (`STANDALONE_ASSESSMENTS`) and server catalog resolution (`LEARNING_ASSESSMENTS`, `getAssessment`) live in `standaloneAssessments.ts` / `learningCatalog.ts` and are never imported by `"use client"` components.
- **Curriculum Structure (`5` Published Learning Paths):**
  1. `path-distributed-systems` (**Distributed Systems Fundamentals**): Two courses uniting Phase 5's `lesson-ds-request-journey` (`lesson-request-journey` + 5 experiments + adapted chapter checks), `lesson-ds-lifecycle-synthesis` (capstone requiring `assess-ds-request-lifecycle-synthesis`), and all **8 Phase 6 LLD blueprints** across `lesson-ds-edge-gateway-lld`, `lesson-ds-compute-cache-lld`, and `lesson-ds-async-storage-lld`.
  2. `path-system-design-fundamentals` (**System Design Fundamentals**): Capacity/SLA estimation and storage replication/partitioning (`assess-sdf-fundamentals-check`).
  3. `path-backend-microservices` (**Backend & Microservices Architecture**): Hexagonal layers and API Gateway policies (`assess-bm-service-boundaries`).
  4. `path-scalability-reliability` (**Scalability, Caching & Reliability Engineering**): Burst handling and blast-radius fault isolation (`assess-sr-resilience-check`).
  5. `path-advanced-system-design` (**Advanced Real-World Systems**): Locked behind `prerequisitePathIds: ["path-distributed-systems"]`, synthesizing global traffic steering and partitioned event streaming (`assess-adv-architecture-review`).
- **`assessmentEngine.ts`:**
  - Zero-duplication adapters `adaptPhase5KnowledgeCheck` and `adaptPhase6LldQuiz`.
  - Anti-spoiler `stripAssessmentAnswers`, server-side grading (`single-choice`, `multiple-choice`, `true-false`), and idempotent attempt recording via `submissionKey`.
- **`progressEngine.ts`:**
  - Monotonic status derivation (`locked` / `not-started` / `in-progress` / `completed`) driven exclusively by catalog `completionThreshold` (`minChaptersCompleted` and server-verified `requiredAssessmentIds`).
  - Zero-fabrication `buildDashboardSummary` and `computeRecommendedNextLesson`.

---

## 3. Server Persistence, Migrations & Authentication (`src/server/learning/`)

Implemented with Node 24 built-in `node:sqlite` (`serverExternalPackages: ["node:sqlite"]` in `next.config.ts`) and `node:crypto` — **0 added npm dependencies**:

- **Migrations & Schema (`db.ts`):**
  - Enforces `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, and `PRAGMA busy_timeout = 5000`.
  - Idempotent versioned migration runner (`schema_migrations`, Migration `1`: `001_initial_learning_schema`) creating `learners`, `sessions`, `enrollments`, `lesson_progress`, `assessment_attempts`, and `resume_state` with foreign-key cascading and `(learner_id, submission_key)` uniqueness.
- **Auth & Sessions (`auth.ts`):**
  - Password hashing via per-user 16-byte random salt + `scryptSync` (64-byte key) + `timingSafeEqual` (plus constant-time dummy verification on missing emails).
  - Signed `HttpOnly; SameSite=Lax` HMAC-SHA256 cookies (`archverse_session` for accounts, `archverse_anon` for anonymous sessions) backed by SHA-256 hashed server-side tokens in `sessions` with expiration checks, `logoutSession` revocation, and expired/revoked row pruning.
  - Same-Origin validation (`assertSameOrigin`) rejecting `sec-fetch-site: cross-site`, invalid `Origin` / `Referer`, `Origin: "null"`, and untrusted `x-forwarded-host` unless `ARCHVERSE_TRUST_PROXY=true` or `VERCEL=1`.
  - Transactional anonymous progress claim during `/api/auth/register` (`claimAnonymousProgress !== false`, opt-out supported via `claimAnonymousProgress: false`).
- **Transactional API Integrity (`learningService.ts`, `learningRepository.ts`, `src/app/api/**`):**
  - `GET /api/learning/assessments/[assessmentId]` strips answer keys and omits `questionResults` / `answers` from historical attempt summaries.
  - `POST /api/learning/assessments/[assessmentId]/submit` stamps server `submittedAtIso`, ignores client `attemptId` (using `submissionKey` deduplication or UUID fallback), commits atomically inside SQLite transactions, and promotes linked lesson completion when thresholds are satisfied.
  - `POST /api/learning/progress` rejects client-controlled `markCompleted` (`400 FORBIDDEN_FIELD`), filters chapter/activity/LLD IDs against catalog definitions, and stamps authoritative server timestamps.

---

## 4. Platform UI, Deep-Linking & 3D Workspace Sync

- **App Router Pages:**
  - `/learn`: Multi-domain catalog discovery, difficulty/domain filtering, search, unlock & prerequisite explanations.
  - `/learn/[pathId]`: Path syllabus, prerequisite chain, course cards, and explicit path enrollment (`POST /api/learning/enroll`).
  - `/learn/[pathId]/[courseId]` & `/learn/[pathId]/[courseId]/[lessonId]`: Lesson syllabus, chapter review & direct 3D launch links (`?curriculumLessonId=`, `?chapter=`, `?t=`, `?lld=`, `?scenario=`), LLD/simulation activity checklists, and embedded `AssessmentRunner`.
  - `/dashboard`: 100% derived metrics overview, `Continue Learning` resume banner, `Recommended Next Lesson`, enrolled path breakdown, completed lessons, and recent attempts.
  - `/login`, `/register`, `/account`: Credential sign-in, guest progress claim toggle, session badge, display name updates (`PATCH /api/auth/profile`), and sign-out.
- **Persistent 3D Bridge (`LessonPersistenceSync.tsx` + `useWorkspaceStore.ts`):**
  - Initializes active scene *before* applying URL deep-link parameters (`?chapter=`, `?t=`, `?lld=`) so `PersistentViewportHost` and `ArchVerseShell` never reset deep-linked HLD/LLD states.
  - Hydrates persisted chapters, step visits, Phase 5/6 check answers, and resume time on `/lesson` (and lazily if switching to `Lesson 01` from `/`) without interrupting an active user scrub or playback.
  - Debounces background sync on milestones, pauses, assessment checks, and LLD visits (`keepalive: true`), keeping 60 FPS WebGL playback decoupled from network writes.

---

## 5. Environment Configuration

- `ARCHVERSE_DB_PATH`: SQLite database path (default `./data/archverse-learning.db`).
- `ARCHVERSE_SESSION_SECRET`: HMAC signing key for cookies (falls back to an ephemeral key in dev/local runs unless `ARCHVERSE_REQUIRE_SESSION_SECRET=true` is set in production).
- `ARCHVERSE_TRUST_PROXY`: Set `"true"` behind a trusted reverse proxy that strips client-supplied `x-forwarded-*` headers.
- `ARCHVERSE_REQUIRE_SESSION_SECRET`: Set `"true"` in production deployments to fail startup cleanly if `ARCHVERSE_SESSION_SECRET` is missing.
