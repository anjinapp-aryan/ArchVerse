"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  parseArchitectureJson,
  serializeArchitecture,
} from "@/engine/workbench/serialization";
import { WORKBENCH_LIMITS } from "@/engine/workbench/workbenchTypes";
import { createWorkbenchId, useWorkbenchStore } from "@/state/useWorkbenchStore";
import {
  getArchitecture,
  listArchitectures,
  removeArchitecture,
  saveArchitecture,
  type ArchitectureSummaryDTO,
} from "./workbenchApi";

export interface ArchitectureLibraryControlsProps {
  /** `?id=` from the URL: load this saved architecture on mount. */
  readonly initialArchitectureId?: string | null;
}

const buttonStyle: CSSProperties = {
  padding: "5px 10px",
  border: "1px solid var(--rule)",
  borderRadius: 0,
  background: "var(--paper)",
  color: "var(--ink)",
  fontSize: 12,
  cursor: "pointer",
};
const primaryButtonStyle: CSSProperties = { ...buttonStyle, background: "var(--ink)", color: "var(--paper)", borderColor: "var(--ink)" };
const visuallyHidden: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
  border: 0,
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "architecture";
}

function setUrlId(id: string | null): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("id", id);
  else url.searchParams.delete("id");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** Modal with lite focus management: focuses the first control, Esc closes, Tab wraps. */
function Dialog({
  testId,
  title,
  onClose,
  children,
  zIndex = 1000,
}: {
  readonly testId: string;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly zIndex?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<Element | null>(null);

  useEffect(() => {
    previouslyFocused.current = document.activeElement;
    const focusable = ref.current?.querySelector<HTMLElement>("button, input, select, textarea, [tabindex]:not([tabindex='-1'])");
    (focusable ?? ref.current)?.focus();
    const previous = previouslyFocused.current;
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab" || !ref.current) return;
    const items = Array.from(
      ref.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex='-1'])")
    );
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex,
        background: "rgba(22,27,38,0.35)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-testid={testId}
        onKeyDown={onKeyDown}
        style={{
          width: "min(560px, calc(100vw - 32px))",
          maxHeight: "80vh",
          overflowY: "auto",
          background: "var(--paper)",
          color: "var(--ink)",
          border: "1px solid var(--ink-2)",
          padding: 16,
          boxShadow: "0 8px 30px rgba(22,27,38,0.2)",
        }}
      >
        <h2
          style={{
            margin: "0 0 12px",
            fontSize: 12,
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: "var(--ink-2)",
          }}
        >
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}

interface PendingConfirm {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly confirmTestId: string;
  readonly danger?: boolean;
  readonly onConfirm: () => void;
}

function ConfirmDialog({ confirm, onCancel }: { readonly confirm: PendingConfirm; readonly onCancel: () => void }) {
  return (
    <Dialog testId="wb-confirm-dialog" title={confirm.title} onClose={onCancel} zIndex={1100}>
      <p style={{ margin: "0 0 14px", fontSize: 13, lineHeight: 1.5 }}>{confirm.message}</p>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" style={buttonStyle} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          data-testid={confirm.confirmTestId}
          style={confirm.danger ? { ...buttonStyle, background: "var(--flow-critical)", borderColor: "var(--flow-critical)", color: "#fff" } : primaryButtonStyle}
          onClick={confirm.onConfirm}
        >
          {confirm.confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}

export function ArchitectureLibraryControls({ initialArchitectureId }: ArchitectureLibraryControlsProps) {
  const docId = useWorkbenchStore((s) => s.document.id);
  const docName = useWorkbenchStore((s) => s.document.name);
  const dirty = useWorkbenchStore((s) => s.dirty);
  const isPersisted = useWorkbenchStore((s) => s.isPersisted);

  const [nameDraft, setNameDraft] = useState(docName);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<readonly string[] | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [items, setItems] = useState<ArchitectureSummaryDTO[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const savingRef = useRef(false);

  useEffect(() => setNameDraft(docName), [docName, docId]);
  useEffect(() => setSaveError(null), [docId]);

  const commitName = () => {
    const trimmed = nameDraft.trim();
    if (trimmed === "" || trimmed === docName) {
      setNameDraft(docName);
      return;
    }
    useWorkbenchStore.getState().rename(trimmed);
  };

  const save = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    // Commit a pending rename (name input commits on blur) before snapshotting.
    const active = globalThis.document?.activeElement;
    if (active instanceof HTMLInputElement && active.dataset.testid === "wb-name-input") active.blur();
    const sent = useWorkbenchStore.getState().document;
    try {
      const saved = await saveArchitecture(sent);
      const state = useWorkbenchStore.getState();
      // Adopt the server-stamped document only if nothing changed while saving.
      if (state.document === sent) useWorkbenchStore.setState({ document: saved });
      state.markSaved(saved);
      if (useWorkbenchStore.getState().document.id === saved.id) setUrlId(saved.id);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  // Load `?id=` on mount unless the in-memory store already holds this architecture session.
  useEffect(() => {
    if (!initialArchitectureId) return;
    const state = useWorkbenchStore.getState();
    if (
      state.sessionContext?.kind === "freeform" &&
      state.sessionContext.architectureId === initialArchitectureId &&
      state.document.id === initialArchitectureId
    ) {
      return;
    }
    let cancelled = false;
    getArchitecture(initialArchitectureId)
      .then((doc) => {
        if (cancelled) return;
        useWorkbenchStore.getState().loadDocument(doc, {
          persisted: true,
          context: { kind: "freeform", architectureId: doc.id },
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const status = (error as { status?: number }).status;
        setNotice(
          status === 404
            ? "That saved architecture was not found. Showing a new workspace instead."
            : `Could not load the saved architecture: ${errorMessage(error)}`
        );
      });
    return () => {
      cancelled = true;
    };
  }, [initialArchitectureId]);

  const refreshList = useCallback(async () => {
    setListError(null);
    try {
      setItems(await listArchitectures());
    } catch (error) {
      setListError(errorMessage(error));
      setItems((current) => current ?? []);
    }
  }, []);

  const openLibrary = () => {
    setLibraryOpen(true);
    setItems(null);
    void refreshList();
  };

  const withDirtyGuard = (action: () => void, title: string) => {
    if (!useWorkbenchStore.getState().dirty) {
      action();
      return;
    }
    setConfirm({
      title,
      message: "You have unsaved changes. Continuing will discard them.",
      confirmLabel: "Discard changes",
      confirmTestId: "wb-confirm-discard",
      danger: true,
      onConfirm: () => {
        setConfirm(null);
        action();
      },
    });
  };

  const startNew = () =>
    withDirtyGuard(() => {
      useWorkbenchStore.getState().newDocument();
      setUrlId(null);
      setNotice(null);
    }, "Start a new architecture?");

  const openItem = (id: string) =>
    withDirtyGuard(() => {
      setBusyId(id);
      getArchitecture(id)
        .then((doc) => {
          useWorkbenchStore.getState().loadDocument(doc, { persisted: true });
          setUrlId(doc.id);
          setNotice(null);
          setLibraryOpen(false);
        })
        .catch((error: unknown) => setListError(errorMessage(error)))
        .finally(() => setBusyId(null));
    }, "Open another architecture?");

  const duplicateItem = async (id: string) => {
    setBusyId(id);
    setListError(null);
    try {
      const source = await getArchitecture(id);
      await saveArchitecture({
        ...source,
        id: createWorkbenchId(),
        name: `${source.name.slice(0, WORKBENCH_LIMITS.maxNameLength - 7)} (copy)`,
      });
      await refreshList();
    } catch (error) {
      setListError(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const askDelete = (item: ArchitectureSummaryDTO) =>
    setConfirm({
      title: "Delete architecture?",
      message: `"${item.name}" will be permanently deleted from your saved architectures.`,
      confirmLabel: "Delete",
      confirmTestId: "wb-confirm-delete",
      danger: true,
      onConfirm: () => {
        setConfirm(null);
        setBusyId(item.id);
        removeArchitecture(item.id)
          .then(async () => {
            if (useWorkbenchStore.getState().document.id === item.id) {
              useWorkbenchStore.setState((s) => ({
                isPersisted: false,
                lastSavedAt: null,
                sessionContext:
                  s.sessionContext?.kind === "freeform" ? { kind: "freeform", architectureId: null } : s.sessionContext,
              }));
              setUrlId(null);
            }
            await refreshList();
          })
          .catch((error: unknown) => setListError(errorMessage(error)))
          .finally(() => setBusyId(null));
      },
    });

  const exportDocument = () => {
    const doc = useWorkbenchStore.getState().document;
    const blob = new Blob([serializeArchitecture(doc)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${slugify(doc.name)}.archverse.json`;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setImportErrors(null);
    if (file.size > WORKBENCH_LIMITS.maxDocumentBytes) {
      setImportErrors([
        `The file is too large (${Math.ceil(file.size / 1024)} KB). The limit is ${Math.floor(WORKBENCH_LIMITS.maxDocumentBytes / 1024)} KB.`,
      ]);
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setImportErrors(["The file could not be read."]);
      return;
    }
    const result = parseArchitectureJson(text);
    if (!result.ok) {
      setImportErrors(result.errors);
      return;
    }
    useWorkbenchStore.getState().loadDocument(
      { ...result.doc, id: createWorkbenchId() },
      { persisted: false }
    );
    useWorkbenchStore.setState({ dirty: true });
    setUrlId(null);
    setNotice(null);
  };

  const status = saving
    ? "Saving…"
    : saveError
      ? `Save failed: ${saveError}`
      : !isPersisted
        ? "Not saved yet"
        : dirty
          ? "Unsaved changes"
          : "Saved";
  const statusColor = saveError && !saving ? "var(--flow-critical)" : dirty || !isPersisted ? "var(--flow-alert)" : "var(--ink-3)";

  return (
    <div
      data-testid="wb-library-controls"
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, position: "relative" }}
    >
      <label style={visuallyHidden} htmlFor="wb-name-input">
        Architecture name
      </label>
      <input
        id="wb-name-input"
        data-testid="wb-name-input"
        value={nameDraft}
        maxLength={WORKBENCH_LIMITS.maxNameLength}
        onChange={(event) => setNameDraft(event.target.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") setNameDraft(docName);
        }}
        style={{
          minWidth: 160,
          padding: "5px 8px",
          border: "1px solid var(--rule)",
          borderRadius: 0,
          background: "var(--paper)",
          color: "var(--ink)",
          fontSize: 13,
          fontWeight: 600,
        }}
      />
      <button type="button" data-testid="wb-save" style={primaryButtonStyle} disabled={saving} onClick={() => void save()}>
        {saving ? "Saving…" : "Save"}
      </button>
      <span
        data-testid="wb-save-status"
        role="status"
        aria-live="polite"
        style={{ fontSize: 11, fontFamily: "var(--font-mono)", color: statusColor, maxWidth: 260 }}
      >
        {status}
      </span>
      <button type="button" data-testid="wb-new" style={buttonStyle} onClick={startNew}>
        New
      </button>
      <button type="button" data-testid="wb-open" style={buttonStyle} onClick={openLibrary}>
        Open
      </button>
      <button type="button" data-testid="wb-export" style={buttonStyle} onClick={exportDocument}>
        Export
      </button>
      <label style={{ ...buttonStyle, display: "inline-block" }}>
        Import
        <input
          data-testid="wb-import-input"
          type="file"
          accept=".json,application/json"
          style={visuallyHidden}
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            void importFile(file).finally(() => {
              input.value = "";
            });
          }}
        />
      </label>

      {notice ? (
        <span role="status" data-testid="wb-library-notice" style={{ fontSize: 11, color: "var(--flow-alert)" }}>
          {notice}{" "}
          <button type="button" style={{ ...buttonStyle, padding: "1px 6px" }} onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </span>
      ) : null}

      {importErrors ? (
        <div
          role="alert"
          data-testid="wb-import-error"
          style={{
            flexBasis: "100%",
            border: "1px solid var(--flow-critical)",
            borderLeftWidth: 3,
            padding: "6px 10px",
            fontSize: 12,
            background: "var(--paper)",
          }}
        >
          <strong style={{ color: "var(--flow-critical)" }}>Import failed.</strong>
          <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
            {importErrors.slice(0, 8).map((message, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
          <button type="button" style={buttonStyle} onClick={() => setImportErrors(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      {libraryOpen ? (
        <Dialog testId="wb-library-dialog" title="Saved architectures" onClose={() => setLibraryOpen(false)}>
          {listError ? (
            <p role="alert" style={{ color: "var(--flow-critical)", fontSize: 12, margin: "0 0 8px" }}>
              {listError}
            </p>
          ) : null}
          {items === null ? (
            <p style={{ fontSize: 12, color: "var(--ink-3)" }}>Loading…</p>
          ) : items.length === 0 ? (
            <p data-testid="wb-library-empty" style={{ fontSize: 12, color: "var(--ink-3)" }}>
              No saved architectures yet. Build one and press Save.
            </p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {items.map((item) => (
                <li
                  key={item.id}
                  data-testid={`wb-library-item-${item.id}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 0",
                    borderBottom: "1px solid var(--rule-soft)",
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {item.name}
                      {item.id === docId ? <span style={{ color: "var(--ink-3)", fontWeight: 400 }}> (open)</span> : null}
                    </div>
                    <div style={{ fontSize: 11, fontFamily: "var(--font-mono)", color: "var(--ink-3)" }}>
                      {item.nodeCount} nodes · {item.edgeCount} edges · {item.updatedAt.slice(0, 16).replace("T", " ")}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`wb-library-open-${item.id}`}
                    style={buttonStyle}
                    disabled={busyId !== null}
                    onClick={() => openItem(item.id)}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    data-testid={`wb-library-duplicate-${item.id}`}
                    style={buttonStyle}
                    disabled={busyId !== null}
                    onClick={() => void duplicateItem(item.id)}
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    data-testid={`wb-library-delete-${item.id}`}
                    style={{ ...buttonStyle, color: "var(--flow-critical)", borderColor: "var(--flow-critical)" }}
                    disabled={busyId !== null}
                    onClick={() => askDelete(item)}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div style={{ marginTop: 14, textAlign: "right" }}>
            <button type="button" style={buttonStyle} onClick={() => setLibraryOpen(false)}>
              Close
            </button>
          </div>
        </Dialog>
      ) : null}

      {confirm ? <ConfirmDialog confirm={confirm} onCancel={() => setConfirm(null)} /> : null}
    </div>
  );
}
