import { getLldBlueprint } from "./lldCatalog";
import { LLDNavigationEntrySchema } from "./lldSchema";
import {
  MAX_LLD_HIERARCHY_DEPTH,
  type LLDNavigationCameraVantage,
  type LLDNavigationEntry,
  type LLDNavigationSelectedTarget,
} from "./lldTypes";

/**
 * Explicit HLD-to-LLD navigation state machine.
 *
 * Hierarchy is never inferred from camera position or scene graph contents.
 * Each entry stores the camera vantage and selection of the level it left so
 * back / breadcrumb navigation can restore context deterministically.
 */
export interface LldNavigationState {
  readonly hldSceneId: string;
  readonly entries: readonly LLDNavigationEntry[];
}

export interface LldNavigationInitInput {
  readonly hldSceneId: string;
  readonly hldTitle: string;
  readonly cameraVantage?: LLDNavigationCameraVantage;
  readonly selectedTarget?: LLDNavigationSelectedTarget;
  readonly lessonTimeMs?: number;
}

export interface LldNavigationEnterInput {
  readonly blueprintId: string;
  readonly hldComponentId?: string;
  readonly entryTitle: string;
  readonly parentTitle?: string;
  /** Captured by the viewport controller when omitted by UI actions. */
  readonly cameraVantage?: LLDNavigationCameraVantage;
  readonly selectedTarget?: LLDNavigationSelectedTarget;
}

export interface LldBreadcrumb {
  readonly index: number;
  readonly level: "hld" | "lld";
  readonly title: string;
  readonly blueprintId?: string;
  readonly hldComponentId?: string;
  readonly isCurrent: boolean;
}

function assertValidState(state: LldNavigationState): LldNavigationState {
  if (state.entries.length < 1) {
    throw new Error("LLD navigation state must retain its HLD root entry");
  }
  if (state.entries.length > MAX_LLD_HIERARCHY_DEPTH) {
    throw new Error(
      `LLD navigation depth ${state.entries.length} exceeds maximum ${MAX_LLD_HIERARCHY_DEPTH}`
    );
  }
  for (const entry of state.entries) {
    LLDNavigationEntrySchema.parse(entry);
  }
  return state;
}

function withUpdatedRoot(
  state: LldNavigationState,
  patch: Partial<LLDNavigationEntry>
): LldNavigationState {
  const [root, ...rest] = state.entries;
  if (!root) {
    return state;
  }
  return assertValidState({
    ...state,
    entries: [{ ...root, ...patch }, ...rest],
  });
}

function withUpdatedCurrent(
  state: LldNavigationState,
  patch: Partial<LLDNavigationEntry>
): LldNavigationState {
  const entries = [...state.entries];
  const index = entries.length - 1;
  const current = entries[index];
  if (!current) {
    return state;
  }
  entries[index] = { ...current, ...patch };
  return assertValidState({ ...state, entries });
}

/** Creates the single HLD root entry. Level 0 is always the Phase 5 topology. */
export function createLldNavigationState(
  input: LldNavigationInitInput
): LldNavigationState {
  return assertValidState({
    hldSceneId: input.hldSceneId,
    entries: [
      {
        level: "hld",
        sceneId: input.hldSceneId,
        title: input.hldTitle,
        cameraVantage: input.cameraVantage,
        selectedTarget: input.selectedTarget ?? null,
        lessonTimeMs: input.lessonTimeMs,
      },
    ],
  });
}

export function getLldNavigationCurrent(
  state: LldNavigationState
): LLDNavigationEntry {
  const current = state.entries[state.entries.length - 1];
  if (!current) {
    throw new Error("LLD navigation state has no current entry");
  }
  return current;
}

export function getLldNavigationParent(
  state: LldNavigationState
): LLDNavigationEntry | undefined {
  return state.entries[state.entries.length - 2];
}

export function isLldNavigationInLld(state: LldNavigationState): boolean {
  return getLldNavigationCurrent(state).level === "lld";
}

export function getLldNavigationBreadcrumbs(
  state: LldNavigationState
): readonly LldBreadcrumb[] {
  const lastIndex = state.entries.length - 1;
  return state.entries.map((entry, index) => ({
    index,
    level: entry.level,
    title: entry.title,
    blueprintId: entry.blueprintId,
    hldComponentId: entry.hldComponentId,
    isCurrent: index === lastIndex,
  }));
}

/**
 * Enters an LLD blueprint from the current level. When called from the HLD
 * root, the supplied camera vantage is recorded on the root entry for later
 * restoration.
 */
export function enterLldBlueprint(
  state: LldNavigationState,
  input: LldNavigationEnterInput
): LldNavigationState {
  const blueprint = getLldBlueprint(input.blueprintId);
  if (!blueprint) {
    throw new Error(`Unknown LLD blueprint "${input.blueprintId}"`);
  }
  const parent = getLldNavigationCurrent(state);
  const requiredLevel = state.entries.length;
  if (requiredLevel !== blueprint.hierarchyLevel) {
    throw new Error(
      `Blueprint "${blueprint.id}" has hierarchyLevel ${blueprint.hierarchyLevel} but navigation expects level ${requiredLevel}`
    );
  }

  // `input.cameraVantage` belongs to the level being left, never to the new
  // level: restoring it on the child would keep the parent's framing. The new
  // entry starts without a vantage so it opens on the blueprint's own preset,
  // and the viewport records it after the learner frames the child view.
  const hasParentPatch =
    input.cameraVantage !== undefined || input.selectedTarget !== undefined;
  const parentPatch = {
    ...(input.cameraVantage !== undefined
      ? { cameraVantage: input.cameraVantage }
      : {}),
    selectedTarget: input.selectedTarget ?? parent.selectedTarget ?? null,
  };
  const parentPatched = !hasParentPatch
    ? state
    : parent.level === "hld"
      ? withUpdatedRoot(state, parentPatch)
      : withUpdatedCurrent(state, parentPatch);

  return assertValidState({
    ...parentPatched,
    entries: [
      ...parentPatched.entries,
      {
        level: "lld",
        sceneId: parent.sceneId,
        blueprintId: blueprint.id,
        hldComponentId:
          input.hldComponentId ?? parent.hldComponentId ?? blueprint.id,
        title: input.entryTitle,
        parentTitle: input.parentTitle ?? parent.title,
        selectedTarget: null,
        lessonTimeMs: parent.lessonTimeMs,
      },
    ],
  });
}

/** Enters a nested blueprint declared on an internal component. */
export function enterNestedLldBlueprint(
  state: LldNavigationState,
  componentId: string,
  cameraVantage?: LLDNavigationCameraVantage
): LldNavigationState {
  const current = getLldNavigationCurrent(state);
  if (current.level !== "lld" || !current.blueprintId) {
    throw new Error("Nested LLD navigation requires an active LLD blueprint");
  }
  const blueprint = getLldBlueprint(current.blueprintId);
  const component = blueprint?.internalComponents.find(
    (candidate) => candidate.id === componentId
  );
  if (!component?.childBlueprintId) {
    throw new Error(
      `Internal component "${componentId}" has no child LLD blueprint`
    );
  }
  return enterLldBlueprint(state, {
    blueprintId: component.childBlueprintId,
    hldComponentId: current.hldComponentId,
    entryTitle: component.name,
    parentTitle: current.title,
    cameraVantage,
    selectedTarget: { kind: "primitive", id: componentId },
  });
}

/** Returns to the parent level and restores the parent camera/selection. */
export function navigateBack(
  state: LldNavigationState
): LldNavigationState {
  if (state.entries.length <= 1) {
    return state;
  }
  return assertValidState({
    ...state,
    entries: state.entries.slice(0, -1),
  });
}

/** Returns directly to the recorded HLD root without clearing lesson time. */
export function navigateToHld(
  state: LldNavigationState
): LldNavigationState {
  const root = state.entries[0];
  if (!root) {
    return state;
  }
  return assertValidState({ ...state, entries: [root] });
}

/** Jumps to a breadcrumb index. Root index always returns to the HLD level. */
export function navigateToBreadcrumb(
  state: LldNavigationState,
  index: number
): LldNavigationState {
  if (index < 0 || index >= state.entries.length) {
    return state;
  }
  return assertValidState({
    ...state,
    entries: state.entries.slice(0, index + 1),
  });
}

export function focusLldTarget(
  state: LldNavigationState,
  selectedTarget: LLDNavigationSelectedTarget,
  cameraVantage?: LLDNavigationCameraVantage
): LldNavigationState {
  return withUpdatedCurrent(state, {
    selectedTarget,
    ...(cameraVantage ? { cameraVantage } : {}),
  });
}

export function clearLldSelection(
  state: LldNavigationState
): LldNavigationState {
  return withUpdatedCurrent(state, { selectedTarget: null });
}

/** Records camera movement made while remaining at the current level. */
export function recordLldCameraVantage(
  state: LldNavigationState,
  cameraVantage: LLDNavigationCameraVantage
): LldNavigationState {
  return withUpdatedCurrent(state, { cameraVantage });
}

/**
 * Records the camera vantage of any stored level. Used by the viewport
 * controller immediately before loading a child scene, so back navigation can
 * restore the exact parent view.
 */
export function recordLldCameraVantageForEntry(
  state: LldNavigationState,
  entryIndex: number,
  cameraVantage: LLDNavigationCameraVantage
): LldNavigationState {
  if (entryIndex < 0 || entryIndex >= state.entries.length) {
    return state;
  }
  const entries = state.entries.map((entry, index) =>
    index === entryIndex ? { ...entry, cameraVantage } : entry
  );
  return assertValidState({ ...state, entries });
}

/**
 * Propagates the authoritative lesson clock to every navigation level so
 * entering / leaving an LLD view never resets simulation time.
 */
export function syncLldNavigationLessonTime(
  state: LldNavigationState,
  lessonTimeMs: number
): LldNavigationState {
  return assertValidState({
    ...state,
    entries: state.entries.map((entry) => ({
      ...entry,
      lessonTimeMs,
    })),
  });
}
