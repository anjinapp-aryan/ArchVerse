"use client";

import { memo } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { CATEGORY_LABELS, getComponentEntry } from "@/engine/workbench/componentCatalog";
import type { WorkbenchNode as WorkbenchNodeModel } from "@/engine/workbench/workbenchTypes";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";

export type WorkbenchFlowNodeData = {
  nodeId: string;
  issue: "error" | "warning" | null;
} & Record<string, unknown>;

export type WorkbenchFlowNode = Node<WorkbenchFlowNodeData, "workbench">;

const HEALTH_COLOR = {
  healthy: "var(--flow-response)",
  degraded: "var(--flow-alert)",
  offline: "var(--flow-critical)",
} as const;

function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function summarizeNodeConfig(node: WorkbenchNodeModel): string {
  const entry = getComponentEntry(node.kind);
  const value = (key: string): number | undefined => {
    const spec = entry.fields.find((field) => field.key === key);
    if (!spec) return undefined;
    return (node.config as Record<string, number | undefined>)[key] ?? spec.defaultValue;
  };
  const parts: string[] = [];
  const instances = value("instances");
  const concurrency = value("concurrency");
  if (instances !== undefined && concurrency !== undefined) parts.push(`${fmt(instances)}×${fmt(concurrency)} workers`);
  else if (instances !== undefined) parts.push(`${fmt(instances)} instances`);
  else if (concurrency !== undefined) parts.push(`${fmt(concurrency)} slots`);
  const rps = value("rps");
  if (rps !== undefined) parts.push(`${fmt(rps)} req/s`);
  const processing = value("processingMs");
  if (processing !== undefined) parts.push(`${fmt(processing)} ms`);
  const cache = value("cacheCapacity");
  if (cache !== undefined) parts.push(`${fmt(cache)} entries`);
  return parts.slice(0, 3).join(" · ");
}

const microLabel: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 9.5,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
};

function WorkbenchNodeView({ data, selected }: NodeProps<WorkbenchFlowNode>) {
  const nodeId = data.nodeId;
  const node = useWorkbenchStore((s) => s.document.nodes.find((n) => n.id === nodeId));
  const status = useWorkbenchStore((s) => s.nodeStatus?.[nodeId]);
  if (!node) return null;
  const entry = getComponentEntry(node.kind);
  const isSource = node.kind === "ClientCluster";
  const isSink = entry.allowedTargets.length === 0;
  const summary = summarizeNodeConfig(node);
  const health = status?.simulated && status.health ? status.health : null;
  const issueColor = data.issue === "error" ? "var(--flow-critical)" : "var(--flow-alert)";

  return (
    <div
      data-testid={`wb-node-${nodeId}`}
      aria-label={`${node.label}, ${node.kind}`}
      role="group"
      className="wb-node"
      data-selected={selected ? "true" : "false"}
      style={{
        minWidth: 168,
        maxWidth: 220,
        background: "var(--paper)",
        border: "1px solid var(--ink)",
        outline: selected ? "2px solid var(--flow-sync)" : "none",
        outlineOffset: 1,
        position: "relative",
      }}
    >
      {!isSource && <Handle type="target" position={Position.Left} className="wb-handle" />}
      {!isSink && <Handle type="source" position={Position.Right} className="wb-handle" />}

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 6,
          padding: "3px 8px",
          borderBottom: "1px solid var(--rule)",
          background: "var(--desk)",
          color: "var(--ink-3)",
          ...microLabel,
        }}
      >
        <span>{CATEGORY_LABELS[entry.category]}</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {selected && <span style={{ color: "var(--flow-sync)", fontWeight: 600 }}>Selected</span>}
          {data.issue && (
            <span
              data-testid={`wb-node-issue-${nodeId}`}
              title={data.issue === "error" ? "Validation error" : "Validation warning"}
              aria-label={data.issue === "error" ? "Validation error" : "Validation warning"}
              style={{ width: 8, height: 8, background: issueColor, display: "inline-block" }}
            />
          )}
        </span>
      </div>

      <div style={{ padding: "6px 8px 7px" }}>
        <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.2, color: "var(--ink)", overflowWrap: "anywhere" }}>
          {node.label}
        </div>
        <div style={{ ...microLabel, textTransform: "none", letterSpacing: 0, fontSize: 10.5, color: "var(--ink-2)", marginTop: 2, minHeight: 14 }}>
          {summary || node.kind}
        </div>
      </div>

      {status && (
        <div
          data-testid={`wb-node-status-${nodeId}`}
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 6,
            padding: "3px 8px",
            borderTop: "1px solid var(--rule)",
            color: "var(--ink-2)",
            ...microLabel,
          }}
        >
          {status.simulated === false ? (
            <span style={{ border: "1px solid var(--rule)", padding: "0 4px", color: "var(--ink-3)", background: "var(--desk)" }}>
              Not simulated
            </span>
          ) : (
            <>
              {health && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <span style={{ width: 7, height: 7, background: HEALTH_COLOR[health], display: "inline-block" }} />
                  {health}
                </span>
              )}
              {status.utilization !== undefined && <span>{Math.round(status.utilization * 100)}% util</span>}
              {status.down && (
                <span style={{ border: "1px solid var(--flow-critical)", color: "var(--flow-critical)", padding: "0 4px" }}>Down (fault)</span>
              )}
              {status.bottleneck && (
                <span style={{ border: "1px solid var(--flow-critical)", color: "var(--flow-critical)", padding: "0 4px", fontWeight: 600 }}>
                  Bottleneck
                </span>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export const WorkbenchNodeComponent = memo(WorkbenchNodeView);
