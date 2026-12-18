import { getCurriculumLesson } from "@/engine/learning/publicCurriculum";
import { resolveConfigValue } from "@/engine/workbench/componentCatalog";
import { parseArchitectureDocument } from "@/engine/workbench/serialization";
import type { ArchitectureDocument, WorkbenchComponentKind } from "@/engine/workbench/workbenchTypes";
import { assessChallenge } from "./assessChallenge";
import { instantiateChallengeStarter } from "./challengeRegistry";
import type {
  AssessmentDimension,
  AssessmentResult,
  ChallengeDefinition,
  LessonRef,
} from "./challengeTypes";
import { REFERENCE_SOLUTIONS, type ReferenceDesignSummary } from "./referenceSolutions";

export type TieredHintLevel = 1 | 2 | 3;

export interface TieredHintItem {
  readonly tier: TieredHintLevel;
  readonly tierLabel: "Conceptual Direction" | "Technical Guidance" | "Guided Solution";
  readonly text: string;
}

export interface DimensionFeedbackRow {
  readonly dimension: AssessmentDimension;
  readonly label: string;
  readonly rating: "Strong" | "Good" | "Needs improvement" | "Needs review" | "Not evaluated";
  readonly score: number | null;
  readonly reason: string;
}

export interface ReferenceComparisonReport {
  readonly available: boolean;
  readonly referenceScore: number | null;
  readonly similarities: readonly string[];
  readonly differences: readonly string[];
  readonly alternativeAssessmentNote: string;
  readonly referenceSummary: ReferenceDesignSummary | null;
  readonly nextTimeConsideration: string;
}

export interface SynthesizedLearnerFeedback {
  readonly headline: string;
  readonly hintsUsedCount: number;
  readonly hintUsageNote: string;
  readonly whatDoneWell: readonly string[];
  readonly missingOrIncorrect: readonly string[];
  readonly whyItMatters: readonly string[];
  readonly howToImprove: readonly string[];
  readonly dimensionTable: readonly DimensionFeedbackRow[];
  readonly conceptsUnderstood: readonly string[];
  readonly conceptsToReview: readonly string[];
  readonly studyNext: readonly { readonly title: string; readonly why: string; readonly ref: LessonRef }[];
  readonly referenceComparison: ReferenceComparisonReport | null;
}

const DIMENSION_TITLES: Readonly<Record<AssessmentDimension, string>> = {
  correctness: "Functional Correctness",
  performance: "Performance & Latency",
  scalability: "Scalability",
  availability: "Availability & Resilience",
  efficiency: "Cost & Capacity Efficiency",
  "async-design": "Async & Decoupling",
};

const DIMENSION_CONCEPT_MAP: Readonly<Record<AssessmentDimension, string>> = {
  correctness: "End-to-end request routing & storage integrity",
  performance: "Latency budgeting & cache/storage read acceleration",
  scalability: "Horizontal capacity & bottleneck elimination",
  availability: "Redundancy, failover & single-point-of-failure elimination",
  efficiency: "Right-sized capacity vs over-provisioning",
  "async-design": "Queue decoupling, backpressure & worker draining",
};

function classifyRating(
  score: number | null,
  hasFailedRequired: boolean
): DimensionFeedbackRow["rating"] {
  if (score === null) return "Not evaluated";
  if (hasFailedRequired) return "Needs review";
  if (score >= 90) return "Strong";
  if (score >= 70) return "Good";
  if (score >= 45) return "Needs improvement";
  return "Needs review";
}

/**
 * Maps a challenge's progressive hints into explicit 3-tier guidance
 * (Conceptual Direction -> Technical Guidance -> Guided Solution).
 */
export function getTieredHintsForChallenge(challenge: ChallengeDefinition): readonly TieredHintItem[] {
  const raw = challenge.hints;
  if (raw.length === 0) return [];
  return raw.map((text, index) => {
    if (index === 0) {
      return { tier: 1, tierLabel: "Conceptual Direction", text };
    }
    if (index < raw.length - 1) {
      return { tier: 2, tierLabel: "Technical Guidance", text };
    }
    return { tier: 3, tierLabel: "Guided Solution", text };
  });
}

function summarizeKinds(doc: ArchitectureDocument): Map<WorkbenchComponentKind, number> {
  const map = new Map<WorkbenchComponentKind, number>();
  for (const n of doc.nodes) {
    map.set(n.kind, (map.get(n.kind) ?? 0) + 1);
  }
  return map;
}

export function compareWithReferenceSolution(
  challenge: ChallengeDefinition,
  learnerDocInput: unknown,
  learnerResult: AssessmentResult
): ReferenceComparisonReport {
  const refEntry = REFERENCE_SOLUTIONS[challenge.id];
  if (!refEntry) {
    return {
      available: false,
      referenceScore: null,
      similarities: [],
      differences: [],
      alternativeAssessmentNote: "Reference solution comparison is not configured for this challenge.",
      referenceSummary: null,
      nextTimeConsideration: "Inspect failed criteria and re-run simulations to verify bottleneck shifts.",
    };
  }

  const starter = instantiateChallengeStarter(challenge, {
    id: `ref-starter-${challenge.id}`,
    nowIso: "2026-01-01T00:00:00.000Z",
  });
  const refDoc = refEntry.build(starter);
  const refResult = assessChallenge(challenge, refDoc);

  const parsedLearner = parseArchitectureDocument(learnerDocInput);
  if (!parsedLearner.ok) {
    return {
      available: true,
      referenceScore: refResult.score,
      similarities: [],
      differences: ["Your submitted document has structural/schema validation errors."],
      alternativeAssessmentNote:
        "Fix validation errors first so the flow engine can compile and simulate your topology.",
      referenceSummary: refEntry.notes,
      nextTimeConsideration: "Check connected edges and ensure a single valid ClientCluster entry.",
    };
  }

  const learnerDoc = parsedLearner.doc;
  const learnerKinds = summarizeKinds(learnerDoc);
  const refKinds = summarizeKinds(refDoc);

  const similarities: string[] = [];
  const differences: string[] = [];

  const allKinds = new Set<WorkbenchComponentKind>([
    ...learnerKinds.keys(),
    ...refKinds.keys(),
  ]);

  for (const kind of allKinds) {
    const lCount = learnerKinds.get(kind) ?? 0;
    const rCount = refKinds.get(kind) ?? 0;
    if (lCount > 0 && rCount > 0) {
      if (lCount === rCount) {
        similarities.push(`Both architectures include ${lCount}x ${kind}.`);
      } else {
        differences.push(`You used ${lCount}x ${kind} whereas the reference uses ${rCount}x ${kind}.`);
      }
    } else if (lCount > 0 && rCount === 0) {
      differences.push(`Your design adds ${lCount}x ${kind} (not in the reference solution).`);
    } else if (lCount === 0 && rCount > 0) {
      differences.push(`Reference introduces ${rCount}x ${kind} which is absent in your design.`);
    }
  }

  const learnerHasConditional = learnerDoc.edges.some((e) => e.condition === "read" || e.condition === "write");
  const refHasConditional = refDoc.edges.some((e) => e.condition === "read" || e.condition === "write");
  if (learnerHasConditional && refHasConditional) {
    similarities.push("Both designs use conditional read/write edge routing.");
  } else if (!learnerHasConditional && refHasConditional) {
    differences.push("Reference separates read and write edges conditionally (`read` vs `write`).");
  }

  const learnerRoutingSet = new Set(
    learnerDoc.nodes.map((n) => n.routing).filter((r): r is NonNullable<typeof r> => Boolean(r))
  );
  const refRoutingSet = new Set(
    refDoc.nodes.map((n) => n.routing).filter((r): r is NonNullable<typeof r> => Boolean(r))
  );
  if (
    [...learnerRoutingSet].some((r) => !refRoutingSet.has(r)) ||
    [...refRoutingSet].some((r) => !learnerRoutingSet.has(r))
  ) {
    differences.push(
      `Routing policies differ (yours: ${[...learnerRoutingSet].join(", ") || "default"}; reference: ${[...refRoutingSet].join(", ") || "default"}).`
    );
  }

  const learnerSlots = learnerDoc.nodes.reduce(
    (sum, n) =>
      n.kind === "ClientCluster"
        ? sum
        : sum +
          (resolveConfigValue(n.kind, n.config, "instances") ?? 1) *
            (resolveConfigValue(n.kind, n.config, "concurrency") ?? 1),
    0
  );
  const refSlots = refDoc.nodes.reduce(
    (sum, n) =>
      n.kind === "ClientCluster"
        ? sum
        : sum +
          (resolveConfigValue(n.kind, n.config, "instances") ?? 1) *
            (resolveConfigValue(n.kind, n.config, "concurrency") ?? 1),
    0
  );
  if (learnerDoc.edges.length !== refDoc.edges.length) {
    differences.push(
      `Topology uses ${learnerDoc.edges.length} connections vs ${refDoc.edges.length} in the reference.`
    );
  } else if (learnerSlots !== refSlots && differences.length === 0) {
    differences.push(
      `Provisioned configuration differs (${learnerDoc.nodes.length} nodes / ${learnerSlots} configured slot product vs ${refSlots} in reference).`
    );
  }

  let alternativeAssessmentNote: string;
  if (learnerResult.passed && differences.length > 0) {
    alternativeAssessmentNote =
      "Valid alternative architecture! Your topology differs from the reference design yet satisfies every measured latency, throughput, correctness, and resilience requirement.";
  } else if (learnerResult.passed) {
    alternativeAssessmentNote =
      "Your solution aligns closely with the reference architecture and satisfies all stated constraints.";
  } else {
    alternativeAssessmentNote =
      "Your design does not yet pass all required criteria. Compare the structural differences above to see where load or single-point failures remain.";
  }

  const nextTimeConsideration =
    differences.length > 0
      ? `Consider the trade-off of ${refEntry.notes.tradeOffs[0] ?? "component count vs resilience"}.`
      : "Try tuning capacity slots down to test the minimum cost footprint that still meets SLA.";

  return {
    available: true,
    referenceScore: refResult.score,
    similarities,
    differences,
    alternativeAssessmentNote,
    referenceSummary: refEntry.notes,
    nextTimeConsideration,
  };
}

/**
 * Synthesizes explainable, non-arbitrary feedback from deterministic
 * AssessmentResult criteria, dimensions, intelligence findings, and hint usage.
 */
export function synthesizeLearnerFeedback(
  challenge: ChallengeDefinition,
  learnerDocInput: unknown,
  result: AssessmentResult,
  hintsUsedCount = 0
): SynthesizedLearnerFeedback {
  const passedCriteria = result.criteria.filter((c) => c.status === "passed");
  const failedCriteria = result.criteria.filter((c) => c.status === "failed");

  const whatDoneWell: string[] = passedCriteria.map(
    (c) => `${c.title}: ${c.explanation}`
  );
  if (whatDoneWell.length === 0 && result.status === "assessed") {
    whatDoneWell.push("The architecture compiled cleanly and ran through the deterministic simulator.");
  }

  const missingOrIncorrect: string[] = [];
  for (const issue of result.validationIssues) {
    if (issue.severity === "error") {
      missingOrIncorrect.push(`Validation error: ${issue.message}`);
    } else if (issue.severity === "warning") {
      missingOrIncorrect.push(`Topology warning: ${issue.message}`);
    }
  }
  for (const c of failedCriteria) {
    missingOrIncorrect.push(`${c.title} (${c.rule}): ${c.explanation}`);
  }
  for (const f of result.findings.slice(0, 3)) {
    if (f.severity === "critical" || f.severity === "warning") {
      missingOrIncorrect.push(`Architecture finding (${f.severity}): ${f.title} — ${f.why}`);
    }
  }

  const whyItMatters = failedCriteria.map(
    (c) => `${c.title} affects ${DIMENSION_TITLES[c.dimension] ?? c.dimension}: ${c.explanation}`
  );
  if (whyItMatters.length === 0 && result.passed) {
    whyItMatters.push(
      `Your design satisfied all ${passedCriteria.length} evaluated criteria under fixed load (${challenge.scenarios.map((s) => `${s.rps} req/s`).join(", ")}).`
    );
  }

  const howToImprove: string[] = [];
  for (const c of failedCriteria) {
    if (c.suggestion) howToImprove.push(c.suggestion);
  }
  if (howToImprove.length === 0 && result.passed) {
    howToImprove.push(
      "Challenge passed! Experiment by injecting a node kill or 3x traffic spike in the Simulation dock to verify headroom."
    );
  }

  const dimensionTable: DimensionFeedbackRow[] = result.dimensions.map((d) => {
    const dimCriteria = result.criteria.filter((c) => c.dimension === d.dimension);
    const failedInDim = dimCriteria.filter((c) => c.status === "failed");
    const passedInDim = dimCriteria.filter((c) => c.status === "passed");
    const hasFailedRequired = failedInDim.some((c) => c.required);
    const rating = classifyRating(d.score, hasFailedRequired);

    let reason: string;
    if (failedInDim.length > 0) {
      reason = failedInDim.map((c) => c.explanation).join(" ");
    } else if (passedInDim.length > 0) {
      reason = passedInDim.map((c) => c.explanation).join(" ");
    } else {
      reason = "No criteria mapped to this dimension.";
    }

    return {
      dimension: d.dimension,
      label: DIMENSION_TITLES[d.dimension] ?? d.dimension,
      rating,
      score: d.score,
      reason,
    };
  });

  const conceptsUnderstood: string[] = [];
  const conceptsToReview: string[] = [];
  for (const row of dimensionTable) {
    const concept = DIMENSION_CONCEPT_MAP[row.dimension];
    if (row.rating === "Strong" || row.rating === "Good") {
      conceptsUnderstood.push(`${row.label}: ${concept}`);
    } else if (row.rating === "Needs improvement" || row.rating === "Needs review") {
      conceptsToReview.push(`${row.label}: ${concept}`);
    }
  }

  const studyNextMap = new Map<string, { title: string; why: string; ref: LessonRef }>();
  for (const c of failedCriteria) {
    if (c.lessonRef && !studyNextMap.has(c.lessonRef.lessonId)) {
      const lessonTitle = getCurriculumLesson(c.lessonRef.lessonId)?.title ?? c.lessonRef.lessonId;
      studyNextMap.set(c.lessonRef.lessonId, {
        title: lessonTitle,
        why: c.lessonRef.why,
        ref: c.lessonRef,
      });
    }
  }
  if (studyNextMap.size === 0 && challenge.lessonRefs[0]) {
    const first = challenge.lessonRefs[0];
    const lessonTitle = getCurriculumLesson(first.lessonId)?.title ?? first.lessonId;
    studyNextMap.set(first.lessonId, { title: lessonTitle, why: first.why, ref: first });
  }

  const hintUsageNote =
    hintsUsedCount === 0
      ? "Solved independently without revealing hints."
      : hintsUsedCount === 1
        ? "Used 1 conceptual hint."
        : hintsUsedCount === 2
          ? "Used 2 progressive hints (conceptual + technical)."
          : `Used ${hintsUsedCount} progressive hints including guided direction — try repeating without hints to cement mastery.`;

  const headline =
    result.status === "invalid"
      ? "Invalid topology — fix structural issues before simulation scoring."
      : result.passed
        ? `Passed (${result.score}/100) — all required architectural constraints satisfied.`
        : `Needs iteration (${result.score ?? 0}/100) — ${failedCriteria.length} criterion(ia) below target.`;

  const referenceComparison = compareWithReferenceSolution(challenge, learnerDocInput, result);

  return {
    headline,
    hintsUsedCount,
    hintUsageNote,
    whatDoneWell,
    missingOrIncorrect,
    whyItMatters,
    howToImprove,
    dimensionTable,
    conceptsUnderstood,
    conceptsToReview,
    studyNext: [...studyNextMap.values()],
    referenceComparison,
  };
}
