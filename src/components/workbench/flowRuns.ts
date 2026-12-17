import {
  runFlowSimulation,
  type ExecutionGraph,
  type FlowFault,
  type FlowRunResult,
  type FlowWorkload,
} from "@/engine/simulation/flow";
import { compileFlowGraph } from "@/engine/workbench/flow";
import { analyzeArchitecture, type AnalysisReport } from "@/engine/workbench/intelligence";
import type { ArchitectureDocument } from "@/engine/workbench/workbenchTypes";

/** Compile + run + analyze one architecture. Pure; callers memoize. */
export interface RunSide {
  readonly graph: ExecutionGraph;
  readonly run: FlowRunResult;
  readonly report: AnalysisReport;
  readonly notes: readonly string[];
}

export type RunSideOutcome =
  | { readonly ok: true; readonly side: RunSide }
  | { readonly ok: false; readonly reasons: readonly string[] };

export function executeSide(
  doc: ArchitectureDocument,
  workload: FlowWorkload,
  faults: readonly FlowFault[]
): RunSideOutcome {
  const compiled = compileFlowGraph(doc);
  if (!compiled.ok) return { ok: false, reasons: compiled.reasons };
  try {
    const run = runFlowSimulation(compiled.graph, workload, faults);
    return { ok: true, side: { graph: compiled.graph, run, report: analyzeArchitecture(compiled.graph, run), notes: compiled.notes } };
  } catch (error) {
    return { ok: false, reasons: [error instanceof Error ? error.message : "The simulation failed."] };
  }
}
