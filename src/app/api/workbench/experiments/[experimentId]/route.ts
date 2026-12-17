import { cookies } from "next/headers";
import { EXPERIMENT_LIMITS } from "@/engine/workbench/experiments";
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
import { ServiceError } from "@/server/learning/learningService";
import { enforceRequestRateLimit, getLearningRateLimitMax } from "@/server/security";
import {
  deleteExperiment,
  getExperiment,
  isValidExperimentId,
  saveExperiment,
} from "@/server/workbench";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROUTE = "/api/workbench/experiments/[experimentId]";
const MAX_BODY_BYTES = EXPERIMENT_LIMITS.maxRecordBytes + 1024;

interface RouteContext {
  readonly params: Promise<{ experimentId: string }>;
}

async function resolveId(context: RouteContext): Promise<string> {
  const { experimentId } = await context.params;
  if (!isValidExperimentId(experimentId)) {
    throw new ServiceError("Invalid experiment id.", 400, "INVALID_EXPERIMENT_ID");
  }
  return experimentId;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    enforceRequestRateLimit(request, {
      scope: "workbench_read",
      maxRequests: getLearningRateLimitMax(),
    });
    const id = await resolveId(context);
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    if (!learner) {
      throw new ServiceError("Experiment not found.", 404, "EXPERIMENT_NOT_FOUND");
    }
    const record = await getExperiment(learner.id, id);
    return jsonNoStore({ record });
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}

export async function PUT(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "workbench",
      maxRequests: getLearningRateLimitMax(),
    });
    const id = await resolveId(context);
    const body = await readJsonBody(request, MAX_BODY_BYTES);
    const record =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>).record
        : undefined;
    const cookieStore = await cookies();
    const { learner, isNewAnonymous } = await getOrCreateLearnerForWrite(cookieStore);
    const saved = await saveExperiment(learner.id, record, {
      expectedId: id,
      mode: "update",
    });
    const response = jsonNoStore({ record: saved });
    if (isNewAnonymous) attachAuthCookie(response, "anon", learner.id, request);
    return response;
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "workbench",
      maxRequests: getLearningRateLimitMax(),
    });
    const id = await resolveId(context);
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    if (!learner) {
      throw new ServiceError("Experiment not found.", 404, "EXPERIMENT_NOT_FOUND");
    }
    await deleteExperiment(learner.id, id);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}
