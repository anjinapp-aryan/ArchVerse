/**
 * Single semantic color identity shared by the 3D viewport, the 2D schematic,
 * telemetry and inspection panels. Pure data: no DOM, no Three.js.
 * Mirrors the `--c-*` custom properties declared in `globals.css`.
 */
export type SemanticCategory =
  | "compute"
  | "cache"
  | "database"
  | "messaging"
  | "network"
  | "storage"
  | "worker"
  | "client";

export const SEMANTIC_COLORS: Readonly<Record<SemanticCategory, string>> = {
  compute: "#3b82f6",
  cache: "#fb923c",
  database: "#10d9a0",
  messaging: "#a78bfa",
  network: "#22d3ee",
  storage: "#fbbf24",
  worker: "#e879f9",
  client: "#94a3b8",
};

export const STATUS_COLORS = {
  healthy: "#4ade80",
  degraded: "#fbbf24",
  failure: "#ff5d6c",
} as const;

const RULES: ReadonlyArray<readonly [RegExp, SemanticCategory]> = [
  [/cache|redis|memcache|cdn/, "cache"],
  [/database|db|replica|primary|wal|sql|postgres|mongo/, "database"],
  [/queue|broker|kafka|topic|stream|message|event|publish|subscri|listener/, "messaging"],
  [/worker|consumer|job|scheduler|batch/, "worker"],
  [/storage|blob|bucket|object|disk|volume|s3/, "storage"],
  [/gateway|balancer|lb|router|dns|proxy|ingress|network|firewall|edge/, "network"],
  [/client|browser|user|mobile|source/, "client"],
];

/** Maps a node id / role / kind string to its semantic category. */
export function semanticCategoryFor(...hints: ReadonlyArray<string | undefined>): SemanticCategory {
  const text = hints.filter(Boolean).join(" ").toLowerCase();
  for (const [re, cat] of RULES) {
    if (re.test(text)) return cat;
  }
  return "compute";
}

export function semanticColorFor(...hints: ReadonlyArray<string | undefined>): string {
  return SEMANTIC_COLORS[semanticCategoryFor(...hints)];
}
