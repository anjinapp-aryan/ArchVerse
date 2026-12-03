import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import {
  clearDynamicBundleRegistry,
  computeTieredHldPositions,
  detectFootprintCollisions,
  findUnsafeStringsInPayload,
  getDynamicBundleByLessonId,
  getDynamicBundleByLldId,
  getDynamicBundleBySceneId,
  getPrimitiveFootprint,
  listDynamicPathsOverlay,
  registerDynamicBundle,
  sanitizeGeneratedText,
  unregisterDynamicBundle,
  validateGeneratedBundle,
  validateHldPortConnection,
  verifyBundleSimulation,
  type ContentBrief,
  type GeneratedContentBundle,
} from "@/engine/factory";
import { LEARNING_PATHS } from "@/engine/learning";
import { REQUEST_JOURNEY_LESSON } from "@/engine/lessons";
import {
  getLldBlueprint,
  listLldHldMappings,
} from "@/engine/lld/lldCatalog";
import { buildGeneratedHldSceneDefinition } from "@/engine/scenes/generatedHldScene";
import { createSimulationEngine } from "@/engine/simulation";
import { getSceneSimulationProfile } from "@/engine/simulation/simulationRuntime";
import {
  SimulationVisualOverlay,
  buildConduitRoutesMap,
} from "@/engine/viewport/simulationAdapter";
import { buildMockContentBundle, stripBundleAssessmentAnswers } from "@/server/factory";
import { closeAllDatabases, resetDatabaseForTests } from "@/server/learning";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as reviewRoute } from "@/app/api/factory/jobs/[jobId]/review/route";
import { POST as publishRoute } from "@/app/api/factory/jobs/[jobId]/publish/route";
import { POST as rollbackRoute } from "@/app/api/factory/jobs/[jobId]/rollback/route";
import { POST as regenerateRoute } from "@/app/api/factory/jobs/[jobId]/regenerate/route";
import { GET as jobDetailsRoute } from "@/app/api/factory/jobs/[jobId]/route";
import {
  GET as jobsGetRoute,
  POST as jobsPostRoute,
} from "@/app/api/factory/jobs/route";
import { GET as providersRoute } from "@/app/api/factory/providers/route";
import { GET as publishedRoute } from "@/app/api/factory/published/route";
import { GET as assessmentGetRoute } from "@/app/api/learning/assessments/[assessmentId]/route";
import { POST as assessmentSubmitRoute } from "@/app/api/learning/assessments/[assessmentId]/submit/route";
import { GET as dashboardRoute } from "@/app/api/learning/dashboard/route";
import { POST as enrollRoute } from "@/app/api/learning/enroll/route";
import { GET as pathsRoute } from "@/app/api/learning/paths/route";
import { POST as progressPostRoute } from "@/app/api/learning/progress/route";
import { auditPrimitiveFootprints } from "../helpers/geometryAudit";

const activeCookieJar = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get(name: string) {
      const value = activeCookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    getAll() {
      return [...activeCookieJar.entries()].map(([name, value]) => ({
        name,
        value,
      }));
    },
    has(name: string) {
      return activeCookieJar.has(name);
    },
  }),
}));

class LocalCookieJarClient {
  private readonly cookies = new Map<string, string>();

  private syncFromResponse(response: Response): void {
    const getSetCookie = (
      response.headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie;
    const rawCookies =
      typeof getSetCookie === "function"
        ? getSetCookie.call(response.headers)
        : response.headers.get("set-cookie")
          ? [response.headers.get("set-cookie") as string]
          : [];

    for (const raw of rawCookies) {
      const [nameVal, ...attrs] = raw.split(";");
      if (!nameVal) continue;
      const eqIdx = nameVal.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = nameVal.slice(0, eqIdx).trim();
      const value = decodeURIComponent(nameVal.slice(eqIdx + 1).trim());
      const isExpired = attrs.some((attr) => {
        const lower = attr.trim().toLowerCase();
        return (
          lower === "max-age=0" ||
          lower.startsWith("expires=thu, 01 jan 1970")
        );
      });

      if (isExpired || value === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  async call(
    handler: (request: Request) => Promise<Response>,
    url: string,
    init?: RequestInit
  ): Promise<Response>;
  async call<TParams extends Record<string, string>>(
    handler: (
      request: Request,
      context: { params: Promise<TParams> }
    ) => Promise<Response>,
    url: string,
    init: RequestInit | undefined,
    params: TParams
  ): Promise<Response>;
  async call<TParams extends Record<string, string>>(
    handler:
      | ((request: Request) => Promise<Response>)
      | ((
          request: Request,
          context: { params: Promise<TParams> }
        ) => Promise<Response>),
    url: string,
    init?: RequestInit,
    params?: TParams
  ): Promise<Response> {
    activeCookieJar.clear();
    for (const [k, v] of this.cookies.entries()) {
      activeCookieJar.set(k, v);
    }

    const headers = new Headers(init?.headers);
    if (!headers.has("origin") && init?.method && init.method !== "GET") {
      headers.set("origin", "http://localhost:3000");
    }

    const req = new Request(url, { ...init, headers });
    const res = params
      ? await (
          handler as (
            request: Request,
            context: { params: Promise<TParams> }
          ) => Promise<Response>
        )(req, { params: Promise.resolve(params) })
      : await (handler as (request: Request) => Promise<Response>)(req);
    this.syncFromResponse(res);
    return res;
  }
}

function makeBrief(topic = "Rate Limiting at Scale"): ContentBrief {
  return {
    topic,
    domain: "scalability-reliability",
    difficulty: "intermediate",
    targetPathId: "path-scalability-reliability",
    learningObjectives: [
      `Understand how ${topic} enforces fair capacity across edge and origin services`,
      `Evaluate latency vs durability trade-offs in ${topic} topologies`,
    ],
    prerequisiteConcepts: ["API Gateway", "Redis Cache"],
    targetDurationMinutes: 25,
    technicalDepth: "practical",
    desiredConcepts: ["Token Bucket", "Sliding Window", "Backpressure"],
    scope: {
      includeHld: true,
      includeLld: true,
      includeSimulation: true,
      includeExperiments: true,
      includeAssessments: true,
    },
    constraints: ["Keep gateway admission overhead bounded under burst traffic"],
    preferredProvider: "mock",
  };
}

describe("Phase 8 Validation, Security, 3D Scenes, RBAC & Publication", () => {
  const tempDirs: string[] = [];
  let originalDbPath: string | undefined;
  let originalSecret: string | undefined;
  let originalBootstrapEmails: string | undefined;

  beforeEach(async () => {
    originalDbPath = process.env.ARCHVERSE_DB_PATH;
    originalSecret = process.env.ARCHVERSE_SESSION_SECRET;
    originalBootstrapEmails = process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-p8-pub-"));
    tempDirs.push(tmpDir);
    process.env.ARCHVERSE_DB_PATH = path.join(tmpDir, "factory.db");
    process.env.ARCHVERSE_SESSION_SECRET = "phase8-test-secret-key-0123456789abcdef";
    process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS =
      "studio-reviewer@archverse.local";

    clearDynamicBundleRegistry();
    activeCookieJar.clear();
    await resetDatabaseForTests(process.env.ARCHVERSE_DB_PATH);
  });

  afterEach(() => {
    clearDynamicBundleRegistry();
    activeCookieJar.clear();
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
    if (originalBootstrapEmails === undefined) {
      delete process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS;
    } else {
      process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS = originalBootstrapEmails;
    }
  });

  describe("1. Pure-TS Isolation & Sanitizer Guardrails (Gates C & F)", () => {
    it("keeps all src/engine/factory/*.ts modules free of React, Next, Three.js, Zustand, SQLite, and DOM globals", () => {
      const factoryDir = path.resolve(process.cwd(), "src", "engine", "factory");
      const tsFiles = fs
        .readdirSync(factoryDir)
        .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
      expect(tsFiles.length).toBeGreaterThanOrEqual(8);

      const forbiddenImportPattern =
        /from\s+["'](?:react|react-dom|next(?:\/[^"']*)?|three(?:\/[^"']*)?|zustand(?:\/[^"']*)?|node:sqlite|@\/server[^"']*)["']/;
      const forbiddenDomPattern = /\b(?:window|document|HTMLElement|localStorage)\b/;

      for (const fileName of tsFiles) {
        const content = fs.readFileSync(path.join(factoryDir, fileName), "utf8");
        expect(content, `${fileName} must not import UI/3D/server frameworks`).not.toMatch(
          forbiddenImportPattern
        );
        expect(content, `${fileName} must not reference browser DOM globals`).not.toMatch(
          forbiddenDomPattern
        );
      }
    });

    it("detects and neutralizes XSS markup, event handlers, and javascript: URIs across payloads", () => {
      expect(sanitizeGeneratedText("<b>Hello</b> <script>alert(1)</script>"))
        .not.toMatch(/<script/i);
      expect(sanitizeGeneratedText("javascript:alert(1)")).not.toMatch(
        /javascript:/i
      );

      const bundle = buildMockContentBundle(makeBrief("Distributed Cache"), {
        jobId: "job-xss-test",
      });
      const poisoned: GeneratedContentBundle = {
        ...bundle,
        lessonDefinition: {
          ...bundle.lessonDefinition,
          subtitle: "<img src=x onerror=alert(1)> <script>evil()</script>",
        },
      };

      const unsafePaths = findUnsafeStringsInPayload(poisoned);
      expect(unsafePaths.length).toBeGreaterThan(0);

      const report = validateGeneratedBundle(poisoned);
      expect(report.publicationBlocked).toBe(true);
      expect(
        report.findings.some(
          (f) => f.severity === "critical" && /unsafe|xss|markup/i.test(f.message)
        )
      ).toBe(true);
      expect(() => registerDynamicBundle(poisoned)).toThrow(/unsafe markup/i);
    });
  });

  describe("2. Spatial Auto-Layout, Port Validation, LLD Hierarchy, Simulation Verification & 3D Disposal", () => {
    it("enforces valid port connections, eliminates footprint collisions with tiered layout, and builds leak-free 3D HLD scenes", () => {
      expect(
        validateHldPortConnection("APIGateway", "out-http", "LoadBalancer", "in-http")
      ).toEqual({ ok: true });

      const invalidPort = validateHldPortConnection(
        "APIGateway",
        "nonexistent-port",
        "LoadBalancer",
        "in-http"
      );
      expect(invalidPort.ok).toBe(false);

      const badDirection = validateHldPortConnection(
        "APIGateway",
        "in-http",
        "LoadBalancer",
        "in-http"
      );
      expect(badDirection.ok).toBe(false);

      const incompatibleType = validateHldPortConnection(
        "ClientCluster",
        "out-http",
        "DatabaseNode",
        "in-db"
      );
      expect(incompatibleType.ok).toBe(false);

      // Overlapping footprint detection + automated layout resolution
      const sampleNodes = [
        { id: "n1", type: "ClientCluster" as const },
        { id: "n2", type: "APIGateway" as const },
        { id: "n3", type: "ServiceNode" as const },
        { id: "n4", type: "DatabaseNode" as const },
      ];
      const overlappingRects = sampleNodes.map((n) => ({
        id: n.id,
        x: 0,
        z: 0,
        ...getPrimitiveFootprint(n.type),
      }));
      expect(detectFootprintCollisions(overlappingRects).length).toBeGreaterThan(0);

      const tieredPositions = computeTieredHldPositions(sampleNodes);
      const cleanRects = sampleNodes.map((n, idx) => ({
        id: n.id,
        x: tieredPositions[idx]![0],
        z: tieredPositions[idx]![2],
        ...getPrimitiveFootprint(n.type),
      }));
      expect(detectFootprintCollisions(cleanRects)).toHaveLength(0);

      // Build Three.js generated HLD scene + simulation overlay + 10x reload/dispose cycle
      const bundle = buildMockContentBundle(makeBrief("Rate Limiting at Scale"), {
        jobId: "job-scene-test",
      });
      registerDynamicBundle(bundle, { mode: "published" });

      const sceneDef = buildGeneratedHldSceneDefinition(bundle.hldTopology);
      const resources = new ResourceManager();
      const sceneManager = new SceneManager(resources);

      for (let i = 0; i < 10; i++) {
        const instance = sceneManager.loadScene(sceneDef, "desktop");
        expect(instance.primitives).toBeDefined();
        expect(instance.connections).toBeDefined();
        const fp = auditPrimitiveFootprints(instance.primitives!);
        expect(fp.ok).toBe(true);

        const routesMap = buildConduitRoutesMap(instance.connections!);
        const nodePositions = instance.root.userData.nodePositions as Record<
          string,
          readonly [number, number, number]
        >;
        const overlay = new SimulationVisualOverlay(resources, routesMap, {
          nodePositions,
          connections: instance.connections!,
          primitives: instance.primitives!,
          enableNodeBeacons: false,
        });
        const profile = getSceneSimulationProfile(
          bundle.hldTopology.id,
          "nominal"
        );
        const simEngine = createSimulationEngine();
        const frame = simEngine.evaluateAt(5_000, profile.scenario, profile.config);
        expect(overlay.applySimulationFrame(frame)).toBe(true);
        overlay.dispose();
        sceneManager.unloadScene();
      }

      sceneManager.dispose();
      expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
    });

    it("rejects unsupported SimulationEvent types, broken node references, excessive LLD depth, and cyclic LLD hierarchies", () => {
      const baseBundle = buildMockContentBundle(
        makeBrief("Distributed Payment Ledger"),
        { jobId: "job-validation-test" }
      );

      const cleanReport = validateGeneratedBundle(baseBundle);
      expect(cleanReport.publicationBlocked).toBe(false);
      expect(cleanReport.structurallyValid).toBe(true);
      expect(cleanReport.domainValid).toBe(true);
      expect(cleanReport.crossArtifactConsistent).toBe(true);
      expect(cleanReport.simulationVerified).toBe(true);
      expect(cleanReport.dimensions).toHaveLength(5);

      // Unsupported SimulationEventType & broken fault target node reference
      const firstChapter = baseBundle.lessonDefinition.chapters[0]!;
      const firstStep = firstChapter.steps[0]!;
      const unsupportedEventBundle: GeneratedContentBundle = {
        ...baseBundle,
        lessonDefinition: {
          ...baseBundle.lessonDefinition,
          chapters: [
            {
              ...firstChapter,
              steps: [
                {
                  ...firstStep,
                  eventTypes: ["QUANTUM_TELEPORT" as never],
                },
                ...firstChapter.steps.slice(1),
              ],
            },
            ...baseBundle.lessonDefinition.chapters.slice(1),
          ],
        },
        simulationScenarios: baseBundle.simulationScenarios.map((sc, idx) =>
          idx === 0
            ? {
                ...sc,
                faults: [
                  {
                    id: "fault-invalid-node",
                    targetNodeId: "nonexistent-node-id",
                    mode: "offline",
                    startTimeMs: 1000,
                    endTimeMs: 3000,
                  } as never,
                ],
              }
            : sc
        ),
      };

      const invalidEventReport = validateGeneratedBundle(unsupportedEventBundle);
      expect(invalidEventReport.publicationBlocked).toBe(true);

      const simResult = verifyBundleSimulation(
        { ...baseBundle.simulationConfig, nodes: [] },
        baseBundle.simulationScenarios,
        baseBundle.experiments
      );
      expect(simResult.summary.verified).toBe(false);
      expect(
        simResult.findings.some((f) => f.severity === "critical" || f.severity === "high")
      ).toBe(true);

      // Cyclic + over-depth LLD reference
      const firstLld = baseBundle.lldBlueprints[0]!;
      const brokenLldBundle: GeneratedContentBundle = {
        ...baseBundle,
        lldBlueprints: [
          {
            ...firstLld,
            hierarchyLevel: 4,
            internalComponents: firstLld.internalComponents.map((comp, idx) =>
              idx === 0 ? { ...comp, childBlueprintId: firstLld.id } : comp
            ),
          },
          ...baseBundle.lldBlueprints.slice(1),
        ],
      };
      const brokenLldReport = validateGeneratedBundle(brokenLldBundle);
      expect(brokenLldReport.publicationBlocked).toBe(true);
    });
  });

  describe("3. Anti-Spoiler Secrecy, RBAC, Immutable Publishing, Rollback & Phase 7 Runtime Integration", () => {
    it("strips all answer keys in runtime registry & public bundles, enforces Studio RBAC, publishes into Phase 7, grades quizzes, and supports rollback", async () => {
      const anonymous = new LocalCookieJarClient();
      const learnerClient = new LocalCookieJarClient();
      const reviewerClient = new LocalCookieJarClient();

      // A. Register regular learner & bootstrapped reviewer
      const regLearnerRes = await learnerClient.call(
        registerRoute,
        "http://localhost:3000/api/auth/register",
        {
          method: "POST",
          body: JSON.stringify({
            email: "regular-learner@archverse.local",
            displayName: "Regular Learner",
            password: "LearnerPassword#2026",
          }),
        }
      );
      expect(regLearnerRes.status).toBe(201);
      const regLearnerJson = (await regLearnerRes.json()) as {
        learner: { role: string };
      };
      expect(regLearnerJson.learner.role).toBe("learner");

      const regReviewerRes = await reviewerClient.call(
        registerRoute,
        "http://localhost:3000/api/auth/register",
        {
          method: "POST",
          body: JSON.stringify({
            email: "studio-reviewer@archverse.local",
            displayName: "Studio Reviewer",
            password: "ReviewerPassword#2026",
          }),
        }
      );
      expect(regReviewerRes.status).toBe(201);
      const regReviewerJson = (await regReviewerRes.json()) as {
        learner: { role: string };
      };
      expect(regReviewerJson.learner.role).toBe("reviewer");

      // B. RBAC enforcement across /api/factory/*
      const anonJobsRes = await anonymous.call(
        jobsGetRoute,
        "http://localhost:3000/api/factory/jobs"
      );
      expect(anonJobsRes.status).toBe(401);

      const learnerProvidersRes = await learnerClient.call(
        providersRoute,
        "http://localhost:3000/api/factory/providers"
      );
      expect(learnerProvidersRes.status).toBe(403);

      const learnerCreateRes = await learnerClient.call(
        jobsPostRoute,
        "http://localhost:3000/api/factory/jobs",
        {
          method: "POST",
          body: JSON.stringify({ brief: makeBrief("Unauthorized Attempt") }),
        }
      );
      expect(learnerCreateRes.status).toBe(403);

      // C. Reviewer creates + runs 11-stage job (v1)
      const createRes = await reviewerClient.call(
        jobsPostRoute,
        "http://localhost:3000/api/factory/jobs",
        {
          method: "POST",
          body: JSON.stringify({
            brief: makeBrief("Rate Limiting at Scale"),
            autoRun: true,
          }),
        }
      );
      expect(createRes.status).toBe(201);
      const createJson = (await createRes.json()) as {
        job: { id: string; status: string };
        version: {
          id: string;
          versionNumber: number;
          bundle: GeneratedContentBundle;
        };
      };
      const jobId = createJson.job.id;
      const v1Id = createJson.version.id;
      expect(createJson.job.status).toBe("awaiting-review");
      expect(createJson.version.versionNumber).toBe(1);

      // Publishing before reviewer approval must fail cleanly
      const prematurePublishRes = await reviewerClient.call(
        publishRoute,
        `http://localhost:3000/api/factory/jobs/${jobId}/publish`,
        { method: "POST", body: JSON.stringify({ versionId: v1Id }) },
        { jobId }
      );
      expect(prematurePublishRes.status).toBeGreaterThanOrEqual(400);

      // D. Approve v1 & publish v1
      const approveV1Res = await reviewerClient.call(
        reviewRoute,
        `http://localhost:3000/api/factory/jobs/${jobId}/review`,
        {
          method: "POST",
          body: JSON.stringify({
            versionId: v1Id,
            decision: "approved",
            notes: "Verified gates 1-5 and 3D scene framing.",
          }),
        },
        { jobId }
      );
      expect(approveV1Res.status).toBe(200);

      const publishV1Res = await reviewerClient.call(
        publishRoute,
        `http://localhost:3000/api/factory/jobs/${jobId}/publish`,
        { method: "POST", body: JSON.stringify({ versionId: v1Id }) },
        { jobId }
      );
      expect(publishV1Res.status).toBe(200);

      // E. Anti-spoiler secrecy check on /api/factory/published & runtimeRegistry
      const publishedApiRes = await learnerClient.call(
        publishedRoute,
        "http://localhost:3000/api/factory/published"
      );
      expect(publishedApiRes.status).toBe(200);
      const publishedPayloadText = await publishedApiRes.text();
      expect(publishedPayloadText).not.toContain("correctOptionIds");

      const publishedJson = JSON.parse(publishedPayloadText) as {
        published: Array<{
          versionNumber: number;
          bundle: ReturnType<typeof stripBundleAssessmentAnswers>;
        }>;
      };
      expect(publishedJson.published).toHaveLength(1);
      const aiBundle = publishedJson.published[0]!.bundle;
      for (const assess of aiBundle.assessments) {
        for (const q of assess.questions) {
          expect(q).not.toHaveProperty("correctOptionIds");
          expect(q).not.toHaveProperty("explanation");
          for (const opt of q.options) {
            expect(opt).not.toHaveProperty("feedback");
          }
        }
      }
      const aiLesson = aiBundle.curriculumPlan.curriculumLesson;

      // Register in runtimeRegistry and check all dynamic lookups & LLDs
      const regEntry = registerDynamicBundle(aiBundle, { mode: "published" });
      expect(getDynamicBundleBySceneId(regEntry.sceneId)?.bundleId).toBe(
        regEntry.bundleId
      );
      expect(getDynamicBundleByLessonId(aiLesson.id)?.bundleId).toBe(
        regEntry.bundleId
      );
      expect(getDynamicBundleByLldId(aiBundle.lldBlueprints[0]!.id)?.bundleId).toBe(
        regEntry.bundleId
      );
      expect(getLldBlueprint(aiBundle.lldBlueprints[0]!.id)?.id).toBe(
        aiBundle.lldBlueprints[0]!.id
      );
      expect(
        listLldHldMappings().some(
          (m) => m.blueprintId === aiBundle.lldBlueprints[0]!.id
        )
      ).toBe(true);

      const overlaidPaths = listDynamicPathsOverlay();
      expect(overlaidPaths.some((p) =>
        p.courses.some((c) =>
          c.modules.some((m) => m.lessons.some((l) => l.id === aiLesson.id))
        )
      )).toBe(true);

      // F. Verify Phase 7 /api/learning/paths, enrollment, progress, and server-side grading
      const pathsRes = await learnerClient.call(
        pathsRoute,
        "http://localhost:3000/api/learning/paths"
      );
      expect(pathsRes.status).toBe(200);
      const pathsJson = (await pathsRes.json()) as {
        paths: typeof LEARNING_PATHS;
      };
      expect(pathsJson.paths.length).toBeGreaterThanOrEqual(LEARNING_PATHS.length);
      expect(
        pathsJson.paths.some((p) =>
          p.courses.some((c) =>
            c.modules.some((m) => m.lessons.some((l) => l.id === aiLesson.id))
          )
        )
      ).toBe(true);

      // Built-in Phase 5 lesson and paths remain completely preserved
      expect(REQUEST_JOURNEY_LESSON.chapters).toHaveLength(11);
      expect(LEARNING_PATHS).toHaveLength(5);

      const enrollRes = await learnerClient.call(
        enrollRoute,
        "http://localhost:3000/api/learning/enroll",
        {
          method: "POST",
          body: JSON.stringify({ pathId: aiLesson.pathId }),
        }
      );
      expect(enrollRes.status).toBe(200);

      const progressRes = await learnerClient.call(
        progressPostRoute,
        "http://localhost:3000/api/learning/progress",
        {
          method: "POST",
          body: JSON.stringify({
            lessonId: aiLesson.id,
            visitedChapterIds: [aiLesson.chapterRefs[0]!.id],
            completedChapterIds: aiLesson.chapterRefs.map((c) => c.id),
            lastTimeMs: 4000,
          }),
        }
      );
      expect(progressRes.status).toBe(200);

      // Fetch public assessment (answer-free), then submit server-side correct answers
      const serverAssessments = createJson.version.bundle.assessments;
      const targetServerAssessment = serverAssessments[0]!;

      const getAssessRes = await learnerClient.call(
        assessmentGetRoute,
        `http://localhost:3000/api/learning/assessments/${encodeURIComponent(targetServerAssessment.id)}`,
        undefined,
        { assessmentId: targetServerAssessment.id }
      );
      expect(getAssessRes.status).toBe(200);
      const getAssessText = await getAssessRes.text();
      expect(getAssessText).not.toContain("correctOptionIds");

      const answersPayload: Record<string, string[]> = {};
      for (const q of targetServerAssessment.questions) {
        answersPayload[q.id] = [...q.correctOptionIds];
      }

      const submitRes = await learnerClient.call(
        assessmentSubmitRoute,
        `http://localhost:3000/api/learning/assessments/${encodeURIComponent(targetServerAssessment.id)}/submit`,
        {
          method: "POST",
          body: JSON.stringify({
            answers: answersPayload,
            submissionKey: "p8-sub-1",
          }),
        },
        { assessmentId: targetServerAssessment.id }
      );
      expect(submitRes.status).toBe(200);
      const submitJson = (await submitRes.json()) as {
        attempt: { passed: boolean; scorePct: number };
      };
      expect(submitJson.attempt.passed).toBe(true);
      expect(submitJson.attempt.scorePct).toBe(100);

      const dashRes = await learnerClient.call(
        dashboardRoute,
        "http://localhost:3000/api/learning/dashboard"
      );
      expect(dashRes.status).toBe(200);
      const dashJson = (await dashRes.json()) as {
        dashboard: { assessmentAttemptsCount: number };
      };
      expect(dashJson.dashboard.assessmentAttemptsCount).toBeGreaterThanOrEqual(1);

      // G. Regenerate to create immutable v2 -> approve & publish v2 -> rollback to v1
      const regenRes = await reviewerClient.call(
        regenerateRoute,
        `http://localhost:3000/api/factory/jobs/${jobId}/regenerate`,
        {
          method: "POST",
          body: JSON.stringify({ stages: ["lesson-structure"] }),
        },
        { jobId }
      );
      expect(regenRes.status).toBe(200);
      const regenJson = (await regenRes.json()) as {
        version: { id: string; versionNumber: number };
      };
      const v2Id = regenJson.version.id;
      expect(regenJson.version.versionNumber).toBe(2);

      const approveV2Res = await reviewerClient.call(
        reviewRoute,
        `http://localhost:3000/api/factory/jobs/${jobId}/review`,
        {
          method: "POST",
          body: JSON.stringify({
            versionId: v2Id,
            decision: "approved",
            notes: "Approved regenerated version v2.",
          }),
        },
        { jobId }
      );
      expect(approveV2Res.status).toBe(200);

      const publishV2Res = await reviewerClient.call(
        publishRoute,
        `http://localhost:3000/api/factory/jobs/${jobId}/publish`,
        { method: "POST", body: JSON.stringify({ versionId: v2Id }) },
        { jobId }
      );
      expect(publishV2Res.status).toBe(200);

      const pubAfterV2 = (await (
        await reviewerClient.call(
          publishedRoute,
          "http://localhost:3000/api/factory/published"
        )
      ).json()) as {
        published: Array<{ versionNumber: number }>;
      };
      expect(pubAfterV2.published[0]?.versionNumber).toBe(2);

      // Rollback from v2 back to v1
      const rollbackRes = await reviewerClient.call(
        rollbackRoute,
        `http://localhost:3000/api/factory/jobs/${jobId}/rollback`,
        {
          method: "POST",
          body: JSON.stringify({
            promoteVersionId: v1Id,
          }),
        },
        { jobId }
      );
      expect(rollbackRes.status).toBe(200);

      const pubAfterRollback = (await (
        await reviewerClient.call(
          publishedRoute,
          "http://localhost:3000/api/factory/published"
        )
      ).json()) as {
        published: Array<{ versionNumber: number }>;
      };
      expect(pubAfterRollback.published[0]?.versionNumber).toBe(1);

      const detailsRes = await reviewerClient.call(
        jobDetailsRoute,
        `http://localhost:3000/api/factory/jobs/${jobId}`,
        undefined,
        { jobId }
      );
      expect(detailsRes.status).toBe(200);
      const detailsJson = (await detailsRes.json()) as {
        versions: Array<{ id: string; versionNumber: number }>;
        auditLogs: Array<{ action: string }>;
        publications: Array<{ status: string; versionId: string }>;
      };
      expect(detailsJson.versions.map((v) => v.versionNumber)).toEqual(
        expect.arrayContaining([1, 2])
      );
      expect(detailsJson.auditLogs.length).toBeGreaterThanOrEqual(4);
      expect(
        detailsJson.publications.some((p) => p.status === "rolled-back")
      ).toBe(true);

      expect(unregisterDynamicBundle(regEntry.bundleId)).toBe(true);
    });
  });
});
