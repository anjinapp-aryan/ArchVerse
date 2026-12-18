"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type {
  DerivedPathProgress,
  DifficultyLevel,
  LearningPath,
} from "@/engine/learning/learningTypes";
import { LEARNING_PATHS } from "@/engine/learning/publicCurriculum";
import type { LearningDomainId } from "@/engines/content/shellSchema";
import {
  ApiError,
  enrollInPath,
  fetchLearningPaths,
} from "./learningApi";
import {
  DifficultyStamp,
  DraftingErrorBanner,
  DraftingProgressBar,
  FreeExplorationBanner,
  StatusStamp,
} from "./DraftingPrimitives";
import { formatMinutes, getDomainLabel } from "./learningDisplay";

export function PathDiscoveryView() {
  const [paths, setPaths] = useState<readonly LearningPath[]>(LEARNING_PATHS);
  const [pathProgress, setPathProgress] = useState<
    readonly DerivedPathProgress[]
  >([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [enrollingPathId, setEnrollingPathId] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState<string>("");

  const [domainFilter, setDomainFilter] = useState<LearningDomainId | "all">(
    "all"
  );
  const [difficultyFilter, setDifficultyFilter] = useState<
    DifficultyLevel | "all"
  >("all");

  const loadPaths = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchLearningPaths();
      setPaths(data.paths);
      setPathProgress(data.pathProgress);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load learning paths right now."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPaths();
  }, [loadPaths]);

  const progressByPathId = useMemo(
    () => new Map(pathProgress.map((p) => [p.pathId, p])),
    [pathProgress]
  );

  const pathTitleById = useMemo(
    () => new Map(paths.map((p) => [p.id, p.title])),
    [paths]
  );

  const availableDomains = useMemo(() => {
    const seen = new Set<LearningDomainId>();
    for (const p of paths) {
      seen.add(p.domain);
    }
    return [...seen];
  }, [paths]);

  const filteredPaths = useMemo(() => {
    return paths.filter((p) => {
      if (domainFilter !== "all" && p.domain !== domainFilter) return false;
      if (difficultyFilter !== "all" && p.difficulty !== difficultyFilter)
        return false;
      return true;
    });
  }, [paths, domainFilter, difficultyFilter]);

  const handleEnroll = async (path: LearningPath) => {
    setEnrollingPathId(path.id);
    setError(null);
    try {
      const res = await enrollInPath(path.id);
      setPathProgress(res.dashboard.paths);
      setLiveMessage(`Enrolled in ${path.title}.`);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : `Could not enroll in ${path.title}.`;
      setError(msg);
      setLiveMessage(msg);
    } finally {
      setEnrollingPathId(null);
    }
  };

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 px-3 py-6 sm:px-5">
      {/* Header Sheet Block */}
      <section className="border border-slate-300 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
            CURRICULUM CATALOG · {paths.length} LEARNING PATHS
          </span>
          <Link
            href="/dashboard"
            className="font-mono text-[11px] font-medium text-[#7dc0ff] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            View Learner Dashboard →
          </Link>
        </div>
        <h1 className="mt-2 text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">
          System Design Learning Paths
        </h1>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-600">
          Structured, prerequisite-guided engineering tracks connecting
          high-level 3D topologies, failure simulations, and component-level
          LLD internals.
        </p>

        <div className="mt-4">
          <FreeExplorationBanner />
        </div>
      </section>

      <div aria-live="polite" className="sr-only">
        {liveMessage}
      </div>

      {error && (
        <DraftingErrorBanner message={error} onRetry={() => void loadPaths()} />
      )}

      {/* Filter Toolbar */}
      <section
        aria-label="Filter Learning Paths"
        className="flex flex-wrap items-center justify-between gap-3 border border-slate-300 bg-white px-4 py-3"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Domain
          </span>
          <button
            type="button"
            aria-pressed={domainFilter === "all"}
            onClick={() => setDomainFilter("all")}
            className={`border px-2 py-1 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
              domainFilter === "all"
                ? "border-slate-900 bg-slate-900 font-semibold text-white"
                : "border-slate-300 bg-white text-slate-700 hover:border-slate-900"
            }`}
          >
            All Domains
          </button>
          {availableDomains.map((domain) => (
            <button
              key={domain}
              type="button"
              aria-pressed={domainFilter === domain}
              onClick={() => setDomainFilter(domain)}
              className={`border px-2 py-1 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                domainFilter === domain
                  ? "border-slate-900 bg-slate-900 font-semibold text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:border-slate-900"
              }`}
            >
              {getDomainLabel(domain)}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Difficulty
          </span>
          <select
            aria-label="Filter by Difficulty"
            value={difficultyFilter}
            onChange={(e) =>
              setDifficultyFilter(e.target.value as DifficultyLevel | "all")
            }
            className="h-8 border border-slate-300 bg-white px-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            <option value="all">All Levels</option>
            <option value="foundational">Foundational</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>
        </label>
      </section>

      {/* Path Cards Grid */}
      {loading && pathProgress.length === 0 ? (
        <div
          aria-busy="true"
          className="border border-slate-300 bg-white p-6 font-mono text-xs text-slate-600"
        >
          Loading learning paths and progress...
        </div>
      ) : filteredPaths.length === 0 ? (
        <div className="border border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
          No learning paths match the selected filters.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredPaths.map((path) => {
            const derived = progressByPathId.get(path.id);
            const totalLessons =
              derived?.lessonsTotal ??
              path.courses.reduce(
                (acc, c) =>
                  acc +
                  c.modules.reduce((mAcc, m) => mAcc + m.lessons.length, 0),
                0
              );
            const status = derived?.status ?? "not-started";
            const unlocked = derived?.unlockStatus.unlocked ?? true;
            const enrolled = derived?.enrolled ?? false;
            const completionPct = derived?.completionPct ?? 0;

            return (
              <article
                key={path.id}
                data-testid={`path-card-${path.id}`}
                className="flex flex-col justify-between border border-slate-300 bg-white p-4 sm:p-5"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="border border-slate-900 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-slate-900">
                        PATH {String(path.order).padStart(2, "0")}
                      </span>
                      <span className="border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] uppercase text-slate-700">
                        {getDomainLabel(path.domain)}
                      </span>
                      <DifficultyStamp difficulty={path.difficulty} />
                    </div>
                    <div className="flex items-center gap-1.5">
                      {enrolled && (
                        <span className="border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#7dc0ff]">
                          Enrolled
                        </span>
                      )}
                      <StatusStamp status={status} />
                    </div>
                  </div>

                  <h2 className="mt-3 text-base font-semibold text-slate-950">
                    <Link
                      href={`/learn/${path.id}`}
                      className="hover:text-[#7dc0ff] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                    >
                      {path.title}
                    </Link>
                  </h2>
                  <p className="mt-1 text-xs font-medium text-slate-700">
                    {path.subtitle}
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {path.description}
                  </p>

                  {/* Metrics Row */}
                  <div className="mt-3 flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-600">
                    <span>{path.courses.length} courses</span>
                    <span>·</span>
                    <span>{totalLessons} lessons</span>
                    <span>·</span>
                    <span>~{formatMinutes(path.estimatedMinutes)}</span>
                  </div>

                  {/* Prerequisites */}
                  {path.prerequisitePathIds.length > 0 && (
                    <div className="mt-3 border border-slate-200 bg-slate-50 p-2.5">
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Prerequisites
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {path.prerequisitePathIds.map((prereqId) => {
                          const isUnmet =
                            derived?.unlockStatus.unmetPrerequisiteIds.includes(
                              prereqId
                            ) ?? true;
                          return (
                            <span
                              key={prereqId}
                              className={`border px-1.5 py-0.5 font-mono text-[11px] ${
                                isUnmet
                                  ? "border-amber-300 bg-amber-50 text-[#fcd34d]"
                                  : "border-emerald-300 bg-emerald-50 text-[#6ee7b7]"
                              }`}
                            >
                              {isUnmet ? "Requires: " : "✓ "}
                              {pathTitleById.get(prereqId) ?? prereqId}
                            </span>
                          );
                        })}
                      </div>
                      {!unlocked && derived?.unlockStatus.reason && (
                        <p className="mt-1.5 text-[11px] text-[#fcd34d]">
                          {derived.unlockStatus.reason}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Learning Outcomes */}
                  {path.learningOutcomes.length > 0 && (
                    <ul className="mt-3 list-disc space-y-0.5 pl-4 text-xs text-slate-700">
                      {path.learningOutcomes.slice(0, 3).map((outcome) => (
                        <li key={outcome}>{outcome}</li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Progress + Actions */}
                <div className="mt-4 space-y-3 border-t border-slate-200 pt-3">
                  {(enrolled || completionPct > 0) && (
                    <DraftingProgressBar
                      valuePct={completionPct}
                      label={`${derived?.lessonsCompleted ?? 0} / ${totalLessons} lessons completed`}
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {!enrolled && unlocked && (
                      <button
                        type="button"
                        disabled={enrollingPathId === path.id}
                        onClick={() => void handleEnroll(path)}
                        className="border border-blue-700 bg-blue-50 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#7dc0ff] transition-colors hover:bg-blue-700 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                      >
                        {enrollingPathId === path.id
                          ? "Enrolling..."
                          : "Enroll in Path"}
                      </button>
                    )}

                    <Link
                      href={`/learn/${path.id}`}
                      className={`ml-auto inline-flex items-center border px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                        unlocked
                          ? "border-slate-900 bg-slate-900 text-white hover:bg-slate-800"
                          : "border-slate-300 bg-white text-slate-700 hover:border-slate-900"
                      }`}
                    >
                      {!unlocked
                        ? "Inspect Syllabus"
                        : status === "in-progress"
                          ? "Continue Path →"
                          : status === "completed"
                            ? "Review Path →"
                            : "Start Path →"}
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
