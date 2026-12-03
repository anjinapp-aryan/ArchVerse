import { cookies } from "next/headers";
import {
  assertSameOrigin,
  attachAuthCookie,
  getOrCreateLearnerForWrite,
} from "@/server/learning/auth";
import {
  handleRouteError,
  jsonNoStore,
  readJsonBody,
} from "@/server/learning/http";
import {
  ServiceError,
  submitLearnerAssessment,
} from "@/server/learning/learningService";
import {
  enforceRequestRateLimit,
  getLearningRateLimitMax,
} from "@/server/security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ assessmentId: string }> }
) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "learning_assessment_submit",
      maxRequests: getLearningRateLimitMax(),
    });
    const { assessmentId } = await context.params;
    const body = await readJsonBody(request);

    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new ServiceError(
        "Request body must be a JSON object.",
        400,
        "INVALID_ASSESSMENT_SUBMISSION"
      );
    }

    const bodyRecord = body as Record<string, unknown>;
    if (
      bodyRecord.assessmentId !== undefined &&
      bodyRecord.assessmentId !== assessmentId
    ) {
      throw new ServiceError(
        "assessmentId in request body does not match route parameter.",
        400,
        "ASSESSMENT_ID_MISMATCH"
      );
    }

    const cookieStore = await cookies();
    const { learner, isNewAnonymous } = await getOrCreateLearnerForWrite(cookieStore);

    const result = await submitLearnerAssessment(learner.id, {
      ...bodyRecord,
      assessmentId,
    });

    const response = jsonNoStore({
      learner,
      attempt: result.attempt,
      deduplicated: result.deduplicated,
      dashboard: result.dashboard,
    });
    if (isNewAnonymous) {
      attachAuthCookie(response, "anon", learner.id, request);
    }
    return response;
  } catch (error) {
    return handleRouteError(error, {
      route: "/api/learning/assessments/[assessmentId]/submit",
      request,
    });
  }
}
