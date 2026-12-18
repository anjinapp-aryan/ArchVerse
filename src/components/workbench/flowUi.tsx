"use client";

import type { CSSProperties, ReactNode } from "react";

/** Small presentational primitives shared by the dock tabs (Engineering Atlas styling lives in workbench.css). */

export const mono: CSSProperties = { fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" };

export function ScrollTable({ label, children, testId }: { readonly label: string; readonly children: ReactNode; readonly testId?: string }) {
  return (
    <div className="wb-scroll" data-testid={testId}>
      <table className="wb-table" aria-label={label}>
        {children}
      </table>
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
  title,
  testId,
}: {
  readonly children: ReactNode;
  readonly tone?: "neutral" | "critical" | "warning" | "info" | "good";
  readonly title?: string;
  readonly testId?: string;
}) {
  return (
    <span className="wb-badge" data-tone={tone} title={title} data-testid={testId}>
      {children}
    </span>
  );
}

export function Note({ children, testId }: { readonly children: ReactNode; readonly testId?: string }) {
  return (
    <p className="wb-note" data-testid={testId}>
      {children}
    </p>
  );
}

export function Heading({ children }: { readonly children: ReactNode }) {
  return <h3 className="wb-dock-h">{children}</h3>;
}

export function Stat({ label, value, testId }: { readonly label: string; readonly value: ReactNode; readonly testId?: string }) {
  return (
    <div className="wb-stat" data-testid={testId}>
      <span className="wb-stat-label">{label}</span>
      <span className="wb-stat-value" style={mono}>
        {value}
      </span>
    </div>
  );
}
