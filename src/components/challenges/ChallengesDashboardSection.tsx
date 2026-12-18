"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ChallengeProgressOverview } from "@/engine/challenges/challengeTypes";
import { fetchChallengeProgress } from "./challengeApi";

export function ChallengesDashboardSection() {
  const [overview, setOverview] = useState<ChallengeProgressOverview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let active = true;
    fetchChallengeProgress()
      .then((p) => {
        if (!active) return;
        setOverview(p);
        setState("ready");
      })
      .catch(() => active && setState("error"));
    return () => {
      active = false;
    };
  }, []);

  const attempted = overview?.challenges.filter((c) => c.attemptCount > 0) ?? [];
  const completed = overview?.challenges.filter((c) => c.status === "completed").length ?? 0;

  return (
    <section data-testid="dashboard-challenges" className="border border-slate-300 bg-white" aria-label="Architecture challenges">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-4 py-2.5">
        <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-800">Architecture challenges</h2>
        <Link href="/challenges" className="font-mono text-[11px] font-medium text-[#7dc0ff] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700">
          All challenges →
        </Link>
      </div>
      <div className="space-y-2 p-4 font-mono text-[11px] text-slate-700" aria-live="polite">
        {state === "loading" && <p>Loading challenge progress…</p>}
        {state === "error" && <p>Challenge progress is unavailable right now.</p>}
        {state === "ready" && overview && (
          <>
            <p>
              <strong className="text-base tabular-nums text-slate-950">{completed}</strong> / {overview.challenges.length} completed
              {overview.byPath.length > 0 && " · "}
              {overview.byPath.map((p) => `${p.pathId} ${p.completed}/${p.total}`).join(" · ")}
            </p>
            {attempted.length === 0 ? (
              <p>No attempts yet. Pick a challenge to build and simulate your first design.</p>
            ) : (
              <ul className="space-y-0.5">
                {attempted.map((c) => (
                  <li key={c.challengeId}>
                    <Link href={`/challenges/${c.challengeId}`} className="text-[#7dc0ff] hover:underline">{c.challengeId}</Link>
                    : best {c.bestScore ?? "n/a"} ({c.status})
                  </li>
                ))}
              </ul>
            )}
            {overview.recommendedNextChallengeId && (
              <p>
                Recommended next:{" "}
                <Link href={`/challenges/${overview.recommendedNextChallengeId}`} className="font-semibold text-[#7dc0ff] hover:underline">
                  {overview.recommendedNextChallengeId}
                </Link>
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
