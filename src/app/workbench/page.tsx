import type { Metadata } from "next";
import { WorkbenchApp } from "@/components/workbench/WorkbenchApp";
import { getChallenge } from "@/engine/challenges";
import { WORKBENCH_ID_PATTERN } from "@/engine/workbench/workbenchTypes";

export const metadata: Metadata = {
  title: "Architecture Workbench · ArchVerse",
  description: "Explore. Understand. Architect. Build a system architecture and simulate it deterministically.",
};

interface WorkbenchPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function WorkbenchPage({ searchParams }: WorkbenchPageProps) {
  const params = await searchParams;
  const raw = params.id;
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  const id = candidate && WORKBENCH_ID_PATTERN.test(candidate) ? candidate : null;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const challengeCandidate = first(params.challenge);
  const challengeId = challengeCandidate && getChallenge(challengeCandidate) ? challengeCandidate : null;
  const attemptCandidate = first(params.attempt);
  const attemptId = challengeId && attemptCandidate && /^[a-z0-9][a-z0-9-]{0,79}$/.test(attemptCandidate) ? attemptCandidate : null;
  return <WorkbenchApp initialArchitectureId={challengeId ? null : id} challengeId={challengeId} attemptId={attemptId} />;
}
