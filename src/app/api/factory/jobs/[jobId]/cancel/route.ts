import { cookies } from "next/headers";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore } from "@/server/learning/http";
import {
  enforceRequestRateLimit,
  getFactoryMutationRateLimitMax,
} from "@/server/security/rateLimiter";
import { cancelFactoryJob, handleFactoryRouteError } from "@/server/factory";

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
    const job = await cancelFactoryJob(jobId, actor);

    return jsonNoStore({
      job,
    });
  } catch (error) {
    return handleFactoryRouteError(error, {
      request,
      route: "/api/factory/jobs/[jobId]/cancel",
    });
  }
}
