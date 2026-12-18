import { cookies } from "next/headers";
import {
  assertSameOrigin,
  attachAuthCookie,
  getOrCreateLearnerForWrite,
  resolveCurrentLearner,
} from "@/server/learning/auth";
import { handleRouteError, jsonNoStore, readJsonBody } from "@/server/learning/http";
import { enforceRequestRateLimit, getLearningRateLimitMax } from "@/server/security";
import {
  listChallengeAttemptsForLearner,
  MAX_CHALLENGE_SUBMISSION_BYTES,
  requireChallenge,
  submitChallengeAttemptForLearner,
} from "@/server/challenges";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROUTE = "/api/challenges/[challengeId]/attempts";
/** Each submission runs several simulations, so it has its own, lower limit per window. */
const SUBMIT_RATE_LIMIT_MAX = Math.max(5, Math.floor(getLearningRateLimitMax() / 4));

interface RouteContext {
  readonly params: Promise<{ challengeId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    enforceRequestRateLimit(request, {
      scope: "challenge_read",
      maxRequests: getLearningRateLimitMax(),
    });
    const { challengeId } = await context.params;
    const challenge = requireChallenge(challengeId);
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    const payload = await listChallengeAttemptsForLearner(learner?.id ?? null, challenge.id);
    return jsonNoStore(payload);
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "challenge_assess",
      maxRequests: SUBMIT_RATE_LIMIT_MAX,
    });
    const { challengeId } = await context.params;
    const challenge = requireChallenge(challengeId);
    const body = await readJsonBody(request, MAX_CHALLENGE_SUBMISSION_BYTES);
    // Only `document` is read; any client-sent score or result is ignored.
    const document =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>).document
        : undefined;
    const cookieStore = await cookies();
    const { learner, isNewAnonymous } = await getOrCreateLearnerForWrite(cookieStore);
    const payload = await submitChallengeAttemptForLearner(learner.id, challenge.id, document);
    const response = jsonNoStore(payload);
    if (isNewAnonymous) attachAuthCookie(response, "anon", learner.id, request);
    return response;
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}
