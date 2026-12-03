import { cookies } from "next/headers";
import { createEmptyLearnerProgressState } from "@/engine/learning";
import {
  assertSameOrigin,
  attachAuthCookie,
  getOrCreateLearnerForWrite,
  resolveCurrentLearner,
} from "@/server/learning/auth";
import {
  handleRouteError,
  jsonNoStore,
  readJsonBody,
} from "@/server/learning/http";
import {
  getDashboardForLearner,
  getPersistedProgressState,
  syncLearnerLessonProgress,
} from "@/server/learning/learningService";
import {
  enforceRequestRateLimit,
  getLearningRateLimitMax,
} from "@/server/security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    const state = learner
      ? await getPersistedProgressState(learner.id)
      : createEmptyLearnerProgressState("guest");
    const dashboard = await getDashboardForLearner(learner?.id ?? null);

    return jsonNoStore({
      learner,
      state,
      dashboard,
    });
  } catch (error) {
    return handleRouteError(error, { route: "/api/learning/progress" });
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "learning_progress",
      maxRequests: getLearningRateLimitMax(),
    });
    const body = await readJsonBody(request);
    if (
      typeof body === "object" &&
      body !== null &&
      !Array.isArray(body) &&
      "markCompleted" in body &&
      (body as Record<string, unknown>).markCompleted !== undefined
    ) {
      return jsonNoStore(
        {
          error:
            "Client-controlled markCompleted is not permitted; lesson completion is derived from server-verified thresholds.",
          code: "FORBIDDEN_FIELD",
        },
        { status: 400 }
      );
    }

    const normalizedInput =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? {
            ...body,
            timestampIso: new Date().toISOString(),
          }
        : body;

    const cookieStore = await cookies();
    const { learner, isNewAnonymous } = await getOrCreateLearnerForWrite(cookieStore);

    const result = await syncLearnerLessonProgress(learner.id, normalizedInput);

    const response = jsonNoStore({
      learner,
      lessonProgress: result.lessonProgress,
      state: result.state,
      dashboard: result.dashboard,
    });
    if (isNewAnonymous) {
      attachAuthCookie(response, "anon", learner.id, request);
    }
    return response;
  } catch (error) {
    return handleRouteError(error, {
      route: "/api/learning/progress",
      request,
    });
  }
}
