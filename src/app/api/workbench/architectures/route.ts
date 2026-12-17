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
import { enforceRequestRateLimit, getLearningRateLimitMax } from "@/server/security";
import { listArchitectures, saveArchitecture } from "@/server/workbench";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROUTE = "/api/workbench/architectures";
// Envelope overhead on top of the document itself.
const MAX_BODY_BYTES = WORKBENCH_LIMITS.maxDocumentBytes + 1024;

export async function GET(request: Request) {
  try {
    enforceRequestRateLimit(request, {
      scope: "workbench_read",
      maxRequests: getLearningRateLimitMax(),
    });
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    const architectures = learner ? await listArchitectures(learner.id) : [];
    return jsonNoStore({ architectures });
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    enforceRequestRateLimit(request, {
      scope: "workbench",
      maxRequests: getLearningRateLimitMax(),
    });
    const body = await readJsonBody(request, MAX_BODY_BYTES);
    const document =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>).document
        : undefined;
    const cookieStore = await cookies();
    const { learner, isNewAnonymous } = await getOrCreateLearnerForWrite(cookieStore);
    const saved = await saveArchitecture(learner.id, document);
    const response = jsonNoStore({ document: saved });
    if (isNewAnonymous) attachAuthCookie(response, "anon", learner.id, request);
    return response;
  } catch (error) {
    return handleRouteError(error, { route: ROUTE, request });
  }
}
