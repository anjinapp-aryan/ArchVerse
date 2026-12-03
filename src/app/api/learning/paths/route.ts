import { cookies } from "next/headers";
import { resolveCurrentLearner } from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import {
  getDashboardForLearner,
  listPublishedCatalogPaths,
} from "@/server/learning/learningService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    const paths = await listPublishedCatalogPaths();
    const dashboard = await getDashboardForLearner(learner?.id ?? null);

    return jsonNoStore({
      learner,
      paths,
      pathProgress: dashboard.paths,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
