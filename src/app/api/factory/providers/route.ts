import { cookies } from "next/headers";
import { requireStudioRole } from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import { listProviderStatuses } from "@/server/factory/providers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const actor = await requireStudioRole(cookieStore, ["author", "reviewer", "admin"]);
    const providers = listProviderStatuses();

    return jsonNoStore({
      actor,
      providers,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
