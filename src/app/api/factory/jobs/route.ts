import { cookies } from "next/headers";
import { CreateJobInputSchema } from "@/engine/factory";
import { assertSameOrigin, requireStudioRole } from "@/server/learning/auth";
import { jsonNoStore, readJsonBody } from "@/server/learning/http";
import {
  createFactoryJob,
  executeFactoryJob,
  handleFactoryRouteError,
  listFactoryJobsForStudioActor,
} from "@/server/factory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const actor = requireStudioRole(cookieStore, ["author", "reviewer", "admin"]);
    const jobs = listFactoryJobsForStudioActor(actor);

    return jsonNoStore({
      actor,
      jobs,
    });
  } catch (error) {
    return handleFactoryRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const cookieStore = await cookies();
    const actor = requireStudioRole(cookieStore, ["author", "reviewer", "admin"]);
    const body = await readJsonBody(request);
    const parsed = CreateJobInputSchema.parse(body);

    const created = createFactoryJob(actor, parsed);
    if (
      parsed.autoRun &&
      !created.deduplicated &&
      created.job.status === "queued"
    ) {
      const executed = await executeFactoryJob(created.job.id, actor);
      return jsonNoStore(
        {
          job: executed.job,
          deduplicated: false,
          version: executed.version,
          validationReport: executed.validationReport,
        },
        { status: 201 }
      );
    }

    return jsonNoStore(
      {
        job: created.job,
        deduplicated: created.deduplicated,
      },
      { status: created.deduplicated ? 200 : 201 }
    );
  } catch (error) {
    return handleFactoryRouteError(error);
  }
}
