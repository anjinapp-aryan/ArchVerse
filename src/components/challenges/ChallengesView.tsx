"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ChallengeProgress, ChallengeProgressOverview, ChallengeSummary } from "@/engine/challenges/challengeTypes";
import { fetchChallengeProgress } from "./challengeApi";
import { DIFFICULTY_LABEL, StatusStamp, lessonHref } from "./challengeDisplay";

export function ChallengesView({ challenges }: { readonly challenges: readonly ChallengeSummary[] }) {
  const [overview, setOverview] = useState<ChallengeProgressOverview | null>(null);
  const [progressFailed, setProgressFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetchChallengeProgress()
      .then((p) => active && setOverview(p))
      .catch(() => active && setProgressFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const byId = useMemo(() => {
    const map = new Map<string, ChallengeProgress>();
    for (const p of overview?.challenges ?? []) map.set(p.challengeId, p);
    return map;
  }, [overview]);

  const completed = overview?.challenges.filter((c) => c.status === "completed").length ?? 0;
  const recommended = overview?.recommendedNextChallengeId ?? null;

  return (
    <main data-testid="challenges-root" className="mx-auto w-full max-w-6xl space-y-6 px-3 py-6 sm:px-5">
      <header className="atlas-datasheet space-y-2">
        <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">Sheet AV-CHALLENGES</p>
        <h1 className="font-serif text-3xl text-slate-950 sm:text-4xl">Architecture challenges</h1>
        <p className="max-w-3xl text-sm text-slate-700">
          Build a design in the Workbench, simulate it, and submit it. Every score is computed from deterministic simulation
          evidence and the criteria listed on each challenge. Nothing is awarded for merely adding a component.
        </p>
      </header>

      <section aria-label="Progress summary" data-testid="challenges-summary" className="border border-slate-300 bg-white p-4">
        {overview ? (
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 font-mono text-xs text-slate-700">
            <span>
              <strong className="text-base tabular-nums text-slate-950">{completed}</strong> / {challenges.length} completed
            </span>
            {overview.byPath.map((p) => (
              <span key={p.pathId}>
                {p.pathId}: <strong className="tabular-nums text-slate-950">{p.completed}</strong> / {p.total}
              </span>
            ))}
          </div>
        ) : progressFailed ? (
          <p role="status" className="font-mono text-xs text-slate-600">
            Progress is unavailable right now. The catalog below is still usable.
          </p>
        ) : (
          <p role="status" className="font-mono text-xs text-slate-600">Loading progress…</p>
        )}
      </section>

      <ul className="grid gap-4 md:grid-cols-2" aria-label="Challenges">
        {challenges.map((c) => {
          const progress = byId.get(c.id);
          const status = progress?.status ?? "not-started";
          return (
            <li key={c.id} data-testid={`challenge-card-${c.id}`} className="flex flex-col gap-3 border border-slate-300 bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="border border-slate-900 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-bold">
                  {String(c.order).padStart(2, "0")}
                </span>
                <span className="border border-slate-300 px-1.5 py-0.5 font-mono text-[11px] uppercase tracking-wider text-slate-700">
                  {DIFFICULTY_LABEL[c.difficulty]}
                </span>
                <span className="font-mono text-[11px] text-slate-600">{c.estimatedMinutes} min</span>
                <StatusStamp status={status} testId={`challenge-status-${c.id}`} />
                {recommended === c.id && (
                  <span data-testid={`challenge-recommended-${c.id}`} className="border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#9ccfff]">
                    Recommended next
                  </span>
                )}
              </div>
              <h2 className="font-serif text-2xl text-slate-950">{c.title}</h2>
              <p className="text-sm text-slate-700">{c.summary}</p>
              <p className="font-mono text-[11px] text-slate-600" data-testid={`challenge-best-${c.id}`}>
                Best score: {progress?.bestScore == null ? "n/a" : `${progress.bestScore}/100`} · Attempts: {progress?.attemptCount ?? 0}
              </p>
              <div className="font-mono text-[11px] text-slate-600">
                Follows:{" "}
                {c.lessonRefs.map((ref, i) => (
                  <span key={ref.lessonId}>
                    {i > 0 && ", "}
                    <Link href={lessonHref(ref)} className="text-[#7dc0ff] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700">
                      {ref.lessonId}
                    </Link>
                  </span>
                ))}
              </div>
              <div className="mt-auto">
                <Link
                  href={`/challenges/${c.id}`}
                  className="inline-flex border border-slate-900 bg-slate-900 px-3 py-1.5 font-mono text-[11px] font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
                >
                  {status === "not-started" ? "View challenge →" : "Continue →"}
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
