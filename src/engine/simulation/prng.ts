/**
 * Deterministic Seeded PRNG (Mulberry32) and quantized numeric helpers.
 * Pure TypeScript — zero Math.random(), Date.now(), or browser globals.
 */

export interface SeededRng {
  /** Returns a deterministic float in [0, 1). */
  next(): number;
  /** Returns a deterministic integer in [minInclusive, maxInclusive]. */
  nextInt(minInclusive: number, maxInclusive: number): number;
  /** Returns a deterministic float in [min, max) (or min when min === max). */
  nextRange(min: number, max: number): number;
}

const UINT32_MODULO = 4294967296; // 2^32

/**
 * Normalizes any numeric seed into an unsigned 32-bit integer.
 */
export function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) {
    return 0;
  }
  return Math.trunc(seed) >>> 0;
}

/**
 * Quantizes a number to a fixed step increment to eliminate floating-point drift.
 */
export function quantizeValue(value: number, step = 1e-6): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) {
    return 0;
  }
  return Math.round(value / step) * step;
}

/**
 * Quantizes a millisecond duration or timestamp to integer milliseconds by default
 * (or to an explicit step in milliseconds).
 */
export function quantizeMs(valueMs: number, stepMs = 1): number {
  if (!Number.isFinite(valueMs)) {
    return 0;
  }
  if (!Number.isFinite(stepMs) || stepMs <= 0) {
    return Math.round(valueMs);
  }
  return Math.round(valueMs / stepMs) * stepMs;
}

/**
 * Creates a deterministic Mulberry32 PRNG instance for the given seed.
 */
export function createSeededRng(seed: number): SeededRng {
  let state = normalizeSeed(seed);

  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_MODULO;
  };

  const nextInt = (minInclusive: number, maxInclusive: number): number => {
    const min = Math.ceil(minInclusive);
    const max = Math.floor(maxInclusive);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
      throw new RangeError(
        `Invalid integer range [${minInclusive}, ${maxInclusive}]`
      );
    }
    if (min === max) {
      // Consume one step so PRNG stream advancement stays uniform.
      next();
      return min;
    }
    const span = max - min + 1;
    const value = min + Math.floor(next() * span);
    return value > max ? max : value;
  };

  const nextRange = (min: number, max: number): number => {
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
      throw new RangeError(`Invalid numeric range [${min}, ${max}]`);
    }
    const u = next();
    if (min === max) {
      return min;
    }
    return min + u * (max - min);
  };

  return {
    next,
    nextInt,
    nextRange,
  };
}
