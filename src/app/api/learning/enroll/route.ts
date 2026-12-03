import { cookies } from "next/headers";
import { z } from "zod";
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
import { enrollLearnerInPath } from "@/server/learning/learningService";
import {
  enforceRequestRateLimit,
  getLearningRateLimitMax,
} from "@/server/security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const EnrollRequestSchema = z.object({
  pathId: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "learning_enroll",
      maxRequests: getLearningRateLimitMax(),
    });
    const body = await readJsonBody(request);
    const parsed = EnrollRequestSchema.parse(body);

    const cookieStore = await cookies();
    const { learner, isNewAnonymous } = await getOrCreateLearnerForWrite(cookieStore);

    const result = await enrollLearnerInPath(learner.id, parsed.pathId, {
      timestampIso: new Date().toISOString(),
    });

    const response = jsonNoStore({
      learner,
      enrollment: result.enrollment,
      dashboard: result.dashboard,
    });
    if (isNewAnonymous) {
      attachAuthCookie(response, "anon", learner.id, request);
    }
    return response;
  } catch (error) {
    return handleRouteError(error, { route: "/api/learning/enroll", request });
  }
}
