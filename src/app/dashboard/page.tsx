import { DashboardView } from "@/components/learning/DashboardView";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";

export default function DashboardPage() {
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-DASH" />
      <DashboardView />
    </div>
  );
}
