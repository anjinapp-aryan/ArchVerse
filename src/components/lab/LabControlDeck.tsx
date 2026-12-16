"use client";

import React, { useEffect, useRef } from "react";
import {
  type DeckControl,
  type DeckInjection,
  type DeckTrigger,
  computeTriggerStatus,
  formatControlValue,
  isControlModified,
} from "./labDeckModel";

export interface LabControlDeckProps {
  controls: readonly DeckControl[];
  values: Record<string, number>;
  onChange: (id: string, value: number) => void;
  triggers: readonly DeckTrigger[];
  injections: readonly DeckInjection[];
  nowMs: number;
  onTrigger: (id: string) => void;
  onReset: () => void;
  highlightedControlId?: string | null;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  disabled?: boolean;
}

const SEV = { warning: "var(--flow-alert)", critical: "var(--flow-critical)" } as const;
const mono = { fontFamily: "var(--font-mono)" } as const;

function ControlRow({
  control,
  value,
  onChange,
  disabled,
  highlighted,
}: {
  control: DeckControl;
  value: number;
  onChange: (id: string, v: number) => void;
  disabled?: boolean;
  highlighted: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted && typeof window !== "undefined") {
      ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  }, [highlighted]);
  const modified = isControlModified(control, value);
  const kind = control.kind ?? "range";
  const inputId = `lab-input-${control.id}`;
  return (
    <div
      ref={ref}
      data-testid={highlighted ? `lab-highlight-${control.id}` : undefined}
      className={highlighted ? "lab-deck-pulse" : undefined}
      style={{ padding: "6px 8px", border: "1px solid var(--rule-soft)", flex: "1 1 220px", minWidth: 0 }}
    >
      <div data-testid={`lab-control-${control.id}`}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
          <label htmlFor={inputId} style={{ fontSize: 12, color: "var(--ink-2)" }}>
            {modified ? (
              <span aria-label="modified" title="Modified from default" style={{ color: "var(--flow-sync)", marginRight: 4 }}>
                ●
              </span>
            ) : null}
            {control.label}
          </label>
          <span style={{ ...mono, fontSize: 12, color: "var(--ink)" }}>{formatControlValue(control, value)}</span>
        </div>
        {kind === "toggle" ? (
          <button
            id={inputId}
            type="button"
            role="switch"
            aria-checked={value >= 0.5}
            disabled={disabled}
            onClick={() => onChange(control.id, value >= 0.5 ? 0 : 1)}
            style={{
              marginTop: 4,
              width: 40,
              height: 20,
              borderRadius: 10,
              border: "1px solid var(--rule)",
              background: value >= 0.5 ? "var(--flow-sync)" : "var(--rule-soft)",
              position: "relative",
              cursor: disabled ? "not-allowed" : "pointer",
            }}
          >
            <span
              aria-hidden
              style={{ position: "absolute", top: 2, left: value >= 0.5 ? 22 : 2, width: 14, height: 14, borderRadius: 7, background: "#fff", transition: "left 120ms" }}
            />
          </button>
        ) : kind === "select" ? (
          <select
            id={inputId}
            disabled={disabled}
            value={value}
            onChange={(e) => onChange(control.id, Number(e.target.value))}
            style={{ marginTop: 4, width: "100%", fontSize: 12 }}
          >
            {(control.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            id={inputId}
            type="range"
            min={control.min}
            max={control.max}
            step={control.step}
            value={value}
            disabled={disabled}
            aria-valuetext={formatControlValue(control, value)}
            onChange={(e) => onChange(control.id, Number(e.target.value))}
            onDoubleClick={() => onChange(control.id, control.defaultValue)}
            style={{ width: "100%", marginTop: 4 }}
          />
        )}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", ...mono, fontSize: 10, color: "var(--ink-3)" }}>
          {kind === "range" ? (
            <>
              <span>{control.min}</span>
              <span>{control.max}</span>
            </>
          ) : (
            <span />
          )}
          {modified ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(control.id, control.defaultValue)}
              aria-label={`Reset ${control.label} to default`}
              style={{ fontSize: 10, border: "none", background: "none", color: "var(--flow-sync)", cursor: "pointer", textDecoration: "underline" }}
            >
              reset
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function LabControlDeck(props: LabControlDeckProps) {
  const { controls, values, onChange, triggers, injections, nowMs, onTrigger, onReset, highlightedControlId, collapsed, onToggleCollapsed, disabled } = props;
  const statuses = triggers.map((t) => ({ t, s: computeTriggerStatus(t, injections, nowMs) }));
  const live = statuses
    .filter(({ s }) => s.state === "active")
    .map(({ t, s }) => `${t.label} active, ${Math.ceil(s.remainingMs / 1000)} seconds remaining`)
    .join(". ");
  return (
    <section
      data-testid="lab-control-deck"
      aria-label="Poke and Break controls"
      style={{ border: "1px solid var(--rule)", background: "var(--paper)", padding: "8px 12px" }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--ink)" }}>Poke &amp; Break</h3>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            data-testid="lab-reset"
            onClick={onReset}
            disabled={disabled}
            style={{ fontSize: 12, padding: "3px 10px", border: "1px solid var(--ink-2)", background: "transparent", color: "var(--ink)", cursor: disabled ? "not-allowed" : "pointer" }}
          >
            Reset System
          </button>
          {onToggleCollapsed ? (
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-expanded={!collapsed}
              style={{ fontSize: 12, padding: "3px 10px", border: "1px solid var(--rule)", background: "transparent", color: "var(--ink-2)", cursor: "pointer" }}
            >
              {collapsed ? "Expand" : "Collapse"}
            </button>
          ) : null}
        </div>
      </div>
      <div aria-live="polite" role="status" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
        {live}
      </div>
      {collapsed ? null : (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            {controls.map((c) => (
              <ControlRow
                key={c.id}
                control={c}
                value={values[c.id] ?? c.defaultValue}
                onChange={onChange}
                disabled={disabled}
                highlighted={highlightedControlId === c.id}
              />
            ))}
          </div>
          {triggers.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
              {statuses.map(({ t, s }) => {
                const color = SEV[t.severity];
                const busy = s.state !== "ready";
                const highlighted = highlightedControlId === t.id;
                return (
                  <span
                    key={t.id}
                    data-testid={highlighted ? `lab-highlight-${t.id}` : undefined}
                    className={highlighted ? "lab-deck-pulse" : undefined}
                    style={{ display: "flex", flex: "1 1 140px" }}
                  >
                  <button
                    type="button"
                    data-testid={`lab-chaos-${t.id}`}
                    data-state={s.state}
                    disabled={disabled || busy}
                    title={t.description}
                    onClick={() => onTrigger(t.id)}
                    style={{
                      position: "relative",
                      overflow: "hidden",
                      flex: "1 1 auto",
                      padding: "8px 10px",
                      fontSize: 13,
                      fontWeight: 600,
                      color: busy ? "var(--ink-3)" : "#fff",
                      background: busy ? "var(--rule-soft)" : color,
                      border: `1px solid ${color}`,
                      cursor: busy || disabled ? "not-allowed" : "pointer",
                    }}
                  >
                    {t.label}
                    {s.state === "active" ? (
                      <span style={{ ...mono, marginLeft: 6, fontSize: 11, color }}>
                        {(s.remainingMs / 1000).toFixed(1)}s{s.activeCount > 1 ? ` ×${s.activeCount}` : ""}
                      </span>
                    ) : null}
                    {s.state === "cooldown" ? (
                      <>
                        <span style={{ ...mono, marginLeft: 6, fontSize: 11 }}>cooldown {(s.remainingMs / 1000).toFixed(1)}s</span>
                        <span
                          aria-hidden
                          style={{ position: "absolute", left: 0, bottom: 0, height: 3, width: `${Math.round(s.cooldownProgress * 100)}%`, background: color }}
                        />
                      </>
                    ) : null}
                  </button>
                  </span>
                );
              })}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
