import { ContentStudioView } from "@/components/factory/ContentStudioView";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";

export default function StudioPage() {
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-STUDIO" />
      <ContentStudioView />
    </div>
  );
}
