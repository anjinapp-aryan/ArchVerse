import { cookies } from "next/headers";
import { z } from "zod";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore } from "@/server/learning/http";
import {
  enforceRequestRateLimit,
  getFactoryMutationRateLimitMax,
} from "@/server/security/rateLimiter";
import {
  handleFactoryRouteError,
  readOptionalJsonBody,
  rollbackLatestPublishedForJob,
} from "@/server/factory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RollbackRequestSchema = z.object({
  publishedId: z.string().min(1).max(120).optional(),
  promoteVersionId: z.string().min(1).max(120).optional(),
});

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
    const parsed = RollbackRequestSchema.parse(body);

    const result = await rollbackLatestPublishedForJob(jobId, reviewer, {
      ...(parsed.publishedId ? { publishedId: parsed.publishedId } : {}),
      ...(parsed.promoteVersionId
        ? { promoteVersionId: parsed.promoteVersionId }
        : {}),
    });

    return jsonNoStore({
      job: result.job,
      publication: result.publication,
      ...(result.promotedPublication
        ? { promotedPublication: result.promotedPublication }
        : {}),
    });
  } catch (error) {
    return handleFactoryRouteError(error, {
      request,
      route: "/api/factory/jobs/[jobId]/rollback",
    });
  }
}
