import { cookies } from "next/headers";
import { WORKBENCH_LIMITS } from "@/engine/workbench";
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
  deleteArchitecture,
  getArchitecture,
  isValidArchitectureId,
  saveArchitecture,
} from "@/server/workbench";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROUTE = "/api/workbench/architectures/[architectureId]";
const MAX_BODY_BYTES = WORKBENCH_LIMITS.maxDocumentBytes + 1024;

interface RouteContext {
  readonly params: Promise<{ architectureId: string }>;
}

async function resolveId(context: RouteContext): Promise<string> {
  const { architectureId } = await context.params;
  if (!isValidArchitectureId(architectureId)) {
    throw new ServiceError("Invalid architecture id.", 400, "INVALID_ARCHITECTURE_ID");
  }
  return architectureId;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const id = await resolveId(context);
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    if (!learner) {
      throw new ServiceError("Architecture not found.", 404, "ARCHITECTURE_NOT_FOUND");
    }
    const document = await getArchitecture(learner.id, id);
    return jsonNoStore({ document });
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
    const document =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>).document
        : undefined;
    const cookieStore = await cookies();
    const { learner, isNewAnonymous } = await getOrCreateLearnerForWrite(cookieStore);
    const saved = await saveArchitecture(learner.id, document, {
      expectedId: id,
      mode: "update",
    });
    const response = jsonNoStore({ document: saved });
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
      throw new ServiceError("Architecture not found.", 404, "ARCHITECTURE_NOT_FOUND");
    }
    await deleteArchitecture(learner.id, id);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}
