/**
 * Pure (DOM- and Three.js-free) helpers for the Phase 3 3D/2D viewport mode
 * switch: effective-mode resolution, the `V` keyboard shortcut filter, and the
 * render-pause decision. Kept separate from the controller so they can be unit
 * tested in a node environment.
 */

export type ViewportModeValue = "3d" | "2d";

export interface ViewportModeAvailability {
  /** `getSceneSchematicLayout(activeSceneId) !== null`. */
  readonly hasSchematicLayout: boolean;
  /** An LLD blueprint is currently shown. */
  readonly lldActive: boolean;
}

/** 2D is available only with a schematic layout and no active LLD blueprint. */
export function isSchematicModeAvailable(
  availability: ViewportModeAvailability
): boolean {
  return availability.hasSchematicLayout && !availability.lldActive;
}

/**
 * Resolves the mode actually shown: a persisted "2d" preference falls back to
 * "3d" whenever 2D is unavailable for the current scene.
 */
export function resolveEffectiveViewportMode(
  requested: ViewportModeValue,
  availability: ViewportModeAvailability
): ViewportModeValue {
  return requested === "2d" && isSchematicModeAvailable(availability)
    ? "2d"
    : "3d";
}

/** Minimal shape of a keydown event needed to decide the `V` shortcut. */
export interface ShortcutKeyEventLike {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat?: boolean;
  readonly defaultPrevented?: boolean;
  /** Upper- or lower-case tag name of the focused/target element, if any. */
  readonly targetTagName?: string | null;
  readonly targetIsContentEditable?: boolean;
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * True when the event should toggle the viewport mode: plain `V` (any case),
 * no modifier keys, not auto-repeated, and not typed into an editable field.
 */
export function isViewportModeShortcut(event: ShortcutKeyEventLike): boolean {
  if (event.defaultPrevented || event.repeat) return false;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
    return false;
  }
  if (event.key !== "v" && event.key !== "V") return false;
  if (event.targetIsContentEditable) return false;
  const tag = event.targetTagName?.toUpperCase();
  if (tag && EDITABLE_TAGS.has(tag)) return false;
  return true;
}

export interface RenderLoopInputs {
  /** Effective viewport mode is 2D (WebGL hidden). */
  readonly modePaused: boolean;
  /** `document.visibilityState === "hidden"`. */
  readonly pageHidden: boolean;
}

export interface RenderLoopDecision {
  /** WebGL draws suppressed. */
  readonly renderPaused: boolean;
  /** The render RAF loop should be running (subject to status === ready). */
  readonly runRenderLoop: boolean;
  /**
   * A draw-free clock RAF must advance playback time. Needed because the
   * WebGL loop normally owns the playback clock; in 2D the clock must keep
   * running while the learner watches the schematic.
   */
  readonly runClockLoop: boolean;
}

export function decideRenderLoop(
  inputs: RenderLoopInputs,
  isPlaying: boolean
): RenderLoopDecision {
  const renderPaused = inputs.modePaused || inputs.pageHidden;
  return {
    renderPaused,
    runRenderLoop: !renderPaused,
    runClockLoop: renderPaused && !inputs.pageHidden && isPlaying,
  };
}
