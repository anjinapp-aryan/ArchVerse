import { CourseDetailView } from "@/components/learning/CourseDetailView";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";

export default async function LearnCourseDetailPage({
  params,
}: {
  readonly params: Promise<{
    readonly pathId: string;
    readonly courseId: string;
  }>;
}) {
  const { pathId, courseId } = await params;
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-COURSE" />
      <CourseDetailView pathId={pathId} courseId={courseId} />
    </div>
  );
}
