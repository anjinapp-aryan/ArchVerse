import { cookies } from "next/headers";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore, readJsonBody } from "@/server/learning/http";
import {
  enforceRequestRateLimit,
  getFactoryMutationRateLimitMax,
} from "@/server/security/rateLimiter";
import {
  handleFactoryRouteError,
  isAsyncExecutionRequested,
  queueFactoryRegenerationForWorker,
  regenerateJobStages,
  resolveFactoryExecutionMode,
  startFactoryRegenerationInBackground,
} from "@/server/factory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "factory_mutation",
      maxRequests: getFactoryMutationRateLimitMax(),
    });
    const { jobId } = await context.params;
    const cookieStore = await cookies();
    const actor = await requireStudioRole(cookieStore, ["author", "reviewer", "admin"]);
    const body = await readJsonBody(request);

    if (isAsyncExecutionRequested(request, body)) {
      if (resolveFactoryExecutionMode() === "worker") {
        const job = await queueFactoryRegenerationForWorker(jobId, actor, body);
        return jsonNoStore(
          {
            accepted: true,
            queuedForWorker: true,
            job,
          },
          { status: 202 }
        );
      }

      const job = await startFactoryRegenerationInBackground(jobId, actor, body);
      return jsonNoStore(
        {
          accepted: true,
          job,
        },
        { status: 202 }
      );
    }

    const result = await regenerateJobStages(jobId, actor, body);

    return jsonNoStore({
      job: result.job,
      version: result.version,
      validationReport: result.validationReport,
    });
  } catch (error) {
    return handleFactoryRouteError(error, {
      request,
      route: "/api/factory/jobs/[jobId]/regenerate",
    });
  }
}
