import { cookies } from "next/headers";
import {
  assertSameOrigin,
  attachAuthCookie,
  RegisterInputSchema,
  registerAccount,
  resolveCurrentLearner,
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
    const parsed = RegisterInputSchema.parse(body);

    const cookieStore = await cookies();
    const current = resolveCurrentLearner(cookieStore);
    const shouldClaimAnon = parsed.claimAnonymousProgress !== false;
    const anonymousLearnerId =
      shouldClaimAnon && current?.kind === "anonymous" ? current.id : null;

    const result = registerAccount(parsed, { anonymousLearnerId });

    const response = jsonNoStore(
      {
        authenticated: true,
        learner: result.learner,
        expiresAtIso: result.expiresAtIso,
      },
      { status: 201 }
    );
    attachAuthCookie(response, "session", result.sessionToken, request);
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
