import { z } from "zod";

export const LearningDomainIdSchema = z.enum([
  "hld",
  "lld",
  "distributed-systems",
  "database-internals",
  "networking",
  "cloud-infra",
  "scalability-reliability",
  "real-world-systems",
]);

export type LearningDomainId = z.infer<typeof LearningDomainIdSchema>;

export const ViewModeSchema = z.enum(["hld", "lld"]);
export type ViewMode = z.infer<typeof ViewModeSchema>;

export const CameraPresetSchema = z.enum([
  "isometric",
  "top-blueprint",
  "front-elevation",
  "side-elevation",
]);
export type CameraPreset = z.infer<typeof CameraPresetSchema>;

export const ScenarioPresetIdSchema = z.enum([
  "nominal",
  "traffic-spike",
  "cache-failure",
  "node-crash",
  "slow-database",
]);
export type ScenarioPresetId = z.infer<typeof ScenarioPresetIdSchema>;

export const ShellPhaseSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().positive(),
  title: z.string().min(1),
  startMs: z.number().nonnegative(),
  endMs: z.number().positive(),
  summary: z.string().min(1),
  focusArea: z.string().min(1),
});

export type ShellPhase = z.infer<typeof ShellPhaseSchema>;

export const ShellBlueprintMetadataSchema = z.object({
  id: z.string().min(1),
  sheetCode: z.string().min(1),
  title: z.string().min(1),
  domain: LearningDomainIdSchema,
  mode: ViewModeSchema,
  durationMs: z.number().positive(),
  phases: z.array(ShellPhaseSchema).min(1),
});

export type ShellBlueprintMetadata = z.infer<typeof ShellBlueprintMetadataSchema>;

export const LEARNING_DOMAINS: ReadonlyArray<{
  id: LearningDomainId;
  code: string;
  label: string;
}> = [
  { id: "hld", code: "01", label: "High-Level Design" },
  { id: "lld", code: "02", label: "Low-Level Design" },
  { id: "distributed-systems", code: "03", label: "Distributed Systems" },
  { id: "database-internals", code: "04", label: "Database Internals" },
  { id: "networking", code: "05", label: "Networking" },
  { id: "cloud-infra", code: "06", label: "Cloud & Infra" },
  { id: "scalability-reliability", code: "07", label: "Scalability & Reliability" },
  { id: "real-world-systems", code: "08", label: "Real-World Systems" },
];

export const SHELL_BLUEPRINT_PLACEHOLDER: ShellBlueprintMetadata =
  ShellBlueprintMetadataSchema.parse({
    id: "shell-blueprint-01",
    sheetCode: "AV-HLD-001",
    title: "Drafting-Sheet Workspace Shell",
    domain: "hld",
    mode: "hld",
    durationMs: 24_000,
    phases: [
      {
        id: "phase-1",
        order: 1,
        title: "Ingress & Edge Resolution",
        startMs: 0,
        endMs: 6_000,
        summary:
          "DNS resolves the hostname, the edge gateway terminates TLS once, and static assets are answered by the CDN. Only dynamic requests cross into the rack, already authenticated and rate-limited.",
        focusArea: "Edge / Gateway Boundary",
      },
      {
        id: "phase-2",
        order: 2,
        title: "Load Distribution & Compute",
        startMs: 6_000,
        endMs: 12_000,
        summary:
          "The load balancer spreads requests across stateless compute nodes and skips unhealthy ones. When arrivals outpace workers, queue depth and latency rise together; adding nodes is the fix.",
        focusArea: "Load Balancer / Compute Pool",
      },
      {
        id: "phase-3",
        order: 3,
        title: "Cache & Storage Path",
        startMs: 12_000,
        endMs: 18_000,
        summary:
          "Cache-aside: compute checks the in-memory cache first. A hit returns in about a millisecond; a miss reads the database and refills the cache. Writes go to the primary and are logged (WAL) before they commit.",
        focusArea: "Cache / Primary Storage",
      },
      {
        id: "phase-4",
        order: 4,
        title: "Async Offload & Response",
        startMs: 18_000,
        endMs: 24_000,
        summary:
          "Slow side effects (emails, indexing, analytics) go onto a broker queue so the user does not wait for them. The response returns along the same path, and the end-to-end latency is the sum of every hop.",
        focusArea: "Broker / Egress Path",
      },
    ],
  });
