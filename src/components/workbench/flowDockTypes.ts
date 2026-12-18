import type {
  ExecutionGraph,
  FlowFault,
  FlowRunResult,
  FlowWindowTelemetry,
  FlowWorkload,
} from "@/engine/simulation/flow/flowTypes";
import type { AnalysisReport } from "@/engine/workbench/intelligence";
import type { ArchitectureDocument } from "@/engine/workbench/workbenchTypes";

export const FLOW_TABS = [
  ["overview", "Overview"],
  ["components", "Components"],
  ["connections", "Connections"],
  ["messaging", "Messaging"],
  ["traces", "Traces"],
  ["intelligence", "Intelligence"],
  ["compare", "Compare"],
  ["experiments", "Experiments"],
] as const;

export type FlowTabId = (typeof FLOW_TABS)[number][0];

export type TelemetryScope = "run" | "playhead";

/** Everything a dock tab needs; built once per run / quantum by SimulationPanel. */
export interface DockData {
  /** Simulated copy of the document (what-if overrides applied). */
  readonly doc: ArchitectureDocument;
  readonly graph: ExecutionGraph;
  readonly run: FlowRunResult;
  readonly report: AnalysisReport;
  readonly workload: FlowWorkload;
  readonly faults: readonly FlowFault[];
  readonly nodeLabels: Readonly<Record<string, string>>;
  readonly edgeLabels: Readonly<Record<string, string>>;
  readonly timeMs: number;
  /** Telemetry for the tables: whole run, or cumulative to the playhead. */
  readonly scoped: FlowWindowTelemetry;
  readonly scope: TelemetryScope;
}
