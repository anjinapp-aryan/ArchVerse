"use client";

import { semanticCategoryFor, semanticColorFor, type SemanticCategory } from "@/engine/theme/semanticColors";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  SCHEMATIC_MIN_HIT_PX,
  SCHEMATIC_MOBILE_HIT_PX,
  clipToSchematicCardRect,
  computeSchematicPxLayout,
  schematicBadgeCapacity,
  schematicHitPadding,
  schematicLabelFontPx,
  schematicMaxChars,
  wrapSchematicLabel,
  type SchematicLayoutMode,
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
   * Accepted for backwards compatibility. The schematic no longer forces a
   * minimum width or horizontal scrolling: narrow containers switch to a
   * compact layout that fits the available width instead.
   */
  readonly minWidthPx?: number;
  /**
   * true (default): the drawing fits the container box (height included) and
   * scrolls vertically only if the layout cannot fit. false: the drawing
   * takes its intrinsic height and the surrounding page scrolls instead.
   */
  readonly fitHeight?: boolean;
}

const INK = "#e8eef9";
const INK_2 = "#9fb0cf";
const PAPER = "#070d1a";
const CASE = "#050912";
const MONO = "var(--font-mono), ui-monospace, Menlo, Consolas, monospace";

const HEALTH_COLOR: Record<SchematicHealth, string> = {
  healthy: "#4ade80",
  degraded: "#fbbf24",
  offline: "#ff5d6c",
};

const HEALTH_WORD: Record<SchematicHealth, string> = {
  healthy: "ok",
  degraded: "degraded",
  offline: "offline",
};

const PACKET_COLOR: Record<SchematicPacketStatus, string> = {
  healthy: "#38bdf8",
  "cache-hit": "#34d399",
  dropped: "#ff5d6c",
  retrying: "#a78bfa",
  delayed: "#fbbf24",
};

const EDGE_STYLE: Record<
  SchematicEdgeState,
  { stroke: string; width: number; dash?: string }
> = {
  idle: { stroke: "#3d5078", width: 1.5 },
  active: { stroke: "#38bdf8", width: 2.5 },
  severed: { stroke: "#ff5d6c", width: 2, dash: "6 6" },
  waiting: { stroke: "#fbbf24", width: 2, dash: "4 5" },
  cycle: { stroke: "#ff5d6c", width: 4 },
};

const TONE_COLOR = {
  neutral: INK_2,
  good: "#4ade80",
  warn: "#fbbf24",
  bad: "#ff8f9b",
} as const;

export function selectionFromSchematicNode(
  id: string
): { readonly kind: "node"; readonly id: string } {
  return { kind: "node", id };
}

interface EdgeGeometry {
  readonly edge: SchematicEdge;
  readonly a: SchematicPoint;
  readonly b: SchematicPoint;
}

/** Shape + colour health marker (never colour alone). */
function HealthGlyph({
  health,
  x,
  y,
  r,
}: {
  health: SchematicHealth;
  x: number;
  y: number;
  r: number;
}) {
  const color = HEALTH_COLOR[health];
  if (health === "healthy") {
    return <circle cx={x} cy={y} r={r} fill={color} stroke={CASE} strokeWidth={1} />;
  }
  if (health === "degraded") {
    return (
      <path
        d={`M${x} ${y - r - 1} L${x + r + 1} ${y + r} L${x - r - 1} ${y + r} Z`}
        fill={color}
        stroke={CASE}
        strokeWidth={1}
        strokeLinejoin="round"
      />
    );
  }
  return (
    <g>
      <rect
        x={x - r}
        y={y - r}
        width={2 * r}
        height={2 * r}
        fill={color}
        stroke={CASE}
        strokeWidth={1}
      />
      <path
        d={`M${x - r + 2} ${y - r + 2} L${x + r - 2} ${y + r - 2} M${x + r - 2} ${y - r + 2} L${x - r + 2} ${y + r - 2}`}
        stroke={CASE}
        strokeWidth={1.5}
      />
    </g>
  );
}

function PacketMark({
  status,
  x,
  y,
  r,
  testId,
  direction,
}: {
  status: SchematicPacketStatus;
  x: number;
  y: number;
  r: number;
  testId?: string;
  direction?: string;
}) {
  const common = {
    "data-testid": testId,
    "data-status": testId ? status : undefined,
    "data-direction": direction,
    fill: PACKET_COLOR[status],
    stroke: CASE,
    strokeWidth: 1.5,
  } as const;
  if (status === "dropped") {
    // diamond
    return (
      <path
        {...common}
        d={`M${x} ${y - r - 1} L${x + r + 1} ${y} L${x} ${y + r + 1} L${x - r - 1} ${y} Z`}
      />
    );
  }
  if (status === "retrying") {
    return (
      <path
        {...common}
        d={`M${x} ${y - r - 1} L${x + r + 1} ${y + r} L${x - r - 1} ${y + r} Z`}
      />
    );
  }
  if (status === "delayed") {
    return <rect {...common} x={x - r} y={y - r} width={2 * r} height={2 * r} />;
  }
  return <circle {...common} cx={x} cy={y} r={r} />;
}

/** Category icon (14x14 box), stroke-only so it inherits the semantic colour. */
function CategoryGlyph({
  category,
  x,
  y,
  color,
}: {
  category: SemanticCategory;
  x: number;
  y: number;
  color: string;
}) {
  const common = {
    fill: "none",
    stroke: color,
    strokeWidth: 1.4,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  let body: React.ReactNode;
  switch (category) {
    case "database":
      body = (
        <>
          <ellipse cx={7} cy={3.5} rx={5} ry={2} {...common} />
          <path d="M2 3.5v7c0 1.1 2.2 2 5 2s5-.9 5-2v-7M2 7c0 1.1 2.2 2 5 2s5-.9 5-2" {...common} />
        </>
      );
      break;
    case "cache":
      body = <path d="M8 1 3 8h4l-1 5 5-7H7z" {...common} />;
      break;
    case "messaging":
      body = (
        <>
          <rect x={1.5} y={3} width={11} height={8} rx={1.2} {...common} />
          <path d="m2 4 5 4 5-4" {...common} />
        </>
      );
      break;
    case "network":
      body = (
        <>
          <circle cx={7} cy={7} r={5.5} {...common} />
          <path d="M1.5 7h11M7 1.5c2 2 2 9 0 11M7 1.5c-2 2-2 9 0 11" {...common} />
        </>
      );
      break;
    case "storage":
      body = (
        <>
          <path d="M7 1.5 12.5 4v6L7 12.5 1.5 10V4z" {...common} />
          <path d="M1.5 4 7 6.5 12.5 4M7 6.5v6" {...common} />
        </>
      );
      break;
    case "worker":
      body = (
        <>
          <circle cx={7} cy={7} r={2.2} {...common} />
          <path d="M7 1v2.2M7 10.8V13M1 7h2.2M10.8 7H13M2.8 2.8l1.5 1.5M9.7 9.7l1.5 1.5M11.2 2.8 9.7 4.3M4.3 9.7l-1.5 1.5" {...common} />
        </>
      );
      break;
    case "client":
      body = (
        <>
          <rect x={1.5} y={2} width={11} height={7.5} rx={1} {...common} />
          <path d="M5 12.5h4M7 9.5v3" {...common} />
        </>
      );
      break;
    default:
      body = (
        <>
          <rect x={2} y={1.5} width={10} height={3.4} rx={0.8} {...common} />
          <rect x={2} y={5.3} width={10} height={3.4} rx={0.8} {...common} />
          <rect x={2} y={9.1} width={10} height={3.4} rx={0.8} {...common} />
          <path d="M4 3.2h.01M4 7h.01M4 10.8h.01" {...common} />
        </>
      );
  }
  return (
    <g transform={`translate(${x} ${y})`} aria-hidden="true" pointerEvents="none">
      {body}
    </g>
  );
}

const SchematicNodeCard = React.memo(function SchematicNodeCard({
  node,
  center,
  selected,
  onSelect,
  cardW,
  cardH,
  mode,
}: {
  node: SchematicNode;
  center: SchematicPoint;
  selected: boolean;
  onSelect: (id: string) => void;
  cardW: number;
  cardH: number;
  mode: SchematicLayoutMode;
}) {
  const [focused, setFocused] = useState(false);
  const compact = mode === "compact";
  const color = node.health === "healthy" ? semanticColorFor(node.kind, node.id, node.label) : HEALTH_COLOR[node.health];
  const util = Math.min(1, Math.max(0, node.utilization));
  const pct = Math.round(util * 100);
  const barW = compact ? cardW - 16 : cardW - 16 - 32;
  const badgeFont = 12;
  const glyphReserve = compact ? 0 : 30;
  const category = semanticCategoryFor(node.kind, node.id, node.label);
  const labelX = compact ? 8 : 28;
  const labelWidth = cardW - 16 - glyphReserve;
  const labelFont = schematicLabelFontPx(node.label, labelWidth, compact ? 11 : 13);
  const labelChars = schematicMaxChars(labelWidth, labelFont);
  const labelLines = wrapSchematicLabel(node.label, labelChars, 2);
  const badgeChars = schematicMaxChars(cardW - 16, badgeFont);
  const badges = compact
    ? []
    : node.badges.slice(0, Math.min(3, schematicBadgeCapacity(cardH)));
  const hitPad = schematicHitPadding(
    Math.min(cardW, cardH),
    compact ? SCHEMATIC_MOBILE_HIT_PX : SCHEMATIC_MIN_HIT_PX,
    compact ? 3 : 8
  );
  const strokeW = selected ? 3 : 2;

  return (
    <g
      data-testid={`schematic-node-${node.id}`}
      data-selected={selected ? "true" : "false"}
      data-health={node.health}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${node.label}, ${node.kind}, ${node.health}, ${pct} percent utilization`}
      transform={`translate(${center.x - cardW / 2} ${center.y - cardH / 2})`}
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
      {/* Transparent hit target: at least 24 px (regular) / 36 px (compact). */}
      <rect
        x={-hitPad}
        y={-hitPad}
        width={cardW + 2 * hitPad}
        height={cardH + 2 * hitPad}
        fill="transparent"
      />
      {selected ? (
        <rect
          data-testid={`schematic-node-selection-${node.id}`}
          x={-5}
          y={-5}
          width={cardW + 10}
          height={cardH + 10}
          fill="none"
          stroke={INK}
          strokeWidth={3}
        />
      ) : null}
      {focused ? (
        <rect
          x={-9}
          y={-9}
          width={cardW + 18}
          height={cardH + 18}
          fill="none"
          stroke="#38bdf8"
          strokeWidth={2}
          strokeDasharray="5 3"
          pointerEvents="none"
        />
      ) : null}
      <rect
        width={cardW}
        height={cardH}
        fill={`url(#schematic-card-${selected ? "sel" : "base"})`}
        rx={6}
        style={{ color }}
        filter={selected || node.health !== "healthy" ? undefined : "url(#schematic-glow)"}
        stroke={selected ? INK : color}
        strokeWidth={strokeW}
        strokeDasharray={node.health === "offline" ? "6 3" : undefined}
      />
      {/* Health indicator: shape (circle / triangle / crossed square) + colour. */}
      {compact ? null : (
        <HealthGlyph health={node.health} x={cardW - 12} y={14} r={5} />
      )}
      {compact ? null : (
        <CategoryGlyph category={category} x={8} y={6} color={color} />
      )}
      <title>{`${node.label} (${node.kind}), ${HEALTH_WORD[node.health]}`}</title>
      {labelLines.map((line, i) => (
        <text
          key={i}
          x={labelX}
          y={(compact ? 15 : 18) + i * (compact ? 13 : 16)}
          fontSize={labelFont}
          fontWeight={600}
          fill={INK}
          style={{ fontFamily: MONO }}
        >
          {line}
        </text>
      ))}
      <rect
        x={8}
        y={compact ? 35 : 40}
        width={barW}
        height={compact ? 5 : 6}
        fill="#1a2640"
        rx={3}
      />
      <rect
        x={8}
        y={compact ? 35 : 40}
        width={barW * util}
        height={compact ? 5 : 6}
        fill={color}
      />
      {compact ? null : (
        <text
          x={cardW - 8}
          y={47}
          fontSize={10}
          textAnchor="end"
          fill={color}
          style={{ fontFamily: MONO, fontVariantNumeric: "tabular-nums" }}
        >
          {node.health === "offline" ? "DOWN" : `${pct}%`}
        </text>
      )}
      {compact ? (
        <g>
          <HealthGlyph health={node.health} x={14} y={52} r={4} />
          <text
            x={24}
            y={56}
            fontSize={11}
            fill={INK}
            style={{ fontFamily: MONO }}
          >
            {node.health === "offline" ? "DOWN" : `${pct}%`}
          </text>
        </g>
      ) : (
        badges.map((b, i) => {
          const text = `${b.label} ${b.value}`;
          return (
            <text
              key={b.label}
              x={8}
              y={60 + i * 14}
              fontSize={badgeFont}
              fill={TONE_COLOR[b.tone ?? "neutral"]}
              style={{ fontFamily: MONO, fontVariantNumeric: "tabular-nums" }}
            >
              {text.length > badgeChars
                ? `${text.slice(0, Math.max(1, badgeChars - 1))}…`
                : text}
            </text>
          );
        })
      )}
    </g>
  );
});

function packetPosition(g: EdgeGeometry, packet: SchematicPacket): SchematicPoint {
  const from = packet.direction === "forward" ? g.a : g.b;
  const to = packet.direction === "forward" ? g.b : g.a;
  const t = Math.min(1, Math.max(0, packet.progress));
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

const LEGEND_PACKETS = Object.keys(PACKET_COLOR) as SchematicPacketStatus[];
const LEGEND_HEALTH: SchematicHealth[] = ["healthy", "degraded", "offline"];

function SchematicLegend() {
  return (
    <div
      data-testid="schematic-legend"
      aria-hidden="true"
      className="shrink-0 border-t border-[var(--rule)] bg-[var(--paper)] px-3 py-2 text-[11px] leading-[1.4] text-[var(--ink-2)] sm:text-[12px]"
      style={{ fontFamily: MONO }}
    >
      <ul className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1.5 p-0">
        <li className="font-semibold uppercase tracking-[0.08em] text-[var(--ink)]">
          Packets
        </li>
        {LEGEND_PACKETS.map((s) => (
          <li key={s} className="inline-flex items-center gap-1.5">
            <svg width={14} height={14} viewBox="0 0 14 14" focusable="false">
              <PacketMark status={s} x={7} y={7} r={4} />
            </svg>
            <span>{s}</span>
          </li>
        ))}
      </ul>
      <ul className="m-0 mt-1.5 flex list-none flex-wrap items-center gap-x-4 gap-y-1.5 p-0">
        <li className="font-semibold uppercase tracking-[0.08em] text-[var(--ink)]">
          Health
        </li>
        {LEGEND_HEALTH.map((h) => (
          <li key={h} className="inline-flex items-center gap-1.5">
            <svg width={14} height={14} viewBox="0 0 14 14" focusable="false">
              <HealthGlyph health={h} x={7} y={7} r={4} />
            </svg>
            <span>{HEALTH_WORD[h]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SchematicViewportImpl({
  frame,
  selectedNodeId = null,
  selectedEdgeId = null,
  onSelectNode,
  onSelectEdge,
  className,
  ariaLabel = "System schematic",
  fitHeight = false,
}: Schematic2DViewportProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 960, h: 560 });

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const apply = (w: number, h: number) => {
      const rw = Math.floor(w);
      const rh = Math.floor(h);
      if (rw <= 0) return;
      setSize((prev) => (prev.w === rw && prev.h === rh ? prev : { w: rw, h: rh }));
    };
    apply(el.clientWidth, el.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      apply(entry.contentRect.width, entry.contentRect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(
    () =>
      computeSchematicPxLayout(
        frame.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y })),
        size.w,
        fitHeight ? size.h : 0
      ),
    [frame.nodes, size.w, size.h, fitHeight]
  );
  const compact = layout.mode === "compact";

  const geometry = useMemo(() => {
    const map = new Map<string, EdgeGeometry>();
    for (const edge of frame.edges) {
      const s = layout.centers.get(edge.sourceId);
      const t = layout.centers.get(edge.targetId);
      if (!s || !t) continue;
      map.set(edge.id, {
        edge,
        a: clipToSchematicCardRect(s, t, layout.cardW, layout.cardH),
        b: clipToSchematicCardRect(t, s, layout.cardW, layout.cardH),
      });
    }
    return map;
  }, [frame.edges, layout]);

  const selectNode = useCallback(
    (id: string) => onSelectNode?.(id),
    [onSelectNode]
  );

  const packetR = compact ? 6 : 6;

  return (
    <div
      data-testid="schematic-2d-viewport"
      data-selected-node={selectedNodeId ?? ""}
      data-layout-mode={layout.mode}
      className={`relative flex w-full min-w-0 flex-col bg-[var(--paper)] ${
        fitHeight ? "h-full overflow-hidden" : "h-auto overflow-x-hidden"
      } ${className ?? ""}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && onSelectNode) {
          e.preventDefault();
          onSelectNode(null);
        }
      }}
    >
      <div
        ref={hostRef}
        data-testid="schematic-2d-canvas"
        className={`w-full min-w-0 overflow-x-hidden ${
          fitHeight ? "min-h-0 flex-1 overflow-y-auto" : "shrink-0"
        }`}
        style={{ scrollbarGutter: "stable" }}
      >
        <svg
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="group"
          aria-label={ariaLabel}
          className="block max-w-full select-none"
          style={{ touchAction: "manipulation" }}
          onClick={() => onSelectNode?.(null)}
        >
          <defs>
            <linearGradient id="schematic-card-base" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#16223c" />
              <stop offset="1" stopColor="#0b1324" />
            </linearGradient>
            <linearGradient id="schematic-card-sel" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#24365f" />
              <stop offset="1" stopColor="#12203d" />
            </linearGradient>
            <filter id="schematic-edge-glow" x="-10%" y="-50%" width="120%" height="200%">
              <feDropShadow dx="0" dy="0" stdDeviation="2.5" floodColor="currentColor" floodOpacity="0.8" />
            </filter>
            <filter id="schematic-glow" x="-20%" y="-30%" width="140%" height="160%">
              <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="currentColor" floodOpacity="0.35" />
            </filter>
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
                className="schematic-edge"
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
                  /* Ink casing under the coloured line: shape cue, not colour only. */
                  <line
                    data-testid={`schematic-edge-selection-${edge.id}`}
                    x1={g.a.x}
                    y1={g.a.y}
                    x2={g.b.x}
                    y2={g.b.y}
                    stroke="#e8eef9"
                    strokeOpacity={0.35}
                    strokeWidth={style.width + 6}
                    strokeLinecap="butt"
                  />
                ) : null}
                {/* Keyboard focus ring (shown via :focus-visible in globals.css). */}
                <line
                  className="schematic-edge-focus"
                  x1={g.a.x}
                  y1={g.a.y}
                  x2={g.b.x}
                  y2={g.b.y}
                  stroke="none"
                  strokeWidth={style.width + 12}
                  strokeDasharray="6 4"
                  fill="none"
                  pointerEvents="none"
                />
                <line
                  x1={g.a.x}
                  y1={g.a.y}
                  x2={g.b.x}
                  y2={g.b.y}
                  stroke="transparent"
                  strokeWidth={compact ? 36 : 24}
                />
                <line
                  x1={g.a.x}
                  y1={g.a.y}
                  x2={g.b.x}
                  y2={g.b.y}
                  stroke={style.stroke}
                  strokeWidth={style.width}
                  strokeDasharray={style.dash}
                  style={{ color: style.stroke }}
                  filter={edge.state === "active" ? "url(#schematic-edge-glow)" : undefined}
                  markerEnd={`url(#schematic-arrow-${edge.state})`}
                />
                {edge.label && !compact ? (
                  <text
                    x={(g.a.x + g.b.x) / 2}
                    y={(g.a.y + g.b.y) / 2 - 6}
                    fontSize={11}
                    textAnchor="middle"
                    fill={INK_2}
                    stroke={PAPER}
                    strokeWidth={3}
                    paintOrder="stroke"
                    style={{ fontFamily: MONO }}
                  >
                    {edge.label}
                  </text>
                ) : null}
              </g>
            );
          })}

          {frame.nodes.map((node) => {
            const center = layout.centers.get(node.id);
            if (!center) return null;
            return (
              <SchematicNodeCard
                key={node.id}
                node={node}
                center={center}
                selected={node.id === selectedNodeId}
                onSelect={selectNode}
                cardW={layout.cardW}
                cardH={layout.cardH}
                mode={layout.mode}
              />
            );
          })}

          <g pointerEvents="none" filter="url(#schematic-edge-glow)">
            {frame.packets.map((packet) => {
              const g = geometry.get(packet.edgeId);
              if (!g) return null;
              const pos = packetPosition(g, packet);
              return (
                <PacketMark
                  key={packet.id}
                  testId="schematic-packet"
                  status={packet.status}
                  direction={packet.direction}
                  x={pos.x}
                  y={pos.y}
                  r={packetR}
                />
              );
            })}
          </g>
        </svg>
      </div>
      <SchematicLegend />
    </div>
  );
}

export const Schematic2DViewport = React.memo(SchematicViewportImpl);
