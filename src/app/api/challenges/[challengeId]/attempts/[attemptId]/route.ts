import { cookies } from "next/headers";
import { resolveCurrentLearner } from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import { enforceRequestRateLimit, getLearningRateLimitMax } from "@/server/security";
import { getChallengeAttemptForLearner } from "@/server/challenges";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROUTE = "/api/challenges/[challengeId]/attempts/[attemptId]";

interface RouteContext {
  readonly params: Promise<{ challengeId: string; attemptId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    enforceRequestRateLimit(request, {
      scope: "challenge_read",
      maxRequests: getLearningRateLimitMax(),
    });
    const { challengeId, attemptId } = await context.params;
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    const attempt = await getChallengeAttemptForLearner(learner?.id ?? null, challengeId, attemptId);
    return jsonNoStore({ attempt });
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}
