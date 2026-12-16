"use client";

import React, { useCallback, useMemo, useState } from "react";
import {
  SCHEMATIC_CARD_H,
  SCHEMATIC_VB_H,
  SCHEMATIC_VB_W,
  clipToSchematicCard,
  computeSchematicCardWidth,
  schematicToViewBox,
  type SchematicPoint,
} from "@/engine/schematic/schematicGeometry";
import type {
  SchematicEdge,
  SchematicEdgeState,
  SchematicFrame,
  SchematicHealth,
  SchematicNode,
  SchematicPacket,
  SchematicPacketStatus,
} from "@/engine/schematic/schematicTypes";

export interface Schematic2DViewportProps {
  readonly frame: SchematicFrame;
  readonly selectedNodeId?: string | null;
  /** Optional highlighted edge (e.g. a selected connection). */
  readonly selectedEdgeId?: string | null;
  readonly onSelectNode?: (id: string | null) => void;
  readonly onSelectEdge?: (id: string) => void;
  readonly className?: string;
  readonly ariaLabel?: string;
  /**
   * Minimum rendered width (CSS px) of the drawing. When the container is
   * narrower, the schematic scrolls horizontally instead of shrinking cards
   * below legibility. Omit for the legacy fit-to-container behaviour.
   */
  readonly minWidthPx?: number;
}

const VB_W = SCHEMATIC_VB_W;
const VB_H = SCHEMATIC_VB_H;
const CARD_H = SCHEMATIC_CARD_H;

const HEALTH_COLOR: Record<SchematicHealth, string> = {
  healthy: "#059669",
  degraded: "#d97706",
  offline: "#dc2626",
};

const PACKET_COLOR: Record<SchematicPacketStatus, string> = {
  healthy: "#2563eb",
  "cache-hit": "#059669",
  dropped: "#dc2626",
  retrying: "#7c3aed",
  delayed: "#d97706",
};

const EDGE_STYLE: Record<
  SchematicEdgeState,
  { stroke: string; width: number; dash?: string }
> = {
  idle: { stroke: "#9aa5b5", width: 1.5 },
  active: { stroke: "#2563eb", width: 2.5 },
  severed: { stroke: "#dc2626", width: 2, dash: "6 6" },
  waiting: { stroke: "#d97706", width: 2, dash: "4 5" },
  cycle: { stroke: "#dc2626", width: 4 },
};

const TONE_COLOR = {
  neutral: "#4a5263",
  good: "#047857",
  warn: "#b45309",
  bad: "#b91c1c",
} as const;

type Pt = SchematicPoint;
const toPx = schematicToViewBox;
const clipToCard = clipToSchematicCard;
const computeCardWidth = computeSchematicCardWidth;

export function selectionFromSchematicNode(
  id: string
): { readonly kind: "node"; readonly id: string } {
  return { kind: "node", id };
}

interface EdgeGeometry {
  readonly edge: SchematicEdge;
  readonly a: Pt;
  readonly b: Pt;
}

const SchematicNodeCard = React.memo(function SchematicNodeCard({
  node,
  selected,
  onSelect,
  cardW,
}: {
  node: SchematicNode;
  selected: boolean;
  onSelect: (id: string) => void;
  cardW: number;
}) {
  const [focused, setFocused] = useState(false);
  const CARD_W = cardW;
  const scale = Math.max(0.7, cardW / 176);
  const p = toPx(node);
  const color = HEALTH_COLOR[node.health];
  const barW = CARD_W - 16;
  const util = Math.min(1, Math.max(0, node.utilization));
  const badges = node.badges.slice(0, 3);
  const maxChars = Math.floor((CARD_W - 16) / (8.4 * scale));
  return (
    <g
      data-testid={`schematic-node-${node.id}`}
      data-selected={selected ? "true" : "false"}
      data-health={node.health}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${node.label}, ${node.kind}, ${node.health}, ${Math.round(
        util * 100
      )} percent utilization`}
      transform={`translate(${p.x - CARD_W / 2} ${p.y - CARD_H / 2})`}
      style={{ cursor: "pointer", outline: "none" }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(node.id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onSelect(node.id);
        }
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {/* Oversized transparent hit target for touch. */}
      <rect
        x={-8}
        y={-8}
        width={CARD_W + 16}
        height={CARD_H + 16}
        fill="transparent"
      />
      {selected ? (
        <rect
          data-testid={`schematic-node-selection-${node.id}`}
          x={-5}
          y={-5}
          width={CARD_W + 10}
          height={CARD_H + 10}
          rx={7}
          fill="rgba(37, 99, 235, 0.08)"
          stroke="#2563eb"
          strokeWidth={3}
        />
      ) : null}
      {focused ? (
        <rect
          x={-9}
          y={-9}
          width={CARD_W + 18}
          height={CARD_H + 18}
          rx={9}
          fill="none"
          stroke="#161b26"
          strokeWidth={2}
          strokeDasharray="5 3"
          pointerEvents="none"
        />
      ) : null}
      <rect
        width={CARD_W}
        height={CARD_H}
        rx={4}
        fill={selected ? "#f5f8ff" : "#ffffff"}
        stroke={color}
        strokeWidth={selected ? 3 : 2.5}
      />
      <text
        x={8}
        y={20}
        fontSize={16 * scale}
        fontWeight={600}
        fill="#161b26"
        style={{ fontFamily: "var(--font-sans), system-ui, sans-serif" }}
      >
        {node.label.length > maxChars ? `${node.label.slice(0, Math.max(1, maxChars - 1))}…` : node.label}
      </text>
      <title>{`${node.label} (${node.kind})`}</title>
      <rect x={8} y={27} width={barW} height={5} rx={2} fill="#e4e9f0" />
      <rect x={8} y={27} width={barW * util} height={5} rx={2} fill={color} />
      {badges.map((b, i) => {
        const text = `${b.label} ${b.value}`;
        return (
          <text
            key={b.label}
            x={8}
            y={49 + i * 15}
            fontSize={13 * scale}
            fill={TONE_COLOR[b.tone ?? "neutral"]}
            style={{ fontFamily: "var(--font-mono), ui-monospace, monospace" }}
          >
            {text.length > maxChars + 2 ? `${text.slice(0, maxChars + 1)}…` : text}
          </text>
        );
      })}
    </g>
  );
});

function packetPosition(g: EdgeGeometry, packet: SchematicPacket): Pt {
  const from = packet.direction === "forward" ? g.a : g.b;
  const to = packet.direction === "forward" ? g.b : g.a;
  const t = Math.min(1, Math.max(0, packet.progress));
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

function SchematicViewportImpl({
  frame,
  selectedNodeId = null,
  selectedEdgeId = null,
  onSelectNode,
  onSelectEdge,
  className,
  ariaLabel = "System schematic",
  minWidthPx,
}: Schematic2DViewportProps) {
  const cardW = useMemo(() => computeCardWidth(frame.nodes.map(toPx)), [frame.nodes]);
  const geometry = useMemo(() => {
    const byId = new Map(frame.nodes.map((n) => [n.id, toPx(n)]));
    const map = new Map<string, EdgeGeometry>();
    for (const edge of frame.edges) {
      const s = byId.get(edge.sourceId);
      const t = byId.get(edge.targetId);
      if (!s || !t) continue;
      map.set(edge.id, { edge, a: clipToCard(s, t, cardW), b: clipToCard(t, s, cardW) });
    }
    return map;
  }, [frame.nodes, frame.edges, cardW]);

  const selectNode = useCallback(
    (id: string) => onSelectNode?.(id),
    [onSelectNode]
  );

  return (
    <div
      data-testid="schematic-2d-viewport"
      data-selected-node={selectedNodeId ?? ""}
      className={`relative h-full w-full ${
        minWidthPx ? "overflow-x-auto overflow-y-hidden" : "overflow-hidden"
      } bg-[var(--paper)] ${className ?? ""}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && onSelectNode) {
          e.preventDefault();
          onSelectNode(null);
        }
      }}
    >
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        preserveAspectRatio="xMidYMid meet"
        role="group"
        aria-label={ariaLabel}
        className="h-full w-full select-none touch-manipulation"
        style={minWidthPx ? { minWidth: minWidthPx } : undefined}
        onClick={() => onSelectNode?.(null)}
      >
        <defs>
          {(Object.keys(EDGE_STYLE) as SchematicEdgeState[]).map((s) => (
            <marker
              key={s}
              id={`schematic-arrow-${s}`}
              viewBox="0 0 10 10"
              refX={9}
              refY={5}
              markerWidth={7}
              markerHeight={7}
              orient="auto-start-reverse"
            >
              <path d="M0 1 L10 5 L0 9 z" fill={EDGE_STYLE[s].stroke} />
            </marker>
          ))}
        </defs>

        {frame.edges.map((edge) => {
          const g = geometry.get(edge.id);
          if (!g) return null;
          const style = EDGE_STYLE[edge.state];
          const edgeSelected = edge.id === selectedEdgeId;
          return (
            <g
              key={edge.id}
              data-testid={`schematic-edge-${edge.id}`}
              data-state={edge.state}
              data-selected={edgeSelected ? "true" : "false"}
              role={onSelectEdge ? "button" : undefined}
              tabIndex={onSelectEdge ? 0 : undefined}
              aria-pressed={onSelectEdge ? edgeSelected : undefined}
              aria-label={
                onSelectEdge
                  ? `Connection ${edge.sourceId} to ${edge.targetId}, ${edge.state}`
                  : undefined
              }
              style={{ cursor: onSelectEdge ? "pointer" : "default", outline: "none" }}
              onClick={(e) => {
                if (!onSelectEdge) return;
                e.stopPropagation();
                onSelectEdge(edge.id);
              }}
              onKeyDown={(e) => {
                if (!onSelectEdge) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectEdge(edge.id);
                }
              }}
            >
              {edgeSelected ? (
                <line
                  x1={g.a.x}
                  y1={g.a.y}
                  x2={g.b.x}
                  y2={g.b.y}
                  stroke="#2563eb"
                  strokeOpacity={0.25}
                  strokeWidth={10}
                  strokeLinecap="round"
                />
              ) : null}
              <line
                x1={g.a.x}
                y1={g.a.y}
                x2={g.b.x}
                y2={g.b.y}
                stroke="transparent"
                strokeWidth={22}
              />
              <line
                x1={g.a.x}
                y1={g.a.y}
                x2={g.b.x}
                y2={g.b.y}
                stroke={style.stroke}
                strokeWidth={style.width}
                strokeDasharray={style.dash}
                markerEnd={`url(#schematic-arrow-${edge.state})`}
              />
              {edge.label ? (
                <text
                  x={(g.a.x + g.b.x) / 2}
                  y={(g.a.y + g.b.y) / 2 - 5}
                  fontSize={9}
                  textAnchor="middle"
                  fill="#5f6878"
                >
                  {edge.label}
                </text>
              ) : null}
            </g>
          );
        })}

        {frame.nodes.map((node) => (
          <SchematicNodeCard
            key={node.id}
            node={node}
            selected={node.id === selectedNodeId}
            onSelect={selectNode}
            cardW={cardW}
          />
        ))}

        <g pointerEvents="none">
          {frame.packets.map((packet) => {
            const g = geometry.get(packet.edgeId);
            if (!g) return null;
            const pos = packetPosition(g, packet);
            return (
              <circle
                key={packet.id}
                data-testid="schematic-packet"
                data-status={packet.status}
                data-direction={packet.direction}
                cx={pos.x}
                cy={pos.y}
                r={packet.status === "dropped" ? 6 : 5}
                fill={PACKET_COLOR[packet.status]}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
            );
          })}
        </g>

        <g
          transform={`translate(12 ${VB_H - 18})`}
          fontSize={9}
          fill="#4a5263"
          pointerEvents="none"
          aria-hidden="true"
        >
          {(Object.keys(PACKET_COLOR) as SchematicPacketStatus[]).map(
            (s, i) => (
              <g key={s} transform={`translate(${i * 92} 0)`}>
                <circle cx={4} cy={-3} r={4} fill={PACKET_COLOR[s]} />
                <text x={12} y={0}>
                  {s}
                </text>
              </g>
            )
          )}
        </g>
      </svg>
    </div>
  );
}

export const Schematic2DViewport = React.memo(SchematicViewportImpl);
