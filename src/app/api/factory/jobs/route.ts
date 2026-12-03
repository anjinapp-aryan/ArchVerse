import { cookies } from "next/headers";
import { CreateJobInputSchema } from "@/engine/factory";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore, readJsonBody } from "@/server/learning/http";
import {
  enforceRequestRateLimit,
  getFactoryMutationRateLimitMax,
} from "@/server/security/rateLimiter";
import {
  createFactoryJob,
  executeFactoryJob,
  handleFactoryRouteError,
  isAsyncExecutionRequested,
  listFactoryJobsForStudioActor,
  resolveFactoryExecutionMode,
  startFactoryJobInBackground,
} from "@/server/factory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const actor = await requireStudioRole(cookieStore, ["author", "reviewer", "admin"]);
    const jobs = await listFactoryJobsForStudioActor(actor);

    return jsonNoStore({
      actor,
      jobs,
    });
  } catch (error) {
    return handleFactoryRouteError(error, { route: "/api/factory/jobs" });
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "factory_mutation",
      maxRequests: getFactoryMutationRateLimitMax(),
    });
    const cookieStore = await cookies();
    const actor = await requireStudioRole(cookieStore, ["author", "reviewer", "admin"]);
    const body = await readJsonBody(request);
    const parsed = CreateJobInputSchema.parse(body);
    const asyncMode = isAsyncExecutionRequested(request, body);

    const created = await createFactoryJob(actor, parsed);
    if (
      parsed.autoRun &&
      !created.deduplicated &&
      created.job.status === "queued"
    ) {
      if (asyncMode) {
        if (resolveFactoryExecutionMode() === "worker") {
          return jsonNoStore(
            {
              accepted: true,
              queuedForWorker: true,
              job: created.job,
              deduplicated: false,
            },
            { status: 202 }
          );
        }

        const runningJob = await startFactoryJobInBackground(created.job.id, actor);
        return jsonNoStore(
          {
            accepted: true,
            job: runningJob,
            deduplicated: false,
          },
          { status: 202 }
        );
      }

      const executed = await executeFactoryJob(created.job.id, actor);
      return jsonNoStore(
        {
          job: executed.job,
          deduplicated: false,
          version: executed.version,
          validationReport: executed.validationReport,
        },
        { status: 201 }
      );
    }

    return jsonNoStore(
      {
        job: created.job,
        deduplicated: created.deduplicated,
      },
      { status: created.deduplicated ? 200 : 201 }
    );
  } catch (error) {
    return handleFactoryRouteError(error, { request, route: "/api/factory/jobs" });
  }
}
