import {
  assertSameOrigin,
  attachAuthCookie,
  LoginInputSchema,
  loginWithPassword,
} from "@/server/learning/auth";
import {
  handleRouteError,
  jsonNoStore,
  readJsonBody,
} from "@/server/learning/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request);
    const parsed = LoginInputSchema.parse(body);

    const result = loginWithPassword(parsed);
    const response = jsonNoStore({
      authenticated: true,
      learner: result.learner,
      expiresAtIso: result.expiresAtIso,
    });
    attachAuthCookie(response, "session", result.sessionToken, request);
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
