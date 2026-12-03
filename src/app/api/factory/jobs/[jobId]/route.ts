import { cookies } from "next/headers";
import { requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore } from "@/server/learning/http";
import {
  getFactoryJobDetails,
  handleFactoryRouteError,
} from "@/server/factory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const { jobId } = await context.params;
    const cookieStore = await cookies();
    const actor = await requireStudioRole(cookieStore, ["author", "reviewer", "admin"]);
    const details = await getFactoryJobDetails(jobId, actor);

    return jsonNoStore({
      actor,
      ...details,
    });
  } catch (error) {
    return handleFactoryRouteError(error);
  }
}
