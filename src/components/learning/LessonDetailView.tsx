"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { registerDynamicBundle } from "@/engine/factory/runtimeRegistry";
import type {
  LearningPath,
  PersistedLearnerProgressState,
  PublicAssessmentSummary,
} from "@/engine/learning/learningTypes";
import {
  createEmptyLearnerProgressState,
  deriveLessonProgress,
} from "@/engine/learning/progressEngine";
import {
  LEARNING_PATHS,
  getCurriculumLesson,
  listPublicAssessmentSummariesForLesson,
} from "@/engine/learning/publicCurriculum";
import { getLldBlueprint } from "@/engine/lld/lldCatalog";
import { AssessmentRunner } from "./AssessmentRunner";
import {
  ApiError,
  buildLessonWorkspaceHref,
  fetchLearnerProgress,
  fetchLearningPaths,
  fetchPublishedLessonBundle,
  postLessonProgress,
} from "./learningApi";
import {
  DifficultyStamp,
  DraftingErrorBanner,
  DraftingProgressBar,
  FreeExplorationBanner,
  StatusStamp,
} from "./DraftingPrimitives";
import {
  formatMinutes,
  formatSecondsFromMs,
  getDomainLabel,
  SCENARIO_LABEL_MAP,
} from "./learningDisplay";

export function LessonDetailView({
  pathId,
  courseId,
  lessonId,
}: {
  readonly pathId: string;
  readonly courseId: string;
  readonly lessonId: string;
}) {
  const [paths, setPaths] = useState<readonly LearningPath[]>(LEARNING_PATHS);
  const [dynamicAssessments, setDynamicAssessments] = useState<
    readonly PublicAssessmentSummary[]
  >([]);
  const [hasDynamicScene, setHasDynamicScene] = useState<boolean>(false);

  const path = useMemo(
    () => paths.find((candidate) => candidate.id === pathId),
    [paths, pathId]
  );
  const course = useMemo(
    () => path?.courses.find((candidate) => candidate.id === courseId),
    [path, courseId]
  );
  const resolvedHierarchy = useMemo(() => {
    if (!course) return null;
    for (const modItem of course.modules) {
      const foundLesson = modItem.lessons.find(
        (candidate) => candidate.id === lessonId
      );
      if (foundLesson) {
        return { mod: modItem, lesson: foundLesson };
      }
    }
    return null;
  }, [course, lessonId]);

  const lesson = resolvedHierarchy?.lesson;
  const mod = resolvedHierarchy?.mod;
  const validHierarchy = Boolean(
    path &&
      course &&
      lesson &&
      course.pathId === path.id &&
      lesson.courseId === course.id &&
      lesson.pathId === path.id
  );

  const [progressState, setProgressState] =
    useState<PersistedLearnerProgressState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<string>("");

  const loadProgress = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const isStaticLesson = Boolean(getCurriculumLesson(lessonId));
      const [res, pathsRes, bundleRes] = await Promise.all([
        fetchLearnerProgress(),
        fetchLearningPaths().catch(() => null),
        isStaticLesson
          ? Promise.resolve(null)
          : fetchPublishedLessonBundle(lessonId).catch(() => null),
      ]);
      if (pathsRes?.paths) {
        setPaths(pathsRes.paths);
      }
      if (bundleRes?.item?.bundle) {
        const registered = registerDynamicBundle(bundleRes.item.bundle, {
          mode: "published",
        });
        setDynamicAssessments(registered.publicAssessmentSummaries);
        setHasDynamicScene(true);
      }
      setProgressState(
        res.state ??
          createEmptyLearnerProgressState(res.learner?.id ?? "guest-preview")
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load lesson progress."
      );
    } finally {
      setLoading(false);
    }
  }, [lessonId]);

  useEffect(() => {
    void loadProgress();
  }, [loadProgress]);

  const lessonAssessments = useMemo(() => {
    if (!lesson) return [];
    const staticSummaries = listPublicAssessmentSummariesForLesson(lesson.id);
    if (staticSummaries.length > 0) {
      return staticSummaries;
    }
    return dynamicAssessments;
  }, [lesson, dynamicAssessments]);

  if (loading && !validHierarchy) {
    return (
      <main className="mx-auto w-full max-w-5xl px-3 py-8 sm:px-5">
        <div
          aria-busy="true"
          className="border border-slate-300 bg-white p-6 font-mono text-xs text-slate-600"
        >
          Loading lesson blueprint and curriculum data...
        </div>
      </main>
    );
  }

  if (!validHierarchy || !path || !course || !lesson) {
    return (
      <main className="mx-auto w-full max-w-5xl px-3 py-8 sm:px-5">
        <div className="border border-slate-300 bg-white p-6">
          <h1 className="text-lg font-semibold text-slate-950">
            Lesson Not Found
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            The requested lesson does not match this path and course hierarchy.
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

  const effectiveState =
    progressState ?? createEmptyLearnerProgressState("guest-preview");
  const derived = deriveLessonProgress(lesson, effectiveState, paths);
  const record = effectiveState.lessonProgress[lesson.id];
  const completedChapterSet = new Set(record?.completedChapterIds ?? []);
  const completedActivitySet = new Set(record?.completedActivityIds ?? []);

  const handleMarkChapterReviewed = async (chapterId: string, title: string) => {
    setSavingKey(`chapter:${chapterId}`);
    setError(null);
    try {
      await postLessonProgress({
        lessonId: lesson.id,
        visitedChapterIds: [chapterId],
        completedChapterIds: [chapterId],
        lastChapterId: chapterId,
        timestampIso: new Date().toISOString(),
      });
      await loadProgress();
      setLiveStatus(`Marked chapter "${title}" as reviewed.`);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Failed to save chapter completion.";
      setError(msg);
      setLiveStatus(msg);
    } finally {
      setSavingKey(null);
    }
  };

  const handleMarkActivityDone = async (
    activityId: string,
    title: string,
    lldBlueprintId?: string
  ) => {
    setSavingKey(`activity:${activityId}`);
    setError(null);
    try {
      await postLessonProgress({
        lessonId: lesson.id,
        completedActivityIds: [activityId],
        ...(lldBlueprintId
          ? { visitedLldBlueprintIds: [lldBlueprintId] }
          : {}),
        timestampIso: new Date().toISOString(),
      });
      await loadProgress();
      setLiveStatus(`Completed activity "${title}".`);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Failed to save activity progress.";
      setError(msg);
      setLiveStatus(msg);
    } finally {
      setSavingKey(null);
    }
  };

  const hasInteractive3dLesson = Boolean(lesson.phase5LessonId) || hasDynamicScene;
  const primary3dHref = hasInteractive3dLesson
    ? buildLessonWorkspaceHref({
        curriculumLessonId: lesson.id,
        chapterId: derived.lastChapterId,
        timeMs: derived.lastTimeMs,
        resume:
          derived.lastTimeMs !== undefined || derived.lastChapterId !== undefined,
      })
    : lesson.lldBlueprintIds[0]
      ? buildLessonWorkspaceHref({
          curriculumLessonId: lesson.id,
          lldBlueprintId: lesson.lldBlueprintIds[0],
        })
      : "/lesson";

  const lldActivities = lesson.activities.filter(
    (a) => a.kind === "lld-exploration"
  );
  const simActivities = lesson.activities.filter(
    (a) => a.kind === "simulation-experiment"
  );
  const readingActivities = lesson.activities.filter(
    (a) => a.kind === "concept-reading"
  );

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-3 py-6 sm:px-5">
      {/* Breadcrumb */}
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
          <li>
            <Link
              href={`/learn/${path.id}/${course.id}`}
              className="hover:text-[#7dc0ff] hover:underline"
            >
              {course.title}
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="font-semibold text-slate-950">{lesson.title}</li>
        </ol>
      </nav>

      <div aria-live="polite" className="sr-only">
        {liveStatus}
      </div>

      {error && (
        <DraftingErrorBanner
          message={error}
          onRetry={() => void loadProgress()}
        />
      )}

      {/* Lesson Header Card */}
      <section className="border border-slate-300 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {mod && (
              <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-slate-700">
                {mod.title}
              </span>
            )}
            <span className="border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] uppercase text-slate-700">
              {getDomainLabel(lesson.domain)}
            </span>
            <DifficultyStamp difficulty={lesson.difficulty} />
            <span className="font-mono text-[11px] text-slate-500">
              ~{formatMinutes(lesson.estimatedMinutes)}
            </span>
          </div>
          <StatusStamp status={derived.status} />
        </div>

        <h1 className="mt-3 text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">
          {lesson.title}
        </h1>
        <p className="mt-1 text-sm font-medium text-slate-700">
          {lesson.subtitle}
        </p>
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-slate-600">
          {lesson.description}
        </p>

        {/* Objectives */}
        {lesson.learningObjectives.length > 0 && (
          <div className="mt-4 border border-slate-200 bg-slate-50/70 p-3">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Learning Objectives
            </div>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-700">
              {lesson.learningObjectives.map((obj) => (
                <li key={obj}>{obj}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Lock Notice */}
        {!derived.unlockStatus.unlocked && derived.unlockStatus.reason && (
          <div className="mt-4 border-l-2 border-amber-600 bg-amber-50 px-3 py-2 text-xs text-[#fcd34d]">
            <span className="font-mono text-[11px] font-semibold uppercase">
              Prerequisite Pending
            </span>
            <p className="mt-0.5">{derived.unlockStatus.reason}</p>
          </div>
        )}

        {/* Progress + Launch */}
        <div className="mt-5 space-y-3 border-t border-slate-200 pt-4">
          <DraftingProgressBar
            valuePct={derived.completionPct}
            label={
              loading
                ? "Loading lesson progress..."
                : `${derived.chaptersCompleted} / ${derived.chaptersTotal} chapters · ${derived.assessmentsPassed} / ${derived.assessmentsTotal} assessments passed (Requires ≥ ${lesson.completionThreshold.minChaptersCompleted} chapters${
                    lesson.completionThreshold.requiredAssessmentIds?.length
                      ? ` + ${lesson.completionThreshold.requiredAssessmentIds.length} required assessment(s)`
                      : ""
                  })`
            }
          />

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href={primary3dHref}
              className="border border-blue-700 bg-blue-700 px-3.5 py-2 font-mono text-xs font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              {hasInteractive3dLesson
                ? derived.lastTimeMs !== undefined && derived.lastTimeMs > 0
                  ? `Resume Interactive 3D Lesson (${formatSecondsFromMs(derived.lastTimeMs)}) →`
                  : "Launch Interactive 3D Lesson →"
                : "Open in 3D Workspace →"}
            </Link>

            {hasInteractive3dLesson &&
              derived.lastTimeMs !== undefined &&
              derived.lastTimeMs > 0 && (
                <Link
                  href={buildLessonWorkspaceHref({
                    curriculumLessonId: lesson.id,
                    timeMs: 0,
                  })}
                  className="border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-800 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  Start from 0.0s
                </Link>
              )}
          </div>
        </div>
      </section>

      {!derived.unlockStatus.unlocked && <FreeExplorationBanner />}

      {/* Chapters List */}
      <section className="border border-slate-300 bg-white">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-800">
            Lesson Chapters ({lesson.chapterRefs.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Launch any chapter directly in the 3D viewport or mark it reviewed
            here.
          </p>
        </div>

        <ul className="divide-y divide-slate-200">
          {lesson.chapterRefs.map((chapter) => {
            const isReviewed = completedChapterSet.has(chapter.id);
            const isSaving = savingKey === `chapter:${chapter.id}`;
            const chapterHref = chapter.lldBlueprintId
              ? buildLessonWorkspaceHref({
                  curriculumLessonId: lesson.id,
                  lldBlueprintId: chapter.lldBlueprintId,
                })
              : buildLessonWorkspaceHref({
                  curriculumLessonId: lesson.id,
                  chapterId: chapter.phase5ChapterId ?? chapter.id,
                  timeMs: chapter.startTimeMs ?? 0,
                });

            return (
              <li
                key={chapter.id}
                data-testid={`curriculum-chapter-${chapter.id}`}
                className="flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">
                      CH {String(chapter.order).padStart(2, "0")}
                    </span>
                    {chapter.startTimeMs !== undefined && (
                      <span className="tabular-nums text-slate-500">
                        {formatSecondsFromMs(chapter.startTimeMs)}
                      </span>
                    )}
                    {chapter.estimatedMinutes !== undefined && (
                      <span className="text-slate-500">
                        ~{chapter.estimatedMinutes} min
                      </span>
                    )}
                    {isReviewed && (
                      <span className="border border-emerald-700 bg-emerald-50 px-1.5 py-0.5 font-semibold uppercase text-[#6ee7b7]">
                        ✓ Reviewed
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-semibold text-slate-950">
                    {chapter.title}
                  </h3>
                  <p className="text-xs text-slate-600">{chapter.summary}</p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Link
                    href={chapterHref}
                    className="border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] font-medium text-slate-800 hover:border-blue-700 hover:text-[#7dc0ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    {chapter.lldBlueprintId
                      ? "Inspect 3D LLD →"
                      : "Launch in 3D →"}
                  </Link>

                  <button
                    type="button"
                    disabled={isReviewed || isSaving}
                    onClick={() =>
                      void handleMarkChapterReviewed(chapter.id, chapter.title)
                    }
                    className={`border px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                      isReviewed
                        ? "border-emerald-700 bg-emerald-50 text-[#6ee7b7]"
                        : "border-slate-900 bg-white text-slate-900 hover:bg-slate-900 hover:text-white disabled:opacity-50"
                    }`}
                  >
                    {isReviewed
                      ? "Chapter Reviewed ✓"
                      : isSaving
                        ? "Saving..."
                        : "Mark Chapter Reviewed"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Concept Readings */}
      {readingActivities.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-700">
            Concept Readings ({readingActivities.length})
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {readingActivities.map((act) => {
              const done = completedActivitySet.has(act.id);
              const isSaving = savingKey === `activity:${act.id}`;
              return (
                <div
                  key={act.id}
                  className="flex flex-col justify-between border border-slate-300 bg-white p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-500">
                      <span className="uppercase">Concept Reading</span>
                      <span>~{act.estimatedMinutes} min</span>
                    </div>
                    <h3 className="mt-1 text-sm font-semibold text-slate-950">
                      {act.title}
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      {act.description}
                    </p>
                    {act.conceptNotes && act.conceptNotes.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700">
                        {act.conceptNotes.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="mt-3 border-t border-slate-200 pt-2.5">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-[11px] text-slate-800">
                      <input
                        type="checkbox"
                        checked={done}
                        disabled={done || isSaving}
                        onChange={() =>
                          void handleMarkActivityDone(act.id, act.title)
                        }
                        className="h-3.5 w-3.5 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                      />
                      <span>
                        {done
                          ? "Reading Completed ✓"
                          : isSaving
                            ? "Saving..."
                            : "Mark Reading Completed"}
                      </span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* LLD Drill-Down Activities */}
      {lldActivities.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-700">
            LLD 3D Drill-Down Activities ({lldActivities.length})
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {lldActivities.map((act) => {
              const blueprint = act.lldBlueprintId
                ? getLldBlueprint(act.lldBlueprintId)
                : undefined;
              const done = completedActivitySet.has(act.id);
              const isSaving = savingKey === `activity:${act.id}`;
              return (
                <div
                  key={act.id}
                  data-testid={`lld-activity-${act.id}`}
                  className="flex flex-col justify-between border border-slate-300 bg-white p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-semibold uppercase text-[#7dc0ff]">
                        LLD Blueprint
                      </span>
                      <span className="text-slate-500">
                        ~{act.estimatedMinutes} min
                      </span>
                    </div>
                    <h3 className="mt-2 text-sm font-semibold text-slate-950">
                      {act.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      {act.description}
                    </p>
                    {blueprint && (
                      <p className="mt-2 font-mono text-[11px] text-slate-500">
                        {blueprint.internalComponents.length} internal
                        components · {blueprint.processingStages.length} stages
                      </p>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-[11px] text-slate-800">
                      <input
                        type="checkbox"
                        checked={done}
                        disabled={done || isSaving}
                        onChange={() =>
                          void handleMarkActivityDone(
                            act.id,
                            act.title,
                            act.lldBlueprintId
                          )
                        }
                        className="h-3.5 w-3.5 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                      />
                      <span>{done ? "Explored ✓" : "Mark Explored"}</span>
                    </label>

                    {act.lldBlueprintId && (
                      <Link
                        href={buildLessonWorkspaceHref({
                          curriculumLessonId: lesson.id,
                          lldBlueprintId: act.lldBlueprintId,
                        })}
                        className="border border-slate-900 bg-slate-900 px-2.5 py-1 font-mono text-[11px] font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                      >
                        Inspect in 3D →
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Simulation Experiments */}
      {simActivities.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-700">
            Simulation Experiments ({simActivities.length})
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {simActivities.map((act) => {
              const done = completedActivitySet.has(act.id);
              const isSaving = savingKey === `activity:${act.id}`;
              return (
                <div
                  key={act.id}
                  data-testid={`sim-activity-${act.id}`}
                  className="flex flex-col justify-between border border-slate-300 bg-white p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="border border-violet-700 bg-violet-50 px-1.5 py-0.5 font-semibold uppercase text-[#c4b5fd]">
                        {act.scenarioPresetId
                          ? SCENARIO_LABEL_MAP[act.scenarioPresetId]
                          : "Simulation"}
                      </span>
                      <span className="text-slate-500">
                        ~{act.estimatedMinutes} min
                      </span>
                    </div>
                    <h3 className="mt-2 text-sm font-semibold text-slate-950">
                      {act.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      {act.description}
                    </p>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-[11px] text-slate-800">
                      <input
                        type="checkbox"
                        checked={done}
                        disabled={done || isSaving}
                        onChange={() =>
                          void handleMarkActivityDone(act.id, act.title)
                        }
                        className="h-3.5 w-3.5 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                      />
                      <span>{done ? "Completed ✓" : "Mark Completed"}</span>
                    </label>

                    <Link
                      href={buildLessonWorkspaceHref({
                        curriculumLessonId: lesson.id,
                        scenario: act.scenarioPresetId,
                      })}
                      className="border border-blue-700 bg-blue-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#7dc0ff] hover:bg-blue-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                    >
                      Run in 3D →
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Embedded Assessments */}
      {lessonAssessments.length > 0 && (
        <section className="space-y-4">
          <div>
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-700">
              Lesson Assessments ({lessonAssessments.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Submitted scores persist automatically to your learner profile and
              update lesson completion.
            </p>
          </div>
          <div className="space-y-4">
            {lessonAssessments.map((assessment) => (
              <AssessmentRunner
                key={assessment.id}
                assessmentId={assessment.id}
                onSubmitted={() => {
                  void loadProgress();
                }}
              />
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
