"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FLOW_ENGINE_VERSION } from "@/engine/simulation/flow/flowTypes";
import {
  EXPERIMENT_LIMITS,
  EXPERIMENT_SCHEMA_VERSION,
  newExperimentId,
  parseExperimentJson,
  parseExperimentRecord,
  serializeExperiment,
  type ExperimentListItem,
  type ExperimentRecord,
  type ReplayVerdict,
} from "@/engine/workbench/experiments";
import type { FlowFault } from "@/engine/simulation/flow/flowTypes";
import { createWorkbenchId, useWorkbenchStore } from "@/state/useWorkbenchStore";
import type { DockData } from "./flowDockTypes";
import { deleteExperiment, getExperiment, listExperiments, saveExperiment } from "./experimentApi";
import { executeSide } from "./flowRuns";
import { Badge, Heading, Note, mono } from "./flowUi";
import { REPLAY_LABEL, combineVerdicts, fmtMs, fmtPct, replayVerdict, summarizeRun } from "./flowView";

interface ReplayState {
  readonly verdict: ReplayVerdict;
  readonly detail: string;
  readonly experimentName: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function download(filename: string, text: string): void {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = globalThis.document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  globalThis.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "experiment";
}

export function ExperimentsTab({ data, active }: { readonly data: DockData; readonly active: boolean }) {
  const rawDoc = useWorkbenchStore((s) => s.document);
  const baselineDoc = useWorkbenchStore((s) => s.comparisonBaseline);

  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [savedId, setSavedId] = useState<string | null>(null);
  const [items, setItems] = useState<readonly ExperimentListItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ readonly kind: "ok" | "error"; readonly text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [importError, setImportError] = useState<readonly string[] | null>(null);
  const [replay, setReplay] = useState<ReplayState | null>(null);
  const [pendingOpen, setPendingOpen] = useState<{ readonly record: ExperimentRecord; readonly imported: boolean } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  // Sequence list requests so a slow, older response never overwrites a newer one.
  const listSeq = useRef(0);
  const loadedOnce = useRef(false);
  const refresh = useCallback(async () => {
    const seq = ++listSeq.current;
    try {
      const list = await listExperiments();
      if (seq !== listSeq.current) return;
      setItems(list);
      setListError(null);
      loadedOnce.current = true;
    } catch (error) {
      if (seq !== listSeq.current) return;
      setListError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    // Retries on the next activation if the first load failed.
    if (active && !loadedOnce.current) void refresh();
  }, [active, refresh]);

  const effectiveName = name.trim() || `${rawDoc.name} experiment`;

  /** Builds the record from the current setup; runs each side once for its summary. */
  const buildRecord = (): { readonly record: ExperimentRecord } | { readonly error: string } => {
    const hasBaseline = baselineDoc !== null;
    const variantDoc = hasBaseline || data.doc !== rawDoc ? data.doc : null;
    const baseline = baselineDoc ?? rawDoc;
    const baseOutcome = executeSide(baseline, data.workload, data.faults);
    if (!baseOutcome.ok) return { error: `The baseline cannot be simulated: ${baseOutcome.reasons.join(" ")}` };
    const variantOutcome = variantDoc ? executeSide(variantDoc, data.workload, data.faults) : null;
    if (variantOutcome && !variantOutcome.ok) return { error: `The variant cannot be simulated: ${variantOutcome.reasons.join(" ")}` };
    const nowIso = new Date().toISOString();
    const id = savedId ?? newExperimentId(`${effectiveName}-${nowIso}`);
    const candidate = {
      schemaVersion: EXPERIMENT_SCHEMA_VERSION,
      id,
      name: effectiveName.slice(0, EXPERIMENT_LIMITS.maxNameLength),
      notes: notes.slice(0, EXPERIMENT_LIMITS.maxNotesLength),
      engineVersion: FLOW_ENGINE_VERSION,
      workload: { ...data.workload },
      faults: data.faults.map((f) => ({ ...f })) as FlowFault[],
      baseline,
      ...(variantDoc ? { variant: variantDoc } : {}),
      baselineSummary: summarizeRun(baseOutcome.side.run, baseOutcome.side.report),
      ...(variantOutcome && variantOutcome.ok ? { variantSummary: summarizeRun(variantOutcome.side.run, variantOutcome.side.report) } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const parsed = parseExperimentRecord(candidate);
    if (!parsed.ok) return { error: parsed.errors.join(" ") };
    return { record: parsed.record };
  };

  const onSave = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const built = buildRecord();
      if ("error" in built) {
        setStatus({ kind: "error", text: built.error });
        return;
      }
      const stored = await saveExperiment(built.record);
      setSavedId(stored.id);
      setStatus({ kind: "ok", text: `Saved experiment "${stored.name}".` });
      await refresh();
    } catch (error) {
      setStatus({ kind: "error", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const onExportCurrent = () => {
    const built = buildRecord();
    if ("error" in built) {
      setStatus({ kind: "error", text: built.error });
      return;
    }
    download(`${slug(built.record.name)}.experiment.json`, serializeExperiment(built.record));
  };

  const onExportItem = async (id: string) => {
    try {
      const record = await getExperiment(id);
      download(`${slug(record.name)}.experiment.json`, serializeExperiment(record));
    } catch (error) {
      setStatus({ kind: "error", text: errorMessage(error) });
    }
  };

  /** Loads the record into the editor, restores workload/faults and replays it. */
  const applyRecord = (record: ExperimentRecord, imported: boolean) => {
    const store = useWorkbenchStore.getState();
    // Fresh editor id so reopening never overwrites a saved architecture of the same id.
    const editorId = createWorkbenchId();
    const primary = record.variant ?? record.baseline;
    store.loadDocument({ ...primary, id: editorId } as typeof rawDoc, { persisted: false });
    useWorkbenchStore.setState({ dirty: true });
    if (record.variant) store.setComparisonBaseline({ ...record.baseline, id: editorId } as typeof rawDoc);
    store.setFlowWorkload(record.workload, { replace: true });
    store.setFlowFaults(record.faults as readonly FlowFault[]);
    setName(record.name);
    setNotes(record.notes);
    // An imported record gets a fresh id on save, so it never overwrites an existing experiment.
    setSavedId(imported ? null : record.id);

    // Replay from the stored inputs (original documents) and compare fingerprints.
    const workload = record.workload;
    const faults = record.faults as readonly FlowFault[];
    const verdicts: ReplayVerdict[] = [];
    const parts: string[] = [];
    const baseOut = executeSide(record.baseline as typeof rawDoc, workload, faults);
    if (baseOut.ok) {
      const v = replayVerdict(record.baselineSummary, baseOut.side.run.fingerprint, record.engineVersion);
      verdicts.push(v);
      parts.push(`baseline ${REPLAY_LABEL[v].toLowerCase()}`);
    } else {
      verdicts.push("diverged");
      parts.push("baseline could not be simulated");
    }
    if (record.variant && record.variantSummary) {
      const varOut = executeSide(record.variant as typeof rawDoc, workload, faults);
      if (varOut.ok) {
        const v = replayVerdict(record.variantSummary, varOut.side.run.fingerprint, record.engineVersion);
        verdicts.push(v);
        parts.push(`variant ${REPLAY_LABEL[v].toLowerCase()}`);
      } else {
        verdicts.push("diverged");
        parts.push("variant could not be simulated");
      }
    }
    const verdict = combineVerdicts(verdicts);
    const engineNote =
      record.engineVersion !== FLOW_ENGINE_VERSION
        ? ` Recorded with engine ${record.engineVersion}; this is ${FLOW_ENGINE_VERSION}.`
        : "";
    setReplay({ verdict, detail: `${parts.join("; ")}.${engineNote}`, experimentName: record.name });
  };

  const requestOpen = (record: ExperimentRecord, imported: boolean) => {
    const state = useWorkbenchStore.getState();
    if (state.dirty && state.document.nodes.length > 0) setPendingOpen({ record, imported });
    else applyRecord(record, imported);
  };

  const onOpen = async (id: string) => {
    setBusy(true);
    setStatus(null);
    try {
      requestOpen(await getExperiment(id), false);
    } catch (error) {
      setStatus({ kind: "error", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    setStatus(null);
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = parseExperimentJson(text);
      if (!parsed.ok) {
        setImportError(parsed.errors);
        return;
      }
      requestOpen(parsed.record, true);
    } catch (error) {
      setImportError([`The file could not be imported: ${errorMessage(error)}`]);
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (id: string) => {
    setBusy(true);
    try {
      await deleteExperiment(id);
      if (savedId === id) setSavedId(null);
      setPendingDelete(null);
      await refresh();
    } catch (error) {
      setStatus({ kind: "error", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="wb-flow-experiments">
      <Note>
        An experiment stores the inputs needed to replay a run exactly: the architecture (baseline and, when you edited it, the variant), workload, seed, faults and
        engine version. Results are recomputed on open and checked against the stored fingerprint.
      </Note>

      <div className="wb-form-grid">
        <label className="wb-field">
          <span>Experiment name</span>
          <input
            className="wb-input"
            data-testid="wb-experiment-name"
            value={name}
            maxLength={EXPERIMENT_LIMITS.maxNameLength}
            placeholder={`${rawDoc.name} experiment`}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="wb-field">
          <span>Notes</span>
          <textarea
            className="wb-input"
            data-testid="wb-experiment-notes"
            rows={2}
            maxLength={EXPERIMENT_LIMITS.maxNotesLength}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
      </div>
      <p className="wb-note">
        Will save: {baselineDoc ? `baseline "${baselineDoc.name}" + the current architecture as variant` : "the current architecture"}, seed{" "}
        <span style={mono}>{data.workload.seed}</span>, {data.faults.length} fault{data.faults.length === 1 ? "" : "s"}, engine {FLOW_ENGINE_VERSION}.
      </p>
      <div className="wb-row-actions">
        <button type="button" className="wb-btn" data-testid="wb-experiment-save" disabled={busy} onClick={() => void onSave()}>
          Save experiment
        </button>
        <button type="button" className="wb-btn" data-testid="wb-experiment-export" onClick={onExportCurrent}>
          Export JSON
        </button>
        <button type="button" className="wb-btn" data-testid="wb-experiment-import" disabled={busy} onClick={() => importRef.current?.click()}>
          Import JSON
        </button>
        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          data-testid="wb-experiment-import-input"
          aria-label="Import experiment JSON"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            void onImport(file);
          }}
        />
      </div>
      {status ? (
        <p role="status" className="wb-note" data-testid="wb-experiment-status" data-kind={status.kind} style={{ color: status.kind === "error" ? "var(--flow-critical)" : "var(--ink-2)" }}>
          {status.text}
        </p>
      ) : null}
      {importError ? (
        <div role="alert" className="wb-confirm" data-testid="wb-experiment-import-error">
          <strong>Could not import this file.</strong>
          <ul className="wb-plain-list">
            {importError.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {pendingOpen ? (
        <div className="wb-confirm" role="alertdialog" aria-label="Discard unsaved changes" data-testid="wb-experiment-discard">
          <p className="wb-note" style={{ marginTop: 0 }}>
            You have unsaved changes. Opening &ldquo;{pendingOpen.record.name}&rdquo; replaces the canvas and discards them.
          </p>
          <div className="wb-row-actions">
            <button
              type="button"
              className="wb-btn"
              data-testid="wb-experiment-confirm-discard"
              onClick={() => {
                const pending = pendingOpen;
                setPendingOpen(null);
                try {
                  applyRecord(pending.record, pending.imported);
                } catch (error) {
                  setStatus({ kind: "error", text: errorMessage(error) });
                }
              }}
            >
              Discard changes and open
            </button>
            <button type="button" className="wb-btn" onClick={() => setPendingOpen(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {replay ? (
        <p
          className="wb-note"
          role="status"
          data-testid="wb-replay-verdict"
          data-verdict={replay.verdict}
          style={{
            borderLeft: `3px solid ${replay.verdict === "reproduced" ? "var(--flow-response)" : replay.verdict === "engine-changed" ? "var(--flow-alert)" : "var(--flow-critical)"}`,
            paddingLeft: 8,
          }}
        >
          <strong>{REPLAY_LABEL[replay.verdict]}</strong> &mdash; {replay.experimentName}: {replay.detail}
        </p>
      ) : null}

      <Heading>Saved experiments</Heading>
      {listError ? (
        <Note testId="wb-experiment-list-error">Could not load saved experiments: {listError}</Note>
      ) : items === null ? (
        <Note>{active ? "Loading…" : ""}</Note>
      ) : items.length === 0 ? (
        <Note testId="wb-experiment-empty">No saved experiments yet.</Note>
      ) : (
        <ul className="wb-plain-list wb-exp-list" data-testid="wb-experiment-list">
          {items.map((item) => (
            <li key={item.id} data-testid={`wb-experiment-item-${item.id}`}>
              <div className="wb-card">
                <div className="wb-card-head">
                  <strong>{item.name}</strong>
                  <Badge>{item.hasVariant ? "baseline + variant" : "single run"}</Badge>
                </div>
                <p className="wb-note" style={{ margin: "2px 0" }}>
                  {item.baselineName} · seed <span style={mono}>{item.seed}</span> · engine {item.engineVersion} · {new Date(item.updatedAt).toLocaleString()}
                </p>
                <p className="wb-note" style={{ margin: "2px 0" }}>
                  <span style={mono}>
                    {item.baselineSummary.throughputRps.toFixed(1)} req/s · p95 {fmtMs(item.baselineSummary.p95Ms)} · errors {fmtPct(item.baselineSummary.errorPct)} ·{" "}
                    {item.baselineSummary.findings} findings
                  </span>
                  {item.variantSummary ? (
                    <span style={mono}>
                      {" "}
                      → variant {item.variantSummary.throughputRps.toFixed(1)} req/s · p95 {fmtMs(item.variantSummary.p95Ms)} · errors {fmtPct(item.variantSummary.errorPct)}
                    </span>
                  ) : null}
                </p>
                <div className="wb-row-actions">
                  <button type="button" className="wb-btn" data-testid={`wb-experiment-open-${item.id}`} disabled={busy} onClick={() => void onOpen(item.id)}>
                    Open
                  </button>
                  <button type="button" className="wb-btn" data-testid={`wb-experiment-export-${item.id}`} onClick={() => void onExportItem(item.id)}>
                    Export
                  </button>
                  {pendingDelete === item.id ? (
                    <>
                      <button type="button" className="wb-btn wb-btn-danger" data-testid="wb-experiment-confirm-delete" disabled={busy} onClick={() => void onDelete(item.id)}>
                        Confirm delete
                      </button>
                      <button type="button" className="wb-btn" onClick={() => setPendingDelete(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button type="button" className="wb-btn" data-testid={`wb-experiment-delete-${item.id}`} onClick={() => setPendingDelete(item.id)}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
