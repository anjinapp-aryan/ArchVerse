import { cookies } from "next/headers";
import {
  assertSameOrigin,
  clearAuthCookies,
  logoutSession,
} from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const cookieStore = await cookies();
    logoutSession(cookieStore);

    const response = jsonNoStore({
      authenticated: false,
      learner: null,
    });
    clearAuthCookies(response, request);
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
