import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  GENERATION_STAGE_ORDER,
  type ContentBrief,
  type GenerationStageId,
} from "@/engine/factory";
import {
  closeAllDatabases,
  registerAccount,
  resetDatabaseForTests,
  type LearnerProfileDTO,
} from "@/server/learning";
import {
  cancelFactoryJob,
  createFactoryJob,
  executeFactoryJob,
  extractJsonString,
  GeminiRestProvider,
  generateStructuredObject,
  getFactoryJobDetails,
  listProviderStatuses,
  MockProvider,
  OllamaProvider,
  OpenAICompatibleProvider,
  ProviderError,
  regenerateJobStages,
  resolveModelProvider,
  toOpenApiResponseSchema,
  type ContentModelProvider,
} from "@/server/factory";

const SampleSchema = z.object({
  title: z.string().trim().min(3).max(100),
  tierCount: z.number().int().min(1).max(10),
  tags: z.array(z.string().trim().min(2)).min(1),
});

function createTopicBrief(
  overrides: Partial<ContentBrief> & { readonly topic: string }
): ContentBrief {
  const { topic, ...rest } = overrides;
  return {
    topic,
    domain: "scalability-reliability",
    difficulty: "intermediate",
    targetPathId: "path-scalability-reliability",
    learningObjectives: [
      `Design and evaluate ${topic} architecture under burst load`,
      `Analyze failure modes and recovery strategies for ${topic}`,
    ],
    prerequisiteConcepts: ["API Gateway", "Caching"],
    targetDurationMinutes: 30,
    technicalDepth: "practical",
    desiredConcepts: ["Token Bucket", "Backpressure", "Quorum"],
    scope: {
      includeHld: true,
      includeLld: true,
      includeSimulation: true,
      includeExperiments: true,
      includeAssessments: true,
    },
    constraints: ["Keep edge p99 latency overhead under 5ms"],
    preferredProvider: "mock",
    ...rest,
  };
}

describe("Phase 8 AI Content Factory: Providers, Structured Output & Pipeline Orchestration (Gates A & B)", () => {
  const originalEnv: Record<string, string | undefined> = {};
  const trackedEnvKeys = [
    "ARCHVERSE_DB_PATH",
    "ARCHVERSE_SESSION_SECRET",
    "ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS",
    "GEMINI_API_KEY",
    "GEMINI_MODEL",
    "OPENAI_COMPAT_BASE_URL",
    "OPENAI_COMPAT_API_KEY",
    "OPENAI_COMPAT_MODEL",
    "OLLAMA_BASE_URL",
    "OLLAMA_MODEL",
  ] as const;
  const tempDirs: string[] = [];

  beforeEach(async () => {
    for (const key of trackedEnvKeys) {
      originalEnv[key] = process.env[key];
      delete process.env[key];
    }
    process.env.ARCHVERSE_DB_PATH = ":memory:";
    process.env.ARCHVERSE_SESSION_SECRET =
      "phase8-test-secret-0123456789abcdef0123456789abcdef";
    process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS =
      "studio-reviewer@archverse.local";
    await resetDatabaseForTests(":memory:");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    closeAllDatabases();
    for (const dir of tempDirs.splice(0, tempDirs.length)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    for (const key of trackedEnvKeys) {
      const prev = originalEnv[key];
      if (prev === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev;
      }
    }
  });

  async function createReviewerActor(email = "studio-reviewer@archverse.local"): Promise<LearnerProfileDTO> {
    const res = await registerAccount({
      email,
      password: "StudioPassword123!",
      displayName: "Phase 8 Studio Reviewer",
    });
    expect(res.learner.role).toBe("reviewer");
    return res.learner;
  }

  describe("1. Provider Adapters, Contract Compliance & Secret Redaction", () => {
    it("MockProvider produces deterministic JSON with honest usage.available=false and validates fallback presence & byte limits", async () => {
      const provider = new MockProvider();
      expect(provider.id).toBe("mock");

      await expect(
        provider.generateJson({
          model: "",
          systemPrompt: "sys",
          userPrompt: "usr",
          timeoutMs: 5_000,
          maxOutputBytes: 4096,
        })
      ).rejects.toMatchObject({
        name: "ProviderError",
        status: 400,
        code: "MOCK_PAYLOAD_MISSING",
        retryable: false,
      });

      const payload = { title: "Rate Limiting", tierCount: 4, tags: ["edge", "cache"] };
      const resA = await provider.generateJson({
        model: "",
        systemPrompt: "sys",
        userPrompt: "usr",
        timeoutMs: 5_000,
        maxOutputBytes: 4096,
        mockFallbackPayload: payload,
      });
      const resB = await provider.generateJson({
        model: "custom-mock-v2",
        systemPrompt: "sys",
        userPrompt: "usr",
        timeoutMs: 5_000,
        maxOutputBytes: 4096,
        mockFallbackPayload: payload,
      });

      expect(resA.rawText).toBe(resB.rawText);
      expect(JSON.parse(resA.rawText)).toEqual(payload);
      expect(resA.modelId).toBe(provider.defaultModel);
      expect(resB.modelId).toBe("custom-mock-v2");
      expect(resA.usage.available).toBe(false);
      expect(resA.usage.note.length).toBeGreaterThan(5);

      await expect(
        provider.generateJson({
          model: "",
          systemPrompt: "sys",
          userPrompt: "usr",
          timeoutMs: 5_000,
          maxOutputBytes: 12,
          mockFallbackPayload: payload,
        })
      ).rejects.toMatchObject({
        code: "OUTPUT_TOO_LARGE",
        status: 413,
      });
    });

    it("OllamaProvider handles mocked globalThis.fetch with usage available/unavailable, HTTP errors, and AbortError timeouts", async () => {
      const fetchMock = vi.fn<typeof globalThis.fetch>();
      vi.stubGlobal("fetch", fetchMock);

      // 1. Success with usage counts
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            model: "qwen2.5:14b",
            message: {
              role: "assistant",
              content: JSON.stringify({
                title: "Token Bucket",
                tierCount: 3,
                tags: ["gateway", "redis"],
              }),
            },
            prompt_eval_count: 120,
            eval_count: 64,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );

      const provider = new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/" });
      const okWithUsage = await provider.generateJson({
        model: "",
        systemPrompt: "system",
        userPrompt: "user",
        jsonSchema: { type: "object" },
        timeoutMs: 5_000,
        maxOutputBytes: 32_768,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = fetchMock.mock.calls[0]!;
      expect(calledUrl).toBe("http://127.0.0.1:11434/api/chat");
      expect(calledInit?.method).toBe("POST");
      expect(okWithUsage.usage).toMatchObject({
        available: true,
        promptTokens: 120,
        completionTokens: 64,
        totalTokens: 184,
        estimatedCostUsd: 0,
      });

      // 2. Success without usage counts -> honest usage.available: false
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            model: "qwen2.5:14b",
            message: { role: "assistant", content: "{\"title\":\"No Usage\",\"tierCount\":2,\"tags\":[\"ok\"]}" },
          }),
          { status: 200 }
        )
      );
      const okWithoutUsage = await provider.generateJson({
        model: "qwen2.5:14b",
        systemPrompt: "sys",
        userPrompt: "usr",
        timeoutMs: 5_000,
        maxOutputBytes: 32_768,
      });
      expect(okWithoutUsage.usage.available).toBe(false);

      // 3. HTTP 503 upstream failure -> retryable ProviderError
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "model loading failed" }), { status: 503 })
      );
      await expect(
        provider.generateJson({
          model: "qwen2.5:14b",
          systemPrompt: "sys",
          userPrompt: "usr",
          timeoutMs: 5_000,
          maxOutputBytes: 32_768,
        })
      ).rejects.toMatchObject({
        name: "ProviderError",
        status: 503,
        code: "PROVIDER_UPSTREAM_ERROR",
        retryable: true,
      });

      // 4. AbortError timeout -> 504 PROVIDER_TIMEOUT
      const abortErr = new Error("Aborted");
      abortErr.name = "AbortError";
      fetchMock.mockRejectedValueOnce(abortErr);
      await expect(
        provider.generateJson({
          model: "qwen2.5:14b",
          systemPrompt: "sys",
          userPrompt: "usr",
          timeoutMs: 250,
          maxOutputBytes: 32_768,
        })
      ).rejects.toMatchObject({
        name: "ProviderError",
        status: 504,
        code: "PROVIDER_TIMEOUT",
        retryable: true,
      });
    });

    it("OpenAICompatibleProvider falls back from json_schema to json_object on HTTP 400, tracks usage honestly, and redacts Bearer/sk secrets", async () => {
      expect(() => new OpenAICompatibleProvider()).toThrowError(ProviderError);

      const secretKey = "sk-live-secret-token-9876543210";
      const fetchMock = vi.fn<typeof globalThis.fetch>();
      vi.stubGlobal("fetch", fetchMock);

      // 1st call returns HTTP 400 rejecting json_schema; 2nd call falls back to json_object and succeeds.
      fetchMock
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "json_schema unsupported" } }), {
            status: 400,
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              model: "llama-3.3-70b-versatile",
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      title: "Ledger Outbox",
                      tierCount: 5,
                      tags: ["acid", "wal"],
                    }),
                  },
                },
              ],
              usage: {
                prompt_tokens: 210,
                completion_tokens: 95,
                total_tokens: 305,
              },
            }),
            { status: 200 }
          )
        );

      const provider = new OpenAICompatibleProvider({
        baseUrl: "https://api.example.test/v1",
        apiKey: secretKey,
      });

      const okRes = await provider.generateJson({
        model: "",
        systemPrompt: "sys",
        userPrompt: "usr",
        jsonSchema: { type: "object" },
        timeoutMs: 5_000,
        maxOutputBytes: 32_768,
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const firstBody = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as {
        response_format: { type: string };
      };
      const secondBody = JSON.parse(String(fetchMock.mock.calls[1]![1]?.body)) as {
        response_format: { type: string };
      };
      expect(firstBody.response_format.type).toBe("json_schema");
      expect(secondBody.response_format.type).toBe("json_object");
      expect(okRes.usage).toMatchObject({
        available: true,
        promptTokens: 210,
        completionTokens: 95,
        totalTokens: 305,
      });

      // Omitted usage -> available: false
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "{\"title\":\"Minimal\",\"tierCount\":1,\"tags\":[\"ok\"]}" } }],
          }),
          { status: 200 }
        )
      );
      const noUsageRes = await provider.generateJson({
        model: "custom-model",
        systemPrompt: "sys",
        userPrompt: "usr",
        timeoutMs: 5_000,
        maxOutputBytes: 32_768,
      });
      expect(noUsageRes.usage.available).toBe(false);

      // Network error containing Bearer token and raw apiKey must be redacted
      fetchMock.mockRejectedValueOnce(
        new Error(`Rejected Authorization: Bearer ${secretKey} with key ${secretKey}`)
      );
      try {
        await provider.generateJson({
          model: "custom-model",
          systemPrompt: "sys",
          userPrompt: "usr",
          timeoutMs: 5_000,
          maxOutputBytes: 32_768,
        });
        expect.fail("Expected ProviderError");
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderError);
        const message = (err as ProviderError).message;
        expect(message).not.toContain(secretKey);
        expect(message).toContain("[REDACTED");
      }
    });

    it("GeminiRestProvider sends x-goog-api-key + OpenAPI schema, handles HTTP 429 & SAFETY blocks, and redacts API keys", async () => {
      expect(() => new GeminiRestProvider()).toThrowError(ProviderError);

      const geminiSecret = "AIzaSyTestSecretKey0123456789abcdefg";
      const fetchMock = vi.fn<typeof globalThis.fetch>();
      vi.stubGlobal("fetch", fetchMock);

      const openApiSchema = toOpenApiResponseSchema(SampleSchema);
      expect(JSON.stringify(openApiSchema)).not.toContain('"$schema"');
      expect(JSON.stringify(openApiSchema)).not.toContain('"additionalProperties"');

      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            modelVersion: "gemini-2.5-flash",
            candidates: [
              {
                finishReason: "STOP",
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title: "Distributed Quota",
                        tierCount: 4,
                        tags: ["limiter", "edge"],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 150,
              candidatesTokenCount: 80,
              totalTokenCount: 230,
            },
          }),
          { status: 200 }
        )
      );

      const provider = new GeminiRestProvider({ apiKey: geminiSecret });
      const res = await provider.generateJson({
        model: "models/gemini-2.5-flash",
        systemPrompt: "sys",
        userPrompt: "usr",
        openApiSchema,
        timeoutMs: 5_000,
        maxOutputBytes: 32_768,
      });

      expect(res.usage).toMatchObject({
        available: true,
        promptTokens: 150,
        completionTokens: 80,
        totalTokens: 230,
      });
      const [geminiUrl, geminiInit] = fetchMock.mock.calls[0]!;
      expect(geminiUrl).toBe(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
      );
      expect(
        (geminiInit?.headers as Record<string, string>)["x-goog-api-key"]
      ).toBe(geminiSecret);

      // HTTP 429 rate limited -> retryable true, key leaked in body must be redacted
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message: `Quota exceeded for https://generativelanguage.googleapis.com?key=${geminiSecret} x-goog-api-key=${geminiSecret}`,
            },
          }),
          { status: 429 }
        )
      );
      try {
        await provider.generateJson({
          model: "gemini-2.5-flash",
          systemPrompt: "sys",
          userPrompt: "usr",
          timeoutMs: 5_000,
          maxOutputBytes: 32_768,
        });
        expect.fail("Expected ProviderError");
      } catch (err) {
        const pe = err as ProviderError;
        expect(pe.status).toBe(429);
        expect(pe.code).toBe("PROVIDER_RATE_LIMITED");
        expect(pe.retryable).toBe(true);
        expect(pe.message).not.toContain(geminiSecret);
      }

      // SAFETY empty candidate -> non-retryable 422
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ finishReason: "SAFETY", content: { parts: [] } }],
          }),
          { status: 200 }
        )
      );
      await expect(
        provider.generateJson({
          model: "gemini-2.5-flash",
          systemPrompt: "sys",
          userPrompt: "usr",
          timeoutMs: 5_000,
          maxOutputBytes: 32_768,
        })
      ).rejects.toMatchObject({
        status: 422,
        code: "GEMINI_EMPTY_RESPONSE",
        retryable: false,
      });

      // ProviderError constructor redacts env secrets and Bearer/query params even when thrown directly
      process.env.GEMINI_API_KEY = geminiSecret;
      const directErr = new ProviderError(
        `Failed calling https://example.test?key=${geminiSecret} with Bearer sk-testsecret999999999`,
        500,
        "TEST_ERR"
      );
      expect(directErr.message).not.toContain(geminiSecret);
      expect(directErr.message).not.toContain("sk-testsecret999999999");
      expect(directErr.message).toContain("[REDACTED");
    });

    it("listProviderStatuses and resolveModelProvider never leak API keys or internal URLs and resolve deterministically", () => {
      const secretGemini = "AIzaSyNeverLeakThisKey1234567890";
      const secretOpenAi = "sk-never-leak-this-secret-123456";
      const internalOllamaUrl = "http://10.42.0.19:11434";
      const internalOpenAiUrl = "https://internal-vllm.corp.local/v1";

      const env = {
        GEMINI_API_KEY: secretGemini,
        OPENAI_COMPAT_BASE_URL: internalOpenAiUrl,
        OPENAI_COMPAT_API_KEY: secretOpenAi,
        OLLAMA_BASE_URL: internalOllamaUrl,
      };

      const statuses = listProviderStatuses(env);
      expect(statuses.map((s) => s.id)).toEqual([
        "mock",
        "ollama",
        "openai-compatible",
        "gemini",
      ]);
      expect(statuses.every((s) => s.configured)).toBe(true);

      const serialized = JSON.stringify(statuses);
      expect(serialized).not.toContain(secretGemini);
      expect(serialized).not.toContain(secretOpenAi);
      expect(serialized).not.toContain(internalOllamaUrl);
      expect(serialized).not.toContain(internalOpenAiUrl);

      expect(resolveModelProvider(undefined, { env: {} }).id).toBe("mock");
      expect(resolveModelProvider(undefined, { env }).id).toBe("gemini");
      expect(
        resolveModelProvider(undefined, {
          env: {
            OPENAI_COMPAT_BASE_URL: internalOpenAiUrl,
            OPENAI_COMPAT_API_KEY: secretOpenAi,
          },
        }).id
      ).toBe("openai-compatible");
      expect(
        resolveModelProvider(undefined, {
          env: { OLLAMA_BASE_URL: internalOllamaUrl },
        }).id
      ).toBe("ollama");

      expect(() =>
        resolveModelProvider("gemini", { env: {} })
      ).toThrowError(ProviderError);
      expect(() =>
        resolveModelProvider("openai-compatible", { env: {} })
      ).toThrowError(ProviderError);
    });

    it("generateStructuredObject strips markdown fences, repairs malformed JSON & Zod failures, rejects unsafe output, and enforces bounded retry cap", async () => {
      // Markdown fence extraction
      expect(
        extractJsonString("Here is the JSON:\n```json\n{\"a\": 1}\n```\nDone.")
      ).toBe('{"a": 1}');

      // Attempt 0: malformed JSON -> Attempt 1: Zod failure -> Attempt 2: valid fenced JSON
      const promptsSeen: string[] = [];
      const repairingProvider: ContentModelProvider = {
        id: "ollama",
        label: "Mock Repairable Ollama",
        defaultModel: "qwen2.5:14b",
        async generateJson(params) {
          promptsSeen.push(params.userPrompt);
          if (promptsSeen.length === 1) {
            return {
              rawText: "{not valid json",
              modelId: params.model,
              usage: { available: false, note: "n/a" },
            };
          }
          if (promptsSeen.length === 2) {
            return {
              rawText: JSON.stringify({ title: "x", tierCount: 99, tags: [] }),
              modelId: params.model,
              usage: { available: false, note: "n/a" },
            };
          }
          return {
            rawText:
              "```json\n" +
              JSON.stringify({
                title: "Repaired Blueprint",
                tierCount: 4,
                tags: ["gateway", "cache"],
              }) +
              "\n```",
            modelId: params.model,
            usage: {
              available: true,
              promptTokens: 50,
              completionTokens: 20,
              totalTokens: 70,
              note: "reported",
            },
          };
        },
      };

      const repaired = await generateStructuredObject(
        {
          systemPrompt: "Return JSON",
          userPrompt: "Build blueprint",
          schemaName: "SampleSchema",
          schema: SampleSchema,
        },
        { providerOverride: repairingProvider, maxRetries: 2 }
      );

      expect(repaired.repairAttempts).toBe(2);
      expect(repaired.data.title).toBe("Repaired Blueprint");
      expect(repaired.usage.available).toBe(true);
      expect(promptsSeen[1]).toContain("[VALIDATION REPAIR ATTEMPT 1/2]");
      expect(promptsSeen[2]).toContain("[VALIDATION REPAIR ATTEMPT 2/2]");

      // Bounded retry cap: requesting maxRetries: 50 must cap at 5 retries (6 total calls)
      let calls = 0;
      const alwaysInvalidProvider: ContentModelProvider = {
        id: "openai-compatible",
        label: "Always Invalid",
        defaultModel: "test-model",
        async generateJson(params) {
          calls += 1;
          return {
            rawText: JSON.stringify({ title: "ok", tierCount: 999, tags: [] }),
            modelId: params.model,
            usage: { available: false, note: "n/a" },
          };
        },
      };

      await expect(
        generateStructuredObject(
          {
            systemPrompt: "sys",
            userPrompt: "usr",
            schemaName: "SampleSchema",
            schema: SampleSchema,
          },
          { providerOverride: alwaysInvalidProvider, maxRetries: 50 }
        )
      ).rejects.toMatchObject({
        code: "SCHEMA_VALIDATION_FAILED",
        status: 422,
      });
      expect(calls).toBe(6);

      // Unsafe markup in output triggers repair and eventually UNSAFE_GENERATED_CONTENT
      const unsafeProvider: ContentModelProvider = {
        id: "gemini",
        label: "Unsafe Output",
        defaultModel: "gemini-2.5-flash",
        async generateJson(params) {
          return {
            rawText: JSON.stringify({
              title: "Safe <script>alert(1)</script>",
              tierCount: 2,
              tags: ["gateway"],
            }),
            modelId: params.model,
            usage: { available: false, note: "n/a" },
          };
        },
      };
      await expect(
        generateStructuredObject(
          {
            systemPrompt: "sys",
            userPrompt: "usr",
            schemaName: "SampleSchema",
            schema: SampleSchema,
          },
          { providerOverride: unsafeProvider, maxRetries: 1 }
        )
      ).rejects.toMatchObject({
        code: "UNSAFE_GENERATED_CONTENT",
        status: 422,
      });
    });
  });

  describe("2. 11-Stage Orchestration, Idempotency, Partial Regeneration & Cancellation", () => {
    it("executes the full 11-stage mock pipeline for two distinct topics and verifies idempotent job creation", async () => {
      const reviewer = await createReviewerActor();

      const rateLimitBrief = createTopicBrief({
        topic: "Rate Limiting at Scale",
        domain: "scalability-reliability",
        targetPathId: "path-scalability-reliability",
        desiredConcepts: ["Token Bucket", "Sliding Window", "Redis Counter"],
      });

      const ledgerBrief = createTopicBrief({
        topic: "Distributed Payment Ledger",
        domain: "distributed-systems",
        targetPathId: "path-distributed-systems",
        difficulty: "advanced",
        technicalDepth: "deep-dive",
        desiredConcepts: ["Idempotency Key", "Double-Entry Ledger", "Outbox"],
      });

      const createdA = await createFactoryJob(reviewer, {
        brief: rateLimitBrief,
        idempotencyKey: "idem-rate-limiting-v1",
      });
      expect(createdA.deduplicated).toBe(false);
      expect(createdA.job.status).toBe("queued");
      expect(createdA.job.stages).toHaveLength(11);
      expect(createdA.job.stages.every((s) => s.status === "pending")).toBe(true);

      const createdDup = await createFactoryJob(reviewer, {
        brief: rateLimitBrief,
        idempotencyKey: "idem-rate-limiting-v1",
      });
      expect(createdDup.deduplicated).toBe(true);
      expect(createdDup.job.id).toBe(createdA.job.id);

      const createdB = await createFactoryJob(reviewer, {
        brief: ledgerBrief,
        idempotencyKey: "idem-payment-ledger-v1",
      });
      expect(createdB.deduplicated).toBe(false);
      expect(createdB.job.id).not.toBe(createdA.job.id);

      const execA = await executeFactoryJob(createdA.job.id, reviewer);
      const execB = await executeFactoryJob(createdB.job.id, reviewer);

      for (const [execResult, expectedTopic] of [
        [execA, "Rate Limiting at Scale"],
        [execB, "Distributed Payment Ledger"],
      ] as const) {
        expect(execResult.job.status).toBe("awaiting-review");
        expect(execResult.job.activeVersionId).toBe(execResult.version.id);
        expect(execResult.version.versionNumber).toBe(1);
        expect(execResult.version.bundle.brief.topic).toBe(expectedTopic);
        expect(execResult.job.stages.map((s) => s.stageId)).toEqual(
          GENERATION_STAGE_ORDER
        );
        expect(
          execResult.job.stages.every((s) => s.status === "completed")
        ).toBe(true);
        expect(execResult.validationReport.publicationBlocked).toBe(false);
        expect(execResult.validationReport.structurallyValid).toBe(true);
        expect(execResult.validationReport.domainValid).toBe(true);
        expect(execResult.validationReport.crossArtifactConsistent).toBe(true);
        expect(execResult.validationReport.simulationVerified).toBe(true);
        expect(execResult.validationReport.overallQualityScorePct).toBeGreaterThanOrEqual(70);
      }

      expect(execA.version.bundle.slug).not.toBe(execB.version.bundle.slug);
      expect(execA.version.bundleHash).not.toBe(execB.version.bundleHash);
    });

    it("regenerates targeted stages cleanly into immutable Version 2 without mutating Version 1 or re-running unrelated upstream stages", async () => {
      const reviewer = await createReviewerActor();
      const { job } = await createFactoryJob(reviewer, {
        brief: createTopicBrief({ topic: "Rate Limiting at Scale" }),
      });

      const v1Result = await executeFactoryJob(job.id, reviewer);
      const v1HashBefore = v1Result.version.bundleHash;
      const v1KeyConceptsBefore = [...v1Result.version.bundle.keyConcepts];

      const customLearningProvider: ContentModelProvider = {
        id: "ollama",
        label: "Custom Regeneration Ollama",
        defaultModel: "qwen2.5:14b",
        async generateJson(params) {
          return {
            rawText: JSON.stringify({
              keyConcepts: [
                "Token Bucket Burst Control",
                "Distributed Sliding Window",
                "Graceful Quota Degradation",
              ],
              architectureTradeoffs: [
                "Centralized Redis atomicity trades 1ms network RTT for strict global quota accuracy.",
              ],
              failureModes: [
                "Cache partition splits can cause over-admission unless local fallback caps are enforced.",
              ],
              bestPractices: [
                "Return Retry-After and X-RateLimit-Remaining headers on every throttled response.",
              ],
              glossary: [
                {
                  term: "Token Bucket",
                  definition:
                    "A traffic-shaping algorithm that refills tokens at a steady rate while permitting bounded bursts.",
                  relatedComponentIds: [
                    v1Result.version.bundle.hldTopology.primitives[0]!.id,
                  ],
                },
              ],
            }),
            modelId: params.model,
            usage: {
              available: true,
              promptTokens: 80,
              completionTokens: 45,
              totalTokens: 125,
              note: "Regeneration usage",
            },
          };
        },
      };

      const v2Result = await regenerateJobStages(
        job.id,
        reviewer,
        {
          stages: ["learning-content"],
          preferredProvider: "ollama",
        },
        { providerOverride: customLearningProvider }
      );

      expect(v2Result.version.versionNumber).toBe(2);
      expect(v2Result.version.id).not.toBe(v1Result.version.id);
      expect(v2Result.job.activeVersionId).toBe(v2Result.version.id);
      expect(v2Result.job.retryCount).toBe(1);
      expect(v2Result.version.bundle.keyConcepts).toEqual([
        "Token Bucket Burst Control",
        "Distributed Sliding Window",
        "Graceful Quota Degradation",
      ]);

      // Targeted stage + downstream validation & quality-review re-ran (attemptCount === 2),
      // while unrelated upstream stages remained at attemptCount === 1.
      const stageMap = new Map(
        v2Result.job.stages.map((s) => [s.stageId, s])
      );
      expect(stageMap.get("brief-analysis")?.attemptCount).toBe(1);
      expect(stageMap.get("hld-architecture")?.attemptCount).toBe(1);
      expect(stageMap.get("learning-content")?.attemptCount).toBe(2);
      expect(stageMap.get("validation")?.attemptCount).toBe(2);
      expect(stageMap.get("quality-review")?.attemptCount).toBe(2);

      // Verify Version 1 in DB was never mutated
      const details = await getFactoryJobDetails(job.id, reviewer);
      expect(details.versions).toHaveLength(2);
      const persistedV1 = details.versions.find((v) => v.versionNumber === 1)!;
      expect(persistedV1.bundleHash).toBe(v1HashBefore);
      expect(persistedV1.bundle.keyConcepts).toEqual(v1KeyConceptsBefore);
    });

    it("cancels jobs queued or mid-pipeline without corrupting prior valid versions, and preserves v1 on failed regeneration", async () => {
      const reviewer = await createReviewerActor();

      // A. Cancel queued job
      const queued = await createFactoryJob(reviewer, {
        brief: createTopicBrief({ topic: "Consistent Hashing Rings" }),
      });
      const cancelledQueued = await cancelFactoryJob(queued.job.id, reviewer);
      expect(cancelledQueued.status).toBe("cancelled");
      expect(
        cancelledQueued.stages.every((s) => s.status === "skipped")
      ).toBe(true);
      await expect(executeFactoryJob(queued.job.id, reviewer)).rejects.toMatchObject(
        {
          code: "JOB_CANCELLED",
          status: 409,
        }
      );

      // B. Cancel mid-pipeline during stage execution
      const midJob = await createFactoryJob(reviewer, {
        brief: createTopicBrief({ topic: "Distributed Consensus & Raft" }),
      });
      const cancellingProvider: ContentModelProvider = {
        id: "ollama",
        label: "Cancelling Mid-Pipeline",
        defaultModel: "qwen2.5:14b",
        async generateJson() {
          await cancelFactoryJob(midJob.job.id, reviewer);
          throw new ProviderError("Cancelled mid-call", 499, "ABORTED", false);
        },
      };
      await expect(
        executeFactoryJob(midJob.job.id, reviewer, {
          providerOverride: cancellingProvider,
        })
      ).rejects.toThrow();

      const midDetails = await getFactoryJobDetails(midJob.job.id, reviewer);
      expect(midDetails.job.status).toBe("cancelled");
      expect(midDetails.versions).toHaveLength(0);

      // C. Failed regeneration preserves prior Version 1 integrity & activeVersionId
      const durableJob = await createFactoryJob(reviewer, {
        brief: createTopicBrief({ topic: "Rate Limiting at Scale" }),
      });
      const v1 = await executeFactoryJob(durableJob.job.id, reviewer);

      const failingStageProvider: ContentModelProvider = {
        id: "gemini",
        label: "Failing Stage Provider",
        defaultModel: "gemini-2.5-flash",
        async generateJson() {
          throw new ProviderError(
            "Upstream rate limit exceeded for key AIzaSySecret1234567890abcdef",
            429,
            "PROVIDER_RATE_LIMITED",
            true
          );
        },
      };

      await expect(
        regenerateJobStages(
          durableJob.job.id,
          reviewer,
          {
            stages: ["learning-content" satisfies GenerationStageId],
            preferredProvider: "gemini",
          },
          { providerOverride: failingStageProvider }
        )
      ).rejects.toMatchObject({
        code: "PROVIDER_RATE_LIMITED",
        status: 429,
      });

      const afterFailure = await getFactoryJobDetails(durableJob.job.id, reviewer);
      expect(afterFailure.job.status).toBe("failed");
      expect(afterFailure.job.activeVersionId).toBe(v1.version.id);
      expect(afterFailure.job.errorMessage).not.toContain("AIzaSySecret1234567890abcdef");
      expect(afterFailure.versions).toHaveLength(1);
      expect(afterFailure.activeVersion?.id).toBe(v1.version.id);
      expect(afterFailure.auditLogs.some((log) => log.action === "job.failed")).toBe(
        true
      );
    });

    it("retries transient retryable ProviderErrors with bounded backoff, normalizes OpenAPI tuple schemas, and falls back on Gemini HTTP 400", async () => {
      const TupleSchema = z.object({
        position: z.tuple([z.number(), z.number(), z.number()]),
        label: z.string().min(1),
      });

      const openApiTuple = toOpenApiResponseSchema(TupleSchema);
      const tupleProps = openApiTuple.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(tupleProps.position?.type).toBe("array");
      expect(tupleProps.position?.prefixItems).toBeUndefined();
      expect(tupleProps.position?.minItems).toBe(3);
      expect(tupleProps.position?.maxItems).toBe(3);

      let transientAttempts = 0;
      const flakyProvider: ContentModelProvider = {
        id: "openai-compatible",
        label: "Flaky Transient Provider",
        defaultModel: "mock-flaky-v1",
        async generateJson() {
          transientAttempts++;
          if (transientAttempts < 2) {
            throw new ProviderError(
              "Transient 503 upstream overload",
              503,
              "UPSTREAM_UNAVAILABLE",
              true
            );
          }
          return {
            rawText: JSON.stringify({ position: [1, 0, -2], label: "gateway" }),
            modelId: "mock-flaky-v1",
            usage: {
              available: true,
              totalTokens: 42,
              note: "Mock flaky provider usage.",
            },
          };
        },
      };

      const recovered = await generateStructuredObject(
        {
          schemaName: "TupleSample",
          schema: TupleSchema,
          systemPrompt: "Return tuple JSON",
          userPrompt: "Emit gateway position",
        },
        {
          providerOverride: flakyProvider,
          maxRetries: 2,
          transientRetryDelayMs: 0,
        }
      );
      expect(transientAttempts).toBe(2);
      expect(recovered.data).toEqual({ position: [1, 0, -2], label: "gateway" });

      let geminiCalls = 0;
      const geminiProvider = new GeminiRestProvider({
        apiKey: "test-gemini-key-1234",
        fetchFn: async (_input, init) => {
          geminiCalls++;
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            generationConfig?: { responseSchema?: unknown };
          };
          if (geminiCalls === 1) {
            expect(body.generationConfig?.responseSchema).toBeDefined();
            return new Response(JSON.stringify({ error: { message: "Invalid schema" } }), {
              status: 400,
              headers: { "Content-Type": "application/json" },
            });
          }
          expect(body.generationConfig?.responseSchema).toBeUndefined();
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: JSON.stringify({ title: "GeminiFallback", tierCount: 2, tags: ["api"] }) }],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      });

      const geminiResult = await geminiProvider.generateJson({
        model: "gemini-2.5-flash",
        systemPrompt: "sys",
        userPrompt: "usr",
        openApiSchema: { type: "object" },
        timeoutMs: 5000,
        maxOutputBytes: 64_000,
      });
      expect(geminiCalls).toBe(2);
      expect(JSON.parse(geminiResult.rawText)).toMatchObject({ title: "GeminiFallback" });
    });
  });
});
