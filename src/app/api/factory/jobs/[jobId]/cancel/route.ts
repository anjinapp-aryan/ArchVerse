import { cookies } from "next/headers";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore } from "@/server/learning/http";
import { cancelFactoryJob, handleFactoryRouteError } from "@/server/factory";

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
    const job = cancelFactoryJob(jobId, actor);

    return jsonNoStore({
      job,
    });
  } catch (error) {
    return handleFactoryRouteError(error);
  }
}
