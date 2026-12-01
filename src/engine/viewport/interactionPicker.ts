/**
 * Raycast Interaction Picker for ArchVerse Phase 4 architectural primitives
 * and port conduits.
 *
 * Adapted from:
 * - `Moh4696/open-3d-skills` (`skills/exploded-view/assets/explode.js`,
 *   `Picker` drag-threshold & X-Ray opacity-threshold raycasting, MIT License).
 */

import * as THREE from "three";
import type { SelectionTarget } from "@/state/useWorkspaceStore";

const DRAG_THRESHOLD_PX = 5;
const XRAY_OPACITY_THRESHOLD = 0.3;
const HOVER_THROTTLE_MS = 48;

export type SelectionCallback = (target: SelectionTarget) => void;

interface PointerDownState {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
}

function isObjectTreeVisible(
  object: THREE.Object3D,
  stopAt: THREE.Object3D | null
): boolean {
  let current: THREE.Object3D | null = object;
  while (current !== null) {
    if (!current.visible) {
      return false;
    }
    if (current === stopAt) {
      break;
    }
    current = current.parent;
  }
  return true;
}

function isMaterialXrayTransparent(
  material: THREE.Material | THREE.Material[] | undefined
): boolean {
  if (!material) {
    return false;
  }

  const list = Array.isArray(material) ? material : [material];
  if (list.length === 0) {
    return false;
  }

  for (const mat of list) {
    if (!(mat.transparent && mat.opacity < XRAY_OPACITY_THRESHOLD)) {
      return false;
    }
  }
  return true;
}

function isConnectionHitProxy(object: THREE.Object3D): boolean {
  if (typeof object.userData?.connectionId !== "string") {
    return false;
  }
  if (!(object instanceof THREE.Mesh)) {
    return false;
  }
  const mat = object.material;
  if (Array.isArray(mat)) {
    return mat.some((entry) => entry.colorWrite === false);
  }
  return Boolean(mat && mat.colorWrite === false);
}

function isPickableObject(
  object: THREE.Object3D,
  targetRoot: THREE.Object3D | null
): boolean {
  if (!isObjectTreeVisible(object, targetRoot)) {
    return false;
  }

  if (object.userData?.nonPickable === true) {
    return false;
  }

  if (object.userData?.inkRole === "silhouette") {
    return false;
  }

  // Skip wireframe edge overlays so solid/internal meshes behind edges win cleanly.
  if (object instanceof THREE.LineSegments) {
    return false;
  }

  if (object.userData?.isXrayTransparent === true) {
    return false;
  }

  if (object instanceof THREE.Mesh && !isConnectionHitProxy(object)) {
    if (isMaterialXrayTransparent(object.material)) {
      return false;
    }
  }

  return true;
}

function resolveSelectionFromObject(
  hitObject: THREE.Object3D,
  targetRoot: THREE.Object3D | null
): SelectionTarget {
  let primitiveId: string | undefined;
  let internalPartId: string | undefined;
  let connectionId: string | undefined;

  let current: THREE.Object3D | null = hitObject;
  while (current !== null) {
    const data = current.userData;
    if (data) {
      if (
        internalPartId === undefined &&
        typeof data.internalPartId === "string" &&
        data.internalPartId.length > 0
      ) {
        internalPartId = data.internalPartId;
      }
      if (
        primitiveId === undefined &&
        typeof data.primitiveId === "string" &&
        data.primitiveId.length > 0
      ) {
        primitiveId = data.primitiveId;
      }
      if (
        connectionId === undefined &&
        typeof data.connectionId === "string" &&
        data.connectionId.length > 0
      ) {
        connectionId = data.connectionId;
      }
    }

    if (primitiveId !== undefined) {
      return internalPartId !== undefined
        ? { kind: "primitive", id: primitiveId, internalPartId }
        : { kind: "primitive", id: primitiveId };
    }

    if (connectionId !== undefined) {
      return { kind: "connection", id: connectionId };
    }

    if (current === targetRoot) {
      break;
    }
    current = current.parent;
  }

  return null;
}

/**
 * Raycasts architectural primitives (including internal assembly parts through
 * X-Ray shells) and conduit hit proxies on click without interfering with
 * OrbitControls pointer dragging.
 */
export class InteractionPicker {
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  private canvas: HTMLElement | null = null;
  private camera: THREE.Camera | null = null;
  private targetRoot: THREE.Object3D | null = null;
  private onSelect: SelectionCallback | null = null;

  private downState: PointerDownState | null = null;
  private lastHoverEvalMs = 0;
  private currentCursor: "auto" | "pointer" = "auto";
  private disposed = false;

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (this.disposed) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    this.downState = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.disposed || !this.downState) {
      return;
    }
    if (event.pointerId !== this.downState.pointerId) {
      return;
    }

    const dx = event.clientX - this.downState.x;
    const dy = event.clientY - this.downState.y;
    const distance = Math.hypot(dx, dy);
    this.downState = null;

    if (distance > DRAG_THRESHOLD_PX) {
      return;
    }

    const target = this.pickAtClient(event.clientX, event.clientY);
    this.onSelect?.(target);
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    if (this.downState && event.pointerId === this.downState.pointerId) {
      this.downState = null;
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.disposed || !this.canvas) {
      return;
    }

    if (this.downState && event.pointerId === this.downState.pointerId) {
      const dragDist = Math.hypot(
        event.clientX - this.downState.x,
        event.clientY - this.downState.y
      );
      if (dragDist > DRAG_THRESHOLD_PX) {
        this.setCursor("auto");
        return;
      }
    }

    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - this.lastHoverEvalMs < HOVER_THROTTLE_MS) {
      return;
    }
    this.lastHoverEvalMs = now;

    const target = this.pickAtClient(event.clientX, event.clientY);
    this.setCursor(target !== null ? "pointer" : "auto");
  };

  private readonly handlePointerLeave = (): void => {
    this.downState = null;
    this.setCursor("auto");
  };

  public connect(
    canvas: HTMLElement,
    camera: THREE.Camera,
    targetRoot: THREE.Object3D | null,
    onSelect: SelectionCallback
  ): void {
    if (this.disposed) {
      return;
    }

    if (this.canvas === canvas) {
      this.camera = camera;
      this.targetRoot = targetRoot;
      this.onSelect = onSelect;
      return;
    }

    this.disconnect();

    this.canvas = canvas;
    this.camera = camera;
    this.targetRoot = targetRoot;
    this.onSelect = onSelect;

    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointerup", this.handlePointerUp);
    canvas.addEventListener("pointercancel", this.handlePointerCancel);
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerleave", this.handlePointerLeave);
  }

  public setTargetRoot(targetRoot: THREE.Object3D | null): void {
    this.targetRoot = targetRoot;
  }

  public setCamera(camera: THREE.Camera | null): void {
    this.camera = camera;
  }

  public pickAtClient(clientX: number, clientY: number): SelectionTarget {
    if (!this.canvas || !this.camera || !this.targetRoot) {
      return null;
    }

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }

    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    return this.pickAtNdc(ndcX, ndcY);
  }

  public pickAtNdc(ndcX: number, ndcY: number): SelectionTarget {
    if (this.disposed || !this.camera || !this.targetRoot) {
      return null;
    }

    this.ndc.set(ndcX, ndcY);
    this.targetRoot.updateMatrixWorld(true);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, this.camera);

    const hits = this.raycaster.intersectObject(this.targetRoot, true);
    for (const hit of hits) {
      if (!isPickableObject(hit.object, this.targetRoot)) {
        continue;
      }

      const resolved = resolveSelectionFromObject(hit.object, this.targetRoot);
      if (resolved !== null) {
        return resolved;
      }
    }

    return null;
  }

  public disconnect(): void {
    if (this.canvas) {
      this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
      this.canvas.removeEventListener("pointerup", this.handlePointerUp);
      this.canvas.removeEventListener("pointercancel", this.handlePointerCancel);
      this.canvas.removeEventListener("pointermove", this.handlePointerMove);
      this.canvas.removeEventListener("pointerleave", this.handlePointerLeave);
    }

    this.setCursor("auto");
    this.downState = null;
    this.lastHoverEvalMs = 0;
    this.canvas = null;
    this.camera = null;
    this.targetRoot = null;
    this.onSelect = null;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disconnect();
    this.disposed = true;
  }

  private setCursor(cursor: "auto" | "pointer"): void {
    if (this.currentCursor === cursor) {
      return;
    }
    this.currentCursor = cursor;
    if (this.canvas?.style) {
      this.canvas.style.cursor = cursor;
    }
  }
}
