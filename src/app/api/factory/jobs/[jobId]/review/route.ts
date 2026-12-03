import { cookies } from "next/headers";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore, readJsonBody } from "@/server/learning/http";
import {
  enforceRequestRateLimit,
  getFactoryMutationRateLimitMax,
} from "@/server/security/rateLimiter";
import {
  handleFactoryRouteError,
  submitReviewDecision,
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
    const body = await readJsonBody(request);
    const result = await submitReviewDecision(jobId, reviewer, body);

    return jsonNoStore({
      job: result.job,
      decision: result.decision,
    });
  } catch (error) {
    return handleFactoryRouteError(error, {
      request,
      route: "/api/factory/jobs/[jobId]/review",
    });
  }
}
