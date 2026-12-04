"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  AssessmentAttemptRecord,
  AssessmentAttemptSummary,
  PublicAssessmentDefinition,
  PublicAssessmentQuestion,
  QuestionGradeResult,
} from "@/engine/learning/learningTypes";
import {
  ApiError,
  type AssessmentSubmitResponse,
  fetchAssessment,
  submitAssessment,
} from "./learningApi";
import { DifficultyStamp, DraftingErrorBanner } from "./DraftingPrimitives";
import { formatIsoDateTime, getDomainLabel } from "./learningDisplay";

export interface AssessmentRunnerProps {
  readonly assessmentId: string;
  readonly onSubmitted?: (result: AssessmentSubmitResponse) => void;
}

function createSubmissionKey(assessmentId: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${assessmentId}:${crypto.randomUUID()}`;
  }
  return `${assessmentId}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
}

export function AssessmentRunner({
  assessmentId,
  onSubmitted,
}: AssessmentRunnerProps) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [assessment, setAssessment] =
    useState<PublicAssessmentDefinition | null>(null);
  const [attempts, setAttempts] = useState<readonly AssessmentAttemptSummary[]>(
    []
  );
  const [bestScorePct, setBestScorePct] = useState<number | null>(null);
  const [passed, setPassed] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [submissionKey, setSubmissionKey] = useState<string>(() =>
    createSubmissionKey(assessmentId)
  );
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const inFlightRef = useRef<boolean>(false);
  const [latestAttempt, setLatestAttempt] =
    useState<AssessmentAttemptRecord | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>("");
  const [showHistory, setShowHistory] = useState<boolean>(false);

  const loadAssessmentData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchAssessment(assessmentId);
      setAssessment(data.assessment);
      setAttempts(data.attempts);
      setBestScorePct(data.bestScorePct);
      setPassed(data.passed);
      setAnswers({});
      setLatestAttempt(null);
      setSubmissionKey(createSubmissionKey(assessmentId));
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Unable to load assessment. Please try again.";
      setLoadError(message);
    } finally {
      setLoading(false);
    }
  }, [assessmentId]);

  useEffect(() => {
    void loadAssessmentData();
  }, [loadAssessmentData]);

  const handleSingleOrTrueFalseSelect = (
    questionId: string,
    optionId: string
  ) => {
    if (latestAttempt || isSubmitting) return;
    setSubmitError(null);
    setAnswers((prev) => ({
      ...prev,
      [questionId]: [optionId],
    }));
  };

  const handleMultiSelectToggle = (questionId: string, optionId: string) => {
    if (latestAttempt || isSubmitting) return;
    setSubmitError(null);
    setAnswers((prev) => {
      const current = prev[questionId] ?? [];
      const next = current.includes(optionId)
        ? current.filter((id) => id !== optionId)
        : [...current, optionId];
      return {
        ...prev,
        [questionId]: next,
      };
    });
  };

  const questions = assessment?.questions ?? [];
  const answeredCount = questions.filter(
    (q) => (answers[q.id]?.length ?? 0) > 0
  ).length;
  const allQuestionsAnswered =
    questions.length > 0 && answeredCount === questions.length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assessment || !allQuestionsAnswered || inFlightRef.current) {
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const result = await submitAssessment(assessment.id, {
        answers,
        submissionKey,
      });

      setLatestAttempt(result.attempt);
      setAttempts((prev) => {
        const exists = prev.some(
          (item) => item.attemptId === result.attempt.attemptId
        );
        return exists ? prev : [result.attempt, ...prev];
      });
      setBestScorePct((prev) =>
        prev === null
          ? result.attempt.scorePct
          : Math.max(prev, result.attempt.scorePct)
      );
      setPassed((prev) => prev || result.attempt.passed);

      setLiveAnnouncement(
        `Assessment submitted. Score ${result.attempt.scorePct}% (${result.attempt.score} of ${result.attempt.maxScore} points). ${
          result.attempt.passed ? "Passed." : "Needs review."
        }`
      );
      onSubmitted?.(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Submission failed. Please retry.";
      setSubmitError(message);
      setLiveAnnouncement(`Assessment submission failed: ${message}`);
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleRetry = () => {
    setAnswers({});
    setLatestAttempt(null);
    setSubmitError(null);
    setSubmissionKey(createSubmissionKey(assessmentId));
    setLiveAnnouncement("Assessment reset for a new attempt.");
    headingRef.current?.focus();
  };

  if (loading) {
    return (
      <div
        aria-busy="true"
        className="border border-slate-300 bg-white p-4 font-mono text-xs text-slate-600"
      >
        Loading assessment {assessmentId}...
      </div>
    );
  }

  if (loadError || !assessment) {
    return (
      <DraftingErrorBanner
        message={loadError ?? `Assessment "${assessmentId}" not found.`}
        onRetry={() => void loadAssessmentData()}
      />
    );
  }

  const gradeByQuestionId = new Map<string, QuestionGradeResult>(
    (latestAttempt?.questionResults ?? []).map((qr) => [qr.questionId, qr])
  );

  return (
    <section
      aria-labelledby={headingId}
      data-testid={`assessment-runner-${assessment.id}`}
      className="border border-slate-300 bg-white"
    >
      {/* Header Strip */}
      <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              {getDomainLabel(assessment.domain)}
            </span>
            <DifficultyStamp difficulty={assessment.difficulty} />
            <span className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
              Pass: {assessment.passingScorePct}%
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            {bestScorePct !== null && (
              <span className="border border-slate-300 bg-white px-1.5 py-0.5 font-semibold tabular-nums text-slate-800">
                Best: {bestScorePct}%
              </span>
            )}
            {passed ? (
              <span className="border border-emerald-700 bg-emerald-50 px-1.5 py-0.5 font-semibold uppercase text-emerald-800">
                Passed
              </span>
            ) : attempts.length > 0 ? (
              <span className="border border-amber-700 bg-amber-50 px-1.5 py-0.5 font-semibold uppercase text-amber-900">
                Not Yet Passed
              </span>
            ) : (
              <span className="border border-slate-300 bg-white px-1.5 py-0.5 uppercase text-slate-500">
                Unattempted
              </span>
            )}
          </div>
        </div>

        <h3
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className="mt-2 text-sm font-semibold text-slate-950 focus:outline-none"
        >
          {assessment.title}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          {assessment.description}
        </p>
      </div>

      {/* Polite aria-live status region */}
      <div aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* Latest Submission Score Banner */}
      {latestAttempt && (
        <div
          data-testid={`assessment-result-${assessment.id}`}
          className={`flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 text-xs ${
            latestAttempt.passed
              ? "border-emerald-300 bg-emerald-50 text-emerald-950"
              : "border-amber-300 bg-amber-50 text-amber-950"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider ${
                latestAttempt.passed
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-amber-800 bg-amber-800 text-white"
              }`}
            >
              {latestAttempt.passed ? "PASSED" : "NEEDS REVIEW"}
            </span>
            <span className="font-mono text-sm font-bold tabular-nums">
              {latestAttempt.scorePct}%
            </span>
            <span className="font-mono text-[11px] tabular-nums text-slate-700">
              ({latestAttempt.score} / {latestAttempt.maxScore} pts)
            </span>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="border border-slate-900 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-900 hover:bg-slate-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            Retry Assessment
          </button>
        </div>
      )}

      {/* Questions Form */}
      <form onSubmit={handleSubmit} className="space-y-4 p-4">
        {questions.map((question, qIndex) => (
          <QuestionBlock
            key={question.id}
            index={qIndex}
            question={question}
            selectedIds={answers[question.id] ?? []}
            grade={gradeByQuestionId.get(question.id)}
            locked={Boolean(latestAttempt) || isSubmitting}
            onSingleSelect={handleSingleOrTrueFalseSelect}
            onMultiToggle={handleMultiSelectToggle}
          />
        ))}

        {submitError && (
          <div
            role="alert"
            className="border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900"
          >
            {submitError}
          </div>
        )}

        {!latestAttempt && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <span className="font-mono text-[11px] text-slate-600">
              {allQuestionsAnswered
                ? `Ready to submit (${answeredCount}/${questions.length} answered)`
                : `Answered ${answeredCount} / ${questions.length} questions`}
            </span>
            <button
              type="submit"
              disabled={!allQuestionsAnswered || isSubmitting}
              className="border border-blue-700 bg-blue-700 px-3.5 py-1.5 font-mono text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-200 disabled:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
            >
              {isSubmitting ? "Grading..." : "Submit Assessment"}
            </button>
          </div>
        )}
      </form>

      {/* Attempt History */}
      {attempts.length > 0 && (
        <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-2.5">
          <button
            type="button"
            aria-expanded={showHistory}
            onClick={() => setShowHistory((v) => !v)}
            className="flex w-full items-center justify-between text-left font-mono text-[11px] font-semibold text-slate-700 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            <span>Attempt History ({attempts.length})</span>
            <span>{showHistory ? "▲" : "▼"}</span>
          </button>

          {showHistory && (
            <ul className="mt-2 space-y-1.5">
              {attempts.map((attempt, idx) => (
                <li
                  key={attempt.attemptId}
                  className="flex flex-wrap items-center justify-between gap-2 border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px]"
                >
                  <span className="text-slate-700">
                    #{attempts.length - idx} ·{" "}
                    {formatIsoDateTime(attempt.submittedAtIso)}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-semibold tabular-nums text-slate-900">
                      {attempt.scorePct}% ({attempt.score}/{attempt.maxScore})
                    </span>
                    <span
                      className={`border px-1.5 py-0.5 text-[11px] font-semibold uppercase ${
                        attempt.passed
                          ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                          : "border-amber-700 bg-amber-50 text-amber-900"
                      }`}
                    >
                      {attempt.passed ? "Pass" : "Review"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function QuestionBlock({
  index,
  question,
  selectedIds,
  grade,
  locked,
  onSingleSelect,
  onMultiToggle,
}: {
  readonly index: number;
  readonly question: PublicAssessmentQuestion;
  readonly selectedIds: readonly string[];
  readonly grade?: QuestionGradeResult;
  readonly locked: boolean;
  readonly onSingleSelect: (questionId: string, optionId: string) => void;
  readonly onMultiToggle: (questionId: string, optionId: string) => void;
}) {
  const isMultiple = question.format === "multiple-choice";
  const formatHint =
    question.format === "multiple-choice"
      ? "Select all that apply"
      : question.format === "true-false"
        ? "True / False"
        : "Select one answer";

  return (
    <fieldset className="border border-slate-200 bg-slate-50/40 p-3">
      <legend className="px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
        Question {index + 1} · {formatHint} · {question.points} pt
        {question.points === 1 ? "" : "s"}
      </legend>

      <p className="text-xs font-medium leading-relaxed text-slate-900">
        {question.prompt}
      </p>

      <div className="mt-2.5 space-y-1.5">
        {question.options.map((opt) => {
          const isChecked = selectedIds.includes(opt.id);
          const optFeedback = grade?.optionFeedback.find(
            (f) => f.optionId === opt.id
          );

          let rowStyle =
            "border-slate-300 bg-white text-slate-800 hover:border-slate-500";
          if (grade && optFeedback) {
            if (optFeedback.isCorrectOption) {
              rowStyle = "border-emerald-700 bg-emerald-50 text-emerald-950";
            } else if (optFeedback.selected && !optFeedback.isCorrectOption) {
              rowStyle = "border-red-700 bg-red-50 text-red-950";
            } else {
              rowStyle = "border-slate-200 bg-white text-slate-600";
            }
          } else if (isChecked) {
            rowStyle = "border-blue-700 bg-blue-50 text-blue-950";
          }

          return (
            <label
              key={opt.id}
              className={`flex items-start gap-2.5 border px-2.5 py-2 text-xs transition-colors ${
                locked ? "cursor-default" : "cursor-pointer"
              } ${rowStyle}`}
            >
              <input
                type={isMultiple ? "checkbox" : "radio"}
                name={`question-${question.id}`}
                value={opt.id}
                checked={isChecked}
                disabled={locked}
                onChange={() =>
                  isMultiple
                    ? onMultiToggle(question.id, opt.id)
                    : onSingleSelect(question.id, opt.id)
                }
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
              <div className="min-w-0 flex-1">
                <span className="font-medium">{opt.label}</span>
                {grade && optFeedback?.feedback && (
                  <p className="mt-1 font-mono text-[11px] leading-snug text-slate-700">
                    {optFeedback.feedback}
                  </p>
                )}
              </div>
              {grade && optFeedback && (
                <span className="shrink-0 font-mono text-[11px] font-semibold uppercase">
                  {optFeedback.isCorrectOption
                    ? "Correct"
                    : optFeedback.selected
                      ? "Chosen"
                      : ""}
                </span>
              )}
            </label>
          );
        })}
      </div>

      {/* Per-question explanation shown strictly AFTER submit */}
      {grade && (
        <div
          className={`mt-2.5 border px-3 py-2 text-xs leading-relaxed ${
            grade.isCorrect
              ? "border-emerald-300 bg-emerald-50 text-emerald-950"
              : "border-amber-300 bg-amber-50 text-amber-950"
          }`}
        >
          <div className="flex items-center justify-between gap-2 font-mono text-[11px] font-semibold uppercase">
            <span>{grade.isCorrect ? "✓ Correct" : "✕ Incorrect"}</span>
            <span className="tabular-nums">
              {grade.pointsEarned} / {grade.pointsPossible} pts
            </span>
          </div>
          <p className="mt-1 text-slate-800">{grade.explanation}</p>
        </div>
      )}
    </fieldset>
  );
}
