/**
 * Phase 13 intelligence rule thresholds. Every finding cites the threshold it
 * compared against, so these constants are the single source of truth.
 */

export const THRESHOLDS = Object.freeze({
  /** Utilization (0..1) at/above which a component is a warning / critical bottleneck. */
  saturationWarning: 0.85,
  saturationCritical: 0.95,
  /** maxQueueDepth / queueCapacity at/above which a queue is considered overloaded. */
  queueFillRatio: 0.8,
  /** Critical-path share of e2e p95 at/above which the hotspot is a warning (else info). */
  hotspotWarningShare: 0.5,
  /** A child edge p95 at/above this multiple of its siblings' median is a slow branch. */
  slowBranchMultiple: 2,
  /** failed/sent ratio above which a connection is constrained. */
  edgeFailureRatio: 0.01,

  /** Capacity: projected saturation below this load multiplier is a warning. */
  capacitySaturationMultiple: 1.5,
  /** queueGrowthRisk levels (utilization). */
  queueRiskHigh: 0.85,
  queueRiskLow: 0.6,
  queueRiskSaturated: 0.95,

  /** Cache. */
  cacheMinLookups: 100,
  cacheLowHitRatePct: 50,
  cacheEvictionRatio: 0.1,
  cacheFlushDropWarningPts: 20,

  /** Database. */
  dbPoolWarning: 0.85,
  dbPoolCritical: 0.95,
  staleReadPct: 5,
  replicationLagMultiple: 2,

  /** Messaging. */
  consumerLagMin: 100,
  retryRatio: 0.05,

  /** Reliability (error %). */
  errorPctWarning: 1,
  errorPctCritical: 5,

  /** Target utilization used when sizing recommendations. */
  targetUtilization: 0.7,
});

/** Comparison noise floors (absolute) per unit. Tolerance = max(5% of |baseline|, floor). */
export const COMPARE_TOLERANCE = Object.freeze({
  relative: 0.05,
  msFloor: 1,
  pctPointsFloor: 0.5,
  rpsFloor: 0.5,
  utilizationFloor: 0.02,
  lagFloor: 1,
});
