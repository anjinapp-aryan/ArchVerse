import { PlatformTopNav } from "@/components/learning/PlatformTopNav";
import { LabWorkspace } from "@/components/lab/LabWorkspace";

export default async function LabPage({
  params,
}: {
  readonly params: Promise<{ readonly labId: string }>;
}) {
  const { labId } = await params;
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-LAB" />
      <LabWorkspace labId={labId} />
    </div>
  );
}
