import { cookies } from "next/headers";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore } from "@/server/learning/http";
import {
  handleFactoryRouteError,
  publishApprovedVersion,
  readOptionalJsonBody,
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
    const body = await readOptionalJsonBody(request);
    const result = publishApprovedVersion(jobId, reviewer, body);

    return jsonNoStore({
      job: result.job,
      publication: result.publication,
      version: result.version,
    });
  } catch (error) {
    return handleFactoryRouteError(error);
  }
}
