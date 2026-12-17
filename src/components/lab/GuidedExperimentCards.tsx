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
    <section aria-label="Try this" className="lab-exp-list">
      <h3 className="lab-deck-group-title" style={{ margin: 0 }}>
        Guided experiments
      </h3>
      {experiments.map((e) => {
        const active = e.id === activeExperimentId;
        return (
          <article key={e.id} data-testid={`lab-experiment-${e.id}`} data-active={active ? "true" : "false"} className="lab-exp-card">
            <button type="button" onClick={() => onSelect(e.id)} aria-pressed={active} className="lab-exp-select">
              <span className="lab-exp-title">
                {e.title}
                {active ? <span className="lab-exp-flag">▶ Selected</span> : null}
              </span>
              <span className="lab-exp-text">{e.instruction}</span>
              <span className="lab-exp-expect">Expect: {e.expectedOutcome}</span>
            </button>
            {onRun ? (
              <button type="button" onClick={() => onRun(e.id)} className="lab-exp-run">
                Run vs baseline
              </button>
            ) : null}
          </article>
        );
      })}
    </section>
  );
}
