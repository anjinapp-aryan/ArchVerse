import type { IResourceManager } from "@/engine/core/engineTypes";
import { CACHE_MESSAGING_STORAGE_SPECS } from "./catalog/cacheMessagingStoragePrimitives";
import { ENTRY_PRIMITIVE_SPECS } from "./catalog/entryPrimitives";
import { TRAFFIC_AND_COMPUTE_SPECS } from "./catalog/trafficAndComputePrimitives";
import type { PrimitiveAssetCache } from "./geometryFactory";
import {
  type BuildPrimitiveOptions,
  type PrimitiveBuildSpec,
  buildPrimitiveInstance,
} from "./primitiveBuilder";
import { validatePrimitiveConfig } from "./primitiveSchema";
import type {
  PrimitiveConfig,
  PrimitiveDefinition,
  PrimitiveInstance,
  PrimitiveType,
} from "./primitiveTypes";

const ALL_SPECS: readonly PrimitiveBuildSpec[] = [
  ...ENTRY_PRIMITIVE_SPECS,
  ...TRAFFIC_AND_COMPUTE_SPECS,
  ...CACHE_MESSAGING_STORAGE_SPECS,
];

function toPrimitiveDefinition(spec: PrimitiveBuildSpec): PrimitiveDefinition {
  return {
    type: spec.type,
    category: spec.category,
    defaultDisplayName: spec.defaultDisplayName,
    defaultDimensions: spec.defaultDimensions,
    defaultMaterial: spec.defaultMaterial,
    defaultMetadata: spec.defaultMetadata,
    hasInternalAssembly: spec.hasInternalAssembly,
    xrayConfig: spec.xrayConfig,
  };
}

function buildSpecMap(): Record<PrimitiveType, PrimitiveBuildSpec> {
  const entries = ALL_SPECS.map((spec) => [spec.type, spec] as const);
  return Object.fromEntries(entries) as Record<
    PrimitiveType,
    PrimitiveBuildSpec
  >;
}

function buildDefinitionMap(): Record<PrimitiveType, PrimitiveDefinition> {
  const entries = ALL_SPECS.map(
    (spec) => [spec.type, toPrimitiveDefinition(spec)] as const
  );
  return Object.fromEntries(entries) as Record<
    PrimitiveType,
    PrimitiveDefinition
  >;
}

const SPEC_MAP: Readonly<Record<PrimitiveType, PrimitiveBuildSpec>> =
  buildSpecMap();

export const PRIMITIVE_DEFINITIONS: Readonly<
  Record<PrimitiveType, PrimitiveDefinition>
> = buildDefinitionMap();

const DEFINITION_LIST: readonly PrimitiveDefinition[] = ALL_SPECS.map(
  toPrimitiveDefinition
);

export function listPrimitiveDefinitions(): readonly PrimitiveDefinition[] {
  return DEFINITION_LIST;
}

export function getPrimitiveDefinition(type: PrimitiveType): PrimitiveDefinition {
  const definition = PRIMITIVE_DEFINITIONS[type];
  if (!definition) {
    throw new Error(`Unknown primitive type "${String(type)}"`);
  }
  return definition;
}

export function getPrimitiveBuildSpec(type: PrimitiveType): PrimitiveBuildSpec {
  const spec = SPEC_MAP[type];
  if (!spec) {
    throw new Error(`Unknown primitive type "${String(type)}"`);
  }
  return spec;
}

/**
 * Validates `configInput` with `validatePrimitiveConfig`, looks up its canonical
 * `PrimitiveBuildSpec`, and builds a grounded, resource-tracked `PrimitiveInstance`.
 */
export function createPrimitive(
  configInput: PrimitiveConfig,
  assets: PrimitiveAssetCache,
  resources: IResourceManager,
  options?: BuildPrimitiveOptions
): PrimitiveInstance {
  const config = validatePrimitiveConfig(configInput);
  const spec = getPrimitiveBuildSpec(config.type);
  return buildPrimitiveInstance(spec, config, assets, resources, options);
}
