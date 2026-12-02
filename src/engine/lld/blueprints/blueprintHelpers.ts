import type {
  LLDComponentDefinition,
  LLDConceptClassification,
  LLDConnectionDefinition,
  LLDConnectionKind,
  LLDDependency,
  LLDKnowledgeCheck,
  LLDPortDefinition,
  LLDProcessingStage,
  LLDStageKind,
} from "../lldTypes";
import type { SimulationEventType } from "@/engine/simulation/simulationTypes";
import type {
  PortDirection,
  PortType,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import type { LLDComponentRole } from "../lldTypes";

/**
 * Canonical Phase 5 lesson scenario ids. Every blueprint projects stage
 * activations from these real simulation presets.
 */
export const LESSON_SCENARIOS: readonly string[] = [
  "nominal",
  "slow-database",
  "cache-failure",
  "traffic-spike",
  "node-crash",
];

export const METRICS_SOURCE_NOTE =
  "All numeric metrics are copied verbatim from the mapped Phase 5 HLD simulation node and its frame; internal stage activations are deterministic projections of real HLD simulation events, never fabricated per-component metrics.";

/** Standard three-port surface: inbound data, outbound data, bidirectional signal. */
export function standardPorts(): readonly LLDPortDefinition[] {
  return [
    {
      id: "in",
      label: "Inbound",
      portType: "generic",
      direction: "input",
    },
    {
      id: "out",
      label: "Outbound",
      portType: "generic",
      direction: "output",
    },
    {
      id: "sig",
      label: "Signal",
      portType: "generic",
      direction: "bidirectional",
    },
  ];
}

/** Optional explicit port factory for components that need a named surface. */
export function port(
  id: string,
  label: string,
  direction: PortDirection,
  portType: PortType = "generic"
): LLDPortDefinition {
  return { id, label, portType, direction };
}

export interface ComponentSeed {
  readonly id: string;
  readonly name: string;
  readonly shortLabel?: string;
  readonly role: LLDComponentRole;
  readonly classification?: LLDConceptClassification;
  readonly visualPrimitiveType?: PrimitiveType;
  readonly optional?: boolean;
  readonly configuredNote?: string;
  readonly responsibility: string;
  readonly whyItExists: string;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly dependencies: readonly string[];
  readonly processingBehavior: string;
  readonly failureConditions: readonly string[];
  readonly relatedConcepts: readonly string[];
  readonly ports?: readonly LLDPortDefinition[];
  readonly childBlueprintId?: string;
  readonly stageIds: readonly string[];
  readonly hasInternalAssembly?: boolean;
}

/** Deterministic non-overlapping XZ grid: 3.4 wide, 3.8 deep. */
export function gridPosition(
  index: number,
  columns = 4
): readonly [number, number, number] {
  const column = index % columns;
  const row = Math.floor(index / columns);
  const x = -((columns - 1) * 3.4) / 2 + column * 3.4;
  const z = -4 + row * 3.8;
  return [x, 0, z];
}

export function component(
  seed: ComponentSeed,
  index: number,
  columns = 4
): LLDComponentDefinition {
  return {
    id: seed.id,
    name: seed.name,
    shortLabel: seed.shortLabel,
    role: seed.role,
    classification: seed.classification ?? "general-concept",
    visualPrimitiveType: seed.visualPrimitiveType ?? "ServiceNode",
    optional: seed.optional,
    configuredNote: seed.configuredNote,
    responsibility: seed.responsibility,
    whyItExists: seed.whyItExists,
    inputs: seed.inputs,
    outputs: seed.outputs,
    dependencies: seed.dependencies,
    processingBehavior: seed.processingBehavior,
    failureConditions: seed.failureConditions,
    relatedConcepts: seed.relatedConcepts,
    ports: seed.ports ?? standardPorts(),
    position: gridPosition(index, columns),
    childBlueprintId: seed.childBlueprintId,
    stageIds: seed.stageIds,
    hasInternalAssembly: seed.hasInternalAssembly,
  };
}

export interface ConnectionOptions {
  readonly sourcePortId?: string;
  readonly targetPortId?: string;
  readonly direction?: "unidirectional" | "bidirectional";
  readonly routingStyle?: "straight" | "elbow" | "routed";
  readonly optional?: boolean;
}

export function connection(
  id: string,
  sourceComponentId: string,
  targetComponentId: string,
  kind: LLDConnectionKind,
  label: string,
  semantics: string,
  options: ConnectionOptions = {}
): LLDConnectionDefinition {
  return {
    id,
    sourceComponentId,
    sourcePortId: options.sourcePortId ?? "out",
    targetComponentId,
    targetPortId: options.targetPortId ?? "in",
    kind,
    direction: options.direction ?? "unidirectional",
    routingStyle: options.routingStyle ?? "routed",
    label,
    semantics,
    optional: options.optional,
  };
}

export function stage(
  id: string,
  order: number,
  name: string,
  stageKind: LLDStageKind,
  componentIds: readonly string[],
  connectionIds: readonly string[],
  description: string,
  simulationEventTypes: readonly SimulationEventType[],
  activeFractionRange: readonly [number, number]
): LLDProcessingStage {
  return {
    id,
    order,
    name,
    stageKind,
    componentIds,
    connectionIds,
    description,
    simulationEventTypes,
    activeFractionRange,
  };
}

export function dependency(
  id: string,
  fromComponentId: string,
  toComponentId: string,
  kind: LLDDependency["kind"],
  description: string
): LLDDependency {
  return { id, fromComponentId, toComponentId, kind, description };
}

export interface QuizSeed {
  readonly question: string;
  readonly correctLabel: string;
  readonly distractors: readonly [string, string];
  readonly feedbackCorrect: string;
  readonly feedbackWrong: string;
  readonly explanation: string;
}

/** Builds a three-option knowledge check with a stable option id scheme. */
export function quiz(id: string, seed: QuizSeed): LLDKnowledgeCheck {
  return {
    id,
    question: seed.question,
    options: [
      {
        id: `${id}-correct`,
        label: seed.correctLabel,
        feedback: seed.feedbackCorrect,
      },
      {
        id: `${id}-a`,
        label: seed.distractors[0],
        feedback: seed.feedbackWrong,
      },
      {
        id: `${id}-b`,
        label: seed.distractors[1],
        feedback: seed.feedbackWrong,
      },
    ],
    correctOptionId: `${id}-correct`,
    explanation: seed.explanation,
  };
}

export function tierLabel(
  label: string,
  position: readonly [number, number, number]
): { readonly label: string; readonly position: readonly [number, number, number] } {
  return { label, position };
}
