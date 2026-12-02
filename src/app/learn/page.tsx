import { PathDiscoveryView } from "@/components/learning/PathDiscoveryView";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";

export default function LearnPathsPage() {
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-PATHS" />
      <PathDiscoveryView />
    </div>
  );
}
