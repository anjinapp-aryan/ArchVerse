import { cookies } from "next/headers";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore } from "@/server/learning/http";
import {
  enforceRequestRateLimit,
  getFactoryMutationRateLimitMax,
} from "@/server/security/rateLimiter";
import {
  handleFactoryRouteError,
  publishApprovedVersion,
  readOptionalJsonBody,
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
    const reviewer = await requireStudioRole(cookieStore, ["reviewer", "admin"]);
    const body = await readOptionalJsonBody(request);
    const result = await publishApprovedVersion(jobId, reviewer, body);

    return jsonNoStore({
      job: result.job,
      publication: result.publication,
      version: result.version,
    });
  } catch (error) {
    return handleFactoryRouteError(error, {
      request,
      route: "/api/factory/jobs/[jobId]/publish",
    });
  }
}
