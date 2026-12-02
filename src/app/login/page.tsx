import { AuthFormView } from "@/components/learning/AuthFormView";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";

export default function LoginPage() {
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-AUTH" />
      <AuthFormView mode="login" />
    </div>
  );
}
