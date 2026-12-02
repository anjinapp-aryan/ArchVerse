# ArchVerse — Phase 7 Open-Source Reuse & Architecture Audit

> **Guiding Principle:** `REUSE > ADAPT > REFERENCE > BUILD`  
> **Verified Environment:** `Node v24.14.1` (Windows x64), `next@16.4.6` (`next build --webpack`), `react@19.3.1`, `react-dom@19.3.1`, `typescript@7.0.2`, `zod@4.6.7`, `zustand@5.1.0`, `tailwindcss@4.3.5`, `three@0.187.0`, `vitest@5.1.2`, `@playwright/test@1.65.1`.

---

## 1. Executive Summary & Phase 7 Architecture Decisions

Phase 7 transforms ArchVerse into a structured learning platform across all system design domains while preserving single-renderer WebGL continuity and pure TypeScript domain boundaries:

1. **Curriculum & Assessment Domain Modeling (`src/engine/learning/`):**
   - **REUSE** `zod@4.6.7`, `LEARNING_DOMAINS` (`src/engines/content/shellSchema.ts`), `REQUEST_JOURNEY_LESSON` + `lessonController.ts` (`src/engine/lessons/`), and `LLD_BLUEPRINT_CATALOGUE` + `lldNavigation.ts` (`src/engine/lld/`).
   - **ADAPT** pure-TS DFS cycle detection from `src/engine/lld/lldSchema.ts` for Curriculum Prerequisite DAG validation.
   - Zero imports from `react`, `next`, `three`, `zustand`, or browser DOM in `src/engine/learning/`.
2. **Server-Side Persistence (`src/server/learning/`):**
   - **ADAPT** Node 24's built-in `node:sqlite` (`DatabaseSync`, `WAL` mode, versioned SQL migrations, `serverExternalPackages: ["node:sqlite"]` in `next.config.ts`) behind clean repository functions — **0 new npm dependencies** and **0 native C++/MSVC `node-gyp` build issues on Windows**.
   - **REJECT** `better-sqlite3`, `@libsql/client`, `sql.js`, and `lowdb` (native Windows toolchain friction, extra WASM weight, or missing transactional integrity).
   - *Deployment Honesty:* Built-in `node:sqlite` provides real server-side ACID persistence across restarts and browser sessions on persistent Node runtimes; stateless serverless environments (e.g., ephemeral Vercel functions) require swapping the repository layer to PostgreSQL (`porsager/postgres` + `drizzle-orm`), documented in `TECHNOLOGY_DECISIONS.md` and `PHASE_7_COMPLETION_REPORT.md`.
3. **Authentication & Learner Sessions (`src/server/learning/auth.ts`):**
   - **ADAPT** *The Copenhagen Book* pattern using Node's built-in `node:crypto` (`scryptSync` per-user 16-byte random salt, `timingSafeEqual`, HMAC-SHA256 signed `HttpOnly; SameSite=Lax` cookies, server-side SQLite `sessions` table revocation, plus Origin check on mutations). Supports both seamless anonymous server-persisted learner sessions and real isolated user accounts (register, login, logout, profile display name, opt-in anonymous progress claim).
   - **REJECT** `lucia` (deprecated), `next-auth` v5 (perpetual beta + unnecessary callback complexity), and heavy SaaS auth providers.
4. **UI & Accessibility (`src/components/learning/`):**
   - **REUSE** `tailwindcss@4.3.5`, drafting-sheet tokens (`border-slate-300`, `bg-white`, `font-mono`, tabular numerals), and accessible roving-tabindex / `aria-live` patterns from `ArchVerseShell.tsx` and `LessonPlayer.tsx`.

---

## 2. Reusable Phase 1–6 Contracts (Zero Duplication)

- `src/engines/content/shellSchema.ts`: `LearningDomainId`, `LEARNING_DOMAINS`, `ScenarioPresetId`
- `src/engine/lessons/`: `REQUEST_JOURNEY_LESSON`, `LessonDefinition`, `LessonChapter`, `LessonKnowledgeCheck`, `resolveActiveChapterAndStep`, `deriveLessonState`, `extractMetricsBreakdown`, `compareExperimentFrames`
- `src/engine/lld/`: `LLD_BLUEPRINT_CATALOGUE`, `getLldBlueprint`, `resolveLldBlueprintForHldComponent`, `validateBlueprintHierarchy` DFS pattern
- `src/components/viewport/PersistentViewportHost.tsx` & `src/engine/viewport/viewportLifecycle.ts`: Single persistent `WebGLRenderer` mount untouched during curriculum/dashboard page routes (`/learn`, `/dashboard`, `/account`, `/login`, `/register`) and hydrated cleanly when entering `/` or `/lesson`

---

## 3. Open-Source Candidate Matrix

| Candidate | Repository / Reference | License | Maintenance | Next 16 / React 19 / TS 7 Compatibility | Dependencies / Security | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| Built-in `node:sqlite` (`DatabaseSync`) | Node.js Core ([nodejs/node](https://github.com/nodejs/node)) | MIT | Active (`Node v24.14.1` verified) | Full on Node 24 server routes via `serverExternalPackages: ["node:sqlite"]`; 0 native addon friction on Windows | 0 npm deps; parameterized statements prevent SQLi | **ADAPT** |
| Built-in `node:crypto` (`scryptSync` + HMAC-SHA256 cookies) | Node.js Core + [thecopenhagenbook.com](https://thecopenhagenbook.com) | MIT | Active | 100% compatible with Next.js App Router Route Handlers & cookies API | 0 npm deps; per-user 16B salt + `timingSafeEqual` + server session revocation | **ADAPT** |
| `postgres` (`postgres.js`) + `drizzle-orm` | [porsager/postgres](https://github.com/porsager/postgres), [drizzle-team/drizzle-orm](https://github.com/drizzle-team/drizzle-orm) | Unlicense / Apache-2.0 | Very active | Pure JS/TS, no `libpq` native builds | Clean production upgrade target when `DATABASE_URL` Postgres is provisioned | **REFERENCE (Future Swap)** |
| `better-sqlite3` | [WiseLibs/better-sqlite3](https://github.com/WiseLibs/better-sqlite3) | MIT | Active | High Windows native `.node` / MSVC rebuild risk on Node 24 | Unnecessary when `node:sqlite` is built in | **REJECT** |
| `@libsql/client` | [tursodatabase/libsql-client-ts](https://github.com/tursodatabase/libsql-client-ts) | MIT | Active | Windows optional native binary `@libsql/win32-x64-msvc` conflicts with Webpack bundling | Redundant for local SQLite | **REJECT** |
| `lucia` | [lucia-auth/lucia](https://github.com/lucia-auth/lucia) | MIT | Deprecated (2025) | Deprecated in favor of Copenhagen Book | Unmaintained | **REJECT** |
| `next-auth` v5 (`next-auth@beta`) | [nextauthjs/next-auth](https://github.com/nextauthjs/next-auth) | ISC | Beta | Heavy OAuth/callback surface, still requires custom password credential logic | Avoid unnecessary auth framework bloat | **REJECT** |
| `@dagrejs/graphlib` | [dagrejs/graphlib](https://github.com/dagrejs/graphlib) | MIT | Active | Pure TS | Overkill for ~15–50 curriculum nodes when adapted 25-line DFS suffices | **REJECT (Defer Phase 8)** |
| `tailwindcss@4.3.5` + existing `DraftingIcons` & ARIA | Existing ArchVerse stack | MIT | Active | Already verified across Phase 1–6 | 0 new deps | **REUSE** |
