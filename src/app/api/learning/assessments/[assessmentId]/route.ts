import { cookies } from "next/headers";
import { resolveCurrentLearner } from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import { getPublicAssessmentWithHistory } from "@/server/learning/learningService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ assessmentId: string }> }
) {
  try {
    const { assessmentId } = await context.params;
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);

    const payload = await getPublicAssessmentWithHistory(
      learner?.id ?? null,
      assessmentId
    );

    return jsonNoStore({
      learner,
      ...payload,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
