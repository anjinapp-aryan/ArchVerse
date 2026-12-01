import type {
  ConnectionRoutingStyle,
  PortDirection,
  PortType,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import type { SimulationEventType } from "@/engine/simulation/simulationTypes";

/**
 * Maximum architectural zoom hierarchy depth:
 * - Level 0: HLD system topology
 * - Level 1: LLD root blueprint for an HLD primitive
 * - Level 2: Nested sub-blueprint inside an LLD component
 * Blueprints are strictly capped at `hierarchyLevel < MAX_LLD_HIERARCHY_DEPTH`.
 */
export const MAX_LLD_HIERARCHY_DEPTH = 3 as const;

export type LLDComponentRole =
  | "listener"
  | "parser"
  | "filter"
  | "limiter"
  | "router"
  | "strategy"
  | "resilience"
  | "pool"
  | "client"
  | "handler"
  | "registry"
  | "validator"
  | "service"
  | "domain"
  | "repository"
  | "adapter"
  | "publisher"
  | "cache"
  | "policy"
  | "log"
  | "consumer"
  | "queue"
  | "planner"
  | "optimizer"
  | "engine"
  | "wal"
  | "replication"
  | "scheduler"
  | "worker";

export type LLDConnectionKind =
  | "data-flow"
  | "control-flow"
  | "event-flow"
  | "dependency"
  | "return-flow"
  | "failure-flow";

export type LLDConceptClassification =
  | "general-concept"
  | "configurable-capability"
  | "tech-specific-example";

export interface LLDPortDefinition {
  readonly id: string;
  readonly label?: string;
  readonly portType: PortType;
  readonly direction: PortDirection;
  readonly capacity?: number;
  readonly compatibleWith?: readonly PortType[];
  readonly interfaceName?: string;
}

export interface LLDInterfaceDefinition {
  readonly id: string;
  readonly name: string;
  readonly kind: "inbound" | "outbound" | "internal-spi";
  readonly methods: readonly string[];
  readonly contractSummary: string;
}

export interface LLDComponentDimensions {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export interface LLDComponentDefinition {
  readonly id: string;
  readonly name: string;
  readonly shortLabel?: string;
  readonly role: LLDComponentRole;
  readonly classification: LLDConceptClassification;
  readonly visualPrimitiveType: PrimitiveType;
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
  readonly ports: readonly LLDPortDefinition[];
  readonly position: readonly [number, number, number];
  readonly dimensions?: LLDComponentDimensions;
  readonly childBlueprintId?: string;
  readonly subComponents?: readonly string[];
  readonly stageIds: readonly string[];
  readonly hasInternalAssembly?: boolean;
}

export interface LLDConnectionDefinition {
  readonly id: string;
  readonly sourceComponentId: string;
  readonly sourcePortId: string;
  readonly targetComponentId: string;
  readonly targetPortId: string;
  readonly kind: LLDConnectionKind;
  readonly direction: "unidirectional" | "bidirectional";
  readonly routingStyle: ConnectionRoutingStyle;
  readonly waypoints?: readonly (readonly [number, number, number])[];
  readonly label: string;
  readonly semantics: string;
  readonly optional?: boolean;
}

export type LLDStageKind =
  | "mandatory"
  | "optional-configurable"
  | "branch-hit"
  | "branch-miss"
  | "async-background"
  | "failure-path";

export interface LLDProcessingStage {
  readonly id: string;
  readonly order: number;
  readonly name: string;
  readonly stageKind: LLDStageKind;
  readonly componentIds: readonly string[];
  readonly connectionIds: readonly string[];
  readonly description: string;
  readonly simulationEventTypes: readonly SimulationEventType[];
  readonly activeFractionRange: readonly [number, number];
}

export interface LLDDependency {
  readonly id: string;
  readonly fromComponentId: string;
  readonly toComponentId: string;
  readonly kind: "runtime" | "config" | "data" | "interface";
  readonly description: string;
}

export interface LLDEventToStageRule {
  readonly eventType: SimulationEventType;
  readonly stageId: string;
  readonly note: string;
}

export interface LLDSimulationMapping {
  readonly hldNodeIds: readonly string[];
  readonly supportedScenarios: readonly string[];
  readonly metricsSourceNote: string;
  readonly eventToStageRules: readonly LLDEventToStageRule[];
}

export interface LLDKnowledgeCheckOption {
  readonly id: string;
  readonly label: string;
  readonly feedback: string;
}

export interface LLDKnowledgeCheck {
  readonly id: string;
  readonly question: string;
  readonly options: readonly LLDKnowledgeCheckOption[];
  readonly correctOptionId: string;
  readonly explanation: string;
}

export interface LLDTierLabel {
  readonly label: string;
  readonly position: readonly [number, number, number];
}

export interface LLDVisualLayout {
  readonly sheetSize: number;
  readonly tierLabels?: readonly LLDTierLabel[];
}

export interface LLDBlueprint {
  readonly id: string;
  readonly parentHldComponentIds: readonly string[];
  readonly parentComponentTypeHint?: PrimitiveType;
  readonly hierarchyLevel: number;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly responsibility: string;
  readonly conceptualDistinctionNote: string;
  readonly learningObjectives: readonly string[];
  readonly visualLayout: LLDVisualLayout;
  readonly internalComponents: readonly LLDComponentDefinition[];
  readonly internalConnections: readonly LLDConnectionDefinition[];
  readonly interfaces: readonly LLDInterfaceDefinition[];
  readonly processingStages: readonly LLDProcessingStage[];
  readonly dependencies: readonly LLDDependency[];
  readonly simulationMapping: LLDSimulationMapping;
  readonly knowledgeChecks: readonly LLDKnowledgeCheck[];
}

export interface LLDNavigationCameraVantage {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov?: number;
}

export type LLDNavigationSelectedTarget =
  | {
      readonly kind: "primitive";
      readonly id: string;
      readonly internalPartId?: string;
    }
  | { readonly kind: "connection"; readonly id: string }
  | null;

export interface LLDNavigationEntry {
  readonly level: "hld" | "lld";
  readonly sceneId?: string;
  readonly blueprintId?: string;
  readonly hldComponentId?: string;
  readonly title: string;
  readonly parentTitle?: string;
  readonly cameraVantage?: LLDNavigationCameraVantage;
  readonly selectedTarget?: LLDNavigationSelectedTarget;
  readonly lessonTimeMs?: number;
}
