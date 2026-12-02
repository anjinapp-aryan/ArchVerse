import { AccountView } from "@/components/learning/AccountView";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";

export default function AccountPage() {
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-ACCT" />
      <AccountView />
    </div>
  );
}
