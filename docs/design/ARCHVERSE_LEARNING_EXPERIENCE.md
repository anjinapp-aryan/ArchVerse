# ArchVerse Phase 10 — Interactive Learning Experience & Information Architecture

**Authors:** Agent 6 & 7 — Product UX Designer & Learning Experience Designer  
**Design Foundation:** `docs/design/ARCHVERSE_VISUAL_DESIGN_SYSTEM.md`, `docs/research/ARCHVERSE_VISUAL_REUSE_AUDIT.md`  
**Scope:** Structured A–J Component Pedagogy, Guided vs. Exploration Modes, HLD-to-LLD Continuity, and Responsive Atlas Layout Hierarchy

---

## 1. Pedagogical Model: The A–J Engineering Atlas Datasheet

Every infrastructure primitive in ArchVerse (`src/engine/primitives/primitiveTypes.ts`) and every chapter in `REQUEST_JOURNEY_LESSON` (`src/engine/lessons/requestJourneyLesson.ts`) is backed by a structured 10-part knowledge model in `src/engine/lessons/componentLearningGuide.ts` and rendered through `src/components/shell/StructuredLearningGuide.tsx`.

Rather than presenting isolated bullet lists or generic prose, the learning rail presents each architectural building block as a technical datasheet with boxed mono indices `[A]` through `[J]`:

| Index | Section | Learning Objective | Progressive Disclosure State |
| --- | --- | --- | --- |
| **[A]** | **What is this?** | Plain-language mental model of the component and its boundary | Expanded by default |
| **[B]** | **Why do we need it?** | The concrete distributed-systems problem solved (latency, durability, isolation, scale) | Expanded by default |
| **[C]** | **How does it work?** | Numbered step-by-step execution mechanics (`01`, `02`, `03`) | Expanded by default |
| **[D]** | **Request lifecycle** | Explicit `incoming` -> `internal` -> `outgoing` packet/port trace | Expanded by default |
| **[E]** | **Internal architecture** | Grounded strictly in ArchVerse's actual primitive `internalParts` and Phase 6 LLD modules | Expandable (`Expand E–I` toggle) |
| **[F]** | **Real-world example** | Production systems (Cloudflare, NGINX/HAProxy, Kafka, Redis, PostgreSQL, etc.) | Expandable |
| **[G]** | **Failure scenarios** | Trigger, cascade risk, and mitigation — auto-expands & highlights when a simulation failure scenario (`slow-database`, `node-crash`, `traffic-spike`, `cache-failure`) is active | Expandable (auto-opens on active fault) |
| **[H]** | **Performance considerations** | Latency profile, throughput driver, primary bottleneck, and scaling knobs | Expandable |
| **[I]** | **Interview perspective** | Senior system-design interview question with architectural trade-offs | Expandable |
| **[J]** | **Knowledge check** | Interactive multiple-choice check with immediate grounded feedback; binds to `chapter.knowledgeCheck` (`lesson-knowledge-check`) in Lesson mode | Always visible when present |

### Grounding Guarantee (Zero Invented Internals)
Section **[E]** in `componentLearningGuide.ts` exclusively references real internal part IDs from `src/engine/primitives/catalog/*.ts` and real LLD module names from `src/engine/lld/blueprints/*.ts` (`lld-api-gateway`, `lld-request-router-internals`, `lld-load-balancer`, `lld-microservice`, `lld-cache-cluster`, `lld-message-broker`, `lld-database`, `lld-worker-pool`). Primitives without an LLD drill-down (`ClientCluster`, `DNSResolver`, `CDNEdge`, `ServiceDiscovery`, `CacheNode`, `QueueNode`, `ShardRing`, `ReplicaSet`) document their exact 3D assembly parts cleanly without fabricating non-existent LLD submodules.

---

## 2. Guided vs. Exploration Modes & Deterministic Synchronization

The workspace supports two complementary learning modes managed in `src/state/useWorkspaceStore.ts`:

1. **Guided Mode (`lessonMode === "guided"`):**
   - Stepping (`Next Step →`, `← Prev Step`, timeline scrub, or chapter pill `C01`–`C11`) advances the deterministic simulation clock (`currentTimeMs`), updates `LessonPlayer` narrative and active `ComponentLearningEntry`, and issues camera focus cues (`overview`, `focus-component`, `focus-connection`).
   - Selecting a 3D node directly in the viewport or `InspectionPanel` synchronizes the A–J guide to the selected primitive while offering a one-click **Sync to Step** action to return to the chapter's primary component.
2. **Exploration Mode (`lessonMode === "exploration"`):**
   - Orbiting or zooming manually with the pointer transitions the lesson badge from `GUIDED` to `EXPLORATION` **without mutating simulation time** (`currentTimeMs` remains intact).
   - A high-contrast **Return to Guided Mode** button (`return-to-guided-btn`) immediately restores the active step's camera framing.
3. **Scenario Injection Synchronization (`activeScenario`):**
   - Switching between `nominal`, `slow-database`, `node-crash`, `traffic-spike`, and `cache-failure` in `TelemetryRail.tsx` deterministically updates 3D packet/node health visuals, `experiment-comparison-panel` baseline deltas (`Windowed 3s`, `Instantaneous`, `Cumulative`), and auto-expands/highlights matching fault blocks in Section **[G]**.

---

## 3. HLD-to-LLD Narrative Continuity

ArchVerse connects High-Level Design (HLD) topologies to Low-Level Design (LLD) internals without breaking learner context:

- **Contextual Entry CTAs:** Whenever a focused or selected HLD component resolves to an LLD blueprint via `resolveLldBlueprintForHldComponent()`, both `StructuredLearningGuide` (`guide-lld-drilldown-btn`) and `InspectionPanel` (`lld-drilldown-button`) surface a direct **Drill Down to Internal LLD** action.
- **Persistent Breadcrumbs & State Restoration:** `LldNavigationBar.tsx` displays `HLD › Level-1 LLD › Level-2 Nested LLD` breadcrumbs and preserves the learner's HLD camera vantage, selection, and lesson timestamp across transitions.
- **Continuous Pedagogy Inside LLD (`LldContextPanel.tsx`):** Inside an LLD blueprint, the right rail pairs:
  - Blueprint responsibility, conceptual distinction, and learning objectives;
  - Simulation-derived **Active Processing Stage** and verbatim parent HLD metrics (`projectLldSimulation`);
  - Interactive internal module inspection (`Inputs`, `Outputs`, `Dependencies`, `Failure Conditions`) and nested drill-down (`Open Nested LLD`);
  - Blueprint LLD quizzes (`lld-quiz-*`) followed by the synchronized **[A]–[I]** Atlas Context block so HLD concepts and internal module mechanics read as one continuous system narrative.

---

## 4. Screen Hierarchy & Responsive Layout Budget

### Desktop (`>= 1024px`)
- **Single-Row Atlas Header (`DraftingHeader.tsx`, `<= 44px` on desktop):** Owns platform identity (`AV` + `ArchVerse` serif title + sheet code), `Paths`/`Dashboard` navigation, `Scene` selector, `Domain` selector, `HLD | LLD` scope toggle, and inspector rail collapse toggle. Duplicate camera controls were removed from the header.
- **3D Blueprint Viewport Hero (`>= 65%` desktop area):** `PersistentViewportHost.tsx` sits inside an Inkworks drafting frame with `1–8` / `A–D` coordinate zone ticks (`lg+`), `#f8f9fb` paper with `20px/100px` grid, margin-pinned de-overlapped callouts (`translate-x-0` left margin, `-translate-x-full` right margin), and the single authoritative `ViewportToolbar.tsx` (`ISO | TOP | FRONT | SIDE`, `Reset`, `Explode`, `X-Ray`, `Grid`, `Callouts`, and FPS/Draw-Call telemetry).
- **Slim Deterministic Timeline (`TimelineTransport.tsx`):** Round playback buttons, `0.5x | 1x | 2x` speed selector, scrubber, and color-coded flow dots on `C01`–`C11` chapter pills.
- **Reordered Inspector Rail (`lg:w-[340px] xl:w-[376px]`):**
  1. **[A] Learning & Explanation Hero** (`ExplanationPanel` -> `LessonPlayer` / `LldContextPanel` + A–J `StructuredLearningGuide`)
  2. **[B] 3D Inspection & Cutaway** (`InspectionPanel`)
  3. **[C] Telemetry & Scenarios** (`TelemetryRail`)

### Tablet (`768 × 1024`) & Mobile (`390 × 844`)
- **Top Sticky/Bounded 3D Canvas (`45vh`–`48vh`, `>= 320px`):** Keeps the WebGL canvas, timeline transport, and tab bar visible above the fold with zero horizontal overflow.
- **Narrow Mobile Callout Compaction (`< 520px`):** Floating multi-line callout balloons over the 3D scene are replaced by a crisp single-line `mobile-active-component-pill` in the lower canvas corner so small screens remain uncluttered.
- **Accessible 3-Tab Inspector Switcher (`Explanation` | `Inspection` | `Telemetry & Scenarios`):** Supports full `ArrowLeft` / `ArrowRight` / `Home` / `End` keyboard navigation.
