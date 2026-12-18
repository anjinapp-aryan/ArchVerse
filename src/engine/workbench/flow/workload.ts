import { DEFAULT_FLOW_WORKLOAD, type FlowWorkload } from "@/engine/simulation/flow/flowTypes";
import { resolveConfigValue } from "../componentCatalog";
import { updateNode } from "../graphOps";
import type { ArchitectureDocument, WorkbenchConfigKey } from "../workbenchTypes";

/**
 * Workload from the document: client rps and read ratio, the document seed,
 * everything else from DEFAULT_FLOW_WORKLOAD, then explicit overrides.
 */
export function deriveWorkload(doc: ArchitectureDocument, overrides: Partial<FlowWorkload> = {}): FlowWorkload {
  const client = doc.nodes.find((n) => n.kind === "ClientCluster");
  const rps = client ? resolveConfigValue("ClientCluster", client.config, "rps") : undefined;
  const readPct = client ? resolveConfigValue("ClientCluster", client.config, "readRatioPct") : undefined;
  return {
    ...DEFAULT_FLOW_WORKLOAD,
    rps: rps ?? DEFAULT_FLOW_WORKLOAD.rps,
    readRatio: readPct !== undefined ? readPct / 100 : DEFAULT_FLOW_WORKLOAD.readRatio,
    seed: doc.seed,
    ...overrides,
  };
}

export interface NodeOverride {
  readonly nodeId: string;
  readonly key: WorkbenchConfigKey;
  readonly value: number;
}

/**
 * Pure: returns a copy of the document with each override applied, clamped and
 * stepped to the catalog field spec. Unknown nodes, keys the node kind does not
 * expose and non-finite values are ignored.
 */
export function applyNodeOverrides(
  doc: ArchitectureDocument,
  overrides: readonly NodeOverride[]
): ArchitectureDocument {
  let next = doc;
  for (const override of overrides) {
    next = updateNode(next, override.nodeId, { config: { [override.key]: override.value } });
  }
  return next;
}
