import { z } from "zod";
import { SimulationEventTypeSchema } from "@/engine/lessons/lessonSchema";
import {
  ConnectionRoutingStyleSchema,
  PortDirectionSchema,
  PortTypeSchema,
  PrimitiveTypeSchema,
} from "@/engine/primitives/primitiveSchema";
import type {
  PortDirection,
  PortType,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import {
  MAX_LLD_HIERARCHY_DEPTH,
  type LLDBlueprint,
  type LLDComponentDefinition,
  type LLDComponentDimensions,
  type LLDComponentRole,
  type LLDConceptClassification,
  type LLDConnectionDefinition,
  type LLDConnectionKind,
  type LLDDependency,
  type LLDEventToStageRule,
  type LLDInterfaceDefinition,
  type LLDKnowledgeCheck,
  type LLDKnowledgeCheckOption,
  type LLDNavigationCameraVantage,
  type LLDNavigationEntry,
  type LLDNavigationSelectedTarget,
  type LLDPortDefinition,
  type LLDProcessingStage,
  type LLDSimulationMapping,
  type LLDStageKind,
  type LLDTierLabel,
  type LLDVisualLayout,
} from "./lldTypes";

/** Plinth pad margin added to component width and depth in Phase 4 builders. */
export const LLD_FOOTPRINT_PAD = 0.24;

/** Minimum XZ clearance required between adjacent component plinth footprints. */
export const LLD_FOOTPRINT_MIN_CLEARANCE = 0.2;

const DEFAULT_COMPONENT_FOOTPRINTS: Readonly<
  Record<PrimitiveType, { readonly width: number; readonly depth: number }>
> = {
  ClientCluster: { width: 2.2, depth: 1.8 },
  DNSResolver: { width: 1.7, depth: 1.7 },
  CDNEdge: { width: 1.9, depth: 1.9 },
  APIGateway: { width: 2.1, depth: 1.7 },
  LoadBalancer: { width: 2.2, depth: 1.8 },
  ServiceDiscovery: { width: 1.75, depth: 1.75 },
  ServiceNode: { width: 2.1, depth: 1.9 },
  WorkerPool: { width: 2.4, depth: 1.9 },
  CacheNode: { width: 1.75, depth: 1.75 },
  CacheCluster: { width: 2.5, depth: 1.9 },
  MessageBroker: { width: 2.4, depth: 1.9 },
  QueueNode: { width: 2.3, depth: 1.6 },
  DatabaseNode: { width: 2.1, depth: 1.9 },
  ShardRing: { width: 2.4, depth: 2.4 },
  ReplicaSet: { width: 2.5, depth: 2.0 },
};

const PORT_COMPATIBILITY_MATRIX: Readonly<
  Record<PortType, readonly PortType[]>
> = {
  http: ["http", "network", "generic"],
  network: ["network", "http", "generic"],
  database: ["database", "replication", "generic"],
  messaging: ["messaging", "generic"],
  cache: ["cache", "database", "generic"],
  replication: ["replication", "database", "generic"],
  generic: [
    "http",
    "network",
    "database",
    "messaging",
    "cache",
    "replication",
    "generic",
  ],
};

const LLD_COMPONENT_ROLES: readonly [LLDComponentRole, ...LLDComponentRole[]] =
  [
    "listener",
    "parser",
    "filter",
    "limiter",
    "router",
    "strategy",
    "resilience",
    "pool",
    "client",
    "handler",
    "registry",
    "validator",
    "service",
    "domain",
    "repository",
    "adapter",
    "publisher",
    "cache",
    "policy",
    "log",
    "consumer",
    "queue",
    "planner",
    "optimizer",
    "engine",
    "wal",
    "replication",
    "scheduler",
    "worker",
  ];

const LLD_CONNECTION_KINDS: readonly [
  LLDConnectionKind,
  ...LLDConnectionKind[],
] = [
  "data-flow",
  "control-flow",
  "event-flow",
  "dependency",
  "return-flow",
  "failure-flow",
];

const LLD_CONCEPT_CLASSIFICATIONS: readonly [
  LLDConceptClassification,
  ...LLDConceptClassification[],
] = ["general-concept", "configurable-capability", "tech-specific-example"];

const LLD_STAGE_KINDS: readonly [LLDStageKind, ...LLDStageKind[]] = [
  "mandatory",
  "optional-configurable",
  "branch-hit",
  "branch-miss",
  "async-background",
  "failure-path",
];

const Vec3TupleSchema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);

export const LLDComponentRoleSchema = z.enum(LLD_COMPONENT_ROLES);
export const LLDConnectionKindSchema = z.enum(LLD_CONNECTION_KINDS);
export const LLDConceptClassificationSchema = z.enum(
  LLD_CONCEPT_CLASSIFICATIONS
);
export const LLDStageKindSchema = z.enum(LLD_STAGE_KINDS);

export const LLDPortDefinitionSchema: z.ZodType<LLDPortDefinition> = z.object({
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  portType: PortTypeSchema,
  direction: PortDirectionSchema,
  capacity: z.number().int().positive().optional(),
  compatibleWith: z.array(PortTypeSchema).optional(),
  interfaceName: z.string().min(1).optional(),
});

export const LLDInterfaceDefinitionSchema: z.ZodType<LLDInterfaceDefinition> =
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: z.enum(["inbound", "outbound", "internal-spi"]),
    methods: z.array(z.string().min(1)).min(1),
    contractSummary: z.string().min(1),
  });

export const LLDComponentDimensionsSchema: z.ZodType<LLDComponentDimensions> =
  z.object({
    width: z.number().finite().positive(),
    height: z.number().finite().positive(),
    depth: z.number().finite().positive(),
  });

export const LLDComponentDefinitionSchema: z.ZodType<LLDComponentDefinition> =
  z
    .object({
      id: z.string().min(1),
      name: z.string().min(1),
      shortLabel: z.string().min(1).optional(),
      role: LLDComponentRoleSchema,
      classification: LLDConceptClassificationSchema,
      visualPrimitiveType: PrimitiveTypeSchema,
      optional: z.boolean().optional(),
      configuredNote: z.string().min(1).optional(),
      responsibility: z.string().min(1),
      whyItExists: z.string().min(1),
      inputs: z.array(z.string().min(1)),
      outputs: z.array(z.string().min(1)),
      dependencies: z.array(z.string().min(1)),
      processingBehavior: z.string().min(1),
      failureConditions: z.array(z.string().min(1)),
      relatedConcepts: z.array(z.string().min(1)),
      ports: z.array(LLDPortDefinitionSchema),
      position: Vec3TupleSchema,
      dimensions: LLDComponentDimensionsSchema.optional(),
      childBlueprintId: z.string().min(1).optional(),
      subComponents: z.array(z.string().min(1)).optional(),
      stageIds: z.array(z.string().min(1)),
      hasInternalAssembly: z.boolean().optional(),
    })
    .superRefine((component, ctx) => {
      addDuplicateIdIssues(
        component.ports,
        (port) => port.id,
        `port on component "${component.id}"`,
        ["ports"],
        ctx
      );
    });

export const LLDConnectionDefinitionSchema: z.ZodType<LLDConnectionDefinition> =
  z
    .object({
      id: z.string().min(1),
      sourceComponentId: z.string().min(1),
      sourcePortId: z.string().min(1),
      targetComponentId: z.string().min(1),
      targetPortId: z.string().min(1),
      kind: LLDConnectionKindSchema,
      direction: z.enum(["unidirectional", "bidirectional"]),
      routingStyle: ConnectionRoutingStyleSchema,
      waypoints: z.array(Vec3TupleSchema).optional(),
      label: z.string().min(1),
      semantics: z.string().min(1),
      optional: z.boolean().optional(),
    })
    .refine(
      (conn) =>
        !(
          conn.sourceComponentId === conn.targetComponentId &&
          conn.sourcePortId === conn.targetPortId
        ),
      {
        message: "Connection cannot link a component port to itself",
        path: ["targetPortId"],
      }
    );

export const LLDProcessingStageSchema: z.ZodType<LLDProcessingStage> = z
  .object({
    id: z.string().min(1),
    order: z.number().int().positive(),
    name: z.string().min(1),
    stageKind: LLDStageKindSchema,
    componentIds: z.array(z.string().min(1)),
    connectionIds: z.array(z.string().min(1)),
    description: z.string().min(1),
    simulationEventTypes: z.array(SimulationEventTypeSchema),
    activeFractionRange: z.tuple([
      z.number().finite().min(0).max(1),
      z.number().finite().min(0).max(1),
    ]),
  })
  .refine(
    (stage) => stage.activeFractionRange[0] < stage.activeFractionRange[1],
    {
      message:
        "Processing stage activeFractionRange start must be strictly less than end",
      path: ["activeFractionRange"],
    }
  );

export const LLDDependencySchema: z.ZodType<LLDDependency> = z
  .object({
    id: z.string().min(1),
    fromComponentId: z.string().min(1),
    toComponentId: z.string().min(1),
    kind: z.enum(["runtime", "config", "data", "interface"]),
    description: z.string().min(1),
  })
  .refine((dep) => dep.fromComponentId !== dep.toComponentId, {
    message: "Dependency cannot target the same component as its source",
    path: ["toComponentId"],
  });

export const LLDEventToStageRuleSchema: z.ZodType<LLDEventToStageRule> =
  z.object({
    eventType: SimulationEventTypeSchema,
    stageId: z.string().min(1),
    note: z.string().min(1),
  });

export const LLDSimulationMappingSchema: z.ZodType<LLDSimulationMapping> =
  z.object({
    hldNodeIds: z.array(z.string().min(1)),
    supportedScenarios: z.array(z.string().min(1)),
    metricsSourceNote: z.string().min(1),
    eventToStageRules: z.array(LLDEventToStageRuleSchema),
  });

export const LLDKnowledgeCheckOptionSchema: z.ZodType<LLDKnowledgeCheckOption> =
  z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    feedback: z.string().min(1),
  });

export const LLDKnowledgeCheckSchema: z.ZodType<LLDKnowledgeCheck> = z
  .object({
    id: z.string().min(1),
    question: z.string().min(1),
    options: z.array(LLDKnowledgeCheckOptionSchema).min(2),
    correctOptionId: z.string().min(1),
    explanation: z.string().min(1),
  })
  .superRefine((quiz, ctx) => {
    const optionIds = addDuplicateIdIssues(
      quiz.options,
      (opt) => opt.id,
      "knowledge check option",
      ["options"],
      ctx
    );

    if (!optionIds.has(quiz.correctOptionId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `correctOptionId "${quiz.correctOptionId}" not found in options`,
        path: ["correctOptionId"],
      });
    }
  });

export const LLDTierLabelSchema: z.ZodType<LLDTierLabel> = z.object({
  label: z.string().min(1),
  position: Vec3TupleSchema,
});

export const LLDVisualLayoutSchema: z.ZodType<LLDVisualLayout> = z.object({
  sheetSize: z.number().finite().positive(),
  tierLabels: z.array(LLDTierLabelSchema).optional(),
});

export const LLDNavigationCameraVantageSchema: z.ZodType<LLDNavigationCameraVantage> =
  z.object({
    position: Vec3TupleSchema,
    target: Vec3TupleSchema,
    fov: z.number().finite().positive().max(179).optional(),
  });

export const LLDNavigationSelectedTargetSchema: z.ZodType<LLDNavigationSelectedTarget> =
  z
    .union([
      z.object({
        kind: z.literal("primitive"),
        id: z.string().min(1),
        internalPartId: z.string().min(1).optional(),
      }),
      z.object({
        kind: z.literal("connection"),
        id: z.string().min(1),
      }),
    ])
    .nullable();

export const LLDNavigationEntrySchema: z.ZodType<LLDNavigationEntry> = z.object(
  {
    level: z.enum(["hld", "lld"]),
    sceneId: z.string().min(1).optional(),
    blueprintId: z.string().min(1).optional(),
    hldComponentId: z.string().min(1).optional(),
    title: z.string().min(1),
    parentTitle: z.string().min(1).optional(),
    cameraVantage: LLDNavigationCameraVantageSchema.optional(),
    selectedTarget: LLDNavigationSelectedTargetSchema.optional(),
    lessonTimeMs: z.number().finite().nonnegative().optional(),
  }
);

function addDuplicateIdIssues<T>(
  items: readonly T[],
  getId: (item: T) => string,
  entityLabel: string,
  pathPrefix: readonly (string | number)[],
  ctx: z.RefinementCtx
): Set<string> {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const id = getId(item);
    if (seen.has(id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate ${entityLabel} id "${id}"`,
        path: [...pathPrefix, index, "id"],
      });
    }
    seen.add(id);
  });
  return seen;
}

function isSourceDirection(direction: PortDirection): boolean {
  return direction === "output" || direction === "bidirectional";
}

function isTargetDirection(direction: PortDirection): boolean {
  return direction === "input" || direction === "bidirectional";
}

function hasSamePortTypeSet(
  a: readonly PortType[],
  b: readonly PortType[]
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const setB = new Set(b);
  for (const item of a) {
    if (!setB.has(item)) {
      return false;
    }
  }
  return true;
}

function getEffectiveCompatibleTypes(port: LLDPortDefinition): readonly PortType[] {
  if (port.compatibleWith && port.compatibleWith.length > 0) {
    return port.compatibleWith;
  }
  return PORT_COMPATIBILITY_MATRIX[port.portType];
}

function validateConnectionPortCompatibility(
  sourceComponentId: string,
  sourcePort: LLDPortDefinition,
  targetComponentId: string,
  targetPort: LLDPortDefinition
): string | null {
  if (sourceComponentId === targetComponentId && sourcePort.id === targetPort.id) {
    return `Self-port loop is not permitted on "${sourceComponentId}.${sourcePort.id}"`;
  }

  if (!isSourceDirection(sourcePort.direction)) {
    return `Source port "${sourceComponentId}.${sourcePort.id}" has direction "${sourcePort.direction}" and cannot emit outgoing connections`;
  }

  if (!isTargetDirection(targetPort.direction)) {
    return `Target port "${targetComponentId}.${targetPort.id}" has direction "${targetPort.direction}" and cannot receive incoming connections`;
  }

  const sourceAllowed = getEffectiveCompatibleTypes(sourcePort);
  if (!sourceAllowed.includes(targetPort.portType)) {
    return `Port type "${sourcePort.portType}" on "${sourceComponentId}.${sourcePort.id}" is incompatible with target port type "${targetPort.portType}" on "${targetComponentId}.${targetPort.id}"`;
  }

  if (
    targetPort.compatibleWith &&
    targetPort.compatibleWith.length > 0 &&
    !hasSamePortTypeSet(
      targetPort.compatibleWith,
      PORT_COMPATIBILITY_MATRIX[targetPort.portType]
    ) &&
    !targetPort.compatibleWith.includes(sourcePort.portType)
  ) {
    return `Target port "${targetComponentId}.${targetPort.id}" explicitly restricts compatible types to [${targetPort.compatibleWith.join(", ")}] and rejects "${sourcePort.portType}"`;
  }

  return null;
}

function resolveComponentFootprint(component: LLDComponentDefinition): {
  readonly width: number;
  readonly depth: number;
} {
  if (component.dimensions) {
    return {
      width: component.dimensions.width,
      depth: component.dimensions.depth,
    };
  }
  return DEFAULT_COMPONENT_FOOTPRINTS[component.visualPrimitiveType];
}

function validateSpatialFootprints(
  components: readonly LLDComponentDefinition[],
  ctx: z.RefinementCtx
): void {
  const footprints = components.map((component) => ({
    component,
    ...resolveComponentFootprint(component),
  }));

  for (let i = 0; i < footprints.length; i += 1) {
    const first = footprints[i];
    if (!first) {
      continue;
    }

    const halfWidthA = (first.width + LLD_FOOTPRINT_PAD) * 0.5;
    const halfDepthA = (first.depth + LLD_FOOTPRINT_PAD) * 0.5;

    for (let j = i + 1; j < footprints.length; j += 1) {
      const second = footprints[j];
      if (!second) {
        continue;
      }

      const halfWidthB = (second.width + LLD_FOOTPRINT_PAD) * 0.5;
      const halfDepthB = (second.depth + LLD_FOOTPRINT_PAD) * 0.5;

      const requiredDx =
        halfWidthA + halfWidthB + LLD_FOOTPRINT_MIN_CLEARANCE;
      const requiredDz =
        halfDepthA + halfDepthB + LLD_FOOTPRINT_MIN_CLEARANCE;

      const dx = Math.abs(
        first.component.position[0] - second.component.position[0]
      );
      const dz = Math.abs(
        first.component.position[2] - second.component.position[2]
      );

      if (dx < requiredDx - 1e-6 && dz < requiredDz - 1e-6) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Component "${second.component.id}" overlaps XZ footprint of "${first.component.id}" (dx=${dx.toFixed(2)} < ${requiredDx.toFixed(2)}, dz=${dz.toFixed(2)} < ${requiredDz.toFixed(2)})`,
          path: ["internalComponents", j, "position"],
        });
      }
    }
  }
}

export const LLDBlueprintSchema: z.ZodType<LLDBlueprint> = z
  .object({
    id: z.string().min(1),
    parentHldComponentIds: z.array(z.string().min(1)).min(1),
    parentComponentTypeHint: PrimitiveTypeSchema.optional(),
    hierarchyLevel: z.number().int().min(1).lt(MAX_LLD_HIERARCHY_DEPTH),
    title: z.string().min(1),
    subtitle: z.string().min(1),
    description: z.string().min(1),
    responsibility: z.string().min(1),
    conceptualDistinctionNote: z.string().min(1),
    learningObjectives: z.array(z.string().min(1)).min(1),
    visualLayout: LLDVisualLayoutSchema,
    internalComponents: z.array(LLDComponentDefinitionSchema).min(1),
    internalConnections: z.array(LLDConnectionDefinitionSchema),
    interfaces: z.array(LLDInterfaceDefinitionSchema),
    processingStages: z.array(LLDProcessingStageSchema),
    dependencies: z.array(LLDDependencySchema),
    simulationMapping: LLDSimulationMappingSchema,
    knowledgeChecks: z.array(LLDKnowledgeCheckSchema),
  })
  .superRefine((blueprint, ctx) => {
    const componentIds = addDuplicateIdIssues(
      blueprint.internalComponents,
      (comp) => comp.id,
      "component",
      ["internalComponents"],
      ctx
    );
    const connectionIds = addDuplicateIdIssues(
      blueprint.internalConnections,
      (conn) => conn.id,
      "connection",
      ["internalConnections"],
      ctx
    );
    const stageIds = addDuplicateIdIssues(
      blueprint.processingStages,
      (stage) => stage.id,
      "processing stage",
      ["processingStages"],
      ctx
    );
    addDuplicateIdIssues(
      blueprint.dependencies,
      (dep) => dep.id,
      "dependency",
      ["dependencies"],
      ctx
    );
    addDuplicateIdIssues(
      blueprint.interfaces,
      (iface) => iface.id,
      "interface",
      ["interfaces"],
      ctx
    );
    addDuplicateIdIssues(
      blueprint.knowledgeChecks,
      (quiz) => quiz.id,
      "knowledge check",
      ["knowledgeChecks"],
      ctx
    );

    const componentById = new Map<string, LLDComponentDefinition>();
    const portByComponentAndId = new Map<
      string,
      Map<string, LLDPortDefinition>
    >();

    blueprint.internalComponents.forEach((component, index) => {
      componentById.set(component.id, component);

      const portMap = new Map<string, LLDPortDefinition>();
      component.ports.forEach((port) => {
        portMap.set(port.id, port);
      });
      portByComponentAndId.set(component.id, portMap);

      if (component.childBlueprintId === blueprint.id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Component "${component.id}" childBlueprintId cannot self-reference blueprint "${blueprint.id}"`,
          path: ["internalComponents", index, "childBlueprintId"],
        });
      }

      component.stageIds.forEach((stageId, sIdx) => {
        if (!stageIds.has(stageId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Component "${component.id}" references unknown stageId "${stageId}"`,
            path: ["internalComponents", index, "stageIds", sIdx],
          });
        }
      });
    });

    validateSpatialFootprints(blueprint.internalComponents, ctx);

    blueprint.internalConnections.forEach((conn, index) => {
      const sourceComp = componentById.get(conn.sourceComponentId);
      const targetComp = componentById.get(conn.targetComponentId);

      if (!sourceComp) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Connection "${conn.id}" references unknown sourceComponentId "${conn.sourceComponentId}"`,
          path: ["internalConnections", index, "sourceComponentId"],
        });
      }
      if (!targetComp) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Connection "${conn.id}" references unknown targetComponentId "${conn.targetComponentId}"`,
          path: ["internalConnections", index, "targetComponentId"],
        });
      }

      const sourcePort = portByComponentAndId
        .get(conn.sourceComponentId)
        ?.get(conn.sourcePortId);
      const targetPort = portByComponentAndId
        .get(conn.targetComponentId)
        ?.get(conn.targetPortId);

      if (sourceComp && !sourcePort) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Connection "${conn.id}" references unknown sourcePortId "${conn.sourcePortId}" on component "${conn.sourceComponentId}"`,
          path: ["internalConnections", index, "sourcePortId"],
        });
      }
      if (targetComp && !targetPort) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Connection "${conn.id}" references unknown targetPortId "${conn.targetPortId}" on component "${conn.targetComponentId}"`,
          path: ["internalConnections", index, "targetPortId"],
        });
      }

      if (sourceComp && targetComp && sourcePort && targetPort) {
        const incompatibility = validateConnectionPortCompatibility(
          sourceComp.id,
          sourcePort,
          targetComp.id,
          targetPort
        );
        if (incompatibility) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Connection "${conn.id}": ${incompatibility}`,
            path: ["internalConnections", index, "targetPortId"],
          });
        }
      }
    });

    blueprint.processingStages.forEach((stage, sIdx) => {
      stage.componentIds.forEach((compId, cIdx) => {
        if (!componentIds.has(compId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Processing stage "${stage.id}" references unknown componentId "${compId}"`,
            path: ["processingStages", sIdx, "componentIds", cIdx],
          });
        }
      });

      stage.connectionIds.forEach((connId, cIdx) => {
        if (!connectionIds.has(connId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Processing stage "${stage.id}" references unknown connectionId "${connId}"`,
            path: ["processingStages", sIdx, "connectionIds", cIdx],
          });
        }
      });
    });

    blueprint.dependencies.forEach((dep, dIdx) => {
      if (!componentIds.has(dep.fromComponentId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Dependency "${dep.id}" references unknown fromComponentId "${dep.fromComponentId}"`,
          path: ["dependencies", dIdx, "fromComponentId"],
        });
      }
      if (!componentIds.has(dep.toComponentId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Dependency "${dep.id}" references unknown toComponentId "${dep.toComponentId}"`,
          path: ["dependencies", dIdx, "toComponentId"],
        });
      }
    });

    blueprint.simulationMapping.eventToStageRules.forEach((rule, rIdx) => {
      if (!stageIds.has(rule.stageId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Simulation mapping rule for "${rule.eventType}" references unknown stageId "${rule.stageId}"`,
          path: ["simulationMapping", "eventToStageRules", rIdx, "stageId"],
        });
      }
    });
  });

/**
 * Parses and validates a single declarative `LLDBlueprint` against schema,
 * uniqueness, port compatibility, XZ footprint clearance, stage, dependency,
 * simulation mapping, and knowledge check invariants.
 */
export function validateLldBlueprint(input: unknown): LLDBlueprint {
  return LLDBlueprintSchema.parse(input);
}

/**
 * Validates cross-blueprint hierarchy integrity across a collection of LLD
 * blueprints: unique IDs, strict depth bounds (`1 <= hierarchyLevel < MAX_LLD_HIERARCHY_DEPTH`),
 * valid `childBlueprintId` targets, acyclic parent-child links, and strict
 * single-step depth progression (`child.hierarchyLevel === parent.hierarchyLevel + 1`).
 */
export function validateBlueprintHierarchy(
  blueprints: readonly LLDBlueprint[]
): readonly LLDBlueprint[] {
  const blueprintById = new Map<string, LLDBlueprint>();

  for (const bp of blueprints) {
    if (blueprintById.has(bp.id)) {
      throw new Error(`Duplicate LLD blueprint id "${bp.id}" in hierarchy`);
    }
    if (
      !Number.isInteger(bp.hierarchyLevel) ||
      bp.hierarchyLevel < 1 ||
      bp.hierarchyLevel >= MAX_LLD_HIERARCHY_DEPTH
    ) {
      throw new Error(
        `LLD blueprint "${bp.id}" has invalid hierarchyLevel ${bp.hierarchyLevel}; must be an integer with 1 <= hierarchyLevel < ${MAX_LLD_HIERARCHY_DEPTH}`
      );
    }
    blueprintById.set(bp.id, bp);
  }

  const adjacency = new Map<string, string[]>();
  for (const bp of blueprints) {
    const children: string[] = [];
    for (const comp of bp.internalComponents) {
      if (!comp.childBlueprintId) {
        continue;
      }
      if (comp.childBlueprintId === bp.id) {
        throw new Error(
          `Cycle detected in LLD blueprint hierarchy: "${bp.id}" component "${comp.id}" self-references "${bp.id}"`
        );
      }
      if (!blueprintById.has(comp.childBlueprintId)) {
        throw new Error(
          `LLD blueprint "${bp.id}" component "${comp.id}" references missing childBlueprintId "${comp.childBlueprintId}"`
        );
      }
      children.push(comp.childBlueprintId);
    }
    adjacency.set(bp.id, children);
  }

  const visitState = new Map<string, "visiting" | "visited">();
  const stack: string[] = [];

  const detectCycle = (id: string): void => {
    const state = visitState.get(id);
    if (state === "visited") {
      return;
    }
    if (state === "visiting") {
      const cycleStart = stack.indexOf(id);
      const cyclePath = [...stack.slice(cycleStart), id].join(" -> ");
      throw new Error(`Cycle detected in LLD blueprint hierarchy: ${cyclePath}`);
    }

    visitState.set(id, "visiting");
    stack.push(id);

    const children = adjacency.get(id) ?? [];
    for (const childId of children) {
      detectCycle(childId);
    }

    stack.pop();
    visitState.set(id, "visited");
  };

  for (const bp of blueprints) {
    detectCycle(bp.id);
  }

  for (const bp of blueprints) {
    for (const comp of bp.internalComponents) {
      if (!comp.childBlueprintId) {
        continue;
      }
      const child = blueprintById.get(comp.childBlueprintId);
      if (!child) {
        continue;
      }
      const expectedChildLevel = bp.hierarchyLevel + 1;
      if (expectedChildLevel >= MAX_LLD_HIERARCHY_DEPTH) {
        throw new Error(
          `LLD blueprint "${bp.id}" (level ${bp.hierarchyLevel}) cannot link component "${comp.id}" to childBlueprintId "${child.id}" because depth ${expectedChildLevel} reaches MAX_LLD_HIERARCHY_DEPTH (${MAX_LLD_HIERARCHY_DEPTH})`
        );
      }
      if (child.hierarchyLevel !== expectedChildLevel) {
        throw new Error(
          `LLD blueprint "${bp.id}" (level ${bp.hierarchyLevel}) component "${comp.id}" links to "${child.id}" at hierarchyLevel ${child.hierarchyLevel}, expected ${expectedChildLevel}`
        );
      }
    }
  }

  return blueprints;
}
