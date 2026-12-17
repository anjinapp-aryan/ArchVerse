import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSimulationEngine,
  DEFAULT_DEMO_TOPOLOGY_CONFIG,
  getScenarioPreset,
  type SimulationConfig,
  type SimulationFrameState,
} from "@/engine/simulation";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

const ALL_SCENARIOS: readonly ScenarioPresetId[] = [
  "nominal",
  "slow-database",
  "node-crash",
  "traffic-spike",
  "cache-failure",
];

const SIMULATION_DIR = path.resolve(
  import.meta.dirname,
  "../../src/engine/simulation"
);

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

function extractModuleSpecifiers(code: string): string[] {
  const specifiers: string[] = [];
  const staticImportRegex =
    /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicImportRegex = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  const requireRegex = /require\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const regex of [staticImportRegex, dynamicImportRegex, requireRegex]) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(code)) !== null) {
      if (match[1] !== undefined) {
        specifiers.push(match[1]);
      }
    }
  }
  return specifiers;
}

function normalizeDeterministicFrame(
  frame: SimulationFrameState
): Omit<SimulationFrameState, "cacheHitFromSnapshot"> {
  const { cacheHitFromSnapshot: _ignored, ...rest } = frame;
  return rest;
}

describe("ArchVerse Phase 3 Simulation Determinism & Architecture Boundaries", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces zero browser, React, Three.js, Zustand, timer, or wall-clock dependencies in src/engine/simulation/", () => {
    // Recursive so subfolders such as flow/ (Phase 13) are held to the same rules.
    const files = (fs.readdirSync(SIMULATION_DIR, { recursive: true }) as string[])
      .map((name) => name.split(path.sep).join("/"))
      .filter((name) => name.endsWith(".ts"))
      .sort();
    expect(files.some((name) => name.startsWith("flow/"))).toBe(true);

    expect(files.length).toBeGreaterThanOrEqual(10);

    const forbiddenImports = ["three", "react", "zustand"];
    const forbiddenUsagePatterns: ReadonlyArray<{
      readonly label: string;
      readonly pattern: RegExp;
    }> = [
      { label: "three", pattern: /\bthree\b/ },
      { label: "react", pattern: /\breact\b/ },
      { label: "zustand", pattern: /\bzustand\b/ },
      { label: "window", pattern: /\bwindow\b/ },
      { label: "document", pattern: /\bdocument\b/ },
      { label: "requestAnimationFrame", pattern: /\brequestAnimationFrame\b/ },
      { label: "setInterval", pattern: /\bsetInterval\b/ },
      { label: "Date.now", pattern: /\bDate\s*\.\s*now\b/ },
      { label: "Math.random", pattern: /\bMath\s*\.\s*random\b/ },
    ];

    for (const fileName of files) {
      const fullPath = path.join(SIMULATION_DIR, fileName);
      const rawSource = fs.readFileSync(fullPath, "utf8");
      const codeOnly = stripComments(rawSource);
      const specifiers = extractModuleSpecifiers(codeOnly);

      for (const specifier of specifiers) {
        for (const forbiddenPkg of forbiddenImports) {
          const matchesPkg =
            specifier === forbiddenPkg ||
            specifier.startsWith(`${forbiddenPkg}/`);
          expect(
            matchesPkg,
            `${fileName} must not import "${specifier}"`
          ).toBe(false);
        }
      }

      for (const { label, pattern } of forbiddenUsagePatterns) {
        expect(
          pattern.test(codeOnly),
          `${fileName} must not reference "${label}"`
        ).toBe(false);
      }
    }
  });

  it("produces bit-identical SimulationFrameState for the same scenario, seed, and timestamp", () => {
    const timestamps = [0, 100, 1_500, 7_500, 12_000, 18_500, 24_000];
    const customConfig: SimulationConfig = {
      ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
      seed: 2026,
    };

    for (const scenarioId of ALL_SCENARIOS) {
      const engineA = createSimulationEngine();
      const engineB = createSimulationEngine();

      for (const t of timestamps) {
        const stateA = engineA.evaluateAt(t, scenarioId, customConfig);
        const stateB = engineB.evaluateAt(t, scenarioId, customConfig);

        expect(stateA).toEqual(stateB);
        expect(JSON.stringify(stateA)).toBe(JSON.stringify(stateB));
      }
    }
  });

  it("scrubbing forward, backward, and returning to 1000ms reproduces identical state at 1000ms", () => {
    for (const scenarioId of ALL_SCENARIOS) {
      const engine = createSimulationEngine();

      const first1000 = engine.evaluateAt(1_000, scenarioId);
      const at500 = engine.evaluateAt(500, scenarioId);
      const second1000 = engine.evaluateAt(1_000, scenarioId);

      expect(at500.time.currentMs).toBe(500);
      expect(second1000.cacheHitFromSnapshot).toBe(true);
      expect(normalizeDeterministicFrame(second1000)).toEqual(
        normalizeDeterministicFrame(first1000)
      );
      expect(JSON.stringify(normalizeDeterministicFrame(second1000))).toBe(
        JSON.stringify(normalizeDeterministicFrame(first1000))
      );

      // A third pass once warm also matches bit-identically including cacheHitFromSnapshot
      const third1000 = engine.evaluateAt(1_000, scenarioId);
      expect(third1000).toEqual(second1000);
    }
  });

  it("produces identical state on forward sweep (0 -> 24000 step 500) vs backward sweep (24000 -> 0 step 500)", () => {
    const scenariosToCheck: readonly ScenarioPresetId[] = [
      "nominal",
      "node-crash",
      "traffic-spike",
      "slow-database",
      "cache-failure",
    ];

    for (const scenarioId of scenariosToCheck) {
      const forwardEngine = createSimulationEngine();
      const backwardEngine = createSimulationEngine();

      const forwardFrames = new Map<number, SimulationFrameState>();
      for (let t = 0; t <= 24_000; t += 500) {
        forwardFrames.set(t, forwardEngine.evaluateAt(t, scenarioId));
      }

      for (let t = 24_000; t >= 0; t -= 500) {
        const backwardFrame = backwardEngine.evaluateAt(t, scenarioId);
        const forwardFrame = forwardFrames.get(t)!;

        expect(backwardFrame.time).toEqual(forwardFrame.time);
        expect(backwardFrame.activePhaseIndex).toBe(
          forwardFrame.activePhaseIndex
        );
        expect(backwardFrame.nodes).toEqual(forwardFrame.nodes);
        expect(backwardFrame.packets).toEqual(forwardFrame.packets);
        expect(backwardFrame.events).toEqual(forwardFrame.events);
        expect(backwardFrame.recentEvents).toEqual(forwardFrame.recentEvents);
        expect(backwardFrame.networkMetrics).toEqual(
          forwardFrame.networkMetrics
        );
      }
    }
  });

  it("varies arrival jitter and cache hit patterns across distinct seeds while matching for identical seeds", () => {
    const baseScenario = getScenarioPreset("nominal");
    const configSeed42: SimulationConfig = {
      ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
      seed: 42,
    };
    const configSeed999: SimulationConfig = {
      ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
      seed: 999,
    };

    const engineA = createSimulationEngine();
    const engineB = createSimulationEngine();
    const engineC = createSimulationEngine();

    const frameSeed42A = engineA.evaluateAt(12_000, baseScenario, configSeed42);
    const frameSeed42B = engineB.evaluateAt(12_000, baseScenario, configSeed42);
    const frameSeed999 = engineC.evaluateAt(12_000, baseScenario, configSeed999);

    expect(frameSeed42A).toEqual(frameSeed42B);
    expect(frameSeed999.seed).toBe(999);

    const arrivalTimes42 = frameSeed42A.events
      .filter(
        (e) =>
          e.type === "REQUEST_RECEIVED" && e.nodeId === "ingress-gateway"
      )
      .map((e) => e.timestampMs);
    const arrivalTimes999 = frameSeed999.events
      .filter(
        (e) =>
          e.type === "REQUEST_RECEIVED" && e.nodeId === "ingress-gateway"
      )
      .map((e) => e.timestampMs);

    expect(arrivalTimes42).not.toEqual(arrivalTimes999);

    const cachePattern42 = frameSeed42A.events
      .filter((e) => e.type === "CACHE_HIT" || e.type === "CACHE_MISS")
      .map((e) => `${e.requestId}:${e.type}`);
    const cachePattern999 = frameSeed999.events
      .filter((e) => e.type === "CACHE_HIT" || e.type === "CACHE_MISS")
      .map((e) => `${e.requestId}:${e.type}`);

    expect(cachePattern42).not.toEqual(cachePattern999);
  });

  it("isolates simulation evaluation completely from Date.now() and performance.now()", () => {
    const baselineEngine = createSimulationEngine();
    const baseline = baselineEngine.evaluateAt(10_500, "traffic-spike");

    let fakeWallClock = 1_700_000_000_000;
    const dateNowSpy = vi.spyOn(Date, "now").mockImplementation(() => {
      fakeWallClock += 9_876;
      return fakeWallClock;
    });
    const perfNowSpy = vi.spyOn(performance, "now").mockImplementation(() => {
      fakeWallClock += 543.21;
      return fakeWallClock;
    });

    const mockedEngine = createSimulationEngine();
    const underMockedClock = mockedEngine.evaluateAt(10_500, "traffic-spike");

    expect(underMockedClock).toEqual(baseline);
    expect(dateNowSpy).not.toHaveBeenCalled();
    expect(perfNowSpy).not.toHaveBeenCalled();
  });
});
