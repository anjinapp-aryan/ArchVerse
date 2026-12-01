import type * as THREE from "three";
import type { InkPaletteColor } from "@/engine/materials/inkMaterials";

/**
 * Canonical Phase 4 architectural primitive identifiers across all 6 system tiers.
 */
export type PrimitiveType =
  | "ClientCluster"
  | "DNSResolver"
  | "CDNEdge"
  | "APIGateway"
  | "LoadBalancer"
  | "ServiceDiscovery"
  | "ServiceNode"
  | "WorkerPool"
  | "CacheNode"
  | "CacheCluster"
  | "MessageBroker"
  | "QueueNode"
  | "DatabaseNode"
  | "ShardRing"
  | "ReplicaSet";

export type PrimitiveCategory =
  | "entry"
  | "traffic"
  | "compute"
  | "cache"
  | "messaging"
  | "storage";

export type PortType =
  | "http"
  | "network"
  | "database"
  | "messaging"
  | "cache"
  | "replication"
  | "generic";

export type PortDirection = "input" | "output" | "bidirectional";

export interface PortDefinition {
  readonly id: string;
  readonly label?: string;
  readonly portType: PortType;
  readonly direction: PortDirection;
  readonly localPosition: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly capacity: number;
  readonly compatibleWith?: readonly PortType[];
}

export interface PrimitivePort {
  readonly id: string;
  readonly parentPrimitiveId: string;
  readonly portType: PortType;
  readonly direction: PortDirection;
  readonly localPosition: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly capacity: number;
  readonly compatibleWith: readonly PortType[];
  readonly label?: string;
}

export interface PrimitiveDimensions {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export interface PrimitiveMaterialConfig {
  readonly primaryPalette: InkPaletteColor;
  readonly accentPalette?: InkPaletteColor;
  readonly shellOpacity?: number;
}

export interface PrimitiveMetadata {
  readonly architecturalPurpose: string;
  readonly domainTags: readonly string[];
  readonly scalingNotes?: string;
  readonly internalSummary?: string;
}

export interface ExplodablePartConfig {
  readonly partId: string;
  readonly label: string;
  readonly role: "casing" | "internal" | "core" | "connector";
  readonly offset: readonly [number, number, number];
  readonly stage: number;
}

export interface ExplodedLayout {
  readonly axis: "vertical" | "radial" | "layered";
  readonly maxOffset: number;
  readonly parts: readonly ExplodablePartConfig[];
}

export interface XRayConfiguration {
  readonly enabledByDefault?: boolean;
  readonly shellOpacity: number;
  readonly preserveOutlines: boolean;
}

export interface PrimitiveConfig {
  readonly id: string;
  readonly type: PrimitiveType;
  readonly displayName: string;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  readonly dimensions?: Partial<PrimitiveDimensions>;
  readonly materialConfig?: Partial<PrimitiveMaterialConfig>;
  readonly simulationNodeId?: string;
  readonly metadata?: Partial<PrimitiveMetadata>;
}

export interface PrimitiveDefinition {
  readonly type: PrimitiveType;
  readonly category: PrimitiveCategory;
  readonly defaultDisplayName: string;
  readonly defaultDimensions: PrimitiveDimensions;
  readonly defaultMaterial: PrimitiveMaterialConfig;
  readonly defaultMetadata: PrimitiveMetadata;
  readonly hasInternalAssembly: boolean;
  readonly xrayConfig: XRayConfiguration;
}

export type PrimitiveHealthState =
  | "healthy"
  | "degraded"
  | "offline"
  | "recovering";

export interface PrimitiveSimulationBinding {
  readonly primitiveId: string;
  readonly simulationNodeId: string;
  readonly health: PrimitiveHealthState;
  readonly activeCount: number;
  readonly queueDepth: number;
  readonly maxQueueCapacity: number;
  readonly utilization: number;
  readonly processingLatencyMs: number;
  readonly requestCount: number;
  readonly errorCount: number;
}

export interface PrimitiveInternalPart {
  readonly partId: string;
  readonly label: string;
  readonly role: "casing" | "internal" | "core" | "connector";
  readonly object: THREE.Object3D;
  readonly restPosition: THREE.Vector3;
  readonly explodedOffset: THREE.Vector3;
  readonly stage: number;
}

export interface PrimitiveInstance {
  readonly id: string;
  readonly type: PrimitiveType;
  readonly category: PrimitiveCategory;
  readonly displayName: string;
  readonly config: PrimitiveConfig;
  readonly dimensions: PrimitiveDimensions;
  readonly metadata: PrimitiveMetadata;
  readonly root: THREE.Group;
  readonly ports: readonly PrimitivePort[];
  readonly internalParts: readonly PrimitiveInternalPart[];
  readonly xrayShellMeshes: readonly THREE.Mesh[];
  readonly hasInternalAssembly: boolean;
  readonly xrayConfig: XRayConfiguration;
  readonly simulationNodeId?: string;
  getWorldPortPosition(portId: string, out?: THREE.Vector3): THREE.Vector3 | null;
  getWorldPortNormal(portId: string, out?: THREE.Vector3): THREE.Vector3 | null;
  getWorldAnchor(out?: THREE.Vector3): THREE.Vector3;
  applySimulationBinding?(binding: PrimitiveSimulationBinding): void;
  setSelected?(selected: boolean): void;
  dispose(): void;
}

export type ConnectionRoutingStyle = "straight" | "elbow" | "routed";

export interface ConnectionDefinition {
  readonly id: string;
  readonly sourcePrimitiveId: string;
  readonly sourcePortId: string;
  readonly targetPrimitiveId: string;
  readonly targetPortId: string;
  readonly routingStyle?: ConnectionRoutingStyle;
  readonly waypoints?: readonly (readonly [number, number, number])[];
  readonly label?: string;
  readonly simulationConnectionId?: string;
}

export interface ConnectionInstance {
  readonly id: string;
  readonly definition: ConnectionDefinition;
  readonly sourcePort: PrimitivePort;
  readonly targetPort: PrimitivePort;
  readonly root: THREE.Group;
  readonly points: readonly (readonly [number, number, number])[];
  readonly hitMesh: THREE.Mesh;
  setSelected?(selected: boolean): void;
  dispose(): void;
}

export interface AssemblyDefinition {
  readonly id: string;
  readonly title: string;
  readonly primitives: readonly PrimitiveConfig[];
  readonly connections: readonly ConnectionDefinition[];
  readonly explodedLayout?: {
    readonly defaultProgress?: number;
  };
}
