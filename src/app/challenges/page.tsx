import type { Metadata } from "next";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";
import { ChallengesView } from "@/components/challenges/ChallengesView";
import { listChallenges } from "@/engine/challenges";

export const metadata: Metadata = {
  title: "Architecture Challenges · ArchVerse",
  description: "Design, simulate and submit architectures. Scored by deterministic, evidence-based assessment.",
};

export default function ChallengesPage() {
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-CHALLENGES" />
      <ChallengesView challenges={listChallenges()} />
    </div>
  );
}
