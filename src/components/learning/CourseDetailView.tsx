"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type {
  DerivedCourseProgress,
  LearningPath,
} from "@/engine/learning/learningTypes";
import {
  createEmptyLearnerProgressState,
  deriveCourseProgress,
} from "@/engine/learning/progressEngine";
import { LEARNING_PATHS } from "@/engine/learning/publicCurriculum";
import { ApiError, fetchLearningPaths } from "./learningApi";
import {
  DifficultyStamp,
  DraftingErrorBanner,
  DraftingProgressBar,
  FreeExplorationBanner,
  StatusStamp,
} from "./DraftingPrimitives";
import { formatMinutes, getDomainLabel } from "./learningDisplay";

export function CourseDetailView({
  pathId,
  courseId,
}: {
  readonly pathId: string;
  readonly courseId: string;
}) {
  const [paths, setPaths] = useState<readonly LearningPath[]>(LEARNING_PATHS);
  const path = useMemo(
    () => paths.find((candidate) => candidate.id === pathId),
    [paths, pathId]
  );
  const course = useMemo(
    () => path?.courses.find((candidate) => candidate.id === courseId),
    [path, courseId]
  );
  const validPair = Boolean(path && course && course.pathId === path.id);

  const [courseProgress, setCourseProgress] =
    useState<DerivedCourseProgress | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadCourseProgress = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchLearningPaths();
      setPaths(data.paths);
      const dp = data.pathProgress.find((p) => p.pathId === pathId);
      const dc = dp?.courses.find((c) => c.courseId === courseId) ?? null;
      setCourseProgress(dc);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load course progress."
      );
    } finally {
      setLoading(false);
    }
  }, [pathId, courseId]);

  useEffect(() => {
    void loadCourseProgress();
  }, [loadCourseProgress]);

  if (loading && !validPair) {
    return (
      <main className="mx-auto w-full max-w-5xl px-3 py-8 sm:px-5">
        <div
          aria-busy="true"
          className="border border-slate-300 bg-white p-6 font-mono text-xs text-slate-600"
        >
          Loading course curriculum...
        </div>
      </main>
    );
  }

  if (!validPair || !path || !course) {
    return (
      <main className="mx-auto w-full max-w-5xl px-3 py-8 sm:px-5">
        <div className="border border-slate-300 bg-white p-6">
          <h1 className="text-lg font-semibold text-slate-950">
            Course Not Found
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            The requested course could not be resolved in this learning path.
          </p>
          <Link
            href={path ? `/learn/${path.id}` : "/learn"}
            className="mt-4 inline-flex border border-slate-900 bg-slate-900 px-3 py-1.5 font-mono text-xs font-semibold text-white"
          >
            ← Back to {path ? path.title : "Paths"}
          </Link>
        </div>
      </main>
    );
  }

  const lessonTitleById = new Map(
    paths.flatMap((p) =>
      p.courses.flatMap((c) =>
        c.modules.flatMap((m) => m.lessons.map((l) => [l.id, l.title]))
      )
    )
  );

  const effectiveCourseProgress =
    courseProgress ??
    deriveCourseProgress(
      course,
      createEmptyLearnerProgressState("guest-preview"),
      paths
    );
  const totalLessons = effectiveCourseProgress.lessonsTotal;
  const unlocked = effectiveCourseProgress.unlockStatus.unlocked;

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
          <li>
            <Link
              href={`/learn/${path.id}`}
              className="hover:text-[#7dc0ff] hover:underline"
            >
              {path.title}
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="font-semibold text-slate-950">{course.title}</li>
        </ol>
      </nav>

      {error && (
        <DraftingErrorBanner
          message={error}
          onRetry={() => void loadCourseProgress()}
        />
      )}

      {/* Course Header */}
      <section className="border border-slate-300 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="border border-slate-900 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-slate-900">
              COURSE {String(course.order).padStart(2, "0")}
            </span>
            <span className="border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] uppercase text-slate-700">
              {getDomainLabel(course.domain)}
            </span>
            <DifficultyStamp difficulty={course.difficulty} />
            <span className="font-mono text-[11px] text-slate-500">
              ~{formatMinutes(course.estimatedMinutes)}
            </span>
          </div>
          <StatusStamp status={courseProgress?.status ?? "not-started"} />
        </div>

        <h1 className="mt-3 text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">
          {course.title}
        </h1>
        <p className="mt-1 text-sm font-medium text-slate-700">
          {course.subtitle}
        </p>
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-slate-600">
          {course.description}
        </p>

        {!unlocked && effectiveCourseProgress.unlockStatus.reason && (
          <div className="mt-4 border-l-2 border-amber-600 bg-amber-50 px-3 py-2 text-xs text-[#fcd34d]">
            <span className="font-mono text-[11px] font-semibold uppercase">
              Course Locked · Prerequisite Required
            </span>
            <p className="mt-0.5">{effectiveCourseProgress.unlockStatus.reason}</p>
          </div>
        )}

        <div className="mt-4 border-t border-slate-200 pt-4">
          <DraftingProgressBar
            valuePct={courseProgress?.completionPct ?? 0}
            label={
              loading
                ? "Loading course progress..."
                : `${courseProgress?.lessonsCompleted ?? 0} / ${totalLessons} lessons completed`
            }
          />
        </div>
      </section>

      {!unlocked && <FreeExplorationBanner />}

      {/* Modules & Lessons */}
      <section className="space-y-4">
        <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-700">
          Modules &amp; Lessons ({course.modules.length})
        </h2>

        {course.modules.map((mod) => {
          const dm = courseProgress?.modules.find(
            (m) => m.moduleId === mod.id
          );
          return (
            <div
              key={mod.id}
              data-testid={`module-section-${mod.id}`}
              className="border border-slate-300 bg-white"
            >
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Module {String(mod.order).padStart(2, "0")}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      ~{formatMinutes(mod.estimatedMinutes)}
                    </span>
                  </div>
                  <StatusStamp status={dm?.status ?? "not-started"} />
                </div>
                <h3 className="mt-1 text-base font-semibold text-slate-950">
                  {mod.title}
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  {mod.description}
                </p>
                {dm && (
                  <div className="mt-2.5 max-w-md">
                    <DraftingProgressBar
                      valuePct={dm.completionPct}
                      label={`${dm.lessonsCompleted} / ${dm.lessonsTotal} lessons · ${dm.assessmentsPassed} / ${dm.assessmentsTotal} assessments passed`}
                    />
                  </div>
                )}
              </div>

              <ul className="divide-y divide-slate-200">
                {mod.lessons.map((lesson) => {
                  const dl = dm?.lessons.find((l) => l.lessonId === lesson.id);
                  const lessonStatus = dl?.status ?? "not-started";
                  const lessonUnlocked = dl?.unlockStatus.unlocked ?? true;

                  return (
                    <li
                      key={lesson.id}
                      data-testid={`lesson-row-${lesson.id}`}
                      className="flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold uppercase text-slate-500">
                            Lesson {String(lesson.order).padStart(2, "0")}
                          </span>
                          <StatusStamp status={lessonStatus} />
                          <DifficultyStamp difficulty={lesson.difficulty} />
                          <span className="font-mono text-[11px] text-slate-500">
                            ~{formatMinutes(lesson.estimatedMinutes)}
                          </span>
                        </div>

                        <h4 className="text-sm font-semibold text-slate-950">
                          <Link
                            href={`/learn/${path.id}/${course.id}/${lesson.id}`}
                            className="hover:text-[#7dc0ff] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                          >
                            {lesson.title}
                          </Link>
                        </h4>
                        <p className="text-xs text-slate-600">
                          {lesson.subtitle}
                        </p>

                        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500">
                          <span>
                            {dl?.chaptersCompleted ?? 0} /{" "}
                            {lesson.chapterRefs.length} chapters
                          </span>
                          <span>·</span>
                          <span>
                            {dl?.assessmentsPassed ?? 0} /{" "}
                            {dl?.assessmentsTotal ?? lesson.assessmentIds.length}{" "}
                            assessments
                          </span>
                          {lesson.lldBlueprintIds.length > 0 && (
                            <>
                              <span>·</span>
                              <span>
                                {lesson.lldBlueprintIds.length} LLD blueprints
                              </span>
                            </>
                          )}
                        </div>

                        {lesson.prerequisiteLessonIds.length > 0 && (
                          <div className="pt-1 font-mono text-[11px] text-slate-600">
                            Prerequisites:{" "}
                            {lesson.prerequisiteLessonIds
                              .map((id) => lessonTitleById.get(id) ?? id)
                              .join(", ")}
                          </div>
                        )}

                        {!lessonUnlocked && dl?.unlockStatus.reason && (
                          <p className="border-l-2 border-amber-600 bg-amber-50 px-2 py-1 text-[11px] text-[#fcd34d]">
                            {dl.unlockStatus.reason}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <Link
                          href={`/learn/${path.id}/${course.id}/${lesson.id}`}
                          className={`inline-flex items-center border px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                            lessonUnlocked
                              ? "border-slate-900 bg-slate-900 text-white hover:bg-slate-800"
                              : "border-slate-300 bg-white text-slate-700 hover:border-slate-900"
                          }`}
                        >
                          {lessonStatus === "in-progress"
                            ? "Resume Lesson →"
                            : lessonStatus === "completed"
                              ? "Review Lesson →"
                              : lessonUnlocked
                                ? "Open Lesson →"
                                : "View Syllabus →"}
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>
    </main>
  );
}
