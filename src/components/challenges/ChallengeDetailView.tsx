"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { ChallengeAttemptSummary, ChallengeDefinition, ChallengeProgress } from "@/engine/challenges/challengeTypes";
import { getTieredHintsForChallenge } from "@/engine/challenges/feedbackSynthesizer";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import { listChallengeAttempts, startChallenge } from "./challengeApi";
import {
  DIFFICULTY_LABEL,
  DIMENSION_LABEL,
  StatusStamp,
  describeCriterionRule,
  formatDate,
  lessonHref,
} from "./challengeDisplay";

function Section({ index, title, children }: { readonly index: string; readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="atlas-datasheet space-y-2">
      <h2 className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-slate-800">
        <span className="atlas-section-index">{index}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function BulletList({ items }: { readonly items: readonly string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

export function ChallengeDetailView({ challenge }: { readonly challenge: ChallengeDefinition }) {
  const router = useRouter();
  const [progress, setProgress] = useState<ChallengeProgress | null>(null);
  const [attempts, setAttempts] = useState<readonly ChallengeAttemptSummary[] | null>(null);
  const [attemptsError, setAttemptsError] = useState(false);
  const [revealed, setRevealed] = useState(0);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listChallengeAttempts(challenge.id)
      .then((res) => {
        if (!active) return;
        setAttempts(res.attempts);
        setProgress(res.progress);
      })
      .catch(() => active && setAttemptsError(true));
    return () => {
      active = false;
    };
  }, [challenge.id]);

  const begin = async () => {
    setStarting(true);
    setStartError(null);
    try {
      await startChallenge(challenge.id);
      if (progress && progress.attemptCount > 0) {
        const wb = useWorkbenchStore.getState();
        if (wb.sessionContext?.kind === "challenge" && wb.sessionContext.challengeId === challenge.id) {
          wb.setSessionContext(null);
        }
      }
      router.push(`/workbench?challenge=${encodeURIComponent(challenge.id)}`);
    } catch (error) {
      setStartError(error instanceof Error ? error.message : "Could not start the challenge.");
      setStarting(false);
    }
  };

  const hintCount = challenge.hints.length;

  return (
    <main data-testid="challenge-detail" data-challenge-id={challenge.id} className="mx-auto w-full max-w-4xl space-y-6 px-3 py-6 sm:px-5">
      <nav aria-label="Breadcrumb" className="font-mono text-[11px] text-slate-600">
        <Link href="/challenges" className="text-[#7dc0ff] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700">
          Challenges
        </Link>{" "}
        / {challenge.id}
      </nav>

      <header className="space-y-3 border border-slate-300 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="border border-slate-300 px-1.5 py-0.5 font-mono text-[11px] uppercase tracking-wider text-slate-700">
            {DIFFICULTY_LABEL[challenge.difficulty]}
          </span>
          <span className="font-mono text-[11px] text-slate-600">{challenge.estimatedMinutes} min</span>
          <span className="font-mono text-[11px] text-slate-600">Pass at {challenge.passScore}/100</span>
          <StatusStamp status={progress?.status ?? "not-started"} testId="challenge-detail-status" />
        </div>
        <h1 className="font-serif text-3xl text-slate-950 sm:text-4xl">{challenge.title}</h1>
        <p className="text-sm text-slate-800">{challenge.objective}</p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="challenge-start"
            onClick={() => void begin()}
            disabled={starting}
            className="border border-slate-900 bg-slate-900 px-4 py-2 font-mono text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1 disabled:opacity-60"
          >
            {starting ? "Starting…" : progress && progress.attemptCount > 0 ? "Start a fresh attempt" : "Start challenge"}
          </button>
          <span className="font-mono text-[11px] text-slate-600">
            Best score: {progress?.bestScore == null ? "n/a" : `${progress.bestScore}/100`}
          </span>
        </div>
        {startError && (
          <p role="alert" className="font-mono text-xs text-[#ff8f9b]">
            {startError}{" "}
            <Link href={`/workbench?challenge=${challenge.id}`} className="underline">
              Open the Workbench anyway
            </Link>
          </p>
        )}
      </header>

      <Section index="1" title="Scenario">
        <p className="text-sm text-slate-800">{challenge.scenario}</p>
      </Section>
      <Section index="2" title="Requirements">
        <BulletList items={challenge.requirements} />
      </Section>
      {challenge.constraints.length > 0 && (
        <Section index="3" title="Constraints">
          <BulletList items={challenge.constraints} />
        </Section>
      )}
      <Section index="4" title="Expected properties of a good design">
        <BulletList items={challenge.expectedProperties} />
      </Section>

      <Section index="5" title="How it is evaluated">
        <p className="text-xs text-slate-600">
          Fixed scenarios are simulated deterministically:{" "}
          {challenge.scenarios.map((s) => `${s.label} (${s.rps} rps, ${Math.round(s.durationMs / 1000)} s${s.fault ? `, ${s.fault.kind}` : ""})`).join("; ")}.
          Your own client workload settings are not used for scoring.
        </p>
        <div className="overflow-x-auto border border-slate-300 bg-white">
          <table data-testid="challenge-criteria" className="w-full min-w-[560px] text-left text-xs">
            <caption className="sr-only">Evaluation criteria</caption>
            <thead className="bg-slate-50 font-mono uppercase tracking-wider text-slate-600">
              <tr>
                <th scope="col" className="px-2 py-1.5">Criterion</th>
                <th scope="col" className="px-2 py-1.5">Dimension</th>
                <th scope="col" className="px-2 py-1.5">Weight</th>
                <th scope="col" className="px-2 py-1.5">Rule</th>
              </tr>
            </thead>
            <tbody>
              {challenge.criteria.map((c) => (
                <tr key={c.id} data-testid={`challenge-criterion-${c.id}`} className="border-t border-slate-200 align-top">
                  <th scope="row" className="px-2 py-1.5 font-semibold text-slate-900">
                    {c.title}
                    {c.required && <span className="ml-1 font-mono text-[10px] uppercase text-[#ff8f9b]">required</span>}
                  </th>
                  <td className="px-2 py-1.5 font-mono">{DIMENSION_LABEL[c.dimension] ?? c.dimension}</td>
                  <td className="px-2 py-1.5 font-mono tabular-nums">{c.weight === 0 ? "gate" : c.weight}</td>
                  <td className="px-2 py-1.5 text-slate-700">{describeCriterionRule(challenge, c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {hintCount > 0 && (
        <Section index="6" title="Progressive Hints (3 Tiers)">
          <ol className="space-y-1.5 text-sm text-slate-800" data-testid="challenge-hints">
            {getTieredHintsForChallenge(challenge).slice(0, revealed).map((hint, i) => (
              <li key={hint.text} className="border-l-2 border-slate-400 pl-2">
                <span className="font-mono text-[11px] font-semibold text-slate-600">
                  Hint {i + 1} · {hint.tierLabel}:{" "}
                </span>
                {hint.text}
              </li>
            ))}
          </ol>
          {revealed < hintCount && (
            <button
              type="button"
              data-testid="challenge-hint-toggle"
              aria-expanded={revealed > 0}
              onClick={() => setRevealed((n) => n + 1)}
              className="border border-slate-400 bg-white px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-900 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              {revealed === 0
                ? `Reveal Hint 1 of ${hintCount} (Conceptual Direction)`
                : `Reveal Hint ${revealed + 1} of ${hintCount} (${getTieredHintsForChallenge(challenge)[revealed]?.tierLabel ?? "Guidance"})`}
            </button>
          )}
        </Section>
      )}

      <Section index="7" title="Why this follows the lessons">
        <ul className="space-y-2 text-sm">
          {challenge.lessonRefs.map((ref) => (
            <li key={ref.lessonId} data-testid={`challenge-lessonref-${ref.lessonId}`}>
              <Link href={lessonHref(ref)} className="font-semibold text-[#7dc0ff] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700">
                Why this follows {ref.lessonId}
              </Link>
              <span className="text-slate-700"> — {ref.why}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section index="8" title="Attempt history">
        <div data-testid="challenge-attempts">
          {attemptsError ? (
            <p role="status" className="font-mono text-xs text-slate-600">Attempt history is unavailable right now.</p>
          ) : attempts === null ? (
            <p role="status" className="font-mono text-xs text-slate-600">Loading attempts…</p>
          ) : attempts.length === 0 ? (
            <p className="font-mono text-xs text-slate-600">No attempts yet.</p>
          ) : (
            <div className="overflow-x-auto border border-slate-300 bg-white">
              <table className="w-full min-w-[520px] text-left text-xs">
                <caption className="sr-only">Previous attempts</caption>
                <thead className="bg-slate-50 font-mono uppercase tracking-wider text-slate-600">
                  <tr>
                    <th scope="col" className="px-2 py-1.5">Date</th>
                    <th scope="col" className="px-2 py-1.5">Score</th>
                    <th scope="col" className="px-2 py-1.5">Result</th>
                    <th scope="col" className="px-2 py-1.5">Assessment</th>
                    <th scope="col" className="px-2 py-1.5"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody>
                  {attempts.map((a) => (
                    <tr key={a.attemptId} data-testid={`challenge-attempt-${a.attemptId}`} className="border-t border-slate-200">
                      <td className="px-2 py-1.5 font-mono">{formatDate(a.createdAtIso)}</td>
                      <td className="px-2 py-1.5 font-mono tabular-nums">{a.score == null ? "n/a" : `${a.score}/100`}</td>
                      <td className="px-2 py-1.5 font-mono">{a.status === "invalid" ? "Invalid design" : a.passed ? "Passed" : "Not passed"}</td>
                      <td className="px-2 py-1.5 font-mono">{a.assessmentVersion} · v{a.challengeVersion}</td>
                      <td className="px-2 py-1.5">
                        <Link
                          href={`/workbench?challenge=${encodeURIComponent(challenge.id)}&attempt=${encodeURIComponent(a.attemptId)}`}
                          className="font-mono text-[11px] text-[#7dc0ff] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                        >
                          Open in Workbench
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Section>
    </main>
  );
}
