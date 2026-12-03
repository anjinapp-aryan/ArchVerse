import { cookies } from "next/headers";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore } from "@/server/learning/http";
import { executeFactoryJob, handleFactoryRouteError } from "@/server/factory";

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
    const actor = requireStudioRole(cookieStore, ["author", "reviewer", "admin"]);
    const result = await executeFactoryJob(jobId, actor);

    return jsonNoStore({
      job: result.job,
      version: result.version,
      validationReport: result.validationReport,
    });
  } catch (error) {
    return handleFactoryRouteError(error);
  }
}
