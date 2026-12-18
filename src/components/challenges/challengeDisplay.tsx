import type {
  AssessmentBasis,
  ChallengeCriterion,
  ChallengeDefinition,
  ChallengeDifficulty,
  ChallengeMetric,
  ChallengeStatus,
  CriterionStatus,
} from "@/engine/challenges/challengeTypes";

export const DIFFICULTY_LABEL: Record<ChallengeDifficulty, string> = {
  foundation: "Foundation",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

export const STATUS_LABEL: Record<ChallengeStatus, string> = {
  "not-started": "Not started",
  "in-progress": "In progress",
  completed: "Completed",
};

const STATUS_CLASS: Record<ChallengeStatus, string> = {
  "not-started": "border-slate-300 bg-slate-50 text-slate-600",
  "in-progress": "border-amber-600 bg-amber-50 text-amber-900",
  completed: "border-emerald-700 bg-emerald-50 text-emerald-900",
};

export const DIMENSION_LABEL: Record<string, string> = {
  correctness: "Correctness",
  performance: "Performance",
  scalability: "Scalability",
  availability: "Availability",
  efficiency: "Efficiency",
  "async-design": "Async design",
};

export const BASIS_LABEL: Record<AssessmentBasis, string> = {
  measured: "measured",
  structural: "structural",
  inferred: "inferred",
  unsupported: "unsupported",
};

export const CRITERION_STATUS_LABEL: Record<CriterionStatus, string> = {
  passed: "Passed",
  failed: "Failed",
  unsupported: "Not evaluable",
};

export const METRIC_WORDS: Record<ChallengeMetric, { name: string; unit: string }> = {
  "arch.errorPct": { name: "end-to-end error rate", unit: "%" },
  "arch.p95Ms": { name: "p95 latency", unit: " ms" },
  "arch.p99Ms": { name: "p99 latency", unit: " ms" },
  "arch.successRatio": { name: "success ratio (completed / offered)", unit: "" },
  "arch.peakUtilization": { name: "peak component utilization", unit: "" },
  "storage.readRps": { name: "reads served by storage per second", unit: " rps" },
  "storage.primaryReadRps": { name: "reads served by primary storage per second", unit: " rps" },
  "storage.writeCoverage": { name: "write coverage at storage primaries", unit: "" },
  "cache.hitRatePct": { name: "cache hit rate", unit: "%" },
  "messaging.ackRatio": { name: "message ack ratio", unit: "" },
  "messaging.endLag": { name: "consumer lag at run end", unit: " msgs" },
  "messaging.deadLettered": { name: "dead-lettered messages", unit: " msgs" },
  "fault.errorPct": { name: "error rate during the fault window (worst case)", unit: "%" },
  "topology.capacitySlots": { name: "total capacity slots (instances x concurrency)", unit: "" },
};

/** Plain-words rule derived from the definition (not invented). */
export function describeCriterionRule(challenge: ChallengeDefinition, criterion: ChallengeCriterion): string {
  const check = criterion.check;
  switch (check.type) {
    case "validation":
      return "The architecture passes Workbench validation with no errors.";
    case "requires-kinds":
      return `A client-reachable component of kind ${check.anyOf.join(" or ")} must be present (structural gate).`;
    case "integrity":
      return "No connection into storage or messaging may be optional, and no weighted or first-success branch may skip storage (structural gate).";
    case "no-finding": {
      const scenario = challenge.scenarios.find((s) => s.id === check.scenario);
      return `Analysis rule${check.rules.length > 1 ? "s" : ""} ${check.rules.join(", ")} must not fire in scenario "${scenario?.label ?? check.scenario}".`;
    }
    case "metric": {
      const scenario = challenge.scenarios.find((s) => s.id === check.scenario);
      const words = METRIC_WORDS[check.metric];
      return `${words.name} must be ${check.op === "<=" ? "at most" : "at least"} ${check.value}${words.unit} in scenario "${scenario?.label ?? check.scenario}".`;
    }
  }
}

export function StatusStamp({ status, testId }: { readonly status: ChallengeStatus; readonly testId?: string }) {
  return (
    <span
      data-testid={testId}
      data-status={status}
      className={`inline-flex items-center border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${STATUS_CLASS[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

export function formatDate(iso: string | null): string {
  if (!iso) return "n/a";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "n/a" : d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export function lessonHref(ref: { pathId: string; courseId: string; lessonId: string }): string {
  return `/learn/${ref.pathId}/${ref.courseId}/${ref.lessonId}`;
}
