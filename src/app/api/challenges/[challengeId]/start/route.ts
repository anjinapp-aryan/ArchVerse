import { cookies } from "next/headers";
import {
  assertSameOrigin,
  attachAuthCookie,
  getOrCreateLearnerForWrite,
} from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import { enforceRequestRateLimit, getLearningRateLimitMax } from "@/server/security";
import { requireChallenge, startChallengeForLearner } from "@/server/challenges";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROUTE = "/api/challenges/[challengeId]/start";

interface RouteContext {
  readonly params: Promise<{ challengeId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "challenge",
      maxRequests: getLearningRateLimitMax(),
    });
    const { challengeId } = await context.params;
    const challenge = requireChallenge(challengeId);
    const cookieStore = await cookies();
    const { learner, isNewAnonymous } = await getOrCreateLearnerForWrite(cookieStore);
    const progress = await startChallengeForLearner(learner.id, challenge.id);
    const response = jsonNoStore({ progress });
    if (isNewAnonymous) attachAuthCookie(response, "anon", learner.id, request);
    return response;
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}
