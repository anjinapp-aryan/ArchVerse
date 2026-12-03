import { cookies } from "next/headers";
import { resolveCurrentLearner } from "@/server/learning/auth";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import { ServiceError } from "@/server/learning/learningService";
import {
  getDynamicCatalogLearningPaths,
  getDynamicPublishedBundleForLesson,
  listDynamicPublishedBundles,
} from "@/server/factory/publishedCatalogBridge";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const cookieStore = await cookies();
    const learner = await resolveCurrentLearner(cookieStore);
    const url = new URL(request.url);
    const lessonId = url.searchParams.get("lessonId")?.trim();

    if (lessonId) {
      const item = await getDynamicPublishedBundleForLesson(lessonId);
      if (!item) {
        throw new ServiceError(
          `Published AI content for lesson "${lessonId}" not found.`,
          404,
          "PUBLISHED_CONTENT_NOT_FOUND"
        );
      }
      return jsonNoStore({
        learner,
        item,
      });
    }

    const published = await listDynamicPublishedBundles();
    const paths = await getDynamicCatalogLearningPaths();

    return jsonNoStore({
      learner,
      published,
      paths,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
