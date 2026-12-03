import { cookies } from "next/headers";
import {
  assertSameOrigin,
  AuthError,
  resolveCurrentLearner,
  UpdateDisplayNameInputSchema,
  updateLearnerDisplayName,
} from "@/server/learning/auth";
import {
  handleRouteError,
  jsonNoStore,
  readJsonBody,
} from "@/server/learning/http";
import {
  enforceRequestRateLimit,
  getAuthRateLimitMax,
} from "@/server/security/rateLimiter";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "auth_profile",
      maxRequests: getAuthRateLimitMax(),
    });
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    if (!learner || learner.kind !== "account") {
      throw new AuthError(
        "Authentication required to update profile.",
        401,
        "UNAUTHORIZED"
      );
    }

    const body = await readJsonBody(request);
    const parsed = UpdateDisplayNameInputSchema.parse(body);
    const updated = await updateLearnerDisplayName(learner.id, parsed.displayName);

    return jsonNoStore({
      learner: updated,
    });
  } catch (error) {
    return handleRouteError(error, { request, route: "/api/auth/profile" });
  }
}
