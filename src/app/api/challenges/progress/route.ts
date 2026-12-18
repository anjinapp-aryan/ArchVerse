import { cookies } from "next/headers";
import { resolveCurrentLearner } from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import { enforceRequestRateLimit, getLearningRateLimitMax } from "@/server/security";
import { getChallengeProgressOverview } from "@/server/challenges";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROUTE = "/api/challenges/progress";

export async function GET(request: Request) {
  try {
    enforceRequestRateLimit(request, {
      scope: "challenge_read",
      maxRequests: getLearningRateLimitMax(),
    });
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    const progress = await getChallengeProgressOverview(learner?.id ?? null);
    return jsonNoStore({ progress });
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}
