import { cookies } from "next/headers";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore, readJsonBody } from "@/server/learning/http";
import {
  handleFactoryRouteError,
  submitReviewDecision,
} from "@/server/factory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    assertSameOrigin(request);
    const { jobId } = await context.params;
    const cookieStore = await cookies();
    const reviewer = requireStudioRole(cookieStore, ["reviewer", "admin"]);
    const body = await readJsonBody(request);
    const result = submitReviewDecision(jobId, reviewer, body);

    return jsonNoStore({
      job: result.job,
      decision: result.decision,
    });
  } catch (error) {
    return handleFactoryRouteError(error);
  }
}
