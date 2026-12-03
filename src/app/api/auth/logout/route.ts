import { cookies } from "next/headers";
import {
  assertSameOrigin,
  clearAuthCookies,
  logoutSession,
} from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import {
  enforceRequestRateLimit,
  getAuthRateLimitMax,
} from "@/server/security/rateLimiter";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "auth_logout",
      maxRequests: getAuthRateLimitMax(),
    });
    const cookieStore = await cookies();
    await logoutSession(cookieStore);

    const response = jsonNoStore({
      authenticated: false,
      learner: null,
    });
    clearAuthCookies(response, request);
    return response;
  } catch (error) {
    return handleRouteError(error, { request, route: "/api/auth/logout" });
  }
}
