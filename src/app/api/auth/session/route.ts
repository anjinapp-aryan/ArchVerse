import { cookies } from "next/headers";
import { resolveCurrentLearner } from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    return jsonNoStore({
      authenticated: learner?.kind === "account",
      learner,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
