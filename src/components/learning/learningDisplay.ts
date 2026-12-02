import type {
  DifficultyLevel,
  ProgressStatus,
} from "@/engine/learning/learningTypes";
import {
  LEARNING_DOMAINS,
  type LearningDomainId,
  type ScenarioPresetId,
} from "@/engines/content/shellSchema";

const DOMAIN_LABEL_MAP = new Map<LearningDomainId, string>(
  LEARNING_DOMAINS.map((d) => [d.id, d.label])
);

export function getDomainLabel(domain: LearningDomainId): string {
  return DOMAIN_LABEL_MAP.get(domain) ?? domain;
}

export const DIFFICULTY_META: Readonly<
  Record<DifficultyLevel, { readonly label: string; readonly className: string }>
> = {
  foundational: {
    label: "Foundational",
    className: "border-emerald-700 bg-emerald-50 text-emerald-800",
  },
  intermediate: {
    label: "Intermediate",
    className: "border-blue-700 bg-blue-50 text-blue-800",
  },
  advanced: {
    label: "Advanced",
    className: "border-violet-700 bg-violet-50 text-violet-800",
  },
};

export const STATUS_META: Readonly<
  Record<ProgressStatus, { readonly label: string; readonly className: string }>
> = {
  "not-started": {
    label: "Not Started",
    className: "border-slate-300 bg-slate-50 text-slate-700",
  },
  "in-progress": {
    label: "In Progress",
    className: "border-blue-700 bg-blue-50 text-blue-800",
  },
  completed: {
    label: "Completed",
    className: "border-emerald-700 bg-emerald-50 text-emerald-800",
  },
  locked: {
    label: "Locked",
    className: "border-amber-700 bg-amber-50 text-amber-900",
  },
};

export const SCENARIO_LABEL_MAP: Readonly<Record<ScenarioPresetId, string>> = {
  nominal: "Nominal Baseline",
  "traffic-spike": "Traffic Spike",
  "cache-failure": "Cache Failure",
  "node-crash": "Node Crash",
  "slow-database": "Slow Database",
};

export function formatMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return "0 min";
  }
  if (minutes < 60) {
    return `${Math.round(minutes)} min`;
  }
  const hrs = Math.floor(minutes / 60);
  const rem = Math.round(minutes % 60);
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

export function formatSecondsFromMs(ms: number | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) {
    return "0.0s";
  }
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

export function formatIsoDateTime(iso: string | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
