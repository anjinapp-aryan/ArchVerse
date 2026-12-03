# ArchVerse — Phase 8 AI Content Factory Architecture & Open-Source Reuse Audit

> **Guiding Principle:** `REUSE > ADAPT > REFERENCE > REJECT`  
> **Verified Environment:** `Node v24.14.1` (Windows x64), `next@16.4.6` (`next build --webpack`, `serverExternalPackages: ["node:sqlite"]`), `react@19.3.1`, `react-dom@19.3.1`, `typescript@7.0.2` (`strict: true`, `noUncheckedIndexedAccess: true`), `zod@4.6.7`, `zustand@5.1.0`, `tailwindcss@4.3.5`, `three@0.187.0`, `vitest@5.1.2`, `@playwright/test@1.65.1`.

---

## 1. Executive Summary & Phase 8 Architecture Decisions

Phase 8 introduces the **AI Content Factory** (declarative generation, validation, deterministic simulation verification, spatial layout checking, persistence, and review/publishing of HLD lessons, LLD blueprints, curriculum modules, and assessments) while preserving ArchVerse's zero-paid-service policy, pure-TS engine isolation (`ADR-003`, `ADR-008`), Windows native-build safety (`ADR-013`), and zero-HTML XSS posture:

1. **Model / Provider Integration & Structured JSON Generation (`src/server/factory/`):**
   - **ADAPT** standard Web `fetch` + `zod@4.6.7` built-in `z.toJSONSchema()` (verified natively on `.object()`, `.enum()`, `.tuple()`, `.refine()`, `.superRefine()`, and targets `'draft-7'` / `'openapi-3.0'`) behind a unified `ContentModelProvider` interface — **0 new npm dependencies**.
   - Supports **4 zero-cost / free-tier / offline execution modes**:
     1. **Ollama** (local open-weight models e.g. `qwen2.5:14b`, `llama3.1` at `OLLAMA_BASE_URL`, `format: jsonSchema`),
     2. **OpenAI-compatible REST** (Groq free tier, OpenRouter `:free` models, vLLM, LM Studio via `OPENAI_COMPAT_BASE_URL` + `response_format`),
     3. **Google Gemini REST API** (`GEMINI_API_KEY` free tier via `generativelanguage.googleapis.com/v1beta` + `responseSchema` / `responseMimeType: "application/json"`),
     4. **Deterministic Mock Provider** (`provider: "mock"` — zero API keys, zero network calls for Vitest/Playwright/CI).
   - **REJECT** `ai` (Vercel AI SDK), `@google/genai`, `openai`, `@anthropic-ai/sdk`, and `@instructor-ai/instructor` (redundant SDK bloat, paid-API orientation, or Zod v3 mismatch in `instructor-js` when native `fetch` + `z.toJSONSchema()` covers all target endpoints cleanly).
2. **Pipeline Orchestration (`src/server/factory/pipeline.ts`):**
   - **ADAPT** a deterministic, resumable TypeScript state-machine (`queued -> running -> validating -> awaiting-review -> approved -> published | rejected | failed | cancelled`) with bounded stage self-correction repair passes persisted in `node:sqlite` (`LEARNING_MIGRATIONS` v2+ via `getDatabase()` / `withTransaction()`).
   - **REJECT** `@langchain/langgraph`, `langchain`, and `mastra` (`@mastra/core`) — LangGraph adds unnecessary `@langchain/*` dependency trees for a fixed staged DAG, and Mastra uses a dual-license open-core model (Apache-2.0 core + commercial `ee/` Mastra Enterprise License) with framework overlap.
3. **Content Validation, Cross-Artifact Verification & Sanitization (`src/engine/factory/`):**
   - **REUSE** all Phase 3–7 Zod schemas and pure-TS validators (`SimulationConfigSchema`, `PrimitiveConfigSchema`, `AssemblyDefinitionSchema`, `LessonDefinitionSchema`, `LLDBlueprintSchema`, `validateBlueprintHierarchy`, `validateLearningCatalog`, `PORT_COMPATIBILITY_MATRIX`, `arePortsCompatible`, `SimulationEngine`).
   - **BUILD / ADAPT** a pure-TS cross-artifact verifier (`validateGeneratedBundle`: ID alignment across topology/scene/lesson/LLD/curriculum/assessments, `SimulationEngine` deterministic smoke-run check, XZ spatial footprint collision & camera framing checks) plus a strict plain-text / Markdown / URL sanitizer (`sanitizeGeneratedText`, `sanitizeExternalUrl`).
   - **REJECT** `dompurify`, `isomorphic-dompurify`, and `marked` — repository inspection confirms ArchVerse renders **zero** `dangerouslySetInnerHTML` or raw HTML (`0` occurrences across `src/`), and `isomorphic-dompurify` pulls `jsdom` + optional native `canvas` into Next.js Webpack server builds.
4. **Automated Spatial Layout (`src/engine/factory/autoLayout.ts`):**
   - **DEFER / REFERENCE** `elkjs` (`0.13.0`, dual `EPL-2.0 OR GPL-3.0-or-later`). Build a compact deterministic topological tier + XZ grid placer honoring `LLD_FOOTPRINT_PAD` (`0.24`) and `LLD_FOOTPRINT_MIN_CLEARANCE` (`0.2`) first; revisit `elkjs` under `EPL-2.0` only if complex cyclic HLD auto-routing requires layered edge-crossing minimization.

---

## 2. Exact Reusable ArchVerse Contracts & Symbols

Phase 8 reuses existing contracts without duplicating schemas, simulation loops, or persistence primitives:

| Subsystem | Source Files | Exact Reusable Symbols | Phase 8 Usage |
| --- | --- | --- | --- |
| **Shared Shell / Domain Enums** | `src/engines/content/shellSchema.ts` | `LearningDomainIdSchema`, `LearningDomainId`, `LEARNING_DOMAINS`, `ViewModeSchema`, `CameraPresetSchema`, `ScenarioPresetIdSchema`, `ScenarioPresetId` | Constrains generated domain IDs, view modes, camera presets, and scenario IDs in schemas and validators. |
| **Simulation Engine** | `src/engine/simulation/simulationSchema.ts`, `simulationTypes.ts`, `simulationEngine.ts`, `simulationRuntime.ts` | `SimulationConfigSchema`, `SimulationScenarioSchema`, `SimulationNodeSchema`, `SimulationConnectionSchema`, `FaultScheduleRuleSchema`, `validateSimulationConfig`, `validateSimulationScenario`, `SimulationEngine`, `SimulationConfig`, `SimulationScenario`, `SimulationFrameState`, `SimulationEventType` | Validates generated simulation configs/scenarios and executes headless deterministic smoke runs (`evaluateAt`) in pure Node/Vitest. |
| **Primitives & Connectivity** | `src/engine/primitives/primitiveSchema.ts`, `primitiveTypes.ts`, `primitiveRegistry.ts`, `ports.ts`, `connectivity.ts` | `PrimitiveTypeSchema`, `PrimitiveConfigSchema`, `ConnectionDefinitionSchema`, `AssemblyDefinitionSchema`, `PRIMITIVE_DEFINITIONS`, `listPrimitiveDefinitions`, `getPrimitiveDefinition`, `ConnectionValidationError` | Supplies exact 15 primitive types, port schemas, and protocol compatibility checks before any Three.js scene instantiation. |
| **Lesson Engine (Phase 5)** | `src/engine/lessons/lessonSchema.ts`, `lessonTypes.ts`, `lessonController.ts` | `LessonDefinitionSchema`, `LessonChapterSchema`, `LessonStepSchema`, `LessonKnowledgeCheckSchema`, `LessonExperimentSchema`, `validateLessonDefinition`, `SimulationEventTypeSchema`, `deriveLessonState`, `resolveActiveChapterAndStep`, `extractMetricsBreakdown`, `compareExperimentFrames` | Validates generated HLD lesson timelines (contiguous `startMs`/`endMs`, valid `primaryComponentId`/`highlightComponentIds`, camera cues, experiments, and embedded quizzes). |
| **LLD Engine (Phase 6)** | `src/engine/lld/lldSchema.ts`, `lldTypes.ts`, `lldCatalog.ts`, `lldNavigation.ts`, `src/engine/lld/visual/lldSceneDefinition.ts` | `LLDBlueprintSchema`, `validateLldBlueprint`, `validateBlueprintHierarchy`, `MAX_LLD_HIERARCHY_DEPTH` (`3`), `LLD_FOOTPRINT_PAD` (`0.24`), `LLD_FOOTPRINT_MIN_CLEARANCE` (`0.2`), `LLD_BLUEPRINT_CATALOGUE`, `getLldBlueprint`, `resolveLldBlueprintForHldComponent`, `createLldSceneDefinition` | Validates generated LLD blueprints, enforces XZ footprint clearance, prevents hierarchy cycles (`hierarchyLevel < 3`), and renders generated LLD blueprints via the single-renderer pipeline. |
| **Learning Platform (Phase 7)** | `src/engine/learning/learningSchema.ts`, `learningTypes.ts`, `assessmentEngine.ts`, `progressEngine.ts`, `publicCurriculum.ts`, `standaloneAssessments.ts` | `LearningCatalogSchema`, `LearningPathSchema`, `CurriculumCourseSchema`, `CurriculumModuleSchema`, `CurriculumLessonDefinitionSchema`, `AssessmentDefinitionSchema`, `validateLearningCatalog`, `gradeAssessmentSubmission`, `stripAssessmentAnswers`, `applyLessonProgressUpdate`, `buildDashboardSummary` | Validates generated curriculum nodes + DAG prerequisites, strips answer keys before any client payload leaves the server, and integrates published content cleanly. |
| **Server Persistence & API (Phase 7)** | `src/server/learning/db.ts`, `auth.ts`, `learningRepository.ts`, `learningService.ts`, `http.ts` | `LEARNING_MIGRATIONS`, `getDatabase`, `withTransaction`, `runLearningMigrations`, `AuthError`, `ServiceError`, `jsonNoStore`, `readJsonBody`, `handleRouteError` | Hosts Phase 8 `node:sqlite` factory job/version/review/publication tables (Migration 2), authenticated route error handling, and transactional draft-to-published promotion. |
| **Scene & Core Types** | `src/engine/core/engineTypes.ts`, `src/engine/scenes/draftingScene.ts` | `BlueprintSceneDefinition`, `CameraPresetMap`, `SceneAnnotationAnchor`, `defineDraftingScene` | Defines the declarative 3D scene contract (`DraftingSceneOutputs`) so generated HLD topologies compile into resource-tracked Three.js scenes without generating custom Three.js code. |

---

## 3. Open-Source Candidate Decision Matrix

| Category | Candidate | License | Maintenance | Next 16 / React 19 / TS 7 / Zod 4 Compatibility | Constraints / Paid-Service Risk | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| **Provider / JSON** | **Standard Web `fetch` + `zod@4.6.7` (`z.toJSONSchema()`)** | MIT (`zod`) / Platform Web API | Active (`Node v24.14.1` built-in `fetch`, `zod@4.6.7` installed) | 100% native TS 7 + Zod 4; zero client bundle impact | 0 new deps; supports Ollama, Groq/OpenRouter free tiers, Gemini REST, and deterministic Mock | **ADAPT** |
| **Provider / JSON** | `ai` (Vercel AI SDK) | Apache-2.0 | Active | Pulls multi-package `@ai-sdk/*` sub-trees | Unnecessary abstraction for non-streaming structured JSON batch generation | **REJECT** |
| **Provider / JSON** | `@google/genai` / `openai` / `@anthropic-ai/sdk` | Apache-2.0 | Active | Server-only SDKs (`@anthropic-ai/sdk` paid-only) | Redundant vendor wrappers or paid-only dependencies | **REJECT** |
| **Provider / JSON** | `@instructor-ai/instructor` (`instructor-js`) | MIT | Static (`~1.7.0`) | Built on Zod v3 assumptions (`.errors`) | Superseded by native `z.toJSONSchema()` + `safeParse` retry loop | **REJECT** |
| **Orchestration** | **Deterministic State Machine over `node:sqlite`** | MIT (Node.js Core) | Active (`Node v24.14.1`) | 100% compatible (`serverExternalPackages: ["node:sqlite"]`) | 0 new deps; deterministic resume/idempotency & full audit trail | **ADAPT** |
| **Orchestration** | `@langchain/langgraph` / `langchain` | MIT | Active | Heavy `@langchain/core` tree | Overkill for deterministic staged generation | **REJECT** |
| **Orchestration** | `mastra` / `@mastra/core` | Dual: Apache-2.0 + Mastra Enterprise License (`ee/`) | Active | Overlap with Next.js App Router runtime | Dual open-core `ee/` licensing + unnecessary weight | **REJECT** |
| **Sanitization** | **Custom Zod + Cross-Artifact Validator + Plain-Text/URL Sanitizer** | MIT (`zod@4.6.7`) | Active | Pure TS 7 (`strict: true`); zero DOM/Three.js imports | Matches ArchVerse's zero-`dangerouslySetInnerHTML` React text rendering | **BUILD / ADAPT** |
| **Sanitization** | `dompurify` / `isomorphic-dompurify` / `marked` | MPL-2.0 / MIT | Active | `jsdom` + optional native `canvas` Webpack friction | Unnecessary without raw HTML rendering | **REJECT** |
| **Auto-Layout** | **Deterministic Tier/Grid XZ Placer** (`elkjs` `0.13.0` deferred) | ArchVerse internal (`elkjs` EPL-2.0/GPL-3.0) | `elkjs` active | Pure TS; honors `LLD_FOOTPRINT_PAD` & `LLD_FOOTPRINT_MIN_CLEARANCE` | Avoids `~1.5 MB` graph engine until complex cyclic auto-routing is required | **DEFER (REFERENCE)** |

---

## 4. Free-Tier, Local Open-Weight & Zero-Key Provider Architecture

| Provider Mode | Config / Env Vars | Endpoint & Structured Output Mechanism | `z.toJSONSchema()` Options | Cost / Key Policy |
| --- | --- | --- | --- | --- |
| **Mock Provider** *(CI / zero-key default)* | `ARCHVERSE_AI_PROVIDER="mock"` | In-process deterministic generator seeded by brief | Validated directly against Zod schemas | `$0` / Zero keys / Offline deterministic |
| **Ollama (Local Open-Weight)** | `ARCHVERSE_AI_PROVIDER="ollama"`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | `POST /api/chat` (`stream: false`, `format: z.toJSONSchema(schema)`) | Default Draft 2020-12 | `$0` / Local hardware |
| **OpenAI-Compatible REST** | `ARCHVERSE_AI_PROVIDER="openai-compatible"`, `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL` | `POST /chat/completions` (`response_format: { type: "json_schema" }` with `json_object` fallback) | `z.toJSONSchema(schema, { target: "draft-7" })` | `$0` on Groq free tier / OpenRouter `:free` / vLLM / LM Studio |
| **Google Gemini REST** | `ARCHVERSE_AI_PROVIDER="gemini"`, `GEMINI_API_KEY`, `GEMINI_MODEL` | `POST /v1beta/models/${model}:generateContent` (`responseMimeType: "application/json"`, `responseSchema`) | `z.toJSONSchema(schema, { target: "openapi-3.0" })` (recursive `additionalProperties` strip) | `$0` on Gemini Developer API free tier |
