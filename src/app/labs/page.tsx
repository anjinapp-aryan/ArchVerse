import Link from "next/link";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";
import { listLabs } from "@/engine/labs/labRegistry";

export default function LabsIndexPage() {
  const labs = listLabs();
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-LABS" />
      <main style={{ padding: "24px clamp(12px, 3vw, 32px)", display: "grid", gap: 16 }}>
        <h1 style={{ margin: 0, fontSize: 26 }}>Interactive Simulation Labs</h1>
        <p style={{ margin: 0, color: "var(--ink-2)" }}>
          Poke and break live, deterministic systems. Same seed, same inputs, same result.
        </p>
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))" }}>
          {labs.map(({ definition }) => (
            <li key={definition.id} style={{ border: "1px solid var(--rule)", background: "var(--paper)", padding: 16 }}>
              <Link href={`/labs/${definition.id}`} data-testid={`lab-card-${definition.id}`} style={{ fontWeight: 600, fontSize: 18 }}>
                {definition.title}
              </Link>
              <p style={{ margin: "6px 0 0", fontSize: 14, color: "var(--ink-2)" }}>{definition.summary}</p>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
