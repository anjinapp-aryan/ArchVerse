import { PathDetailView } from "@/components/learning/PathDetailView";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";

export default async function LearnPathDetailPage({
  params,
}: {
  readonly params: Promise<{ readonly pathId: string }>;
}) {
  const { pathId } = await params;
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-PATH" />
      <PathDetailView pathId={pathId} />
    </div>
  );
}
