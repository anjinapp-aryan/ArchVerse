import Link from "next/link";
import type { ChallengeSummary } from "@/engine/challenges/challengeTypes";
import { DIFFICULTY_LABEL } from "./challengeDisplay";

/** Server-renderable "Practice this" block; renders nothing when no challenge references the lesson. */
export function ChallengePracticeBlock({
  lessonId,
  challenges,
}: {
  readonly lessonId: string;
  readonly challenges: readonly ChallengeSummary[];
}) {
  if (challenges.length === 0) return null;
  return (
    <aside
      data-testid="lesson-practice-block"
      aria-label="Practice this lesson"
      className="mx-auto mb-8 w-full max-w-6xl px-3 sm:px-5"
    >
      <div className="atlas-datasheet border border-slate-300 bg-white p-4">
        <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-800">Practice this</h2>
        <ul className="mt-2 space-y-3">
          {challenges.map((c) => {
            const ref = c.lessonRefs.find((r) => r.lessonId === lessonId);
            return (
              <li key={c.id} data-testid={`lesson-challenge-${c.id}`} className="text-sm">
                <Link
                  href={`/challenges/${c.id}`}
                  data-testid={`lesson-challenge-link-${c.id}`}
                  className="font-semibold text-[#7dc0ff] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  {c.title}
                </Link>
                <span className="ml-2 font-mono text-[11px] text-slate-600">
                  {DIFFICULTY_LABEL[c.difficulty]} · {c.estimatedMinutes} min
                </span>
                {ref && <p className="text-slate-700">{ref.why}</p>}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
