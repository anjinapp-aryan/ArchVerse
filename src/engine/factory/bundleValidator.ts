import { getLearningPath } from "@/engine/learning/publicCurriculum";
import {
  AssessmentDefinitionSchema,
  CurriculumLessonDefinitionSchema,
} from "@/engine/learning/learningSchema";
import { validateLessonDefinition } from "@/engine/lessons/lessonSchema";
import { LLD_BLUEPRINT_CATALOGUE } from "@/engine/lld/lldCatalog";
import {
  validateBlueprintHierarchy,
  validateLldBlueprint,
} from "@/engine/lld/lldSchema";
import { PrimitiveTypeSchema } from "@/engine/primitives/primitiveSchema";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import {
  validateSimulationConfig,
  validateSimulationScenario,
} from "@/engine/simulation/simulationSchema";
import {
  detectFootprintCollisions,
  getPrimitiveFootprint,
  type PlacedRect2D,
} from "./autoLayout";
import {
  GeneratedContentBundleSchema,
  ValidationReportSchema,
} from "./factorySchema";
import type {
  ArtifactType,
  GeneratedContentBundle,
  QualityDimensionScore,
  SimulationVerificationSummary,
  ValidationFinding,
  ValidationGate,
  ValidationReport,
  ValidationSeverity,
} from "./factoryTypes";
import {
  PRIMITIVE_PORT_CATALOG,
  validateHldPortConnection,
} from "./primitivePortCatalog";
import { findUnsafeStringsInPayload } from "./sanitizer";
import { verifyBundleSimulation } from "./simulationVerifier";

export interface BundleValidationOptions {
  readonly validatedAtIso?: string;
}

const STOP_WORDS = new Set<string>([
  "about",
  "across",
  "after",
  "against",
  "between",
  "design",
  "during",
  "each",
  "explain",
  "from",
  "have",
  "into",
  "more",
  "over",
  "system",
  "systems",
  "than",
  "that",
  "their",
  "there",
  "these",
  "this",
  "through",
  "under",
  "using",
  "what",
  "when",
  "where",
  "which",
  "while",
  "with",
]);

const FILLER_TEXT_REGEX =
  /\b(lorem ipsum|todo|tbd|placeholder|coming soon|insert here|asdf|example text)\b/i;

function mapRootKeyToArtifactType(
  rootKey: PropertyKey | undefined
): ArtifactType | "bundle" {
  switch (rootKey) {
    case "curriculumPlan":
      return "curriculum-plan";
    case "lessonDefinition":
      return "lesson-definition";
    case "hldTopology":
      return "hld-topology";
    case "lldBlueprints":
      return "lld-blueprint";
    case "simulationConfig":
    case "simulationScenarios":
      return "simulation-config";
    case "experiments":
      return "experiments-pack";
    case "assessments":
      return "assessment-pack";
    case "glossary":
      return "glossary-pack";
    default:
      return "bundle";
  }
}

function extractKeyTerms(text: string): readonly string[] {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !STOP_WORDS.has(token));
  return [...new Set(tokens)];
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface FindingCollector {
  readonly list: ValidationFinding[];
  add: (
    severity: ValidationSeverity,
    gate: ValidationGate,
    artifactType: ArtifactType | "bundle",
    path: string,
    message: string,
    suggestion: string
  ) => void;
  pushAll: (items: readonly ValidationFinding[]) => void;
}

function createFindingCollector(): FindingCollector {
  const list: ValidationFinding[] = [];
  let seq = 0;

  return {
    list,
    add(severity, gate, artifactType, path, message, suggestion) {
      seq += 1;
      list.push({
        id: `${gate}-${seq}`,
        severity,
        gate,
        artifactType,
        path: path || "bundle",
        message,
        suggestion,
      });
    },
    pushAll(items) {
      for (const item of items) {
        seq += 1;
        list.push({
          ...item,
          id: item.id || `${item.gate}-${seq}`,
        });
      }
    },
  };
}

function runDomainGate(
  bundle: GeneratedContentBundle,
  findings: FindingCollector
): void {
  // 1. HLD Topology checks
  const primitiveById = new Map<
    string,
    GeneratedContentBundle["hldTopology"]["primitives"][number]
  >();
  const seenSimNodeIds = new Set<string>();
  const footprintRects: PlacedRect2D[] = [];

  bundle.hldTopology.primitives.forEach((prim, index) => {
    if (primitiveById.has(prim.id)) {
      findings.add(
        "high",
        "domain",
        "hld-topology",
        `hldTopology.primitives[${index}].id`,
        `Duplicate HLD primitive id "${prim.id}".`,
        "Assign a unique id to every HLD primitive."
      );
    } else {
      primitiveById.set(prim.id, prim);
    }

    if (seenSimNodeIds.has(prim.simulationNodeId)) {
      findings.add(
        "high",
        "domain",
        "hld-topology",
        `hldTopology.primitives[${index}].simulationNodeId`,
        `Duplicate HLD simulationNodeId "${prim.simulationNodeId}".`,
        "Map each HLD primitive to a unique simulation node id."
      );
    }
    seenSimNodeIds.add(prim.simulationNodeId);

    const parsedType = PrimitiveTypeSchema.safeParse(prim.type);
    if (!parsedType.success || !(prim.type in PRIMITIVE_PORT_CATALOG)) {
      findings.add(
        "critical",
        "domain",
        "hld-topology",
        `hldTopology.primitives[${index}].type`,
        `Unknown HLD primitive type "${String(prim.type)}".`,
        "Use a canonical Phase 4 PrimitiveType from PRIMITIVE_PORT_CATALOG."
      );
    } else {
      const footprint = getPrimitiveFootprint(prim.type);
      footprintRects.push({
        id: prim.id,
        x: prim.position[0],
        z: prim.position[2],
        width: footprint.width,
        depth: footprint.depth,
      });
    }
  });

  const collisionIssues = detectFootprintCollisions(footprintRects);
  collisionIssues.forEach((issue, index) => {
    findings.add(
      "high",
      "domain",
      "hld-topology",
      `hldTopology.primitives`,
      `XZ footprint overlap between "${issue.aId}" and "${issue.bId}" (dx=${issue.dx} < ${issue.requiredDx}, dz=${issue.dz} < ${issue.requiredDz}).`,
      `Separate "${issue.aId}" and "${issue.bId}" in the XZ plane using computeTieredHldPositions (collision #${index + 1}).`
    );
  });

  const seenHldConnectionIds = new Set<string>();
  bundle.hldTopology.connections.forEach((conn, index) => {
    if (seenHldConnectionIds.has(conn.id)) {
      findings.add(
        "high",
        "domain",
        "hld-topology",
        `hldTopology.connections[${index}].id`,
        `Duplicate HLD connection id "${conn.id}".`,
        "Assign a unique id to every HLD connection."
      );
    }
    seenHldConnectionIds.add(conn.id);

    const sourcePrim = primitiveById.get(conn.sourcePrimitiveId);
    const targetPrim = primitiveById.get(conn.targetPrimitiveId);

    if (!sourcePrim) {
      findings.add(
        "high",
        "domain",
        "hld-topology",
        `hldTopology.connections[${index}].sourcePrimitiveId`,
        `HLD connection "${conn.id}" references unknown sourcePrimitiveId "${conn.sourcePrimitiveId}".`,
        "Reference an existing primitive id from hldTopology.primitives."
      );
    }
    if (!targetPrim) {
      findings.add(
        "high",
        "domain",
        "hld-topology",
        `hldTopology.connections[${index}].targetPrimitiveId`,
        `HLD connection "${conn.id}" references unknown targetPrimitiveId "${conn.targetPrimitiveId}".`,
        "Reference an existing primitive id from hldTopology.primitives."
      );
    }

    if (
      conn.sourcePrimitiveId === conn.targetPrimitiveId &&
      conn.sourcePortId === conn.targetPortId
    ) {
      findings.add(
        "high",
        "domain",
        "hld-topology",
        `hldTopology.connections[${index}]`,
        `HLD connection "${conn.id}" links primitive "${conn.sourcePrimitiveId}" port "${conn.sourcePortId}" to itself.`,
        "Connect distinct source and target primitive ports."
      );
    }

    if (
      sourcePrim &&
      targetPrim &&
      sourcePrim.type in PRIMITIVE_PORT_CATALOG &&
      targetPrim.type in PRIMITIVE_PORT_CATALOG
    ) {
      const portCheck = validateHldPortConnection(
        sourcePrim.type,
        conn.sourcePortId,
        targetPrim.type,
        conn.targetPortId
      );
      if (!portCheck.ok) {
        findings.add(
          "high",
          "domain",
          "hld-topology",
          `hldTopology.connections[${index}]`,
          `Invalid HLD port connection "${conn.id}": ${portCheck.reason}`,
          "Choose compatible output/input ports defined in PRIMITIVE_PORT_CATALOG."
        );
      }
    }
  });

  bundle.hldTopology.annotations.forEach((ann, index) => {
    if (!primitiveById.has(ann.anchorPrimitiveId)) {
      findings.add(
        "medium",
        "domain",
        "hld-topology",
        `hldTopology.annotations[${index}].anchorPrimitiveId`,
        `Annotation #${ann.number} anchors to unknown primitive "${ann.anchorPrimitiveId}".`,
        "Anchor every HLD annotation to a primitive present in hldTopology.primitives."
      );
    }
  });

  // 2. Simulation config & scenarios
  try {
    validateSimulationConfig(bundle.simulationConfig);
  } catch (err) {
    findings.add(
      "high",
      "domain",
      "simulation-config",
      "simulationConfig",
      `Invalid SimulationConfig: ${formatErrorMessage(err)}`,
      "Ensure simulationConfig passes SimulationConfigSchema with unique node/connection IDs and valid endpoints."
    );
  }

  const seenScenarioIds = new Set<ScenarioPresetId>();
  bundle.simulationScenarios.forEach((scenario, index) => {
    if (seenScenarioIds.has(scenario.id)) {
      findings.add(
        "high",
        "domain",
        "simulation-config",
        `simulationScenarios[${index}].id`,
        `Duplicate simulation scenario id "${scenario.id}".`,
        "Keep scenario preset IDs unique within simulationScenarios."
      );
    }
    seenScenarioIds.add(scenario.id);

    try {
      validateSimulationScenario(scenario);
    } catch (err) {
      findings.add(
        "high",
        "domain",
        "simulation-config",
        `simulationScenarios[${index}]`,
        `Invalid SimulationScenario "${scenario.id}": ${formatErrorMessage(err)}`,
        "Ensure scenario overrides and fault rules satisfy SimulationScenarioSchema."
      );
    }
  });

  // 3. Phase 5 Lesson Definition
  try {
    validateLessonDefinition(bundle.lessonDefinition, {
      validComponentIds: bundle.simulationConfig.nodes.map((node) => node.id),
      validConnectionIds: bundle.simulationConfig.connections.map(
        (conn) => conn.id
      ),
      expectedDurationMs: bundle.simulationConfig.durationMs,
    });
  } catch (err) {
    findings.add(
      "high",
      "domain",
      "lesson-definition",
      "lessonDefinition",
      `Invalid Phase 5 LessonDefinition: ${formatErrorMessage(err)}`,
      "Align lesson timeline contiguity, durationMs, componentIds, and connectionIds with simulationConfig."
    );
  }

  // 4. Phase 6 LLD Blueprints & Hierarchy
  const validLlds: GeneratedContentBundle["lldBlueprints"][number][] = [];
  bundle.lldBlueprints.forEach((bp, index) => {
    if (bp.parentHldComponentIds.length === 0) {
      findings.add(
        "high",
        "domain",
        "lld-blueprint",
        `lldBlueprints[${index}].parentHldComponentIds`,
        `LLD blueprint "${bp.id}" must declare at least one parentHldComponentId.`,
        "Link each LLD blueprint to its parent HLD primitive id."
      );
    }

    if (
      bp.parentComponentTypeHint !== undefined &&
      !PrimitiveTypeSchema.safeParse(bp.parentComponentTypeHint).success
    ) {
      findings.add(
        "high",
        "domain",
        "lld-blueprint",
        `lldBlueprints[${index}].parentComponentTypeHint`,
        `LLD blueprint "${bp.id}" has unknown parentComponentTypeHint "${String(bp.parentComponentTypeHint)}".`,
        "Use a canonical PrimitiveType."
      );
    }

    bp.internalComponents.forEach((comp, cIdx) => {
      if (!PrimitiveTypeSchema.safeParse(comp.visualPrimitiveType).success) {
        findings.add(
          "high",
          "domain",
          "lld-blueprint",
          `lldBlueprints[${index}].internalComponents[${cIdx}].visualPrimitiveType`,
          `Internal component "${comp.id}" in LLD "${bp.id}" uses unknown visualPrimitiveType "${String(comp.visualPrimitiveType)}".`,
          "Use a valid PrimitiveType for visualPrimitiveType."
        );
      }
    });

    try {
      const parsed = validateLldBlueprint(bp);
      validLlds.push(parsed);
    } catch (err) {
      findings.add(
        "high",
        "domain",
        "lld-blueprint",
        `lldBlueprints[${index}]`,
        `Invalid LLDBlueprint "${bp.id}": ${formatErrorMessage(err)}`,
        "Fix LLD port compatibility, footprint clearance, stage mappings, or hierarchyLevel."
      );
    }
  });

  try {
    validateBlueprintHierarchy([...LLD_BLUEPRINT_CATALOGUE, ...validLlds]);
  } catch (err) {
    findings.add(
      "high",
      "domain",
      "lld-blueprint",
      "lldBlueprints",
      `LLD blueprint hierarchy validation failed: ${formatErrorMessage(err)}`,
      "Ensure unique LLD blueprint IDs (non-colliding with catalog), hierarchyLevel < 3, and acyclic child links."
    );
  }

  // 5. Phase 7 Curriculum & Assessments
  const currParsed = CurriculumLessonDefinitionSchema.safeParse(
    bundle.curriculumPlan.curriculumLesson
  );
  if (!currParsed.success) {
    currParsed.error.issues.forEach((issue) => {
      findings.add(
        "high",
        "domain",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.${issue.path.join(".")}`,
        issue.message,
        "Ensure curriculumLesson satisfies CurriculumLessonDefinitionSchema."
      );
    });
  }

  if (!getLearningPath(bundle.curriculumPlan.targetPathId)) {
    findings.add(
      "low",
      "domain",
      "curriculum-plan",
      "curriculumPlan.targetPathId",
      `Target path "${bundle.curriculumPlan.targetPathId}" is not in the static curriculum catalog and will mount as a dynamic learning path overlay.`,
      "Target an existing path ID (e.g. path-distributed-systems) if extending a built-in path."
    );
  }

  const seenAssessmentIds = new Set<string>();
  const seenQuestionIds = new Set<string>();

  bundle.assessments.forEach((assessment, aIdx) => {
    if (seenAssessmentIds.has(assessment.id)) {
      findings.add(
        "high",
        "domain",
        "assessment-pack",
        `assessments[${aIdx}].id`,
        `Duplicate assessment id "${assessment.id}".`,
        "Assign unique ids to all assessments."
      );
    }
    seenAssessmentIds.add(assessment.id);

    const parsedAssess = AssessmentDefinitionSchema.safeParse(assessment);
    if (!parsedAssess.success) {
      parsedAssess.error.issues.forEach((issue) => {
        findings.add(
          "high",
          "domain",
          "assessment-pack",
          `assessments[${aIdx}].${issue.path.join(".")}`,
          issue.message,
          "Ensure every assessment satisfies AssessmentDefinitionSchema."
        );
      });
    }

    assessment.questions.forEach((question, qIdx) => {
      if (seenQuestionIds.has(question.id)) {
        findings.add(
          "high",
          "domain",
          "assessment-pack",
          `assessments[${aIdx}].questions[${qIdx}].id`,
          `Duplicate question id "${question.id}" across assessments.`,
          "Assign globally unique ids to every assessment question."
        );
      }
      seenQuestionIds.add(question.id);

      const optionIds = new Set(question.options.map((opt) => opt.id));
      question.correctOptionIds.forEach((correctId, cIdx) => {
        if (!optionIds.has(correctId)) {
          findings.add(
            "high",
            "domain",
            "assessment-pack",
            `assessments[${aIdx}].questions[${qIdx}].correctOptionIds[${cIdx}]`,
            `Question "${question.id}" correctOptionId "${correctId}" does not exist in options.`,
            "Ensure every correctOptionId matches an option id on the question."
          );
        }
      });
    });
  });
}

function runCrossArtifactGate(
  bundle: GeneratedContentBundle,
  findings: FindingCollector
): void {
  const hldPrimitiveIds = new Set(
    bundle.hldTopology.primitives.map((p) => p.id)
  );
  const hldSimNodeIds = new Set(
    bundle.hldTopology.primitives.map((p) => p.simulationNodeId)
  );
  const hldConnectionIds = new Set(
    bundle.hldTopology.connections.map((c) => c.id)
  );
  const hldSimConnectionIds = new Set(
    bundle.hldTopology.connections.map((c) => c.simulationConnectionId)
  );

  const simNodeIds = new Set(bundle.simulationConfig.nodes.map((n) => n.id));
  const simConnectionIds = new Set(
    bundle.simulationConfig.connections.map((c) => c.id)
  );
  const scenarioIds = new Set(bundle.simulationScenarios.map((s) => s.id));
  const experimentScenarioIds = new Set(
    bundle.experiments.map((e) => e.scenarioId)
  );
  const lessonChapterIds = new Set(
    bundle.lessonDefinition.chapters.map((c) => c.id)
  );
  const assessmentIds = new Set(bundle.assessments.map((a) => a.id));
  const bundleLldIds = new Set(bundle.lldBlueprints.map((b) => b.id));
  const catalogLldIds = new Set(LLD_BLUEPRINT_CATALOGUE.map((b) => b.id));
  const knownLldIds = new Set([...bundleLldIds, ...catalogLldIds]);

  // 1. HLD primitives & connections must map to simulationConfig nodes & connections
  bundle.hldTopology.primitives.forEach((prim, index) => {
    if (!simNodeIds.has(prim.simulationNodeId)) {
      findings.add(
        "high",
        "cross-artifact",
        "hld-topology",
        `hldTopology.primitives[${index}].simulationNodeId`,
        `HLD primitive "${prim.id}" references simulationNodeId "${prim.simulationNodeId}" which does not exist in simulationConfig.nodes.`,
        "Add the matching SimulationNode or align primitive.simulationNodeId with simulationConfig.nodes."
      );
    }
  });

  bundle.hldTopology.connections.forEach((conn, index) => {
    if (!simConnectionIds.has(conn.simulationConnectionId)) {
      findings.add(
        "high",
        "cross-artifact",
        "hld-topology",
        `hldTopology.connections[${index}].simulationConnectionId`,
        `HLD connection "${conn.id}" references simulationConnectionId "${conn.simulationConnectionId}" which does not exist in simulationConfig.connections.`,
        "Add the matching SimulationConnection or align simulationConnectionId."
      );
    }
  });

  // 2. Lesson componentIds & connectionIds must exist in both hldTopology and simulationConfig
  bundle.lessonDefinition.componentIds.forEach((compId, index) => {
    if (!hldPrimitiveIds.has(compId) && !hldSimNodeIds.has(compId)) {
      findings.add(
        "high",
        "cross-artifact",
        "lesson-definition",
        `lessonDefinition.componentIds[${index}]`,
        `Lesson componentId "${compId}" does not exist in hldTopology.primitives.`,
        "Ensure every lesson componentId corresponds to an HLD primitive."
      );
    }
    if (!simNodeIds.has(compId)) {
      findings.add(
        "high",
        "cross-artifact",
        "lesson-definition",
        `lessonDefinition.componentIds[${index}]`,
        `Lesson componentId "${compId}" does not exist in simulationConfig.nodes.`,
        "Ensure every lesson componentId maps directly to a node in simulationConfig.nodes."
      );
    }
  });

  bundle.lessonDefinition.connectionIds.forEach((connId, index) => {
    if (!hldConnectionIds.has(connId) && !hldSimConnectionIds.has(connId)) {
      findings.add(
        "high",
        "cross-artifact",
        "lesson-definition",
        `lessonDefinition.connectionIds[${index}]`,
        `Lesson connectionId "${connId}" does not exist in hldTopology.connections.`,
        "Ensure every lesson connectionId corresponds to an HLD connection."
      );
    }
    if (!simConnectionIds.has(connId)) {
      findings.add(
        "high",
        "cross-artifact",
        "lesson-definition",
        `lessonDefinition.connectionIds[${index}]`,
        `Lesson connectionId "${connId}" does not exist in simulationConfig.connections.`,
        "Ensure every lesson connectionId maps directly to a connection in simulationConfig.connections."
      );
    }
  });

  // 3. LLD parentHldComponentIds must exist in hldTopology.primitives
  bundle.lldBlueprints.forEach((bp, index) => {
    bp.parentHldComponentIds.forEach((parentId, pIdx) => {
      if (!hldPrimitiveIds.has(parentId)) {
        findings.add(
          "high",
          "cross-artifact",
          "lld-blueprint",
          `lldBlueprints[${index}].parentHldComponentIds[${pIdx}]`,
          `LLD blueprint "${bp.id}" references parentHldComponentId "${parentId}" not found in hldTopology.primitives.`,
          "Link parentHldComponentIds only to existing HLD primitive IDs."
        );
      }
    });
  });

  // 4. Lesson experiments scenarioIds must exist in simulationScenarios and bundle.experiments
  bundle.lessonDefinition.experiments.forEach((exp, index) => {
    if (!scenarioIds.has(exp.scenarioId)) {
      findings.add(
        "high",
        "cross-artifact",
        "lesson-definition",
        `lessonDefinition.experiments[${index}].scenarioId`,
        `Lesson experiment "${exp.scenarioId}" is missing from simulationScenarios.`,
        "Define a matching SimulationScenario for every lesson experiment."
      );
    }
    if (bundle.brief.scope.includeExperiments && !experimentScenarioIds.has(exp.scenarioId)) {
      findings.add(
        "high",
        "cross-artifact",
        "experiments-pack",
        `lessonDefinition.experiments[${index}].scenarioId`,
        `Lesson experiment "${exp.scenarioId}" has no corresponding entry in bundle.experiments.`,
        "Add a GeneratedExperimentSpec entry for each lesson experiment scenarioId."
      );
    }
  });

  // 5. CurriculumPlan <-> LessonDefinition & Assessments consistency
  const currLesson = bundle.curriculumPlan.curriculumLesson;
  if (currLesson.pathId !== bundle.curriculumPlan.targetPathId) {
    findings.add(
      "high",
      "cross-artifact",
      "curriculum-plan",
      "curriculumPlan.curriculumLesson.pathId",
      `curriculumLesson.pathId "${currLesson.pathId}" does not match curriculumPlan.targetPathId "${bundle.curriculumPlan.targetPathId}".`,
      "Align curriculumLesson.pathId with curriculumPlan.targetPathId."
    );
  }
  if (currLesson.courseId !== bundle.curriculumPlan.courseId) {
    findings.add(
      "high",
      "cross-artifact",
      "curriculum-plan",
      "curriculumPlan.curriculumLesson.courseId",
      `curriculumLesson.courseId "${currLesson.courseId}" does not match curriculumPlan.courseId "${bundle.curriculumPlan.courseId}".`,
      "Align curriculumLesson.courseId with curriculumPlan.courseId."
    );
  }
  if (currLesson.moduleId !== bundle.curriculumPlan.moduleId) {
    findings.add(
      "high",
      "cross-artifact",
      "curriculum-plan",
      "curriculumPlan.curriculumLesson.moduleId",
      `curriculumLesson.moduleId "${currLesson.moduleId}" does not match curriculumPlan.moduleId "${bundle.curriculumPlan.moduleId}".`,
      "Align curriculumLesson.moduleId with curriculumPlan.moduleId."
    );
  }
  if (
    currLesson.phase5LessonId !== undefined &&
    currLesson.phase5LessonId !== bundle.lessonDefinition.id
  ) {
    findings.add(
      "high",
      "cross-artifact",
      "curriculum-plan",
      "curriculumPlan.curriculumLesson.phase5LessonId",
      `curriculumLesson.phase5LessonId "${currLesson.phase5LessonId}" does not match lessonDefinition.id "${bundle.lessonDefinition.id}".`,
      "Set curriculumLesson.phase5LessonId to lessonDefinition.id."
    );
  }

  currLesson.chapterRefs.forEach((chRef, index) => {
    const resolvedChapterId = chRef.phase5ChapterId ?? chRef.id;
    if (!lessonChapterIds.has(resolvedChapterId)) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.chapterRefs[${index}]`,
        `Curriculum chapterRef "${chRef.id}" (target "${resolvedChapterId}") does not resolve to any chapter in lessonDefinition.chapters.`,
        "Ensure every curriculum chapterRef maps to a valid chapter id in lessonDefinition."
      );
    }
    if (chRef.assessmentId !== undefined && !assessmentIds.has(chRef.assessmentId)) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.chapterRefs[${index}].assessmentId`,
        `Curriculum chapterRef "${chRef.id}" references unknown assessmentId "${chRef.assessmentId}".`,
        "Reference an assessment id present in bundle.assessments."
      );
    }
    if (
      chRef.lldBlueprintId !== undefined &&
      !knownLldIds.has(chRef.lldBlueprintId)
    ) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.chapterRefs[${index}].lldBlueprintId`,
        `Curriculum chapterRef "${chRef.id}" references unknown lldBlueprintId "${chRef.lldBlueprintId}".`,
        "Reference an LLD blueprint defined in lldBlueprints or LLD_BLUEPRINT_CATALOGUE."
      );
    }
  });

  currLesson.assessmentIds.forEach((assessId, index) => {
    if (!assessmentIds.has(assessId)) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.assessmentIds[${index}]`,
        `curriculumLesson.assessmentIds references unknown assessmentId "${assessId}".`,
        "Include the referenced assessment in bundle.assessments."
      );
    }
  });

  currLesson.completionThreshold.requiredAssessmentIds?.forEach(
    (reqId, index) => {
      if (!assessmentIds.has(reqId)) {
        findings.add(
          "high",
          "cross-artifact",
          "curriculum-plan",
          `curriculumPlan.curriculumLesson.completionThreshold.requiredAssessmentIds[${index}]`,
          `completionThreshold.requiredAssessmentIds references unknown assessmentId "${reqId}".`,
          "Only require assessmentIds that exist in bundle.assessments."
        );
      }
    }
  );

  currLesson.lldBlueprintIds.forEach((bpId, index) => {
    if (!knownLldIds.has(bpId)) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.lldBlueprintIds[${index}]`,
        `curriculumLesson.lldBlueprintIds references unknown blueprint "${bpId}".`,
        "Include the blueprint in lldBlueprints or reference a built-in catalog blueprint."
      );
    }
  });

  currLesson.scenarioPresetIds.forEach((presetId, index) => {
    if (!scenarioIds.has(presetId)) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.scenarioPresetIds[${index}]`,
        `curriculumLesson.scenarioPresetIds references "${presetId}" which is missing from simulationScenarios.`,
        "Ensure every referenced scenario preset exists in simulationScenarios."
      );
    }
  });

  currLesson.activities.forEach((act, index) => {
    if (act.assessmentId !== undefined && !assessmentIds.has(act.assessmentId)) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.activities[${index}].assessmentId`,
        `Activity "${act.id}" references unknown assessmentId "${act.assessmentId}".`,
        "Align activity.assessmentId with bundle.assessments."
      );
    }
    if (
      act.phase5ChapterId !== undefined &&
      !lessonChapterIds.has(act.phase5ChapterId)
    ) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.activities[${index}].phase5ChapterId`,
        `Activity "${act.id}" references unknown phase5ChapterId "${act.phase5ChapterId}".`,
        "Align activity.phase5ChapterId with lessonDefinition.chapters."
      );
    }
    if (
      act.phase5LessonId !== undefined &&
      act.phase5LessonId !== bundle.lessonDefinition.id
    ) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.activities[${index}].phase5LessonId`,
        `Activity "${act.id}" phase5LessonId "${act.phase5LessonId}" does not match lessonDefinition.id "${bundle.lessonDefinition.id}".`,
        "Align activity.phase5LessonId with lessonDefinition.id."
      );
    }
    if (
      act.lldBlueprintId !== undefined &&
      !knownLldIds.has(act.lldBlueprintId)
    ) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.activities[${index}].lldBlueprintId`,
        `Activity "${act.id}" references unknown lldBlueprintId "${act.lldBlueprintId}".`,
        "Reference a valid LLD blueprint id."
      );
    }
    if (
      act.scenarioPresetId !== undefined &&
      !scenarioIds.has(act.scenarioPresetId)
    ) {
      findings.add(
        "high",
        "cross-artifact",
        "curriculum-plan",
        `curriculumPlan.curriculumLesson.activities[${index}].scenarioPresetId`,
        `Activity "${act.id}" references scenario "${act.scenarioPresetId}" missing from simulationScenarios.`,
        "Include the referenced scenario in simulationScenarios."
      );
    }
  });
}

function evaluateQualityDimensions(
  bundle: GeneratedContentBundle,
  findings: FindingCollector
): readonly QualityDimensionScore[] {
  // Build reusable text corpora
  const chapterCorpusParts: string[] = [];
  for (const chapter of bundle.lessonDefinition.chapters) {
    chapterCorpusParts.push(chapter.title, chapter.summary, chapter.focusArea);
    for (const step of chapter.steps) {
      chapterCorpusParts.push(
        step.title,
        step.summary,
        step.deepDive,
        ...step.keyTakeaways
      );
    }
  }
  const chapterCorpus = chapterCorpusParts.join(" ").toLowerCase();

  // 1. Objective Coverage
  const allObjectives = [
    ...new Set([
      ...bundle.brief.learningObjectives,
      ...bundle.lessonDefinition.learningObjectives,
    ]),
  ];
  let coveredObjectives = 0;
  const uncoveredObjectives: string[] = [];

  for (const objective of allObjectives) {
    const terms = extractKeyTerms(objective);
    if (terms.length === 0) {
      coveredObjectives += 1;
      continue;
    }
    const matched = terms.filter((t) => chapterCorpus.includes(t));
    const minRequired = terms.length <= 2 ? 1 : Math.ceil(terms.length * 0.35);
    if (matched.length >= minRequired) {
      coveredObjectives += 1;
    } else {
      uncoveredObjectives.push(objective);
    }
  }

  const objectiveCoveragePct =
    allObjectives.length > 0
      ? Math.round((coveredObjectives / allObjectives.length) * 100)
      : 100;

  if (uncoveredObjectives.length > 0) {
    findings.add(
      objectiveCoveragePct < 60 ? "medium" : "low",
      "quality",
      "lesson-definition",
      "lessonDefinition.chapters",
      `${uncoveredObjectives.length} learning objective(s) lack clear terminology coverage in lesson chapters/takeaways: "${uncoveredObjectives[0]}"`,
      "Ensure chapter summaries, step deep-dives, and keyTakeaways explicitly address every learning objective."
    );
  }

  // 2. Artifact Completeness
  const totalSteps = bundle.lessonDefinition.chapters.reduce(
    (sum, ch) => sum + ch.steps.length,
    0
  );
  const totalQuestions = bundle.assessments.reduce(
    (sum, a) => sum + a.questions.length,
    0
  );

  const completenessChecks: Array<{
    readonly label: string;
    readonly passed: boolean;
    readonly blockingIfMissing?: {
      readonly artifactType: ArtifactType;
      readonly path: string;
      readonly suggestion: string;
    };
  }> = [
    {
      label: "HLD primitives >= 3 & connections >= 2",
      passed:
        bundle.hldTopology.primitives.length >= 3 &&
        bundle.hldTopology.connections.length >= 2,
    },
    {
      label: "Lesson chapters >= 2 & steps >= 3",
      passed: bundle.lessonDefinition.chapters.length >= 2 && totalSteps >= 3,
    },
    {
      label: "Simulation scenarios >= 2",
      passed: bundle.simulationScenarios.length >= 2,
    },
    {
      label: "Synthesis takeaways & glossary >= 2",
      passed:
        bundle.keyConcepts.length >= 2 &&
        bundle.architectureTradeoffs.length >= 1 &&
        bundle.failureModes.length >= 1 &&
        bundle.bestPractices.length >= 1 &&
        bundle.glossary.length >= 2,
    },
  ];

  if (bundle.brief.scope.includeLld) {
    completenessChecks.push({
      label: "LLD blueprints >= 1",
      passed: bundle.lldBlueprints.length >= 1,
      blockingIfMissing: {
        artifactType: "lld-blueprint",
        path: "lldBlueprints",
        suggestion:
          "Generate at least one LLDBlueprint when brief.scope.includeLld is true.",
      },
    });
  }
  if (bundle.brief.scope.includeExperiments) {
    completenessChecks.push({
      label: "Experiments >= 1",
      passed: bundle.experiments.length >= 1,
      blockingIfMissing: {
        artifactType: "experiments-pack",
        path: "experiments",
        suggestion:
          "Generate at least one experiment when brief.scope.includeExperiments is true.",
      },
    });
  }
  if (bundle.brief.scope.includeAssessments) {
    completenessChecks.push({
      label: "Assessments >= 1 with >= 2 questions",
      passed: bundle.assessments.length >= 1 && totalQuestions >= 2,
      ...(bundle.assessments.length === 0
        ? {
            blockingIfMissing: {
              artifactType: "assessment-pack" as const,
              path: "assessments",
              suggestion:
                "Generate at least one assessment when brief.scope.includeAssessments is true.",
            },
          }
        : {}),
    });
  }

  for (const check of completenessChecks) {
    if (!check.passed && check.blockingIfMissing) {
      findings.add(
        "high",
        "quality",
        check.blockingIfMissing.artifactType,
        check.blockingIfMissing.path,
        `Required scope artifact missing: ${check.label}.`,
        check.blockingIfMissing.suggestion
      );
    }
  }

  const passedCompleteness = completenessChecks.filter((c) => c.passed).length;
  const completenessPct = Math.round(
    (passedCompleteness / completenessChecks.length) * 100
  );

  // 3. Terminology Consistency
  const fullCorpus = [
    chapterCorpus,
    bundle.hldTopology.title,
    bundle.hldTopology.description,
    ...bundle.hldTopology.primitives.map(
      (p) => `${p.displayName} ${p.responsibility}`
    ),
    ...bundle.lldBlueprints.map(
      (b) =>
        `${b.title} ${b.description} ${b.internalComponents.map((c) => c.name).join(" ")}`
    ),
  ]
    .join(" ")
    .toLowerCase();

  const validCompIds = new Set<string>([
    ...bundle.hldTopology.primitives.map((p) => p.id),
    ...bundle.hldTopology.primitives.map((p) => p.simulationNodeId),
    ...bundle.simulationConfig.nodes.map((n) => n.id),
  ]);

  let termChecks = 0;
  let termConsistent = 0;

  for (const concept of [
    ...bundle.brief.desiredConcepts,
    ...bundle.keyConcepts,
  ]) {
    termChecks += 1;
    const terms = extractKeyTerms(concept);
    if (terms.length === 0 || terms.some((t) => fullCorpus.includes(t))) {
      termConsistent += 1;
    }
  }

  bundle.glossary.forEach((entry, index) => {
    termChecks += 1;
    const terms = extractKeyTerms(entry.term);
    const termPresent =
      terms.length === 0 || terms.some((t) => fullCorpus.includes(t));
    const unknownComps = entry.relatedComponentIds.filter(
      (id) => !validCompIds.has(id)
    );

    if (unknownComps.length > 0) {
      findings.add(
        "medium",
        "quality",
        "glossary-pack",
        `glossary[${index}].relatedComponentIds`,
        `Glossary term "${entry.term}" references unknown component id(s): ${unknownComps.join(", ")}.`,
        "Only link glossary entries to valid primitive or simulation node IDs."
      );
    } else if (termPresent) {
      termConsistent += 1;
    }
  });

  const terminologyPct =
    termChecks > 0 ? Math.round((termConsistent / termChecks) * 100) : 100;

  // 4. Assessment Alignment
  const lessonConceptCorpus = [
    bundle.lessonDefinition.title,
    bundle.lessonDefinition.description,
    ...bundle.lessonDefinition.learningObjectives,
    chapterCorpus,
    ...bundle.keyConcepts,
    ...bundle.failureModes,
    ...bundle.architectureTradeoffs,
  ]
    .join(" ")
    .toLowerCase();

  let totalQuizChecks = 0;
  let passedQuizChecks = 0;

  if (!bundle.brief.scope.includeAssessments && bundle.assessments.length === 0) {
    totalQuizChecks = 1;
    passedQuizChecks = 1;
  } else {
    bundle.assessments.forEach((assessment, aIdx) => {
      assessment.questions.forEach((q, qIdx) => {
        totalQuizChecks += 1;
        let ok = true;

        if (q.explanation.trim().length < 25) {
          ok = false;
          findings.add(
            "medium",
            "quality",
            "assessment-pack",
            `assessments[${aIdx}].questions[${qIdx}].explanation`,
            `Question "${q.id}" explanation is too short (${q.explanation.trim().length} chars < 25).`,
            "Provide a clear, diagnostic >=25-character explanation for learners."
          );
        }

        const normalizedLabels = q.options.map((opt) =>
          opt.label.trim().toLowerCase()
        );
        if (new Set(normalizedLabels).size !== normalizedLabels.length) {
          ok = false;
          findings.add(
            "high",
            "quality",
            "assessment-pack",
            `assessments[${aIdx}].questions[${qIdx}].options`,
            `Question "${q.id}" contains duplicate option labels.`,
            "Ensure every answer choice has a distinct, unambiguous label."
          );
        }

        const promptTerms = extractKeyTerms(q.prompt);
        const aligned =
          promptTerms.length === 0 ||
          promptTerms.some((t) => lessonConceptCorpus.includes(t));
        if (!aligned) {
          ok = false;
          findings.add(
            "medium",
            "quality",
            "assessment-pack",
            `assessments[${aIdx}].questions[${qIdx}].prompt`,
            `Question "${q.id}" does not appear aligned with lesson terminology.`,
            "Ground assessment prompts in the concepts and components taught in the lesson."
          );
        }

        if (ok) {
          passedQuizChecks += 1;
        }
      });
    });

    bundle.lessonDefinition.chapters.forEach((chapter, cIdx) => {
      if (!chapter.knowledgeCheck) {
        return;
      }
      totalQuizChecks += 1;
      const kc = chapter.knowledgeCheck;
      let ok = true;
      if (kc.explanation.trim().length < 25) {
        ok = false;
        findings.add(
          "medium",
          "quality",
          "lesson-definition",
          `lessonDefinition.chapters[${cIdx}].knowledgeCheck.explanation`,
          `Chapter "${chapter.id}" knowledgeCheck explanation is shorter than 25 characters.`,
          "Expand the chapter knowledgeCheck explanation to at least 25 characters."
        );
      }
      const promptTerms = extractKeyTerms(kc.question);
      const aligned =
        promptTerms.length === 0 ||
        promptTerms.some((t) => lessonConceptCorpus.includes(t));
      if (!aligned) {
        ok = false;
      }
      if (ok) {
        passedQuizChecks += 1;
      }
    });
  }

  const assessmentAlignmentPct =
    totalQuizChecks > 0
      ? Math.round((passedQuizChecks / totalQuizChecks) * 100)
      : 0;

  // 5. Explanation Clarity
  const narrativeFields: Array<{
    readonly artifactType: ArtifactType;
    readonly path: string;
    readonly text: string;
    readonly checkDuplicateSummary?: boolean;
  }> = [];

  bundle.lessonDefinition.chapters.forEach((ch, cIdx) => {
    narrativeFields.push({
      artifactType: "lesson-definition",
      path: `lessonDefinition.chapters[${cIdx}].summary`,
      text: ch.summary,
      checkDuplicateSummary: true,
    });
    ch.steps.forEach((st, sIdx) => {
      narrativeFields.push({
        artifactType: "lesson-definition",
        path: `lessonDefinition.chapters[${cIdx}].steps[${sIdx}].summary`,
        text: st.summary,
        checkDuplicateSummary: true,
      });
      narrativeFields.push({
        artifactType: "lesson-definition",
        path: `lessonDefinition.chapters[${cIdx}].steps[${sIdx}].deepDive`,
        text: st.deepDive,
      });
    });
  });

  bundle.glossary.forEach((g, gIdx) => {
    narrativeFields.push({
      artifactType: "glossary-pack",
      path: `glossary[${gIdx}].definition`,
      text: g.definition,
    });
  });

  bundle.assessments.forEach((a, aIdx) => {
    a.questions.forEach((q, qIdx) => {
      narrativeFields.push({
        artifactType: "assessment-pack",
        path: `assessments[${aIdx}].questions[${qIdx}].explanation`,
        text: q.explanation,
      });
    });
  });

  const seenSummaries = new Map<string, string>();
  let duplicateCount = 0;
  let fillerCount = 0;
  let shortTextCount = 0;

  for (const field of narrativeFields) {
    const trimmed = field.text.trim();
    const normalized = trimmed.toLowerCase().replace(/\s+/g, " ");

    if (FILLER_TEXT_REGEX.test(trimmed)) {
      fillerCount += 1;
      findings.add(
        "high",
        "quality",
        field.artifactType,
        field.path,
        `Placeholder or filler phrase detected in "${field.path}".`,
        "Replace placeholder text with accurate architectural explanation."
      );
    }

    if (trimmed.length < 25) {
      shortTextCount += 1;
      findings.add(
        "medium",
        "quality",
        field.artifactType,
        field.path,
        `Explanation at "${field.path}" is shorter than 25 characters (${trimmed.length} chars).`,
        "Write a clear, substantive architectural explanation (>= 25 characters)."
      );
    }

    if (field.checkDuplicateSummary && normalized.length > 0) {
      const firstPath = seenSummaries.get(normalized);
      if (firstPath) {
        duplicateCount += 1;
        findings.add(
          "medium",
          "quality",
          field.artifactType,
          field.path,
          `Duplicate summary text at "${field.path}" (matches "${firstPath}").`,
          "Author distinct summaries tailored to each chapter and step."
        );
      } else {
        seenSummaries.set(normalized, field.path);
      }
    }
  }

  const clarityPct = Math.max(
    0,
    100 - duplicateCount * 15 - fillerCount * 30 - shortTextCount * 10
  );

  return [
    {
      dimension: "objective-coverage",
      label: "Objective Coverage",
      scorePct: objectiveCoveragePct,
      rationale: `${coveredObjectives}/${allObjectives.length} learning objectives have matching concepts across lesson chapters and key takeaways.`,
    },
    {
      dimension: "artifact-completeness",
      label: "Artifact Completeness",
      scorePct: completenessPct,
      rationale: `${passedCompleteness}/${completenessChecks.length} artifact completeness checks satisfied for requested brief scope.`,
    },
    {
      dimension: "terminology-consistency",
      label: "Terminology Consistency",
      scorePct: terminologyPct,
      rationale: `${termConsistent}/${termChecks} desired concepts and glossary entries align cleanly with topology components and prose.`,
    },
    {
      dimension: "assessment-alignment",
      label: "Assessment Alignment",
      scorePct: assessmentAlignmentPct,
      rationale:
        !bundle.brief.scope.includeAssessments &&
        bundle.assessments.length === 0
          ? "Assessments were excluded by brief scope."
          : `${passedQuizChecks}/${totalQuizChecks} quiz/assessment items are aligned with lesson terminology, distinct in options, and have >=25 char explanations.`,
    },
    {
      dimension: "explanation-clarity",
      label: "Explanation Clarity",
      scorePct: clarityPct,
      rationale: `Reviewed ${narrativeFields.length} narrative fields: ${duplicateCount} duplicate summary(s), ${fillerCount} filler phrase(s), ${shortTextCount} short (<25 char) explanation(s).`,
    },
  ];
}

function buildSkippedDimensions(): readonly QualityDimensionScore[] {
  const skippedNote =
    "Quality review skipped because structural schema parsing failed.";
  return [
    {
      dimension: "objective-coverage",
      label: "Objective Coverage",
      scorePct: 0,
      rationale: skippedNote,
    },
    {
      dimension: "artifact-completeness",
      label: "Artifact Completeness",
      scorePct: 0,
      rationale: skippedNote,
    },
    {
      dimension: "terminology-consistency",
      label: "Terminology Consistency",
      scorePct: 0,
      rationale: skippedNote,
    },
    {
      dimension: "assessment-alignment",
      label: "Assessment Alignment",
      scorePct: 0,
      rationale: skippedNote,
    },
    {
      dimension: "explanation-clarity",
      label: "Explanation Clarity",
      scorePct: 0,
      rationale: skippedNote,
    },
  ];
}

/**
 * Runs the 4-gate ArchVerse validation and explainable quality review pipeline
 * on a generated content bundle:
 * 1. Structural schema & unsafe markup/URI detection
 * 2. Domain invariants (HLD ports & XZ clearance, Simulation, Phase 5 Lesson, Phase 6 LLD hierarchy, Phase 7 Assessments & Curriculum)
 * 3. Cross-artifact ID and timeline consistency
 * 4. Headless SimulationEngine verification + 5 explainable quality dimensions
 */
export function validateGeneratedBundle(
  input: unknown,
  options?: BundleValidationOptions
): ValidationReport {
  const validatedAtIso = options?.validatedAtIso ?? new Date().toISOString();
  const findings = createFindingCollector();

  // Gate 1: Structural
  const unsafePaths = findUnsafeStringsInPayload(input);
  for (const unsafePath of unsafePaths) {
    findings.add(
      "critical",
      "structural",
      "bundle",
      unsafePath,
      `Unsafe HTML, inline event handler, script tag, or disallowed URI scheme detected at "${unsafePath}".`,
      "Sanitize all text fields to plain prose without HTML tags, inline handlers, or script/data URIs."
    );
  }

  const parsedResult = GeneratedContentBundleSchema.safeParse(input);
  if (!parsedResult.success) {
    for (const issue of parsedResult.error.issues) {
      findings.add(
        "critical",
        "structural",
        mapRootKeyToArtifactType(issue.path[0]),
        issue.path.length > 0 ? issue.path.join(".") : "bundle",
        issue.message,
        "Repair structural schema violation so the bundle conforms to GeneratedContentBundleSchema."
      );
    }

    const blockingReasons = [
      ...new Set(
        findings.list
          .filter((f) => f.severity === "critical" || f.severity === "high")
          .map((f) => f.message)
      ),
    ];

    const emptySimulationSummary: SimulationVerificationSummary = {
      verified: false,
      scenariosTested: [] as readonly ScenarioPresetId[],
      deterministicReplayVerified: false,
      maxQueueDepthObserved: 0,
      sampleLatencyMsByScenario: {},
      notes: [
        "Simulation verification skipped because structural validation failed.",
      ],
    };

    return ValidationReportSchema.parse({
      schemaVersion: 1,
      validatedAtIso,
      structurallyValid: false,
      domainValid: false,
      crossArtifactConsistent: false,
      simulationVerified: false,
      qualityReviewed: false,
      publicationBlocked: true,
      blockingReasons:
        blockingReasons.length > 0
          ? blockingReasons
          : ["Structural validation failed."],
      overallQualityScorePct: 0,
      dimensions: buildSkippedDimensions(),
      simulationSummary: emptySimulationSummary,
      findings: findings.list,
    });
  }

  const bundle = parsedResult.data;
  const structurallyValid = unsafePaths.length === 0;

  // Gate 2: Domain
  runDomainGate(bundle, findings);

  // Gate 3: Cross-Artifact Consistency
  runCrossArtifactGate(bundle, findings);

  // Gate 4: Headless Simulation Verification & Explainable Quality Review
  const simVerification = verifyBundleSimulation(
    bundle.simulationConfig,
    bundle.simulationScenarios,
    bundle.experiments
  );
  findings.pushAll(simVerification.findings);

  const dimensions = evaluateQualityDimensions(bundle, findings);
  const overallQualityScorePct = Math.round(
    dimensions.reduce((sum, dim) => sum + dim.scorePct, 0) / dimensions.length
  );

  const hasBlockingSeverity = (gate?: ValidationGate): boolean =>
    findings.list.some(
      (f) =>
        (gate === undefined || f.gate === gate) &&
        (f.severity === "critical" || f.severity === "high")
    );

  const domainValid = !hasBlockingSeverity("domain");
  const crossArtifactConsistent = !hasBlockingSeverity("cross-artifact");
  const simulationVerified =
    simVerification.summary.verified && !hasBlockingSeverity("simulation");
  const qualityReviewed = true;

  const publicationBlocked =
    !structurallyValid ||
    !domainValid ||
    !crossArtifactConsistent ||
    !simulationVerified ||
    hasBlockingSeverity();

  const blockingReasons = [
    ...new Set(
      findings.list
        .filter((f) => f.severity === "critical" || f.severity === "high")
        .map((f) => f.message)
    ),
  ];

  if (publicationBlocked && blockingReasons.length === 0) {
    blockingReasons.push(
      "Bundle failed one or more required publication validation gates."
    );
  }

  return ValidationReportSchema.parse({
    schemaVersion: 1,
    validatedAtIso,
    structurallyValid,
    domainValid,
    crossArtifactConsistent,
    simulationVerified,
    qualityReviewed,
    publicationBlocked,
    blockingReasons,
    overallQualityScorePct,
    dimensions,
    simulationSummary: simVerification.summary,
    findings: findings.list,
  });
}
