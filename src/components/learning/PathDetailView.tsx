"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type {
  DerivedPathProgress,
  LearningPath,
} from "@/engine/learning/learningTypes";
import {
  createEmptyLearnerProgressState,
  derivePathProgress,
} from "@/engine/learning/progressEngine";
import { LEARNING_PATHS } from "@/engine/learning/publicCurriculum";
import { ApiError, enrollInPath, fetchLearningPaths } from "./learningApi";
import {
  DifficultyStamp,
  DraftingErrorBanner,
  DraftingProgressBar,
  FreeExplorationBanner,
  StatusStamp,
} from "./DraftingPrimitives";
import { formatMinutes, getDomainLabel } from "./learningDisplay";

export function PathDetailView({ pathId }: { readonly pathId: string }) {
  const [paths, setPaths] = useState<readonly LearningPath[]>(LEARNING_PATHS);
  const path = useMemo(
    () => paths.find((candidate) => candidate.id === pathId),
    [paths, pathId]
  );
  const [pathProgress, setPathProgress] = useState<DerivedPathProgress | null>(
    null
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [enrolling, setEnrolling] = useState<boolean>(false);
  const [liveMessage, setLiveMessage] = useState<string>("");

  const loadProgress = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchLearningPaths();
      setPaths(data.paths);
      const match =
        data.pathProgress.find((p) => p.pathId === pathId) ?? null;
      setPathProgress(match);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load path progress."
      );
    } finally {
      setLoading(false);
    }
  }, [pathId]);

  useEffect(() => {
    void loadProgress();
  }, [loadProgress]);

  const resumeLessonLink = useMemo(() => {
    if (!path) return null;
    for (const course of path.courses) {
      const dc = pathProgress?.courses.find((c) => c.courseId === course.id);
      for (const mod of course.modules) {
        const dm = dc?.modules.find((m) => m.moduleId === mod.id);
        for (const lesson of mod.lessons) {
          const dl = dm?.lessons.find((l) => l.lessonId === lesson.id);
          if (dl && dl.unlockStatus.unlocked && dl.status !== "completed") {
            return {
              href: `/learn/${path.id}/${course.id}/${lesson.id}`,
              label:
                dl.status === "in-progress"
                  ? `Resume: ${lesson.title}`
                  : `Start: ${lesson.title}`,
            };
          }
        }
      }
    }
    const firstCourse = path.courses[0];
    const firstLesson = firstCourse?.modules[0]?.lessons[0];
    if (firstCourse && firstLesson) {
      return {
        href: `/learn/${path.id}/${firstCourse.id}/${firstLesson.id}`,
        label: `Open: ${firstLesson.title}`,
      };
    }
    return null;
  }, [path, pathProgress]);

  if (loading && !path) {
    return (
      <main className="mx-auto w-full max-w-5xl px-3 py-8 sm:px-5">
        <div
          aria-busy="true"
          className="border border-slate-300 bg-white p-6 font-mono text-xs text-slate-600"
        >
          Loading learning path details...
        </div>
      </main>
    );
  }

  if (!path) {
    return (
      <main className="mx-auto w-full max-w-5xl px-3 py-8 sm:px-5">
        <div className="border border-slate-300 bg-white p-6">
          <h1 className="text-lg font-semibold text-slate-950">
            Learning Path Not Found
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            No learning path matched identifier &ldquo;{pathId}&rdquo;.
          </p>
          <Link
            href="/learn"
            className="mt-4 inline-flex border border-slate-900 bg-slate-900 px-3 py-1.5 font-mono text-xs font-semibold text-white"
          >
            ← Back to Paths
          </Link>
        </div>
      </main>
    );
  }

  const courseTitleById = new Map(
    paths.flatMap((p) => p.courses.map((c) => [c.id, c.title]))
  );
  const pathTitleById = new Map(paths.map((p) => [p.id, p.title]));

  const effectivePathProgress =
    pathProgress ??
    derivePathProgress(
      path,
      createEmptyLearnerProgressState("guest-preview"),
      paths
    );
  const unlocked = effectivePathProgress.unlockStatus.unlocked;
  const enrolled = effectivePathProgress.enrolled;
  const status = effectivePathProgress.status;
  const completionPct = effectivePathProgress.completionPct;

  const handleEnroll = async () => {
    setEnrolling(true);
    setError(null);
    try {
      const res = await enrollInPath(path.id);
      const updated =
        res.dashboard.paths.find((p) => p.pathId === path.id) ?? null;
      setPathProgress(updated);
      setLiveMessage(`Enrolled in ${path.title}.`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to enroll in path."
      );
    } finally {
      setEnrolling(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-3 py-6 sm:px-5">
      <nav aria-label="Breadcrumb" className="font-mono text-[11px] text-slate-600">
        <ol className="flex flex-wrap items-center gap-1.5">
          <li>
            <Link href="/learn" className="hover:text-[#7dc0ff] hover:underline">
              Paths
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="font-semibold text-slate-950">{path.title}</li>
        </ol>
      </nav>

      <div aria-live="polite" className="sr-only">
        {liveMessage}
      </div>

      {error && (
        <DraftingErrorBanner
          message={error}
          onRetry={() => void loadProgress()}
        />
      )}

      {/* Path Overview Header */}
      <section className="border border-slate-300 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="border border-slate-900 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-slate-900">
              PATH {String(path.order).padStart(2, "0")}
            </span>
            <span className="border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] uppercase text-slate-700">
              {getDomainLabel(path.domain)}
            </span>
            <DifficultyStamp difficulty={path.difficulty} />
            <span className="font-mono text-[11px] text-slate-500">
              ~{formatMinutes(path.estimatedMinutes)}
            </span>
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

        <h1 className="mt-3 text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">
          {path.title}
        </h1>
        <p className="mt-1 text-sm font-medium text-slate-700">
          {path.subtitle}
        </p>
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-slate-600">
          {path.description}
        </p>

        {/* Prerequisite Status */}
        {path.prerequisitePathIds.length > 0 && (
          <div className="mt-4 border border-slate-200 bg-slate-50 p-3">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Prerequisite Paths
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {path.prerequisitePathIds.map((prereqId) => {
                const unmet =
                  effectivePathProgress.unlockStatus.unmetPrerequisiteIds.includes(
                    prereqId
                  );
                return (
                  <Link
                    key={prereqId}
                    href={`/learn/${prereqId}`}
                    className={`border px-2 py-0.5 font-mono text-[11px] hover:underline ${
                      unmet
                        ? "border-amber-300 bg-amber-50 text-[#fcd34d]"
                        : "border-emerald-300 bg-emerald-50 text-[#6ee7b7]"
                    }`}
                  >
                    {unmet ? "Requires: " : "✓ "}
                    {pathTitleById.get(prereqId) ?? prereqId}
                  </Link>
                );
              })}
            </div>
            {!unlocked && effectivePathProgress.unlockStatus.reason && (
              <p className="mt-1.5 text-xs text-[#fcd34d]">
                {effectivePathProgress.unlockStatus.reason}
              </p>
            )}
          </div>
        )}

        {/* Learning Outcomes */}
        {path.learningOutcomes.length > 0 && (
          <div className="mt-4">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Learning Outcomes
            </div>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-700">
              {path.learningOutcomes.map((outcome) => (
                <li key={outcome}>{outcome}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-5 space-y-3 border-t border-slate-200 pt-4">
          <DraftingProgressBar
            valuePct={completionPct}
            label={
              loading
                ? "Calculating path progress..."
                : `${pathProgress?.lessonsCompleted ?? 0} / ${pathProgress?.lessonsTotal ?? 0} lessons completed`
            }
          />

          <div className="flex flex-wrap items-center gap-2.5">
            {!enrolled && unlocked && (
              <button
                type="button"
                disabled={enrolling}
                onClick={() => void handleEnroll()}
                className="border border-blue-700 bg-blue-50 px-3.5 py-2 font-mono text-xs font-semibold text-[#7dc0ff] hover:bg-blue-700 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                {enrolling ? "Enrolling..." : "Enroll in Path"}
              </button>
            )}
            {unlocked && resumeLessonLink && (
              <Link
                href={resumeLessonLink.href}
                className="border border-slate-900 bg-slate-900 px-3.5 py-2 font-mono text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                {resumeLessonLink.label} →
              </Link>
            )}
          </div>
        </div>
      </section>

      {!unlocked && <FreeExplorationBanner />}

      {/* Courses Breakdown */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-700">
            Courses in this Path ({path.courses.length})
          </h2>
        </div>

        <div className="space-y-3">
          {path.courses.map((course) => {
            const dc = pathProgress?.courses.find(
              (c) => c.courseId === course.id
            );
            const lessonCount =
              dc?.lessonsTotal ??
              course.modules.reduce((sum, m) => sum + m.lessons.length, 0);
            const courseStatus = dc?.status ?? "not-started";
            const courseUnlocked = dc?.unlockStatus.unlocked ?? true;

            return (
              <article
                key={course.id}
                data-testid={`course-card-${course.id}`}
                className="border border-slate-300 bg-white p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-slate-700">
                        Course {String(course.order).padStart(2, "0")}
                      </span>
                      <DifficultyStamp difficulty={course.difficulty} />
                      <span className="font-mono text-[11px] text-slate-500">
                        ~{formatMinutes(course.estimatedMinutes)} ·{" "}
                        {course.modules.length} modules · {lessonCount} lessons
                      </span>
                    </div>
                    <h3 className="mt-2 text-base font-semibold text-slate-950">
                      <Link
                        href={`/learn/${path.id}/${course.id}`}
                        className="hover:text-[#7dc0ff] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                      >
                        {course.title}
                      </Link>
                    </h3>
                    <p className="mt-0.5 text-xs font-medium text-slate-700">
                      {course.subtitle}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      {course.description}
                    </p>
                  </div>

                  <StatusStamp status={courseStatus} />
                </div>

                {course.prerequisiteCourseIds.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span className="text-slate-500">Prerequisites:</span>
                    {course.prerequisiteCourseIds.map((prereqId) => (
                      <span
                        key={prereqId}
                        className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-slate-700"
                      >
                        {courseTitleById.get(prereqId) ?? prereqId}
                      </span>
                    ))}
                  </div>
                )}

                {!courseUnlocked && dc?.unlockStatus.reason && (
                  <p className="mt-2 border-l-2 border-amber-600 bg-amber-50 px-2.5 py-1.5 text-xs text-[#fcd34d]">
                    {dc.unlockStatus.reason}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
                  <div className="min-w-[200px] flex-1">
                    <DraftingProgressBar
                      valuePct={dc?.completionPct ?? 0}
                      label={`${dc?.lessonsCompleted ?? 0} / ${lessonCount} lessons`}
                    />
                  </div>
                  <Link
                    href={`/learn/${path.id}/${course.id}`}
                    className="inline-flex shrink-0 items-center border border-slate-900 bg-white px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-900 transition-colors hover:bg-slate-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    Open Course →
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
