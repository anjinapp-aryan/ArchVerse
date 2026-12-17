import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";
import { ChallengeDetailView } from "@/components/challenges/ChallengeDetailView";
import { getChallenge } from "@/engine/challenges";

interface ChallengePageProps {
  readonly params: Promise<{ readonly challengeId: string }>;
}

export async function generateMetadata({ params }: ChallengePageProps): Promise<Metadata> {
  const { challengeId } = await params;
  const challenge = getChallenge(challengeId);
  return { title: challenge ? `${challenge.title} · Challenge · ArchVerse` : "Challenge not found · ArchVerse" };
}

export default async function ChallengePage({ params }: ChallengePageProps) {
  const { challengeId } = await params;
  const challenge = getChallenge(challengeId);
  if (!challenge) notFound();
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-CHALLENGE" />
      <ChallengeDetailView challenge={challenge} />
    </div>
  );
}
