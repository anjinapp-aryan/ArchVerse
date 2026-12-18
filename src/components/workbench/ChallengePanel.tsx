"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  assessChallenge,
  getChallenge,
  getTieredHintsForChallenge,
  instantiateChallengeStarter,
  primaryScenarioWorkload,
  synthesizeLearnerFeedback,
} from "@/engine/challenges";
import type {
  AssessmentResult,
  ChallengeDefinition,
  CriterionResult,
  CriterionStatus,
} from "@/engine/challenges/challengeTypes";
import { parseArchitectureDocument } from "@/engine/workbench/serialization";
import { createWorkbenchId, useWorkbenchStore, type WorkbenchSessionContext } from "@/state/useWorkbenchStore";
import { getChallengeAttempt, submitChallengeAttempt } from "@/components/challenges/challengeApi";
import { BASIS_LABEL, CRITERION_STATUS_LABEL, DIMENSION_LABEL, formatDate, lessonHref } from "@/components/challenges/challengeDisplay";

export interface ChallengePanelProps {
  readonly challengeId: string;
  readonly attemptId?: string | null;
  readonly open: boolean;
  readonly onToggle: () => void;
}

type ResultSource = "preview" | "saved";
interface ShownResult {
  readonly result: AssessmentResult;
  readonly documentSnapshot: unknown;
  readonly source: ResultSource;
  readonly attemptId?: string;
  readonly createdAtIso?: string;
}

function fmt(value: number | string | null | undefined, unit?: string): string {
  if (value === null || value === undefined) return "n/a";
  if (typeof value === "number") return `${Number.isInteger(value) ? value : Number(value.toFixed(3))}${unit ? ` ${unit}` : ""}`;
  return `${value}${unit ? ` ${unit}` : ""}`;
}

function newStarter(challenge: ChallengeDefinition) {
  return instantiateChallengeStarter(challenge, { id: createWorkbenchId(), nowIso: new Date().toISOString() });
}

function applyChallengeWorkload(challenge: ChallengeDefinition): void {
  useWorkbenchStore.getState().setFlowWorkload(primaryScenarioWorkload(challenge), { replace: true });
}

function CriterionCard({ criterion, onSelectNode }: { readonly criterion: CriterionResult; readonly onSelectNode: (id: string) => void }) {
  return (
    <li
      data-testid={`wb-challenge-criterion-${criterion.criterionId}`}
      data-status={criterion.status}
      className="wb-challenge-criterion"
    >
      <div className="wb-challenge-crit-head">
        <strong>{criterion.title}</strong>
        <span className="wb-challenge-badge" data-status={criterion.status}>{CRITERION_STATUS_LABEL[criterion.status]}</span>
        <span className="wb-challenge-badge" data-basis={criterion.basis}>{BASIS_LABEL[criterion.basis]}</span>
        <span className="wb-micro">{DIMENSION_LABEL[criterion.dimension] ?? criterion.dimension} · {criterion.earned}/{criterion.weight} pts{criterion.required ? " · required" : ""}</span>
      </div>
      <p className="wb-note">
        <span className="wb-micro">Rule </span>{criterion.rule}
        <br />
        <span className="wb-micro">Observed </span><span className="wb-challenge-mono">{fmt(criterion.observed)}</span>
      </p>
      <p className="wb-note">{criterion.explanation}</p>
      {criterion.evidence.length > 0 && (
        <ul className="wb-plain-list wb-challenge-evidence" aria-label="Evidence">
          {criterion.evidence.map((e, i) => (
            <li key={`${e.metric}-${e.componentId ?? ""}-${i}`} className="wb-challenge-mono">
              {e.label}: {fmt(e.value, e.unit)}
              {e.threshold !== undefined ? ` (threshold ${fmt(e.threshold, e.unit)})` : ""} [{e.source}]
            </li>
          ))}
        </ul>
      )}
      {criterion.componentIds.length > 0 && (
        <div className="wb-challenge-components">
          <span className="wb-micro">Affected </span>
          {criterion.componentIds.map((id) => (
            <button
              key={id}
              type="button"
              className="wb-btn"
              data-testid={`wb-challenge-component-${id}`}
              aria-label={`Select component ${id} on the canvas`}
              onClick={() => onSelectNode(id)}
            >
              {id}
            </button>
          ))}
        </div>
      )}
      {criterion.status !== "passed" && criterion.suggestion && (
        <p className="wb-note wb-challenge-suggestion">
          <strong>Next step: </strong>
          {criterion.suggestion}
          {criterion.lessonRef && (
            <>
              {" "}
              <Link href={lessonHref(criterion.lessonRef)} className="wb-link">Review lesson</Link>
            </>
          )}
        </p>
      )}
    </li>
  );
}

function ResultView({
  challenge,
  shown,
  hintsUsed,
  onSelectNode,
}: {
  readonly challenge: ChallengeDefinition;
  readonly shown: ShownResult;
  readonly hintsUsed: number;
  readonly onSelectNode: (id: string) => void;
}) {
  const { result } = shown;
  const [showReference, setShowReference] = useState(false);
  const feedback = useMemo(
    () => synthesizeLearnerFeedback(challenge, shown.documentSnapshot, result, hintsUsed),
    [challenge, shown.documentSnapshot, result, hintsUsed]
  );
  const groups: ReadonlyArray<readonly [CriterionStatus, string]> = [
    ["failed", "Failed"],
    ["passed", "Passed"],
    ["unsupported", "Not evaluable by this model"],
  ];
  return (
    <div data-testid="wb-challenge-result" data-passed={String(result.passed)} data-source={shown.source} data-status={result.status} className="wb-challenge-result">
      <p className="wb-micro">
        {shown.source === "preview" ? "Preview — not saved" : `Saved attempt${shown.createdAtIso ? ` · ${formatDate(shown.createdAtIso)}` : ""}`}
        {" · "}
        <span className="wb-challenge-mono">{result.assessmentVersion}</span>
      </p>
      <div className="wb-challenge-scoreline">
        <span data-testid="wb-challenge-score" className="wb-challenge-score">
          {result.score === null ? "n/a" : result.score}
          <span className="wb-micro"> / 100</span>
        </span>
        <span className="wb-challenge-badge" data-status={result.passed ? "passed" : "failed"}>
          {result.status === "invalid" ? "Invalid design" : result.passed ? `Passed (pass mark ${result.passScore})` : `Not yet passing (pass mark ${result.passScore})`}
        </span>
      </div>

      {result.status === "invalid" && (
        <ul className="wb-plain-list" aria-label="Validation errors">
          {result.validationIssues.map((issue, i) => (
            <li key={`${issue.code}-${i}`} className="wb-note">{issue.severity}: {issue.message}</li>
          ))}
        </ul>
      )}

      {result.dimensions.length > 0 && (
        <ul className="wb-plain-list wb-challenge-dims" aria-label="Dimension scores">
          {result.dimensions.map((d) => (
            <li key={d.dimension} data-testid={`wb-challenge-dimension-${d.dimension}`}>
              <span className="wb-micro">{DIMENSION_LABEL[d.dimension] ?? d.dimension}</span>{" "}
              <span className="wb-challenge-mono">{d.score === null ? "n/a" : `${d.score}`} ({d.earned}/{d.possible})</span>
            </li>
          ))}
        </ul>
      )}

      {/* Intelligent Learner Feedback & Explainable Score Rationale */}
      <section
        data-testid="wb-challenge-feedback"
        aria-label="Architect Feedback and Score Rationale"
        className="wb-card"
        style={{ padding: 10, marginTop: 8, marginBottom: 8 }}
      >
        <h3 className="wb-micro-label" style={{ marginTop: 0 }}>Architect Feedback</h3>
        <p className="wb-note" style={{ fontWeight: 600 }}>{feedback.headline}</p>
        <p className="wb-micro">{feedback.hintUsageNote}</p>

        {feedback.dimensionTable.length > 0 && (
          <div style={{ overflowX: "auto", marginTop: 8 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--rule)" }}>
                  <th scope="col" style={{ textAlign: "left", padding: "4px 6px" }}>Dimension</th>
                  <th scope="col" style={{ textAlign: "left", padding: "4px 6px" }}>Result</th>
                  <th scope="col" style={{ textAlign: "left", padding: "4px 6px" }}>Reason</th>
                </tr>
              </thead>
              <tbody>
                {feedback.dimensionTable.map((row) => (
                  <tr key={row.dimension} style={{ borderBottom: "1px solid var(--rule-soft)" }}>
                    <td style={{ padding: "4px 6px", fontWeight: 600 }}>{row.label}</td>
                    <td style={{ padding: "4px 6px", fontFamily: "var(--font-mono)" }}>
                      {row.rating} {row.score !== null ? `(${row.score})` : ""}
                    </td>
                    <td style={{ padding: "4px 6px" }}>{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
          {feedback.whatDoneWell.length > 0 && (
            <div>
              <strong className="wb-micro-label">What you did right</strong>
              <ul className="wb-challenge-list">
                {feedback.whatDoneWell.slice(0, 4).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {feedback.missingOrIncorrect.length > 0 && (
            <div>
              <strong className="wb-micro-label">What is missing or needs attention</strong>
              <ul className="wb-challenge-list">
                {feedback.missingOrIncorrect.slice(0, 4).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <strong className="wb-micro-label">How to improve &amp; study next</strong>
            <ul className="wb-challenge-list">
              {feedback.howToImprove.slice(0, 3).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            {feedback.studyNext.length > 0 && (
              <p className="wb-note" style={{ marginBottom: 0 }}>
                {feedback.studyNext.map((s) => (
                  <span key={s.ref.lessonId} style={{ marginRight: 10 }}>
                    <Link href={lessonHref(s.ref)} className="wb-link">
                      Study: {s.title}
                    </Link>{" "}
                    ({s.why})
                  </span>
                ))}
              </p>
            )}
          </div>
        </div>

        {/* Post-submission Reference Solution Comparison */}
        {feedback.referenceComparison?.available && (
          <div style={{ marginTop: 8, borderTop: "1px solid var(--rule-soft)", paddingTop: 8 }}>
            <button
              type="button"
              className="wb-btn"
              data-testid="wb-reference-compare-toggle"
              aria-expanded={showReference}
              aria-controls="wb-reference-comparison"
              onClick={() => setShowReference((v) => !v)}
            >
              {showReference ? "Hide Reference Solution Comparison" : "Compare with Reference Solution"}
            </button>
            {showReference && (
              <div id="wb-reference-comparison" data-testid="wb-reference-comparison" style={{ marginTop: 8 }}>
                <p className="wb-note" style={{ fontWeight: 600 }}>
                  {feedback.referenceComparison.alternativeAssessmentNote}
                  {feedback.referenceComparison.referenceScore !== null
                    ? ` (Reference score: ${feedback.referenceComparison.referenceScore}/100)`
                    : ""}
                </p>
                {feedback.referenceComparison.referenceSummary && (
                  <p className="wb-note">{feedback.referenceComparison.referenceSummary.summary}</p>
                )}
                {feedback.referenceComparison.similarities.length > 0 && (
                  <div>
                    <strong className="wb-micro-label">Similarities</strong>
                    <ul className="wb-challenge-list">
                      {feedback.referenceComparison.similarities.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {feedback.referenceComparison.differences.length > 0 && (
                  <div>
                    <strong className="wb-micro-label">Differences</strong>
                    <ul className="wb-challenge-list">
                      {feedback.referenceComparison.differences.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="wb-note" style={{ marginBottom: 0 }}>
                  <strong>Trade-off to consider:</strong> {feedback.referenceComparison.nextTimeConsideration}
                </p>
              </div>
            )}
          </div>
        )}
      </section>

      {groups.map(([status, label]) => {
        const items = result.criteria.filter((c) => c.status === status);
        if (items.length === 0) return null;
        return (
          <section key={status} aria-label={`${label} criteria`}>
            <h3 className="wb-micro-label">{label} ({items.length})</h3>
            <ul className="wb-plain-list">
              {items.map((c) => (
                <CriterionCard key={c.criterionId} criterion={c} onSelectNode={onSelectNode} />
              ))}
            </ul>
          </section>
        );
      })}

      {result.warnings.length > 0 && (
        <ul className="wb-plain-list" aria-label="Warnings" data-testid="wb-challenge-warnings">
          {result.warnings.map((w) => (
            <li key={w} className="wb-note">Warning: {w}</li>
          ))}
        </ul>
      )}

      {result.runs.length > 0 && (
        <details className="wb-challenge-runs">
          <summary className="wb-micro">Run fingerprints ({result.runs.length})</summary>
          <ul className="wb-plain-list">
            {result.runs.map((r, i) => (
              <li key={`${r.scenarioId}-${r.faultTargetId ?? ""}-${i}`} className="wb-challenge-mono">
                {r.scenarioId}{r.faultTargetId ? ` / kill ${r.faultTargetId}` : ""}: {r.fingerprint} ({r.status}, {r.simulatedMs} ms)
              </li>
            ))}
          </ul>
          <p className="wb-note wb-challenge-mono">document {result.documentFingerprint} · engine {result.engineVersion} · intelligence {result.intelligenceVersion}</p>
        </details>
      )}
    </div>
  );
}

function matchesChallengeContext(
  context: WorkbenchSessionContext | null,
  challengeId: string,
  attemptId: string | null
): boolean {
  return (
    context?.kind === "challenge" &&
    context.challengeId === challengeId &&
    context.attemptId === attemptId
  );
}

export function ChallengePanel({ challengeId, attemptId = null, open, onToggle }: ChallengePanelProps) {
  const challenge = getChallenge(challengeId);
  const normalizedAttemptId = attemptId ?? null;
  const [shown, setShown] = useState<ShownResult | null>(null);
  const [busy, setBusy] = useState<"check" | "submit" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hintsShown, setHintsShown] = useState(0);
  const [ready, setReady] = useState(false);
  const submitting = useRef(false);

  // Load the starter (or a past attempt's document) once per challenge session,
  // preserving in-memory unsaved edits if the learner navigates away and returns.
  useEffect(() => {
    if (!challenge) return;
    if (matchesChallengeContext(useWorkbenchStore.getState().sessionContext, challenge.id, normalizedAttemptId)) {
      setReady(true);
      return;
    }
    let cancelled = false;
    setShown(null);
    setError(null);
    setMessage(null);
    setHintsShown(0);
    setReady(false);
    const challengeContext: WorkbenchSessionContext = {
      kind: "challenge",
      challengeId: challenge.id,
      attemptId: normalizedAttemptId,
    };
    const loadStarter = (note?: string) => {
      useWorkbenchStore.getState().loadDocument(newStarter(challenge), {
        persisted: false,
        context: challengeContext,
      });
      applyChallengeWorkload(challenge);
      if (note) setMessage(note);
      setReady(true);
    };
    if (!normalizedAttemptId) {
      loadStarter();
      return;
    }
    getChallengeAttempt(challenge.id, normalizedAttemptId)
      .then((attempt) => {
        if (cancelled) return;
        const parsed = parseArchitectureDocument(attempt.document);
        if (!parsed.ok) {
          loadStarter("That attempt's design could not be read. Loaded the starter instead.");
          return;
        }
        useWorkbenchStore.getState().loadDocument(
          { ...parsed.doc, id: createWorkbenchId() },
          { persisted: false, context: challengeContext }
        );
        applyChallengeWorkload(challenge);
        setShown({ result: attempt.result, documentSnapshot: parsed.doc, source: "saved", attemptId: attempt.attemptId, createdAtIso: attempt.createdAtIso });
        setMessage("Loaded the design from a previous attempt. Edit it and submit again to retry.");
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) loadStarter("Could not load that attempt. Loaded the starter instead.");
      });
    return () => {
      cancelled = true;
    };
  }, [challenge, normalizedAttemptId]);

  const selectNode = useCallback((id: string) => {
    useWorkbenchStore.getState().select({ type: "node", id });
  }, []);

  if (!challenge) return null;

  const check = () => {
    setBusy("check");
    setError(null);
    setMessage(null);
    // Yield so the "checking" state paints before the synchronous simulation runs.
    setTimeout(() => {
      try {
        const snapshot = useWorkbenchStore.getState().document;
        const result = assessChallenge(challenge, snapshot);
        setShown({ result, documentSnapshot: snapshot, source: "preview" });
      } catch (e) {
        setError(e instanceof Error ? e.message : "The preview failed.");
      } finally {
        setBusy(null);
      }
    }, 30);
  };

  const submit = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy("submit");
    setError(null);
    setMessage(null);
    try {
      const snapshot = useWorkbenchStore.getState().document;
      const res = await submitChallengeAttempt(challenge.id, snapshot);
      setShown({ result: res.attempt.result, documentSnapshot: snapshot, source: "saved", attemptId: res.attempt.attemptId, createdAtIso: res.attempt.createdAtIso });
      setMessage(`Attempt saved. Best score: ${res.progress.bestScore ?? "n/a"}.`);
    } catch (e) {
      const status = (e as { status?: number }).status;
      setError(
        status === 429
          ? "Too many submissions in a short time. Wait a moment and submit again."
          : status === 413
            ? "The architecture is too large to submit."
            : e instanceof Error
              ? e.message
              : "Submission failed."
      );
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  };

  const retry = () => {
    setShown(null);
    setError(null);
    setMessage("Result cleared. Your current design is kept; adjust it and check or submit again.");
  };

  const reset = () => {
    const state = useWorkbenchStore.getState();
    if (state.dirty && !window.confirm("Replace your current design with the starter? Unsaved edits will be lost.")) return;
    state.loadDocument(newStarter(challenge), {
      persisted: false,
      context: { kind: "challenge", challengeId: challenge.id, attemptId: normalizedAttemptId },
    });
    applyChallengeWorkload(challenge);
    setShown(null);
    setHintsShown(0);
    setError(null);
    setMessage("Reset to the starter design.");
  };

  return (
    <section data-testid="wb-challenge-panel" data-challenge-id={challenge.id} data-ready={ready} data-open={open} className="wb-challenge" aria-label="Challenge">
      <button
        type="button"
        className="wb-btn wb-challenge-toggle"
        aria-expanded={open}
        aria-controls="wb-challenge-body"
        data-testid="wb-challenge-toggle"
        onClick={onToggle}
      >
        <span className="wb-micro">Challenge</span> <strong>{challenge.title}</strong> {open ? "▾ Collapse" : "▸ Expand"}
      </button>
      <div id="wb-challenge-body" className="wb-challenge-body" hidden={!open}>
        <div className="wb-challenge-brief">
          <p className="wb-note">{challenge.objective}</p>
          <h3 className="wb-micro-label">Requirements</h3>
          <ul className="wb-challenge-list">
            {challenge.requirements.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {(() => {
            const tieredHints = getTieredHintsForChallenge(challenge);
            return tieredHints.length > 0 ? (
              <div>
                {tieredHints.slice(0, hintsShown).map((h, i) => (
                  <p key={h.text} className="wb-note" data-testid={`wb-hint-tier-${h.tier}`}>
                    <strong>Hint {i + 1} ({h.tierLabel}):</strong> {h.text}
                  </p>
                ))}
                {hintsShown < tieredHints.length && (
                  <button type="button" className="wb-btn" aria-expanded={hintsShown > 0} data-testid="wb-challenge-hint" onClick={() => setHintsShown((n) => n + 1)}>
                    {hintsShown === 0 ? "Show Hint 1 (Conceptual)" : `Show Hint ${hintsShown + 1} (${tieredHints[hintsShown]?.tierLabel})`}
                  </button>
                )}
              </div>
            ) : null;
          })()}
          <p className="wb-note">
            <Link href={`/challenges/${challenge.id}`} className="wb-link" data-testid="wb-challenge-back">Back to challenge</Link>
          </p>
        </div>

        <div className="wb-challenge-work">
          <p className="wb-note">
            Scoring uses the challenge&apos;s fixed scenarios, not the client workload in the dock. The dock starts with the primary scenario so you can inspect the same behavior.
          </p>
          <div className="wb-challenge-actions">
            <button type="button" className="wb-btn" data-testid="wb-challenge-check" disabled={busy !== null || !ready} onClick={check}>
              {busy === "check" ? "Checking…" : "Check design (preview)"}
            </button>
            <button type="button" className="wb-btn wb-challenge-primary" data-testid="wb-challenge-submit" disabled={busy !== null || !ready} onClick={() => void submit()}>
              {busy === "submit" ? "Submitting…" : "Submit for assessment"}
            </button>
            <button type="button" className="wb-btn" data-testid="wb-challenge-retry" disabled={busy !== null || shown === null} onClick={retry}>
              Retry
            </button>
            <button type="button" className="wb-btn" data-testid="wb-challenge-reset" disabled={busy !== null || !ready} onClick={reset}>
              Reset to starter
            </button>
          </div>
          <div role="status" aria-live="polite" data-testid="wb-challenge-status" className="wb-note">
            {busy === "check" ? "Checking the design against the challenge scenarios…" : busy === "submit" ? "Submitting and assessing…" : message}
          </div>
          {error && (
            <div role="alert" data-testid="wb-challenge-error" className="wb-note wb-challenge-error">{error}</div>
          )}
          {shown && <ResultView challenge={challenge} shown={shown} hintsUsed={hintsShown} onSelectNode={selectNode} />}
        </div>
      </div>
    </section>
  );
}
