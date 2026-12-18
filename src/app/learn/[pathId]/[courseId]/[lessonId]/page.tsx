import { LessonDetailView } from "@/components/learning/LessonDetailView";
import { ChallengePracticeBlock } from "@/components/challenges/ChallengePracticeBlock";
import { challengesForLesson } from "@/engine/challenges";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";

export default async function LearnLessonDetailPage({
  params,
}: {
  readonly params: Promise<{
    readonly pathId: string;
    readonly courseId: string;
    readonly lessonId: string;
  }>;
}) {
  const { pathId, courseId, lessonId } = await params;
  return (
    <div className="min-h-screen drafting-sheet-grid text-slate-900">
      <PlatformTopNav sheetCode="AV-LESSON" />
      <LessonDetailView
        pathId={pathId}
        courseId={courseId}
        lessonId={lessonId}
      />
      <ChallengePracticeBlock lessonId={lessonId} challenges={challengesForLesson(lessonId)} />
    </div>
  );
}
