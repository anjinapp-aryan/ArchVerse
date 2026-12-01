import type {
  SimulationPacket,
  SimulationPacketDirection,
  SimulationPacketStatus,
} from "./simulationTypes";

export interface PacketTransitSpan {
  readonly id: string;
  readonly requestId: string;
  readonly connectionId: string;
  readonly sourceNodeId: string;
  readonly targetNodeId: string;
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly direction: SimulationPacketDirection;
  readonly failed?: boolean;
  readonly delayed?: boolean;
}

const PROGRESS_QUANTIZATION_SCALE = 10_000;

function clampUnit(value: number): number {
  if (value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function resolvePacketStatus(span: PacketTransitSpan): SimulationPacketStatus {
  if (span.failed) {
    return "failed";
  }
  if (span.delayed) {
    return "delayed";
  }
  return "in-flight";
}

/**
 * Evaluates a single packet transit span at the given simulation timestamp.
 * Active window is half-open [startTimeMs, endTimeMs); returns null outside that window.
 */
export function computePacketAtTime(
  span: PacketTransitSpan,
  timeMs: number
): SimulationPacket | null {
  if (
    !Number.isFinite(timeMs) ||
    !Number.isFinite(span.startTimeMs) ||
    !Number.isFinite(span.endTimeMs)
  ) {
    return null;
  }

  if (timeMs < span.startTimeMs || timeMs >= span.endTimeMs) {
    return null;
  }

  const durationMs = span.endTimeMs - span.startTimeMs;
  if (durationMs <= 0) {
    return null;
  }

  const rawProgress = (timeMs - span.startTimeMs) / durationMs;
  const quantized =
    Math.round(clampUnit(rawProgress) * PROGRESS_QUANTIZATION_SCALE) /
    PROGRESS_QUANTIZATION_SCALE;

  return {
    id: span.id,
    requestId: span.requestId,
    connectionId: span.connectionId,
    sourceNodeId: span.sourceNodeId,
    targetNodeId: span.targetNodeId,
    startTimeMs: span.startTimeMs,
    endTimeMs: span.endTimeMs,
    progress: clampUnit(quantized),
    direction: span.direction,
    status: resolvePacketStatus(span),
  };
}

/**
 * Evaluates all active packets at timeMs and returns them sorted by (startTimeMs ASC, id ASC).
 */
export function evaluateActivePackets(
  spans: readonly PacketTransitSpan[],
  timeMs: number
): readonly SimulationPacket[] {
  const activePackets: SimulationPacket[] = [];

  for (const span of spans) {
    const packet = computePacketAtTime(span, timeMs);
    if (packet !== null) {
      activePackets.push(packet);
    }
  }

  activePackets.sort((a, b) => {
    if (a.startTimeMs !== b.startTimeMs) {
      return a.startTimeMs - b.startTimeMs;
    }
    if (a.id < b.id) {
      return -1;
    }
    if (a.id > b.id) {
      return 1;
    }
    return 0;
  });

  return activePackets;
}
