# ArchVerse Phase 10 — Visual Design System ("Premium Interactive Engineering Atlas")

**Author:** Agent 1 — Creative Director & Open-Source Reuse Auditor  
**Aesthetic Lineage:** Adapted from `Moh4696/inkworks-skill` (`references/look.md`, `kit/css/sheet.css`, `references/lessons.md`, MIT License) and grounded in ArchVerse's `three@0.187.0` ink-drafting engine (`src/engine/materials/*`).  
**Design Principle:** *An engineering atlas page that moves.* Crisp technical paper, deep ink linework, editorial typography, zero dark-neon clutter, zero rounded SaaS card bloat, and unobstructed 3D architectural clarity.

---

## 1. Typography Scale & Font Tokens

ArchVerse pairs three distinct typographic voices loaded via `next/font/google` in `src/app/layout.tsx` and bound to CSS custom properties in `src/app/globals.css`:

| Role | Font Family & CSS Token | Fallback Stack | Usage |
| --- | --- | --- | --- |
| **Display Serif** | `Instrument Serif` (`--font-serif`) | `"Iowan Old Style", Georgia, serif` | Blueprint editorial titles, active chapter/phase names, oversized italic phase numbers (`01`, `02`, …), and drawing title-block headings. |
| **Clean UI Sans** | `Geist` (`--font-sans`) | `ui-sans-serif, system-ui, -apple-system, sans-serif` | Body explanations, control labels, inspection descriptions, callout part names, navigation links. |
| **Tabular Mono** | `Geist Mono` (`--font-mono`) | `ui-monospace, Menlo, Consolas, monospace` | Sheet codes (`AV-HLD-01`), zone coordinates (`1–8`, `A–E`), telemetry metrics, timestamps, status badges, camera presets, callout balloon numbers. Always paired with `font-variant-numeric: tabular-nums` for dynamic values. |

### Type Scale (Desktop Baseline -> Short Desktop `height <= 820px` -> Mobile `<= 960px`)

| Token / Element | Family | Weight | Desktop (`> 820px` H) | Short Desktop (`<= 820px` H) | Mobile (`<= 960px` W) | Line Height / Tracking |
| --- | --- | --- | --- | --- | --- | --- |
| **Phase Index (`01`)** | `--font-serif` | `400 italic` | `52px` (`3.25rem`) | `44px` (`2.75rem`) | `44px` (`2.75rem`) | `0.85` / `-0.02em` |
| **Atlas Sheet Title (`H1`)** | `--font-serif` | `400` | `32px`–`36px` | `28px` | `28px` | `1.05` / `-0.015em` |
| **Phase / Chapter Heading** | `--font-serif` | `400` | `26px` (`1.625rem`) | `22px` (`1.375rem`) | `22px` | `1.1` / `-0.01em` |
| **Datasheet Section Title** | `--font-mono` | `500` | `10.5px` uppercase | `10px` uppercase | `10px` uppercase | `1.0` / `+0.08em` |
| **Body / Explanation Prose** | `--font-sans` | `400` | `13px`–`14px` | `12.5px` | `13px` | `1.45` / `0` |
| **UI Control / Button Label** | `--font-sans` / `--font-mono` | `500` | `11px`–`12px` | `11px` | `11.5px` | `1.0` / `+0.02em` |
| **Telemetry Value / Readout** | `--font-mono` | `500` | `12px` (`tabular-nums`) | `11.5px` | `12px` | `1.1` / `0` |
| **Badge / Zone Tick / Caption** | `--font-mono` | `400`–`500` | `10px` uppercase | `9.5px` uppercase | `10px` uppercase | `1.0` / `+0.06em` |

**Editorial Copy Discipline:** Keep explanatory summaries concise (2–3 sentences per active phase), emphasize *what moves, what routes, and why it bottlenecks*, and avoid generic marketing adjectives or decorative em-dash clutter in micro-labels.

---

## 2. Color Palette & Material Brightness Floor

### 2.1 Drafting Paper, Desk & Ink Hierarchy (2D UI Tokens)

| CSS Token | Hex / Value | Semantic Role |
| --- | --- | --- |
| `--paper` | `#f8f9fb` | Primary drafting sheet background, viewport paper backing, panel surfaces |
| `--desk` | `#eef2f6` | Subtle recessed desk / secondary header or docked rail backing |
| `--ink` | `#161b26` | Primary text, `2px` section top rules, `1.5px` inner sheet border, active toggle fills, 3D ink edges & silhouettes |
| `--ink-2` | `#4a5263` | Secondary body copy, narrative explanations, inactive control labels |
| `--ink-3` | `#8a93a3` | Muted metadata, zone ticks (`1–8`, `A–E`), axis labels, keyboard hints |
| `--rule` | `#cfd6e0` | Structural hairline dividers, outer `1px` sheet border, input borders |
| `--rule-soft` | `#e4e9f0` | Intra-table telemetry row separators |
| `--grid-minor` | `rgba(70, 110, 160, 0.06)` | `20px` minor drafting grid lines (when Grid is enabled) |
| `--grid-major` | `rgba(70, 110, 160, 0.11)` | `100px` major drafting grid lines (when Grid is enabled) |

### 2.2 Semantic Flow, Tier & Health Hues

| Semantic Meaning | Token | Hex | Contrast Tint (Badge Fill) | Usage Across 2D UI & 3D Flows |
| --- | --- | --- | --- | --- |
| **Sync Request / Selection** | `--flow-sync` | `#2563eb` | `#eff6ff` (border `#2563eb`) | Synchronous HTTP/RPC packet trajectories, active selection edge highlight, focus rings |
| **Response / Healthy** | `--flow-response` | `#059669` | `#ecfdf5` (border `#059669`) | Return path packets, healthy node status, nominal throughput indicators |
| **Async / Event Stream** | `--flow-async` | `#7c3aed` | `#f5f3ff` (border `#7c3aed`) | Message broker / queue / background worker event trajectories |
| **Alert / Degraded / Warning** | `--flow-alert` | `#d97706` | `#fffbeb` (border `#d97706`) | Elevated queue depth, cache eviction warning, P95 latency threshold |
| **Critical / Fault / Offline** | `--flow-critical` | `#dc2626` | `#fef2f2` (border `#dc2626`) | Dropped packets, offline/crashed node, bottleneck emphasis, redline markers |

### 2.3 3D Material Palette & Brightness Floor (`src/engine/materials/inkMaterials.ts`)

Every 3D solid material uses `MeshToonMaterial` with a 3-step nearest-filtered `DataTexture` ramp (`[150, 205, 255]`). Because `#161b26` ink edges and inverted-hull silhouettes wrap every part against `#f8f9fb` paper, **no opaque solid material may go darker than `#8f98a7`** (`INK_BRIGHTNESS_FLOOR_HEX`); darker values collapse into unreadable black blobs (`inkworks-skill/references/lessons.md` L11).

| `INK_PALETTE` Key | Hex | Architectural Role |
| --- | --- | --- |
| `ceramic` | `#ffffff` | Primary bright enclosures, clean chassis caps, label plates |
| `alloy` | `#eef1f5` | Secondary machined housings, rack rails, manifold sleeves |
| `chassis` | `#c3ccd8` | Standard compute/server chassis bodies (structural baseline) |
| `slate` | `#a4afbe` | Recessed structural frames, backplanes, heat-sink fins |
| `darkTrim` | `#8f98a7` | **Brightness floor** — base plinths, gaskets, cable boots, rubber isolators |
| `copper` | `#d39a63` | Output ports, power busbars, storage platters, thermal heatpipes |
| `accentBlue` | `#4d8fe0` | Ingress/routing hardware accents, input ports, recovering state |
| `accentEmerald` | `#3ea882` | Healthy status LEDs/indicators, bidirectional ports |
| `accentAmber` | `#d99626` | Degraded health state, high-load throttling accents |
| `accentRed` | `#de5a47` | Offline/fault indicator, dropped-packet flash sprites |
| `glass` | `#8dbcf2` (`opacity: 0.26`) | Translucent fluid/packet conduits, pipe volumes, X-ray internal sleeves |

**Light & Blend Rules:**
- **Zero additive blending on `#f8f9fb`:** Additive particles disappear on white paper. Packet dots (`stream()`) and fault sparks (`flash()`) must use `NormalBlending`.
- **Heat / Saturation Feedback:** Lerp the material's `color` toward `#de5a47` / `#dc2626` rather than raising `emissive`, which washes out under `NoToneMapping` on white paper.

---

## 3. Surface Hierarchy & Visual Discipline

1. **Zero Generic SaaS Card Clutter:**
   - Ban dark-mode neon glows, `backdrop-blur` glassmorphism pills, heavy drop shadows (`shadow-md`/`shadow-lg`), and nested rounded cards (`rounded-xl`) inside the drafting workspace.
   - All structural UI surfaces are **sharp (`0px`–`2px` radius)** except circular numbering balloons (`rounded-full`) and round play/step transport buttons (`rounded-full`).
2. **Engineering Sheet Frame (Viewport Perimeter):**
   - Outer hairline border: `1px solid #cfd6e0` (`inset: 8px` on desktop).
   - Inner active ink frame: `1.5px solid #161b26` (`inset: 22px` on desktop, leaving a `14px` coordinate margin channel).
   - Coordinate Zone Markers inside the `14px` margin channel: numbers `1`–`8` centered across top and bottom edges, letters `A`–`E` centered vertically down left and right edges in `9.5px` `--font-mono` `--ink-3` (`#8a93a3`), separated by `1px solid #cfd6e0` tick marks. Automatically hidden below `960px` width to preserve mobile canvas area.
3. **Open Datasheet Sections (Inspector Rail):**
   - Each major rail section (`Inspection`, `Explanation`, `Telemetry`) uses Inkworks' **open datasheet block** grammar instead of boxed cards:
     - Top rule: `border-top: 2px solid #161b26` (`padding-top: 10px`).
     - Section header row: boxed `18px × 18px` `1px solid #161b26` mono index badge (`A`, `B`, `C`) + `10.5px` uppercase `--font-mono` label (`--ink-2`).
     - Internal separators: `1px solid #cfd6e0` between subsections, `1px solid #e4e9f0` between telemetry key-value rows.
4. **Subtle 3D Sheet Zone Plates:**
   - Logical architectural tiers on the 3D ground plane (`Edge / Ingress`, `Compute Tier`, `Cache & Messaging`, `Persistence`) sit on ultra-subtle grounded zone plates: `0.02`–`0.04` fill tint (`#eef2f6` / `#e4e9f0`) framed by crisp `#cfd6e0` / `#8a93a3` hairline borders (`LineSegments` or `LineDashedMaterial`) and flat ground stencil labels (`canvasTex`), never thick opaque slabs that compete with component silhouettes.

---

## 4. Layout Consolidation & Responsive Breakpoints

### 4.1 Eliminating Duplicated Header / Viewport Toolbars (Observed Defect Fix)

Currently, `src/components/shell/DraftingHeader.tsx` (L253–283) and `src/components/viewport/ViewportToolbar.tsx` (L43–76) **duplicate** the exact same `ISO | TOP | FRONT | SIDE` camera preset group and `Reset` button, while `DraftingHeader` also packs Links, Scene select, Lesson 01 CTA, Domain select, HLD/LLD toggle, Explode, X-Ray, Grid, Callouts, and Sidebar toggle into a wrapping multi-line header.

**Phase 10 Single-Owner Consolidation:**
- **`DraftingHeader` (Top Bar, Single Row `<= 44px`):** Owns *Atlas Identity & Navigation* only:
  - Left: `AV` stamp + `ArchVerse` + sheet code (`AV-HLD-01`) + `Paths` / `Dashboard` links.
  - Center: `Scene` selector + `Domain` selector + `HLD | LLD` scope toggle (plus active LLD breadcrumb pill when inside LLD).
  - Right: `Grid` + `Callouts` view toggles + `Inspector Rail` collapse toggle.
- **`ViewportToolbar` (Top-Right of 3D Sheet, `pointer-events-auto`):** Single owner of *Camera & Spatial Inspection* controls:
  - `ISO | TOP | FRONT | SIDE` segmented camera preset bar + `Reset` icon button + `Explode` / `X-Ray` toggles + compact telemetry stamp (`60 FPS · 42 DC · DESKTOP`).
- **Top-Left Viewport Stamp:** Slim single-line sheet stamp (`VIEW: ISO · SCOPE: HLD` + active `EXPLODED` / `X-RAY` state pill only when active).
- **Bottom Viewport Bar:** Bottom-left compact packet flow legend (`Sync`, `Response`, `Async`, `Fault`) during active simulations; bottom-right dimensions/status stamp (`hidden` below `1024px` or when `height <= 820px` to keep viewport clean).
- **`TimelineTransport` (Bottom Dock, Compact `44px`–`52px`):** Single horizontal row on desktop containing Play/Pause + Step Back/Forward, `0.5x | 1x | 2x` segmented speed control, full-width scrub slider with chapter ticks, and `tabular-nums` timecode (`04.20s / 12.00s`).

### 4.2 Breakpoints & `>= 65%` Desktop 3D Viewport Budget

| Breakpoint | Window Size | Shell Layout & Dimensions | 3D Viewport Area Math | Compaction & Responsive Rules |
| --- | --- | --- | --- | --- |
| **Wide Desktop** | `1920 × 1080` | Header `44px`, Bottom Timeline `52px`, Right Inspector Rail `340px` (`17.7%` width) | `1580 × 984 = 1,554,720 px²` / `2,073,600 px²` = **`75.0%`** | Full engineering sheet border (`inset 8px` / `22px`) + `1–8` / `A–E` zone ticks; full 2-column de-overlapped callouts (`max 12`). |
| **Standard Desktop** | `1440 × 900` | Header `44px`, Bottom Timeline `52px`, Right Inspector Rail `320px` (`22.2%` width) | `1120 × 804 = 900,480 px²` / `1,296,000 px²` = **`69.5%`** | Full engineering sheet border + zone ticks; 2-column callouts; all 3 datasheet sections (`[A] Inspection`, `[B] Explanation`, `[C] Telemetry`) visible via rail scroll. |
| **Compact / Short Laptop** | `1366 × 768` | Short-screen media rule (`max-height: 820px`): Header `40px`, Bottom Timeline `44px`, Right Inspector Rail `300px` (`22.0%` width) | `1066 × 684 = 729,144 px²` / `1,049,088 px²` = **`69.5%`** *(up from `53.7%` currently)* | Shrink serif headings (`28px`), tighten datasheet padding, hide non-essential helper hints & viewport dimension badge, keep rail `<= 300px` (`280px`–`300px`). |
| **Tablet Portrait** | `768 × 1024` | Single-column stack: Sticky top 3D Viewport (`52vh` = `532px`), compact Timeline (`48px`), Tabbed Inspector below (`[Explanation] [Inspection] [Telemetry]`) | `768 × 532 = 408,576 px²` (`52.0%` of viewport) | Hide outer sheet zone ticks (`< 960px`); widen camera vertical FOV via `fitFov()`; compact top bar. |
| **Mobile** | `390 × 844` | Sticky top 3D Viewport (`48vh` = `405px`), compact Timeline (`44px`), Tabbed Inspector below + `env(safe-area-inset-bottom)` | `390 × 405 = 157,950 px²` (`48.0%` of viewport) | `fitFov()` preserves horizontal scene width; limit projected callouts to `<= 4` priority anchors (or tap-to-inspect caption strip); single-line compact controls; zero horizontal overflow (`scrollWidth <= innerWidth`). |

---

## 5. 3D Annotation, Balloon, Leader Line, Selection & Badge Specs

### 5.1 Numbering Balloons & 2-Column De-Overlapped Callouts

- **Balloon Chip Anatomy:**
  - Circular index badge: `19px × 19px` (`17px` on mobile), `border: 1.25px solid #161b26`, `background: #f8f9fb`, `Geist Mono` `9.5px` `font-weight: 500`, `tabular-nums`.
  - Label pill: `background: rgba(248, 249, 251, 0.90)` (lets grid breathe slightly while guaranteeing legibility), `1px solid #161b26` (or hairline `#cfd6e0` border with `#161b26` balloon), `Geist` `11.5px` `font-weight: 500`, `padding: 2px 6px`, `0px` border radius.
  - **Active / Selected State:** Balloon circle fills with `--flow-sync` (`#2563eb`) and `#ffffff` numeral; label border upgrades to `1.5px solid #2563eb`.
- **Elbow Leader Lines (`<svg>` overlay):**
  - Stroke: `1px` `rgba(22, 27, 38, 0.62)` (`#2563eb` at `1.4px` when hovered/selected), `stroke-linejoin: round`.
  - Geometry: 3-point elbow (`anchor -> horizontal/diagonal elbow ±18px..22px -> label edge`) with a `2.4px` radius anchor dot (`#161b26`, or `#2563eb` with `1px` `#f8f9fb` halo when active).
- **Free-Region De-Overlap Algorithm (`annotationProjector.ts`):**
  - Project each anchor + the 8 corners of the active scene/model bounding box (`footprint()`).
  - Compute the `free` safe rect inside the canvas (inset below top HUD bar `top + 48px`, above bottom legend/timeline `bottom - 44px`, and clear of sheet frame margin `28px`).
  - Place left-side labels at `max(free.left + maxLeftWidth + 6, modelMinX - reach)` (`reach = 36px`) and right-side labels at `min(free.right - maxRightWidth - 6, modelMaxX + reach)`, so labels sit beside the 3D architecture rather than colliding with the model or HUD toolbars.
  - Enforce `minGap = 26px` vertical separation (forward + backward clamp passes). On viewports `< 700px` wide, cap to priority anchors (`<= 4`) or show active-part caption only.

### 5.2 Selection Dimming & Focus Hierarchy

When a user selects a primitive (`selectedTarget.kind === "primitive"`) or connection (`selectedTarget.kind === "connection"`):
- **Primary Selected Primitive:** Full `INK_PALETTE` toon brightness, `#2563eb` edge highlight (`selectionEdgeMaterial`), and `1.5px` `#2563eb` balloon accent.
- **Directly Connected Neighbor Primitives & Incident Conduits:** Remain at `100%` opacity and crisp `#161b26` ink edges so upstream/downstream data paths read clearly.
- **Unrelated Sibling Primitives (Context Dimming):** Soften non-incident sibling fills toward `#eef2f6` paper tint (or `opacity: 0.42` with `edgeOpacity: 0.35`, keeping silhouettes legible without turning dark) so the selected subsystem pops immediately off the drafting sheet without losing spatial context.
- **Clearing Selection:** Clicking empty paper or pressing `Escape` restores `100%` opacity and `#161b26` ink weights in one frame.

### 5.3 Status & Telemetry Badges

All status badges use sharp `0px` corners, `1px` solid semantic borders, `Geist Mono` `10px` uppercase (`letter-spacing: 0.06em`), and tinted paper backgrounds (never rounded neon pills):

| State | Border | Background | Text | Optional Prefix Dot (`6px × 6px` square or circle) |
| --- | --- | --- | --- | --- |
| `HEALTHY` / `NOMINAL` | `#059669` | `#ecfdf5` | `#065f46` | `#059669` |
| `DEGRADED` / `ELEVATED` | `#d97706` | `#fffbeb` | `#92400e` | `#d97706` |
| `OFFLINE` / `FAULT` | `#dc2626` | `#fef2f2` | `#991b1b` | `#dc2626` |
| `RECOVERING` / `SYNC` | `#2563eb` | `#eff6ff` | `#1e40af` | `#2563eb` |
| `ASYNC` / `QUEUED` | `#7c3aed` | `#f5f3ff` | `#5b21b6` | `#7c3aed` |
| `NEUTRAL` / `SHEET META` | `#cfd6e0` | `#f8f9fb` | `#4a5263` | None |
