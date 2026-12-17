"use client";

import { useMemo } from "react";
import type { Finding, FindingCategory, FindingSeverity } from "@/engine/workbench/intelligence";
import type { DockData } from "./flowDockTypes";
import { focusNode } from "./flowNav";
import { Badge, Heading, Note, ScrollTable, mono } from "./flowUi";
import {
  BASIS_LABEL,
  SEVERITY_COLOR,
  SEVERITY_GLYPH,
  SEVERITY_LABEL,
  SEVERITY_ORDER,
  fmtMs,
  fmtNum,
  fmtUtil,
} from "./flowView";

const CATEGORY_LABEL: Record<FindingCategory, string> = {
  bottleneck: "Bottleneck",
  capacity: "Capacity",
  "single-point-of-failure": "Single point of failure",
  cache: "Cache",
  database: "Database",
  messaging: "Messaging",
  latency: "Latency",
  reliability: "Reliability",
};

const COST_LABEL = { none: "no extra cost", low: "low relative cost", medium: "medium relative cost", high: "high relative cost" } as const;

const SEVERITY_TONE: Record<FindingSeverity, "critical" | "warning" | "info"> = {
  critical: "critical",
  warning: "warning",
  info: "info",
};

function evidenceValue(v: number | string | null, unit?: string): string {
  if (v === null) return "n/a";
  if (typeof v === "string") return v;
  return `${fmtNum(v, 2)}${unit ? ` ${unit}` : ""}`;
}

export function FindingCard({
  finding,
  data,
  defaultOpen = false,
}: {
  readonly finding: Finding;
  readonly data: DockData;
  readonly defaultOpen?: boolean;
}) {
  const first = finding.componentIds[0];
  const nodeLabels = data.nodeLabels;
  return (
    <details className="wb-finding" data-testid={`wb-finding-${finding.id}`} data-severity={finding.severity} open={defaultOpen}>
      <summary>
        <span style={{ color: SEVERITY_COLOR[finding.severity] }} aria-hidden="true">
          {SEVERITY_GLYPH[finding.severity]}
        </span>{" "}
        <strong>{finding.title}</strong>
        <span className="wb-badges">
          <Badge tone={SEVERITY_TONE[finding.severity]}>{SEVERITY_LABEL[finding.severity]}</Badge>
          <Badge>{CATEGORY_LABEL[finding.category]}</Badge>
          <Badge title={`Rule ${finding.rule}`}>{finding.rule}</Badge>
          <Badge tone={finding.basis === "measured" ? "good" : "neutral"} title="How this finding was derived">
            {BASIS_LABEL[finding.basis]}
          </Badge>
        </span>
      </summary>
      <div className="wb-finding-body">
        <p className="wb-note">
          <strong>Why it matters.</strong> {finding.why}
        </p>
        {finding.evidence.length > 0 ? (
          <ScrollTable label={`Evidence for ${finding.title}`}>
            <thead>
              <tr>
                <th scope="col">Evidence</th>
                <th scope="col">Value</th>
                <th scope="col">Threshold</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {finding.evidence.map((e, i) => (
                <tr key={`${e.metric}-${i}`}>
                  <th scope="row">{e.label}</th>
                  <td style={mono}>{evidenceValue(e.value, e.unit)}</td>
                  <td style={mono}>{e.threshold === undefined ? "–" : fmtNum(e.threshold, 2)}</td>
                  <td>{e.source}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        ) : null}
        {finding.recommendation ? (
          <div className="wb-reco" data-testid={`wb-finding-reco-${finding.id}`}>
            <p className="wb-note">
              <strong>Recommendation.</strong> {finding.recommendation.action}
            </p>
            <p className="wb-note">
              <strong>Expected effect.</strong> {finding.recommendation.expectedEffect}{" "}
              <Badge>{COST_LABEL[finding.recommendation.relativeCost]}</Badge>
            </p>
            {finding.recommendation.assumptions.length > 0 ? (
              <ul className="wb-plain-list">
                {finding.recommendation.assumptions.map((a, i) => (
                  <li key={i}>Assumes: {a}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {finding.limitations.length > 0 ? (
          <ul className="wb-plain-list wb-muted">
            {finding.limitations.map((l, i) => (
              <li key={i}>Limitation: {l}</li>
            ))}
          </ul>
        ) : null}
        <div className="wb-row-actions">
          {first ? (
            <button
              type="button"
              className="wb-btn"
              data-testid={`wb-finding-goto-${finding.id}`}
              onClick={() => focusNode(first)}
            >
              Show component{finding.componentIds.length > 1 ? ` (${nodeLabels[first] ?? first})` : ""}
            </button>
          ) : null}
        </div>
      </div>
    </details>
  );
}

export function IntelligenceTab({ data }: { readonly data: DockData }) {
  const { report } = data;
  const grouped = useMemo(() => {
    const out: { severity: FindingSeverity; categories: { category: FindingCategory; findings: Finding[] }[] }[] = [];
    for (const severity of SEVERITY_ORDER) {
      const inSeverity = report.findings.filter((f) => f.severity === severity);
      if (inSeverity.length === 0) continue;
      const cats: { category: FindingCategory; findings: Finding[] }[] = [];
      for (const f of inSeverity) {
        let bucket = cats.find((c) => c.category === f.category);
        if (!bucket) {
          bucket = { category: f.category, findings: [] };
          cats.push(bucket);
        }
        bucket.findings.push(f);
      }
      out.push({ severity, categories: cats });
    }
    return out;
  }, [report]);

  return (
    <div data-testid="wb-flow-intelligence">
      <p className="wb-note" data-testid="wb-intel-counts" style={{ marginTop: 0 }}>
        {SEVERITY_ORDER.map((s) => (
          <span key={s} style={{ marginRight: 12 }}>
            <span style={{ color: SEVERITY_COLOR[s] }} aria-hidden="true">
              {SEVERITY_GLYPH[s]}
            </span>{" "}
            <span style={mono}>{report.counts[s]}</span> {SEVERITY_LABEL[s].toLowerCase()}
          </span>
        ))}
        <span className="wb-muted">Analysis of the whole run; deterministic rules, no AI.</span>
      </p>

      {grouped.length === 0 ? (
        <Note testId="wb-intel-empty">No findings: no rule was triggered by this run. That is not proof the design is good, only that no modeled threshold was crossed.</Note>
      ) : (
        grouped.map(({ severity, categories }) => (
          <section key={severity} data-testid={`wb-intel-group-${severity}`}>
            <Heading>{SEVERITY_LABEL[severity]}</Heading>
            {categories.map(({ category, findings }) => (
              <div key={category}>
                <p className="wb-micro-label">{CATEGORY_LABEL[category]}</p>
                {findings.map((f) => (
                  <FindingCard key={f.id} finding={f} data={data} defaultOpen={severity === "critical" && findings[0] === f} />
                ))}
              </div>
            ))}
          </section>
        ))
      )}

      <Heading>Capacity</Heading>
      {report.capacity.length === 0 ? (
        <Note>No capacity estimates available.</Note>
      ) : (
        <ScrollTable label="Capacity estimates" testId="wb-capacity-table">
          <thead>
            <tr>
              <th scope="col">Component</th>
              <th scope="col">Offered</th>
              <th scope="col">Utilization</th>
              <th scope="col">Est. capacity</th>
              <th scope="col">Headroom</th>
              <th scope="col">Saturates at</th>
              <th scope="col">Queue risk</th>
              <th scope="col">Basis</th>
            </tr>
          </thead>
          <tbody>
            {report.capacity.map((r) => (
              <tr key={r.componentId} data-testid={`wb-capacity-row-${r.componentId}`}>
                <th scope="row">
                  <button type="button" className="wb-link" onClick={() => focusNode(r.componentId)}>
                    {r.label}
                  </button>
                </th>
                <td style={mono}>{fmtNum(r.offeredRps)} /s</td>
                <td style={mono}>{fmtUtil(r.utilization)}</td>
                <td style={mono}>{r.estimatedCapacityRps === null ? "n/a" : `${fmtNum(r.estimatedCapacityRps, 0)} /s`}</td>
                <td style={mono}>{r.headroomPct === null ? "n/a" : `${fmtNum(r.headroomPct, 0)}%`}</td>
                <td style={mono}>{r.saturationMultiplier === null ? "n/a" : `${fmtNum(r.saturationMultiplier, 2)}x load`}</td>
                <td>{r.queueGrowthRisk}</td>
                <td>{BASIS_LABEL[r.basis]}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
      <Note>Projected capacity extrapolates measured service time (slots x 1000 / mean service ms); it is an estimate, not a measurement.</Note>

      <Heading>Critical path</Heading>
      {report.criticalPath ? (
        <ol className="wb-plain-list" data-testid="wb-critical-path">
          {report.criticalPath.nodeIds.map((id) => (
            <li key={id}>
              <button type="button" className="wb-link" onClick={() => focusNode(id)}>
                {data.nodeLabels[id] ?? id}
              </button>{" "}
              <span style={mono} className="wb-muted">
                {fmtMs(report.criticalPath?.contributionsMs[id] ?? null)}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <Note>No critical path: no successful request was traced.</Note>
      )}

      <Heading>Trade-offs</Heading>
      {report.tradeOffs.length === 0 ? (
        <Note>No trade-offs to show for this architecture.</Note>
      ) : (
        report.tradeOffs.map((t) => (
          <div key={t.id} className="wb-card" data-testid={`wb-tradeoff-${t.id}`}>
            <div className="wb-card-head">
              <strong>{t.title}</strong>
              <Badge tone={t.basis === "measured" ? "good" : "neutral"}>{BASIS_LABEL[t.basis]}</Badge>
            </div>
            <ul className="wb-plain-list">
              {t.options.map((o) => (
                <li key={o.label}>
                  <strong>{o.label}:</strong> {o.effect} <Badge>{COST_LABEL[o.relativeCost]}</Badge>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}

      <Heading>Not modeled</Heading>
      {report.unsupported.length === 0 ? (
        <Note>Nothing flagged as unsupported for this architecture.</Note>
      ) : (
        <ul className="wb-plain-list" data-testid="wb-unsupported">
          {report.unsupported.map((u) => (
            <li key={u.analysis}>
              <Badge>{BASIS_LABEL.unsupported}</Badge> <strong>{u.analysis}.</strong> {u.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
