import { SimulationEngine } from "@/engine/simulation/simulationEngine";
import type {
  SimulationConfig,
  SimulationFrameState,
  SimulationScenario,
} from "@/engine/simulation/simulationTypes";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import type {
  GeneratedExperimentSpec,
  SimulationVerificationSummary,
  ValidationFinding,
} from "./factoryTypes";

export interface SimulationVerificationResult {
  readonly summary: SimulationVerificationSummary;
  readonly findings: readonly ValidationFinding[];
}

function collectNonFiniteFields(frame: SimulationFrameState): string[] {
  const issues: string[] = [];

  const checkFinite = (value: number, label: string): void => {
    if (!Number.isFinite(value)) {
      issues.push(`${label} is not finite (${String(value)})`);
    }
  };

  checkFinite(frame.time.currentMs, "time.currentMs");
  checkFinite(frame.time.durationMs, "time.durationMs");
  checkFinite(frame.time.tickMs, "time.tickMs");
  checkFinite(frame.time.tickIndex, "time.tickIndex");

  const nm = frame.networkMetrics;
  checkFinite(nm.endToEndLatencyMs, "networkMetrics.endToEndLatencyMs");
  checkFinite(nm.p95LatencyMs, "networkMetrics.p95LatencyMs");
  checkFinite(nm.throughputRps, "networkMetrics.throughputRps");
  checkFinite(nm.requestCount, "networkMetrics.requestCount");
  checkFinite(nm.successfulCount, "networkMetrics.successfulCount");
  checkFinite(nm.failedCount, "networkMetrics.failedCount");
  checkFinite(nm.activePackets, "networkMetrics.activePackets");
  checkFinite(
    nm.latencyBreakdown.totalAverageMs,
    "networkMetrics.latencyBreakdown.totalAverageMs"
  );

  for (const entry of nm.latencyBreakdown.entries) {
    checkFinite(
      entry.averageMs,
      `networkMetrics.latencyBreakdown.${entry.nodeId}.averageMs`
    );
    checkFinite(
      entry.share,
      `networkMetrics.latencyBreakdown.${entry.nodeId}.share`
    );
  }

  for (const [nodeId, nodeState] of Object.entries(frame.nodes)) {
    const m = nodeState.metrics;
    checkFinite(m.requestCount, `nodes.${nodeId}.requestCount`);
    checkFinite(m.completedCount, `nodes.${nodeId}.completedCount`);
    checkFinite(m.activeCount, `nodes.${nodeId}.activeCount`);
    checkFinite(m.queueDepth, `nodes.${nodeId}.queueDepth`);
    checkFinite(m.maxQueueCapacity, `nodes.${nodeId}.maxQueueCapacity`);
    checkFinite(m.processingLatencyMs, `nodes.${nodeId}.processingLatencyMs`);
    checkFinite(m.errorCount, `nodes.${nodeId}.errorCount`);
    checkFinite(m.utilization, `nodes.${nodeId}.utilization`);
  }

  for (const pkt of frame.packets) {
    checkFinite(pkt.progress, `packets.${pkt.id}.progress`);
    checkFinite(pkt.startTimeMs, `packets.${pkt.id}.startTimeMs`);
    checkFinite(pkt.endTimeMs, `packets.${pkt.id}.endTimeMs`);
  }

  return issues;
}

function compareFramesForDeterminism(
  first: SimulationFrameState,
  second: SimulationFrameState
): string | null {
  if (first.packets.length !== second.packets.length) {
    return `Packet count mismatch (${first.packets.length} vs ${second.packets.length})`;
  }

  const firstNodeIds = Object.keys(first.nodes);
  const secondNodeIds = Object.keys(second.nodes);
  if (firstNodeIds.length !== secondNodeIds.length) {
    return `Node count mismatch (${firstNodeIds.length} vs ${secondNodeIds.length})`;
  }

  if (first.events.length !== second.events.length) {
    return `Event count mismatch (${first.events.length} vs ${second.events.length})`;
  }

  const m1 = first.networkMetrics;
  const m2 = second.networkMetrics;
  if (
    m1.endToEndLatencyMs !== m2.endToEndLatencyMs ||
    m1.p95LatencyMs !== m2.p95LatencyMs ||
    m1.throughputRps !== m2.throughputRps ||
    m1.requestCount !== m2.requestCount ||
    m1.successfulCount !== m2.successfulCount ||
    m1.failedCount !== m2.failedCount ||
    m1.activePackets !== m2.activePackets
  ) {
    return "Network metrics differed across deterministic replay evaluations";
  }

  for (const nodeId of firstNodeIds) {
    const n1 = first.nodes[nodeId];
    const n2 = second.nodes[nodeId];
    if (!n1 || !n2) {
      return `Node "${nodeId}" missing on replay`;
    }
    if (
      n1.metrics.requestCount !== n2.metrics.requestCount ||
      n1.metrics.completedCount !== n2.metrics.completedCount ||
      n1.metrics.activeCount !== n2.metrics.activeCount ||
      n1.metrics.queueDepth !== n2.metrics.queueDepth ||
      n1.metrics.errorCount !== n2.metrics.errorCount ||
      n1.metrics.processingLatencyMs !== n2.metrics.processingLatencyMs ||
      n1.metrics.utilization !== n2.metrics.utilization
    ) {
      return `Node "${nodeId}" metrics differed across replay evaluations`;
    }
  }

  return null;
}

/**
 * Headlessly executes the deterministic Phase 3 `SimulationEngine` across all
 * bundle scenarios at representative timeline checkpoints (`0`, `0.35 * duration`,
 * `0.55 * duration`, `duration`) to verify determinism, finite numeric metrics,
 * bounded queues, and experiment-to-scenario correspondence.
 */
export function verifyBundleSimulation(
  config: SimulationConfig,
  scenarios: readonly SimulationScenario[],
  experiments: readonly GeneratedExperimentSpec[]
): SimulationVerificationResult {
  const findings: ValidationFinding[] = [];
  let findingSeq = 0;

  const addFinding = (
    finding: Omit<ValidationFinding, "id" | "gate">
  ): void => {
    findingSeq += 1;
    findings.push({
      id: `sim-finding-${findingSeq}`,
      gate: "simulation",
      ...finding,
    });
  };

  if (scenarios.length === 0) {
    addFinding({
      severity: "high",
      artifactType: "simulation-config",
      path: "simulationScenarios",
      message: "At least one simulation scenario is required for verification.",
      suggestion: "Include a baseline nominal scenario in simulationScenarios.",
    });
  }

  const nodeIds = new Set(config.nodes.map((node) => node.id));
  const seenScenarios = new Set<ScenarioPresetId>();

  scenarios.forEach((scenario, sIdx) => {
    if (seenScenarios.has(scenario.id)) {
      addFinding({
        severity: "high",
        artifactType: "simulation-config",
        path: `simulationScenarios[${sIdx}].id`,
        message: `Duplicate simulation scenario id "${scenario.id}".`,
        suggestion: "Ensure every scenario in simulationScenarios has a unique preset id.",
      });
    }
    seenScenarios.add(scenario.id);

    const effectiveDurationMs =
      scenario.configOverrides?.durationMs ?? config.durationMs;

    scenario.faults.forEach((fault, fIdx) => {
      if (!nodeIds.has(fault.targetNodeId)) {
        addFinding({
          severity: "high",
          artifactType: "simulation-config",
          path: `simulationScenarios[${sIdx}].faults[${fIdx}].targetNodeId`,
          message: `Fault "${fault.id}" in scenario "${scenario.id}" targets unknown node "${fault.targetNodeId}".`,
          suggestion: "Reference an existing node id from simulationConfig.nodes.",
        });
      }
      if (fault.startMs >= effectiveDurationMs) {
        addFinding({
          severity: "medium",
          artifactType: "simulation-config",
          path: `simulationScenarios[${sIdx}].faults[${fIdx}].startMs`,
          message: `Fault "${fault.id}" in scenario "${scenario.id}" starts at ${fault.startMs}ms, outside duration ${effectiveDurationMs}ms.`,
          suggestion: "Schedule fault windows within [0, durationMs] so the scenario demonstrates the failure.",
        });
      }
    });
  });

  experiments.forEach((exp, eIdx) => {
    if (!seenScenarios.has(exp.scenarioId)) {
      addFinding({
        severity: "high",
        artifactType: "experiments-pack",
        path: `experiments[${eIdx}].scenarioId`,
        message: `Experiment "${exp.id}" references scenario "${exp.scenarioId}" which is not defined in simulationScenarios.`,
        suggestion: "Add the matching scenario to simulationScenarios or align experiment.scenarioId.",
      });
    }
  });

  const scenariosTested: ScenarioPresetId[] = [];
  const sampleLatencyMsByScenario: Record<string, number> = {};
  const notes: string[] = [];
  let deterministicReplayVerified = scenarios.length > 0;
  let maxQueueDepthObserved = 0;

  scenarios.forEach((scenario, sIdx) => {
    const engineA = new SimulationEngine(config.maxCachedSnapshots);
    const engineB = new SimulationEngine(config.maxCachedSnapshots);

    const effectiveDurationMs =
      scenario.configOverrides?.durationMs ?? config.durationMs;
    const sampleTimes = [
      0,
      Math.round(effectiveDurationMs * 0.35),
      Math.round(effectiveDurationMs * 0.55),
      effectiveDurationMs,
    ];

    scenariosTested.push(scenario.id);
    let finalFrame: SimulationFrameState | undefined;

    for (const timeMs of sampleTimes) {
      let frameA: SimulationFrameState;
      let frameB: SimulationFrameState;
      let frameAReplay: SimulationFrameState;

      try {
        frameA = engineA.evaluateAt(timeMs, scenario, config);
        frameB = engineB.evaluateAt(timeMs, scenario, config);
        frameAReplay = engineA.evaluateAt(timeMs, scenario, config);
      } catch (err) {
        deterministicReplayVerified = false;
        const reason =
          err instanceof Error ? err.message : "Unknown SimulationEngine error";
        addFinding({
          severity: "critical",
          artifactType: "simulation-config",
          path: `simulationScenarios[${sIdx}]`,
          message: `SimulationEngine failed for scenario "${scenario.id}" at t=${timeMs}ms: ${reason}`,
          suggestion: "Verify simulationConfig nodes, connections, and scenario fault parameters.",
        });
        continue;
      }

      const mismatchB = compareFramesForDeterminism(frameA, frameB);
      const mismatchReplay = compareFramesForDeterminism(frameA, frameAReplay);
      const mismatch = mismatchB ?? mismatchReplay;
      if (mismatch) {
        deterministicReplayVerified = false;
        addFinding({
          severity: "critical",
          artifactType: "simulation-config",
          path: `simulationScenarios[${sIdx}]`,
          message: `Non-deterministic simulation output for scenario "${scenario.id}" at t=${timeMs}ms: ${mismatch}`,
          suggestion: "Ensure simulation config and scenario overrides are strictly deterministic.",
        });
      }

      const nonFiniteIssues = collectNonFiniteFields(frameA);
      if (nonFiniteIssues.length > 0) {
        addFinding({
          severity: "critical",
          artifactType: "simulation-config",
          path: `simulationScenarios[${sIdx}]`,
          message: `Non-finite metric(s) observed for scenario "${scenario.id}" at t=${timeMs}ms: ${nonFiniteIssues.slice(0, 3).join("; ")}`,
          suggestion: "Check positive processing/transit timings and valid arrival intervals.",
        });
      }

      for (const [nodeId, nodeState] of Object.entries(frameA.nodes)) {
        const { queueDepth, maxQueueCapacity } = nodeState.metrics;
        if (queueDepth < 0) {
          addFinding({
            severity: "high",
            artifactType: "simulation-config",
            path: `simulationConfig.nodes`,
            message: `Negative queueDepth (${queueDepth}) on node "${nodeId}" in scenario "${scenario.id}" at t=${timeMs}ms.`,
            suggestion: "Ensure queue capacities are non-negative integers.",
          });
        }
        if (maxQueueCapacity >= 0 && queueDepth > maxQueueCapacity) {
          addFinding({
            severity: "high",
            artifactType: "simulation-config",
            path: `simulationConfig.nodes`,
            message: `Queue overflow on node "${nodeId}" in scenario "${scenario.id}" at t=${timeMs}ms: queueDepth ${queueDepth} > maxQueueCapacity ${maxQueueCapacity}.`,
            suggestion: "Increase node maxQueueCapacity or review backpressure drop handling.",
          });
        }
        if (Number.isFinite(queueDepth) && queueDepth > maxQueueDepthObserved) {
          maxQueueDepthObserved = queueDepth;
        }
      }

      if (timeMs === effectiveDurationMs) {
        finalFrame = frameA;
      }
    }

    if (finalFrame) {
      const latencyRounded =
        Math.round(finalFrame.networkMetrics.endToEndLatencyMs * 100) / 100;
      sampleLatencyMsByScenario[scenario.id] = latencyRounded;

      if (
        effectiveDurationMs >= 100 &&
        finalFrame.networkMetrics.requestCount === 0
      ) {
        addFinding({
          severity: "high",
          artifactType: "simulation-config",
          path: `simulationScenarios[${sIdx}]`,
          message: `Scenario "${scenario.id}" produced 0 requests across ${effectiveDurationMs}ms.`,
          suggestion: "Ensure simulationConfig has at least one reachable entry node and reasonable arrivalIntervalMs.",
        });
      }

      notes.push(
        `Scenario "${scenario.id}": ${finalFrame.networkMetrics.requestCount} requests (${finalFrame.networkMetrics.successfulCount} ok, ${finalFrame.networkMetrics.failedCount} failed), avg latency ${latencyRounded}ms.`
      );
    }
  });

  const hasBlockingFinding = findings.some(
    (f) => f.severity === "critical" || f.severity === "high"
  );

  const summary: SimulationVerificationSummary = {
    verified:
      scenarios.length > 0 &&
      deterministicReplayVerified &&
      !hasBlockingFinding,
    scenariosTested,
    deterministicReplayVerified,
    maxQueueDepthObserved,
    sampleLatencyMsByScenario,
    notes,
  };

  return {
    summary,
    findings,
  };
}
