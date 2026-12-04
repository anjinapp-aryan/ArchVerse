import { INK_PALETTE, type InkPaletteColor } from "@/engine/materials/inkMaterials";
import type { LLDComponentRole } from "@/engine/lld/lldTypes";

/**
 * Accent palette per LLD component role. Applied through the primitive's
 * existing `accentPalette` slot (blade fins / accent parts), so it only swaps
 * which shared toon material a mesh uses: mesh count and draw calls are
 * unchanged.
 */
const ROLE_ACCENT: Readonly<Record<LLDComponentRole, InkPaletteColor>> = {
  // Edge / transport
  listener: "accentBlue",
  parser: "accentBlue",
  client: "accentBlue",
  // Guards & traffic shaping
  validator: "accentCyan",
  filter: "accentCyan",
  limiter: "accentCyan",
  policy: "accentCyan",
  router: "accentCyan",
  strategy: "accentCyan",
  resilience: "accentRed",
  // Application & domain logic
  handler: "accentBlue",
  service: "accentIndigo",
  domain: "accentViolet",
  planner: "accentIndigo",
  optimizer: "accentViolet",
  engine: "accentIndigo",
  scheduler: "accentIndigo",
  worker: "accentIndigo",
  // Persistence
  repository: "accentEmerald",
  adapter: "copper",
  wal: "accentEmerald",
  replication: "accentEmerald",
  registry: "accentEmerald",
  pool: "accentLime",
  log: "accentLime",
  // Caching & messaging
  cache: "accentAmber",
  publisher: "accentMagenta",
  consumer: "accentMagenta",
  queue: "accentMagenta",
};

/**
 * Several roles (notably `handler`) cover different jobs; the component id
 * and label disambiguate them so neighbouring racks never look identical.
 */
const KEYWORD_ACCENT: ReadonlyArray<readonly [string, InkPaletteColor]> = [
  ["exception", "accentRed"],
  ["error", "accentRed"],
  ["mapper", "accentLime"],
  ["response", "accentLime"],
  ["controller", "accentBlue"],
];

export interface LldAccentSubject {
  readonly id: string;
  readonly role: LLDComponentRole;
  readonly name?: string;
  readonly shortLabel?: string;
}

export function resolveLldAccentPalette(component: LldAccentSubject): InkPaletteColor {
  const text = `${component.id} ${component.shortLabel ?? ""} ${
    component.name ?? ""
  }`.toLowerCase();
  for (const [keyword, palette] of KEYWORD_ACCENT) {
    if (text.includes(keyword)) {
      return palette;
    }
  }
  return ROLE_ACCENT[component.role] ?? "accentBlue";
}

/** Hex colour for the role accent (used for the matching pill-badge dot). */
export function resolveLldAccentHex(component: LldAccentSubject): string {
  return INK_PALETTE[resolveLldAccentPalette(component)];
}
