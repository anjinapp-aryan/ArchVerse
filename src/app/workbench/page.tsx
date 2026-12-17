import type { Metadata } from "next";
import { WorkbenchApp } from "@/components/workbench/WorkbenchApp";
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
  return <WorkbenchApp initialArchitectureId={id} />;
}
