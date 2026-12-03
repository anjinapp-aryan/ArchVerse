import { cookies } from "next/headers";
import { resolveCurrentLearner } from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import { getDashboardForLearner } from "@/server/learning/learningService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    const dashboard = await getDashboardForLearner(learner?.id ?? null);

    return jsonNoStore({
      learner,
      dashboard,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
