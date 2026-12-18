"use client";

import { useMemo, useState } from "react";
import { CATEGORY_LABELS, listComponentCatalog, type ComponentCatalogEntry } from "@/engine/workbench/componentCatalog";
import { listTemplates } from "@/engine/workbench/templates";
import type { WorkbenchComponentKind } from "@/engine/workbench/workbenchTypes";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import { getWorkbenchCanvas, WORKBENCH_DRAG_TYPE } from "./workbenchCanvasBridge";

const CATEGORY_ORDER = ["entry", "traffic", "compute", "cache", "messaging", "storage"] as const;
const CATEGORY_CODE: Record<(typeof CATEGORY_ORDER)[number], string> = {
  entry: "EN",
  traffic: "TR",
  compute: "CP",
  cache: "CA",
  messaging: "MQ",
  storage: "ST",
};

function snap(value: number): number {
  return Math.round(value / 20) * 20;
}

function addAtFreeSpot(kind: WorkbenchComponentKind): void {
  const store = useWorkbenchStore.getState();
  const center = getWorkbenchCanvas()?.getViewportCenter();
  if (!center) {
    store.addNode(kind);
    return;
  }
  const taken = store.document.nodes;
  let x = snap(center.x - 84);
  let y = snap(center.y - 30);
  // Nudge diagonally until the spot is free so repeated clicks do not stack.
  for (let i = 0; i < 40 && taken.some((n) => Math.abs(n.position.x - x) < 40 && Math.abs(n.position.y - y) < 40); i += 1) {
    x += 40;
    y += 40;
  }
  store.addNode(kind, { x, y });
}

export function ComponentPalette() {
  const [query, setQuery] = useState("");
  const [pendingTemplate, setPendingTemplate] = useState<string | null>(null);
  const dirty = useWorkbenchStore((s) => s.dirty);
  const hasNodes = useWorkbenchStore((s) => s.document.nodes.length > 0);
  const loadTemplate = useWorkbenchStore((s) => s.loadTemplate);

  const templates = useMemo(() => listTemplates(), []);
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const entries = listComponentCatalog().filter(
      (entry) =>
        !needle ||
        [entry.label, entry.kind, entry.summary, entry.category, CATEGORY_LABELS[entry.category]].some((text) =>
          text.toLowerCase().includes(needle)
        )
    );
    return CATEGORY_ORDER.map((category) => ({
      category,
      entries: entries.filter((entry) => entry.category === category),
    })).filter((group) => group.entries.length > 0);
  }, [query]);

  const requestTemplate = (id: string) => {
    if (dirty && hasNodes) setPendingTemplate(id);
    else loadTemplate(id);
  };

  const renderItem = (entry: ComponentCatalogEntry) => (
    <li key={entry.kind}>
      <button
        type="button"
        draggable
        data-testid={`palette-item-${entry.kind}`}
        className="wb-palette-item"
        title={`${entry.label}: click to add, or drag onto the canvas`}
        onClick={() => addAtFreeSpot(entry.kind)}
        onDragStart={(event) => {
          event.dataTransfer.setData(WORKBENCH_DRAG_TYPE, entry.kind);
          event.dataTransfer.effectAllowed = "copy";
        }}
      >
        <span className="wb-glyph" aria-hidden="true">
          {CATEGORY_CODE[entry.category]}
        </span>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>{entry.label}</span>
          <span style={{ display: "block", fontSize: 11.5, lineHeight: 1.3, color: "var(--ink-2)" }}>{entry.summary}</span>
        </span>
      </button>
    </li>
  );

  return (
    <div data-testid="workbench-palette" className="wb-palette">
      <div className="wb-micro" style={{ marginBottom: 6 }}>
        FIG. 12.1 · COMPONENTS
      </div>
      <label className="wb-micro" htmlFor="workbench-palette-search" style={{ display: "block", marginBottom: 3 }}>
        Search components
      </label>
      <input
        id="workbench-palette-search"
        data-testid="workbench-palette-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="cache, queue, gateway…"
        className="wb-input"
      />

      {groups.length === 0 && <p style={{ fontSize: 12.5, color: "var(--ink-2)" }}>No components match “{query}”.</p>}
      {groups.map((group) => (
        <section key={group.category} aria-label={CATEGORY_LABELS[group.category]} style={{ marginTop: 12 }}>
          <h3 className="wb-micro" style={{ margin: "0 0 4px", borderBottom: "1px solid var(--rule)", paddingBottom: 3 }}>
            {CATEGORY_LABELS[group.category]}
          </h3>
          <ul className="wb-list">{group.entries.map(renderItem)}</ul>
        </section>
      ))}

      <section aria-label="Templates" style={{ marginTop: 16 }}>
        <h3 className="wb-micro" style={{ margin: "0 0 4px", borderBottom: "1px solid var(--rule)", paddingBottom: 3 }}>
          Templates
        </h3>
        {pendingTemplate && (
          <div role="alertdialog" aria-label="Replace current architecture" className="wb-confirm" data-testid="wb-template-confirm">
            <p style={{ margin: "0 0 6px", fontSize: 12.5 }}>Replace the current unsaved architecture?</p>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="wb-btn"
                data-testid="wb-template-confirm-yes"
                onClick={() => {
                  loadTemplate(pendingTemplate);
                  setPendingTemplate(null);
                }}
              >
                Replace
              </button>
              <button type="button" className="wb-btn" data-testid="wb-template-confirm-no" onClick={() => setPendingTemplate(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        <ul className="wb-list">
          {templates.map((template) => (
            <li key={template.id}>
              <button
                type="button"
                data-testid={`template-${template.id}`}
                className="wb-palette-item"
                onClick={() => requestTemplate(template.id)}
              >
                <span className="wb-glyph" aria-hidden="true">
                  TP
                </span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>{template.name}</span>
                  <span style={{ display: "block", fontSize: 11.5, lineHeight: 1.3, color: "var(--ink-2)" }}>{template.summary}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
