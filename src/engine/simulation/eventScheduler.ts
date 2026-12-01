import type { SimulationEvent } from "./simulationTypes";

/**
 * Event payload prior to sequenceId assignment.
 */
export type SimulationEventDraft = SimulationEvent extends infer E
  ? E extends SimulationEvent
    ? Omit<E, "sequenceId">
    : never
  : never;

export interface EventLogSnapshot {
  readonly nextSequenceId: number;
  readonly events: readonly SimulationEvent[];
}

/**
 * Stable deterministic comparator for simulation events.
 */
export function compareSimulationEvents(
  a: SimulationEvent,
  b: SimulationEvent
): number {
  return (
    a.timestampMs - b.timestampMs ||
    a.sequenceId - b.sequenceId ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Returns an immutable sorted slice of events occurring at or before `timeMs`.
 */
export function getEventsUpTo(
  events: readonly SimulationEvent[],
  timeMs: number
): readonly SimulationEvent[] {
  if (!Number.isFinite(timeMs) || events.length === 0) {
    return [];
  }
  const filtered: SimulationEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event !== undefined && event.timestampMs <= timeMs) {
      filtered.push(event);
    }
  }
  filtered.sort(compareSimulationEvents);
  return filtered;
}

/**
 * Returns an immutable sorted slice of events within `[max(0, timeMs - windowMs), timeMs]`.
 */
export function getRecentEvents(
  events: readonly SimulationEvent[],
  timeMs: number,
  windowMs: number
): readonly SimulationEvent[] {
  if (!Number.isFinite(timeMs) || !Number.isFinite(windowMs) || events.length === 0) {
    return [];
  }
  const clampedWindow = windowMs < 0 ? 0 : windowMs;
  const minTimeMs = Math.max(0, timeMs - clampedWindow);
  const filtered: SimulationEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (
      event !== undefined &&
      event.timestampMs >= minTimeMs &&
      event.timestampMs <= timeMs
    ) {
      filtered.push(event);
    }
  }
  filtered.sort(compareSimulationEvents);
  return filtered;
}

/**
 * Deterministic append-only event log builder enforcing monotonic sequence IDs,
 * duplicate id suppression, and stable chronological ordering.
 */
export class EventLogBuilder {
  private events: SimulationEvent[] = [];
  private seenIds: Set<string> = new Set<string>();
  private nextSequenceId = 1;

  constructor(initialState?: EventLogSnapshot) {
    if (initialState !== undefined) {
      this.nextSequenceId = Math.max(1, Math.trunc(initialState.nextSequenceId));
      const sorted = [...initialState.events].sort(compareSimulationEvents);
      for (let i = 0; i < sorted.length; i++) {
        const evt = sorted[i];
        if (evt !== undefined && !this.seenIds.has(evt.id)) {
          this.seenIds.add(evt.id);
          this.events.push(evt);
          if (evt.sequenceId >= this.nextSequenceId) {
            this.nextSequenceId = evt.sequenceId + 1;
          }
        }
      }
    }
  }

  has(eventId: string): boolean {
    return this.seenIds.has(eventId);
  }

  get size(): number {
    return this.events.length;
  }

  /**
   * Appends an event draft, assigning a monotonic `sequenceId`.
   * Returns the created event, or `null` if an event with the same `id` already exists.
   */
  append(draft: SimulationEventDraft): SimulationEvent | null {
    if (this.seenIds.has(draft.id)) {
      return null;
    }
    const sequenceId = this.nextSequenceId++;
    const event = {
      ...draft,
      sequenceId,
    } as SimulationEvent;

    this.seenIds.add(event.id);
    this.insertSorted(event);
    return event;
  }

  /**
   * Appends a fully formed event (preserving its sequenceId if non-duplicate).
   */
  appendRaw(event: SimulationEvent): boolean {
    if (this.seenIds.has(event.id)) {
      return false;
    }
    this.seenIds.add(event.id);
    if (event.sequenceId >= this.nextSequenceId) {
      this.nextSequenceId = event.sequenceId + 1;
    }
    this.insertSorted(event);
    return true;
  }

  /**
   * Returns an immutable sorted copy of all accumulated events.
   */
  toArray(): readonly SimulationEvent[] {
    return this.events.slice();
  }

  /**
   * Returns a serializable snapshot for checkpoint caching.
   */
  toSnapshot(): EventLogSnapshot {
    return {
      nextSequenceId: this.nextSequenceId,
      events: this.events.slice(),
    };
  }

  clone(): EventLogBuilder {
    return new EventLogBuilder(this.toSnapshot());
  }

  private insertSorted(event: SimulationEvent): void {
    const len = this.events.length;
    if (len === 0) {
      this.events.push(event);
      return;
    }
    const last = this.events[len - 1];
    if (last !== undefined && compareSimulationEvents(last, event) <= 0) {
      this.events.push(event);
      return;
    }

    // Binary search insertion point to preserve sort order in O(log N) comparisons.
    let low = 0;
    let high = len;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const midEvent = this.events[mid];
      if (midEvent !== undefined && compareSimulationEvents(midEvent, event) <= 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    this.events.splice(low, 0, event);
  }
}
