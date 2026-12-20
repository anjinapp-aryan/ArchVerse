"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type {
  DashboardSummary,
  LearningPath,
  PublicAssessmentSummary,
} from "@/engine/learning/learningTypes";
import {
  LEARNING_PATHS,
  getPublicAssessmentSummary,
} from "@/engine/learning/publicCurriculum";
import {
  ApiError,
  buildLessonWorkspaceHref,
  fetchDashboard,
  fetchLearningPaths,
  fetchPublishedFactoryCatalog,
  type LearnerSummary,
} from "./learningApi";
import {
  DifficultyStamp,
  DraftingErrorBanner,
  DraftingProgressBar,
  FreeExplorationBanner,
  StatusStamp,
} from "./DraftingPrimitives";
import { fetchChallengeProgress } from "@/components/challenges/challengeApi";
import type { ChallengeProgressOverview } from "@/engine/challenges/challengeTypes";
import { buildLearnerInsights } from "@/engine/learning/learnerInsights";
import { ChallengesDashboardSection } from "@/components/challenges/ChallengesDashboardSection";
import {
  formatIsoDateTime,
  formatSecondsFromMs,
  getDomainLabel,
} from "./learningDisplay";

export function DashboardView() {
  const [learner, setLearner] = useState<LearnerSummary | null>(null);
  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [challengeOverview, setChallengeOverview] = useState<ChallengeProgressOverview | null>(null);
  const [paths, setPaths] = useState<readonly LearningPath[]>(LEARNING_PATHS);
  const [publishedSummaries, setPublishedSummaries] = useState<
    ReadonlyMap<string, PublicAssessmentSummary>
  >(() => new Map());
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, pathsRes, publishedRes, chProgRes] = await Promise.all([
        fetchDashboard(),
        fetchLearningPaths().catch(() => null),
        fetchPublishedFactoryCatalog().catch(() => null),
        fetchChallengeProgress().catch(() => null),
      ]);
      setLearner(res.learner);
      setDashboard(res.dashboard);
      if (chProgRes) {
        setChallengeOverview(chProgRes);
      }
      if (pathsRes?.paths) {
        setPaths(pathsRes.paths);
      } else if (publishedRes?.paths) {
        setPaths(publishedRes.paths);
      }
      if (publishedRes?.published) {
        const nextMap = new Map<string, PublicAssessmentSummary>();
        for (const item of publishedRes.published) {
          const lesson = item.bundle.curriculumPlan.curriculumLesson;
          for (const assess of item.bundle.assessments) {
            nextMap.set(assess.id, {
              id: assess.id,
              title: assess.title,
              description: assess.description,
              domain: assess.domain,
              difficulty: assess.difficulty,
              passingScorePct: assess.passingScorePct,
              questionCount: assess.questions.length,
              estimatedMinutes: lesson.estimatedMinutes,
              pathId: assess.pathId ?? lesson.pathId,
              courseId: assess.courseId ?? lesson.courseId,
              moduleId: assess.moduleId ?? lesson.moduleId,
              lessonId: assess.lessonId ?? lesson.id,
              ...(assess.sourceRef ? { sourceRef: assess.sourceRef } : {}),
            });
          }
        }
        setPublishedSummaries(nextMap);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load learner dashboard."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const pathById = useMemo(
    () => new Map(paths.map((item) => [item.id, item])),
    [paths]
  );

  const lessonById = useMemo(() => {
    const map = new Map<
      string,
      LearningPath["courses"][number]["modules"][number]["lessons"][number]
    >();
    for (const path of paths) {
      for (const course of path.courses) {
        for (const mod of course.modules) {
          for (const lesson of mod.lessons) {
            map.set(lesson.id, lesson);
          }
        }
      }
    }
    return map;
  }, [paths]);

  const completedLessons = useMemo(() => {
    if (!dashboard) return [];
    const items: Array<{
      readonly lessonId: string;
      readonly lessonTitle: string;
      readonly pathId: string;
      readonly pathTitle: string;
      readonly courseId: string;
      readonly courseTitle: string;
      readonly completedAtIso?: string;
    }> = [];

    for (const dp of dashboard.paths) {
      const pathDef = pathById.get(dp.pathId);
      if (!pathDef) continue;
      for (const dc of dp.courses) {
        const courseDef = pathDef.courses.find((c) => c.id === dc.courseId);
        if (!courseDef) continue;
        for (const dm of dc.modules) {
          for (const dl of dm.lessons) {
            if (dl.status === "completed") {
              const lessonDef = lessonById.get(dl.lessonId);
              if (lessonDef) {
                items.push({
                  lessonId: lessonDef.id,
                  lessonTitle: lessonDef.title,
                  pathId: pathDef.id,
                  pathTitle: pathDef.title,
                  courseId: courseDef.id,
                  courseTitle: courseDef.title,
                  completedAtIso: dl.completedAtIso,
                });
              }
            }
          }
        }
      }
    }
    return items;
  }, [dashboard, pathById, lessonById]);

  const insights = useMemo(
    () =>
      buildLearnerInsights({
        dashboard,
        challengeOverview,
        paths,
      }),
    [dashboard, challengeOverview, paths]
  );

  if (loading && !dashboard) {
    return (
      <main className="mx-auto w-full max-w-6xl px-3 py-8 sm:px-5">
        <div
          aria-busy="true"
          className="border border-slate-300 bg-white p-6 font-mono text-xs text-slate-600"
        >
          Loading personalized learner dashboard...
        </div>
      </main>
    );
  }

  if (error && !dashboard) {
    return (
      <main className="mx-auto w-full max-w-6xl px-3 py-8 sm:px-5">
        <DraftingErrorBanner
          message={error}
          onRetry={() => void loadDashboard()}
        />
      </main>
    );
  }

  if (!dashboard) {
    return null;
  }

  const isGuest = !learner || learner.kind === "anonymous";
  const isEmptyState =
    dashboard.enrolledPathCount === 0 &&
    dashboard.completedLessonCount === 0 &&
    dashboard.assessmentAttemptsCount === 0 &&
    dashboard.inProgressLessonCount === 0 &&
    !dashboard.resumeTarget;

  const enrolledPaths = dashboard.paths.filter((p) => p.enrolled);
  const resumeLesson = dashboard.resumeTarget
    ? lessonById.get(dashboard.resumeTarget.lessonId)
    : undefined;
  const resumePath = dashboard.resumeTarget
    ? pathById.get(dashboard.resumeTarget.pathId)
    : undefined;

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-3 py-6 sm:px-5">
      {error && (
        <DraftingErrorBanner
          message={error}
          onRetry={() => void loadDashboard()}
        />
      )}

      {/* Identity & Guest Prompt Strip */}
      <section className="border border-slate-300 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="border border-slate-900 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-slate-900">
                LEARNER DASHBOARD
              </span>
              <span
                className={`border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                  isGuest
                    ? "border-slate-300 bg-slate-50 text-slate-700"
                    : "border-blue-700 bg-blue-50 text-[#7dc0ff]"
                }`}
              >
                {isGuest ? "Guest Session" : "Registered Learner"}
              </span>
            </div>
            <h1 className="mt-2 text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">
              {learner?.displayName
                ? `${learner.displayName} — Progress Overview`
                : "Your Learning Progress"}
            </h1>
            <p className="mt-1 text-xs text-slate-600">
              All metrics below are derived strictly from your persisted
              learning progress and assessment submissions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isGuest ? (
              <Link
                href="/register"
                className="border border-blue-700 bg-blue-50 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#7dc0ff] hover:bg-blue-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                Save Progress to Account →
              </Link>
            ) : (
              <Link
                href="/account"
                className="border border-slate-300 bg-white px-3 py-1.5 font-mono text-[11px] font-medium text-slate-800 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                Account Settings
              </Link>
            )}
          </div>
        </div>

        {/* Real Derived Metrics Grid */}
        <dl className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          <div className="border border-slate-200 bg-slate-50/70 p-3">
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
              Enrolled Paths
            </dt>
            <dd className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
              {dashboard.enrolledPathCount}
            </dd>
          </div>
          <div className="border border-slate-200 bg-slate-50/70 p-3">
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
              Completed Lessons
            </dt>
            <dd className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
              {dashboard.completedLessonCount} / {dashboard.totalPublishedLessons}
            </dd>
          </div>
          <div className="border border-slate-200 bg-slate-50/70 p-3">
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
              Assessments Passed
            </dt>
            <dd className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
              {dashboard.passedAssessmentsCount}
              <span className="ml-1 text-xs font-normal text-slate-500">
                ({dashboard.assessmentAttemptsCount} attempts)
              </span>
            </dd>
          </div>
          <div className="border border-slate-200 bg-slate-50/70 p-3">
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
              Avg Assessment
            </dt>
            <dd className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
              {dashboard.averageAssessmentScorePct !== null
                ? `${dashboard.averageAssessmentScorePct}%`
                : "—"}
            </dd>
          </div>
          <div className="col-span-2 border border-slate-200 bg-slate-50/70 p-3 sm:col-span-1">
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
              Curriculum Progress
            </dt>
            <dd className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
              {dashboard.overallCompletionPct}%
            </dd>
          </div>
        </dl>
      </section>

      {/* First-Time Empty State */}
      {isEmptyState ? (
        <section
          data-testid="dashboard-empty-state"
          className="border border-slate-300 bg-white p-6 text-center sm:p-8"
        >
          <span className="border border-blue-700 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
            Ready to Begin
          </span>
          <h2 className="mt-3 text-lg font-semibold text-slate-950">
            No learning paths enrolled or lessons started yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-slate-600">
            Choose a structured learning path to track chapters and assessments,
            or jump straight into the interactive 3D Request Journey lesson and
            free-explore any topology.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <Link
              href="/learn"
              className="border border-slate-900 bg-slate-900 px-4 py-2 font-mono text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              Browse Learning Paths →
            </Link>
            <Link
              href="/lesson"
              className="border border-blue-700 bg-blue-50 px-4 py-2 font-mono text-xs font-semibold text-[#7dc0ff] hover:bg-blue-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              Launch Interactive 3D Lesson
            </Link>
            <Link
              href="/"
              className="border border-slate-300 bg-white px-4 py-2 font-mono text-xs font-medium text-slate-800 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              Open 3D Workbench
            </Link>
          </div>
        </section>
      ) : (
        <>
          {/* Continue Learning + Recommended Next */}
          <div className="grid gap-4 md:grid-cols-2">
            {dashboard.resumeTarget && (
              <section
                data-testid="dashboard-continue-learning"
                className="flex flex-col justify-between border border-blue-700 bg-white p-4 sm:p-5"
              >
                <div>
                  <span className="border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
                    Continue Learning
                  </span>
                  <h2 className="mt-2.5 text-base font-semibold text-slate-950">
                    {resumeLesson?.title ?? dashboard.resumeTarget.lessonId}
                  </h2>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                    {resumePath?.title ?? dashboard.resumeTarget.pathId}
                    {dashboard.resumeTarget.timeMs !== undefined &&
                      ` · ${formatSecondsFromMs(dashboard.resumeTarget.timeMs)}`}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    Last activity:{" "}
                    {formatIsoDateTime(dashboard.resumeTarget.updatedAtIso)}
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                  <Link
                    href={buildLessonWorkspaceHref({
                      curriculumLessonId: dashboard.resumeTarget.lessonId,
                      chapterId: dashboard.resumeTarget.chapterId,
                      timeMs: dashboard.resumeTarget.timeMs,
                      lldBlueprintId: dashboard.resumeTarget.lldBlueprintId,
                      resume: true,
                    })}
                    className="border border-blue-700 bg-blue-700 px-3 py-1.5 font-mono text-[11px] font-semibold text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    Resume in 3D Workspace →
                  </Link>
                  <Link
                    href={`/learn/${dashboard.resumeTarget.pathId}/${dashboard.resumeTarget.courseId}/${dashboard.resumeTarget.lessonId}`}
                    className="border border-slate-300 bg-white px-3 py-1.5 font-mono text-[11px] font-medium text-slate-800 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    Lesson Syllabus
                  </Link>
                </div>
              </section>
            )}

            {dashboard.recommendedNext && (
              <section
                data-testid="dashboard-recommended-next"
                className="flex flex-col justify-between border border-slate-300 bg-white p-4 sm:p-5"
              >
                <div>
                  <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                    Recommended Next Lesson
                  </span>
                  <h2 className="mt-2.5 text-base font-semibold text-slate-950">
                    {dashboard.recommendedNext.lessonTitle}
                  </h2>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                    {dashboard.recommendedNext.pathTitle} ·{" "}
                    {dashboard.recommendedNext.courseTitle}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    {dashboard.recommendedNext.reason}
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                  <Link
                    href={`/learn/${dashboard.recommendedNext.pathId}/${dashboard.recommendedNext.courseId}/${dashboard.recommendedNext.lessonId}`}
                    className="border border-slate-900 bg-slate-900 px-3 py-1.5 font-mono text-[11px] font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    Open Lesson →
                  </Link>
                </div>
              </section>
            )}
          </div>

          {/* Enrolled Learning Paths */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-700">
                Enrolled Learning Paths ({enrolledPaths.length})
              </h2>
              <Link
                href="/learn"
                className="font-mono text-[11px] font-medium text-[#7dc0ff] hover:underline"
              >
                Explore All Paths →
              </Link>
            </div>

            {enrolledPaths.length === 0 ? (
              <div className="border border-slate-300 bg-white p-4 text-xs text-slate-600">
                You have started exploring lessons, but have not enrolled in a
                learning path yet.{" "}
                <Link
                  href="/learn"
                  className="font-semibold text-[#7dc0ff] hover:underline"
                >
                  Browse paths to enroll →
                </Link>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {enrolledPaths.map((dp) => {
                  const pathDef = pathById.get(dp.pathId);
                  if (!pathDef) return null;
                  return (
                    <article
                      key={dp.pathId}
                      className="flex flex-col justify-between border border-slate-300 bg-white p-4"
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] uppercase text-slate-700">
                              {getDomainLabel(pathDef.domain)}
                            </span>
                            <DifficultyStamp difficulty={pathDef.difficulty} />
                          </div>
                          <StatusStamp status={dp.status} />
                        </div>

                        <h3 className="mt-2.5 text-base font-semibold text-slate-950">
                          <Link
                            href={`/learn/${pathDef.id}`}
                            className="hover:text-[#7dc0ff] hover:underline"
                          >
                            {pathDef.title}
                          </Link>
                        </h3>
                        <p className="mt-1 font-mono text-[11px] text-slate-500">
                          {dp.coursesCompleted} / {dp.coursesTotal} courses ·{" "}
                          {dp.lessonsCompleted} / {dp.lessonsTotal} lessons
                        </p>
                      </div>

                      <div className="mt-4 space-y-3 border-t border-slate-200 pt-3">
                        <DraftingProgressBar
                          valuePct={dp.completionPct}
                          label="Path Completion"
                        />
                        <Link
                          href={`/learn/${pathDef.id}`}
                          className="inline-flex border border-slate-900 bg-white px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-900 hover:bg-slate-900 hover:text-white"
                        >
                          Open Path →
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Completed Lessons & Recent Assessment Attempts */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Completed Lessons */}
            <section className="border border-slate-300 bg-white">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-800">
                  Completed Lessons ({completedLessons.length})
                </h2>
              </div>

              {completedLessons.length === 0 ? (
                <p className="p-4 text-xs text-slate-600">
                  No lessons completed yet. Complete required chapters and
                  assessments in a lesson to record mastery here.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {completedLessons.map((item) => (
                    <li
                      key={item.lessonId}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/learn/${item.pathId}/${item.courseId}/${item.lessonId}`}
                          className="block truncate text-xs font-semibold text-slate-950 hover:text-[#7dc0ff] hover:underline"
                        >
                          {item.lessonTitle}
                        </Link>
                        <span className="block truncate font-mono text-[11px] text-slate-500">
                          {item.pathTitle} · {item.courseTitle}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-[#6ee7b7]">
                        ✓ {formatIsoDateTime(item.completedAtIso)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Recent Assessment Attempts */}
            <section className="border border-slate-300 bg-white">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-800">
                  Recent Assessment Attempts ({dashboard.recentAttempts.length})
                </h2>
              </div>

              {dashboard.recentAttempts.length === 0 ? (
                <p className="p-4 text-xs text-slate-600">
                  No assessment submissions yet.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {dashboard.recentAttempts.map((attempt) => {
                    const def =
                      getPublicAssessmentSummary(attempt.assessmentId) ??
                      publishedSummaries.get(attempt.assessmentId);
                    const lessonHref =
                      def?.pathId && def?.courseId && def?.lessonId
                        ? `/learn/${def.pathId}/${def.courseId}/${def.lessonId}`
                        : null;

                    return (
                      <li
                        key={attempt.attemptId}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          {lessonHref ? (
                            <Link
                              href={lessonHref}
                              className="block truncate text-xs font-semibold text-slate-950 hover:text-[#7dc0ff] hover:underline"
                            >
                              {def?.title ?? attempt.assessmentId}
                            </Link>
                          ) : (
                            <span className="block truncate text-xs font-semibold text-slate-950">
                              {def?.title ?? attempt.assessmentId}
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-slate-500">
                            {formatIsoDateTime(attempt.submittedAtIso)}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                          <span className="font-semibold tabular-nums text-slate-900">
                            {attempt.scorePct}% ({attempt.score}/
                            {attempt.maxScore})
                          </span>
                          <span
                            className={`border px-1.5 py-0.5 text-[11px] font-semibold uppercase ${
                              attempt.passed
                                ? "border-emerald-700 bg-emerald-50 text-[#6ee7b7]"
                                : "border-amber-700 bg-amber-50 text-[#fcd34d]"
                            }`}
                          >
                            {attempt.passed ? "Passed" : "Review"}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </>
      )}

      <ChallengesDashboardSection />

      {/* Personalized Learning Insights & Skill Evidence */}
      <section
        data-testid="dashboard-learning-insights"
        aria-label="Learning Insights and Skill Evidence"
        className="border border-slate-300 bg-white p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Evidence-Based Progression
            </span>
            <h2 className="text-base font-semibold text-slate-950">
              Learning Insights &amp; Next Recommendation
            </h2>
          </div>
          <Link
            href={insights.recommendedAction.href}
            data-testid="dashboard-recommended-action"
            className="border border-slate-900 bg-slate-900 px-3 py-1.5 font-mono text-[11px] font-semibold text-white hover:bg-slate-800"
          >
            Recommended: {insights.recommendedAction.title} →
          </Link>
        </div>
        <p className="mt-2 text-xs text-slate-600">{insights.recommendedAction.reason}</p>

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="border border-slate-200 bg-slate-50 p-3">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#6ee7b7]">
              Concepts Understood
            </h3>
            {insights.understoodConcepts.length === 0 ? (
              <p className="mt-1 text-xs text-slate-600">Complete lessons or challenges to record mastery.</p>
            ) : (
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-700">
                {insights.understoodConcepts.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="border border-slate-200 bg-slate-50 p-3">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#fcd34d]">
              Focus Areas
            </h3>
            {insights.improvementAreas.length === 0 ? (
              <p className="mt-1 text-xs text-slate-600">No open review gaps detected yet.</p>
            ) : (
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-700">
                {insights.improvementAreas.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="border border-slate-200 bg-slate-50 p-3">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
              Demonstrated Skills
            </h3>
            {insights.demonstratedSkills.length === 0 ? (
              <p className="mt-1 text-xs text-slate-600">Pass challenges or assessments to earn skill evidence.</p>
            ) : (
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-700">
                {insights.demonstratedSkills.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <FreeExplorationBanner />
    </main>
  );
}
