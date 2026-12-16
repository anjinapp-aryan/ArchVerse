import React from "react";

export interface DeckExperiment {
  readonly id: string;
  readonly title: string;
  readonly instruction: string;
  readonly expectedOutcome: string;
}

export interface GuidedExperimentCardsProps {
  experiments: readonly DeckExperiment[];
  activeExperimentId?: string | null;
  onSelect: (id: string) => void;
  onRun?: (id: string) => void;
}

export function GuidedExperimentCards({ experiments, activeExperimentId, onSelect, onRun }: GuidedExperimentCardsProps) {
  return (
    <section aria-label="Try this" style={{ display: "grid", gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--ink-3)" }}>Try this</h3>
      {experiments.map((e) => {
        const active = e.id === activeExperimentId;
        return (
          <article
            key={e.id}
            data-testid={`lab-experiment-${e.id}`}
            data-active={active ? "true" : "false"}
            style={{
              border: `1px solid ${active ? "var(--flow-sync)" : "var(--rule)"}`,
              background: active ? "rgba(37,99,235,0.05)" : "var(--paper)",
              padding: "8px 10px",
            }}
          >
            <button
              type="button"
              onClick={() => onSelect(e.id)}
              aria-pressed={active}
              style={{ all: "unset", cursor: "pointer", display: "block", width: "100%" }}
            >
              <strong style={{ fontSize: 13, color: "var(--ink)" }}>{e.title}</strong>
              <span style={{ display: "block", fontSize: 12, color: "var(--ink-2)", marginTop: 2 }}>{e.instruction}</span>
              <span style={{ display: "block", fontSize: 12, color: "var(--ink-3)", marginTop: 2 }}>
                Expect: {e.expectedOutcome}
              </span>
            </button>
            {onRun ? (
              <button
                type="button"
                onClick={() => onRun(e.id)}
                style={{ marginTop: 6, fontSize: 12, padding: "3px 8px", border: "1px solid var(--flow-sync)", color: "var(--flow-sync)", background: "transparent", cursor: "pointer" }}
              >
                Run vs baseline
              </button>
            ) : null}
          </article>
        );
      })}
    </section>
  );
}
