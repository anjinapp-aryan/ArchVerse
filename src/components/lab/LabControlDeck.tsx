"use client";

import React, { useEffect, useId, useRef } from "react";
import {
  type DeckControl,
  type DeckInjection,
  type DeckTrigger,
  computeTriggerStatus,
  countModified,
  formatBaseValue,
  formatControlValue,
  isControlModified,
  summarizeDeck,
  triggerTiming,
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
  /** Compact state: header with one-line summary only. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  disabled?: boolean;
  /**
   * Whether Reset has anything to do. Defaults to "a parameter is modified or
   * an incident exists"; hosts whose reset also clears other state (e.g. the
   * /labs clock and comparison toggles) pass true.
   */
  canReset?: boolean;
}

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
  const descId = control.description ? `${inputId}-desc` : undefined;
  const valueText = formatControlValue(control, value);
  return (
    <div
      ref={ref}
      data-testid={highlighted ? `lab-highlight-${control.id}` : undefined}
      className={highlighted ? "lab-deck-pulse" : undefined}
      style={{ minWidth: 0 }}
    >
      <div data-testid={`lab-control-${control.id}`} className="lab-deck-row" data-modified={modified ? "true" : "false"}>
        <div className="lab-deck-row-top">
          <label htmlFor={inputId} className="lab-deck-label">
            {control.label}
          </label>
          <span className="lab-deck-value" aria-hidden={kind === "range" ? true : undefined}>
            {valueText}
          </span>
        </div>
        {kind === "toggle" ? (
          <button
            id={inputId}
            type="button"
            role="switch"
            aria-checked={value >= 0.5}
            aria-describedby={descId}
            disabled={disabled}
            onClick={() => onChange(control.id, value >= 0.5 ? 0 : 1)}
            className="lab-deck-switch"
          >
            {value >= 0.5 ? "ON" : "OFF"}
          </button>
        ) : kind === "select" ? (
          <select
            id={inputId}
            disabled={disabled}
            value={value}
            aria-describedby={descId}
            onChange={(e) => onChange(control.id, Number(e.target.value))}
            className="lab-deck-select"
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
            aria-valuetext={valueText}
            aria-describedby={descId}
            onChange={(e) => onChange(control.id, Number(e.target.value))}
            onDoubleClick={() => onChange(control.id, control.defaultValue)}
            className="lab-deck-range"
          />
        )}
        {control.description ? (
          <p id={descId} className="lab-deck-desc">
            {control.description}
          </p>
        ) : null}
        <div className="lab-deck-meta">
          <span>{formatBaseValue(control)}</span>
          {kind === "range" ? (
            <span>
              {control.min}–{control.max}
            </span>
          ) : null}
          {modified ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span className="lab-deck-mod">
                <span aria-hidden="true">● </span>modified
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(control.id, control.defaultValue)}
                aria-label={`Reset ${control.label} to default`}
                className="lab-deck-link"
              >
                reset
              </button>
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function LabControlDeck(props: LabControlDeckProps) {
  const { controls, values, onChange, triggers, injections, nowMs, onTrigger, onReset, highlightedControlId, collapsed, onToggleCollapsed, disabled, canReset } = props;
  const bodyId = useId();
  const statuses = triggers.map((t) => ({ t, s: computeTriggerStatus(t, injections, nowMs) }));
  const live = statuses
    .filter(({ s }) => s.state === "active")
    .map(({ t }) => `${t.label} active`)
    .join(". ");
  const modifiedCount = countModified(controls, values);
  const incidentCount = statuses.reduce((n, { s }) => n + s.activeCount, 0);
  const dirty = modifiedCount > 0 || incidentCount > 0 || injections.length > 0;
  const summary = summarizeDeck(modifiedCount, incidentCount);
  const resettable = canReset ?? dirty;
  return (
    <section data-testid="lab-control-deck" aria-label="Poke and Break controls" className="lab-deck">
      <div className="lab-deck-head">
        <h3 className="lab-deck-title">Poke &amp; Break</h3>
        <span className="lab-deck-summary" data-testid="lab-deck-summary" data-dirty={dirty ? "true" : "false"}>
          {summary}
        </span>
        <div className="lab-deck-actions">
          <button
            type="button"
            data-testid="lab-reset"
            onClick={() => {
              if (resettable) onReset();
            }}
            disabled={disabled}
            aria-disabled={resettable ? undefined : true}
            title={resettable ? "Reset all controls and incidents to baseline" : "Nothing to reset"}
            className="lab-deck-btn"
          >
            Reset System
          </button>
          {onToggleCollapsed ? (
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-expanded={!collapsed}
              aria-controls={bodyId}
              className="lab-deck-btn lab-deck-btn--quiet"
            >
              {collapsed ? "Expand" : "Collapse"}
            </button>
          ) : null}
        </div>
      </div>
      <div aria-live="polite" role="status" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
        {live}
      </div>
      {collapsed ? (
        <p className="lab-deck-compact" data-testid="lab-deck-compact-summary">
          {controls.length} parameter{controls.length === 1 ? "" : "s"} · {triggers.length} fault{triggers.length === 1 ? "" : "s"} · {summary}
        </p>
      ) : null}
      <div id={bodyId} className="lab-deck-body" hidden={collapsed ? true : undefined}>
        {collapsed ? null : (
          <>
            {controls.length > 0 ? (
              <section className="lab-deck-group" aria-label="Parameters">
                <h4 className="lab-deck-group-title">Parameters</h4>
                <div className="lab-deck-grid">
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
              </section>
            ) : null}
            {triggers.length > 0 ? (
              <section className="lab-deck-group lab-deck-group--fault" aria-label="Fault injection">
                <h4 className="lab-deck-group-title">
                  <span aria-hidden>⚠ </span>Fault injection
                </h4>
                <div className="lab-deck-grid">
                  {statuses.map(({ t, s }) => {
                    const busy = s.state !== "ready";
                    const highlighted = highlightedControlId === t.id;
                    const timing = triggerTiming(t);
                    const timingId = `lab-timing-${t.id}`;
                    const descId = `lab-desc-${t.id}`;
                    return (
                      <span
                        key={t.id}
                        data-testid={highlighted ? `lab-highlight-${t.id}` : undefined}
                        className={highlighted ? "lab-deck-pulse" : undefined}
                        style={{ display: "flex", minWidth: 0 }}
                      >
                        <span className="lab-deck-trigger-card" style={{ flex: "1 1 auto" }}>
                          <button
                            type="button"
                            data-testid={`lab-chaos-${t.id}`}
                            data-state={s.state}
                            disabled={disabled}
                            aria-disabled={busy ? true : undefined}
                            aria-describedby={t.description ? `${descId} ${timingId}` : timingId}
                            onClick={() => {
                              if (!busy) onTrigger(t.id);
                            }}
                            className="lab-deck-trigger"
                          >
                            <span className="lab-deck-trigger-name">
                              <span className="lab-deck-sev" data-severity={t.severity}>
                                {t.severity === "critical" ? "CRIT" : "WARN"}
                              </span>
                              {t.label}
                            </span>
                            <span className="lab-deck-trigger-state">
                              {s.state === "ready"
                                ? "Ready · click to inject"
                                : s.state === "active"
                                  ? `Running · ${(s.remainingMs / 1000).toFixed(1)}s left${s.activeCount > 1 ? ` ×${s.activeCount}` : ""}`
                                  : `Cooling down · ${(s.remainingMs / 1000).toFixed(1)}s`}
                            </span>
                            {s.state === "cooldown" ? (
                              <span aria-hidden className="lab-deck-trigger-bar" style={{ width: `${Math.round(s.cooldownProgress * 100)}%` }} />
                            ) : null}
                          </button>
                          {t.description ? (
                            <span id={descId} className="sr-only">
                              {t.description}
                            </span>
                          ) : null}
                          <dl id={timingId} className="lab-deck-timing">
                            <div>
                              <dt>Duration</dt>
                              <dd>{timing.duration}</dd>
                            </div>
                            <div>
                              <dt>Cooldown</dt>
                              <dd>{timing.cooldown}</dd>
                            </div>
                          </dl>
                        </span>
                      </span>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
