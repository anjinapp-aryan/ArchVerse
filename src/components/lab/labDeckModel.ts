/** Pure helpers for the Poke & Break lab deck (no React). */

export interface DeckControl {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly defaultValue: number;
  readonly kind?: "range" | "toggle" | "select";
  readonly options?: readonly { readonly value: number; readonly label: string }[];
  readonly description?: string;
}

export interface DeckTrigger {
  readonly id: string;
  readonly label: string;
  readonly severity: "warning" | "critical";
  readonly durationMs: number;
  readonly cooldownMs?: number;
  readonly description?: string;
}

export interface DeckInjection {
  readonly id: string;
  readonly atMs: number;
  readonly durationMs: number;
}

export type TriggerState = "ready" | "active" | "cooldown";

export interface TriggerStatus {
  readonly state: TriggerState;
  /** Ms until the current phase ends (0 when ready). */
  readonly remainingMs: number;
  /** Number of currently active instances. */
  readonly activeCount: number;
  /** 0..1 progress through the current cooldown (1 when ready/active). */
  readonly cooldownProgress: number;
}

export function computeTriggerStatus(
  trigger: Pick<DeckTrigger, "id" | "durationMs" | "cooldownMs">,
  injections: readonly DeckInjection[],
  nowMs: number,
): TriggerStatus {
  const prefix = `${trigger.id}#`;
  const cooldownLen = Math.max(0, trigger.cooldownMs ?? trigger.durationMs);
  let activeCount = 0;
  let activeRemaining = 0;
  let cooldownRemaining = 0;
  let cooldownProgress = 1;
  for (const inj of injections) {
    if (!inj.id.startsWith(prefix)) continue;
    if (nowMs < inj.atMs) continue;
    const endActive = inj.atMs + inj.durationMs;
    if (nowMs < endActive) {
      activeCount += 1;
      activeRemaining = Math.max(activeRemaining, endActive - nowMs);
    }
    const endCooldown = inj.atMs + cooldownLen;
    if (nowMs < endCooldown) {
      const rem = endCooldown - nowMs;
      if (rem > cooldownRemaining) {
        cooldownRemaining = rem;
        cooldownProgress = cooldownLen > 0 ? (nowMs - inj.atMs) / cooldownLen : 1;
      }
    }
  }
  if (activeCount > 0) {
    return { state: "active", remainingMs: activeRemaining, activeCount, cooldownProgress: 1 };
  }
  if (cooldownRemaining > 0) {
    return { state: "cooldown", remainingMs: cooldownRemaining, activeCount: 0, cooldownProgress };
  }
  return { state: "ready", remainingMs: 0, activeCount: 0, cooldownProgress: 1 };
}

function trimNumber(value: number, decimals: number): string {
  const s = value.toFixed(decimals);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

function decimalsFor(step: number): number {
  if (!Number.isFinite(step) || step <= 0 || Number.isInteger(step)) return 0;
  const s = String(step);
  const idx = s.indexOf(".");
  return idx < 0 ? 0 : Math.min(4, s.length - idx - 1);
}

export function formatControlValue(control: DeckControl, value: number): string {
  if (control.kind === "toggle") return value >= 0.5 ? "On" : "Off";
  if (control.kind === "select") {
    const opt = control.options?.find((o) => o.value === value);
    if (opt) return opt.label;
  }
  if (!Number.isFinite(value)) return "—";
  const text = trimNumber(value, decimalsFor(control.step));
  return control.unit ? `${text} ${control.unit}` : text;
}

export function isControlModified(control: Pick<DeckControl, "defaultValue" | "step">, value: number): boolean {
  const eps = Math.max(1e-9, Math.abs(control.step || 0) * 1e-6);
  return Math.abs(value - control.defaultValue) > eps;
}

/** Baseline (default) value text, e.g. "base 120 rps". */
export function formatBaseValue(control: DeckControl): string {
  return `base ${formatControlValue(control, control.defaultValue)}`;
}

/** Seconds text for durations/cooldowns: 6000 -> "6 s", 1500 -> "1.5 s". */
export function formatSeconds(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  return `${trimNumber(Math.max(0, ms) / 1000, 1)} s`;
}

/** Separate duration / cooldown fields for a trigger (cooldown defaults to duration). */
export function triggerTiming(trigger: Pick<DeckTrigger, "durationMs" | "cooldownMs">): {
  duration: string;
  cooldown: string;
} {
  return {
    duration: formatSeconds(trigger.durationMs),
    cooldown: formatSeconds(trigger.cooldownMs ?? trigger.durationMs),
  };
}

export function countModified(controls: readonly DeckControl[], values: Readonly<Record<string, number>>): number {
  let n = 0;
  for (const c of controls) if (isControlModified(c, values[c.id] ?? c.defaultValue)) n += 1;
  return n;
}

/** "2 modified · 1 incident", or "No changes" when nothing is modified or running. */
export function summarizeDeck(modified: number, incidents: number): string {
  if (modified <= 0 && incidents <= 0) return "No changes";
  const parts: string[] = [];
  if (modified > 0) parts.push(`${modified} modified`);
  if (incidents > 0) parts.push(`${incidents} ${incidents === 1 ? "incident" : "incidents"}`);
  return parts.join(" · ");
}

/** Viewport height (px) at or below which the deck starts compact. */
export const COMPACT_MAX_HEIGHT_PX = 820;
/** Viewport width (px) below which the deck also starts compact (narrow/mobile). */
export const COMPACT_NARROW_MAX_WIDTH_PX = 767;
export const COMPACT_MEDIA_QUERY = `(max-height: ${COMPACT_MAX_HEIGHT_PX}px), (max-width: ${COMPACT_NARROW_MAX_WIDTH_PX}px)`;

export function isShortViewport(heightPx: number): boolean {
  return Number.isFinite(heightPx) && heightPx <= COMPACT_MAX_HEIGHT_PX;
}

/** Mirrors COMPACT_MEDIA_QUERY: short (<= 820px high) OR narrow (< 768px wide). */
export function shouldAutoCompact(widthPx: number, heightPx: number): boolean {
  return isShortViewport(heightPx) || (Number.isFinite(widthPx) && widthPx <= COMPACT_NARROW_MAX_WIDTH_PX);
}

/** Learner override (non-null) wins over the automatic short-viewport decision. */
export function resolveCompact(userOverride: boolean | null, autoCompact: boolean): boolean {
  return userOverride ?? autoCompact;
}

export function sparklinePath(
  values: readonly number[],
  width: number,
  height: number,
  opts: { min?: number; max?: number } = {},
): string {
  const pts = values.filter((v) => Number.isFinite(v));
  if (pts.length === 0) return "";
  let lo = opts.min ?? Math.min(...pts);
  let hi = opts.max ?? Math.max(...pts);
  if (hi < lo) [lo, hi] = [hi, lo];
  const span = hi - lo;
  const f = (n: number) => String(Math.round(n * 100) / 100);
  const y = (v: number) => (span === 0 ? height / 2 : height - ((Math.min(hi, Math.max(lo, v)) - lo) / span) * height);
  if (pts.length === 1) { const y0 = f(y(pts[0] as number)); return `M0 ${y0}L${f(width)} ${y0}`; }
  const stepX = width / (pts.length - 1);
  return pts.map((v, i) => `${i === 0 ? "M" : "L"}${f(i * stepX)} ${f(y(v))}`).join("");
}
