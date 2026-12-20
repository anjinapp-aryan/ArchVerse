import type { ChallengeProgressOverview } from "@/engine/challenges/challengeTypes";
import { getChallenge } from "@/engine/challenges/challengeRegistry";
import type { DashboardSummary, LearningPath } from "./learningTypes";

export interface LearnerInsightsSummary {
  readonly understoodConcepts: readonly string[];
  readonly improvementAreas: readonly string[];
  readonly demonstratedSkills: readonly string[];
  readonly recommendedAction: {
    readonly title: string;
    readonly reason: string;
    readonly href: string;
  };
}

/**
 * Derives evidence-based learning insights from real curriculum progress,
 * assessment attempts, and architecture challenge completions.
 */
export function buildLearnerInsights(input: {
  readonly dashboard: DashboardSummary | null;
  readonly challengeOverview: ChallengeProgressOverview | null;
  readonly paths: readonly LearningPath[];
}): LearnerInsightsSummary {
  const { dashboard, challengeOverview, paths } = input;
  const understood = new Set<string>();
  const improve = new Set<string>();
  const skills = new Set<string>();

  if (dashboard) {
    for (const dp of dashboard.paths) {
      const pathDef = paths.find((p) => p.id === dp.pathId);
      if (!pathDef) continue;
      if (dp.lessonsCompleted > 0) {
        understood.add(`${pathDef.title} (${dp.lessonsCompleted}/${dp.lessonsTotal} lessons completed)`);
      }
      if (dp.status === "completed") {
        skills.add(`Completed ${pathDef.title}`);
      } else if (dp.lessonsCompleted < dp.lessonsTotal && dp.lessonsCompleted > 0) {
        improve.add(`Finish remaining lessons in ${pathDef.title}`);
      }
    }

    const failedAttempts = dashboard.recentAttempts.filter((a) => !a.passed);
    if (failedAttempts.length > 0) {
      improve.add(`${failedAttempts.length} assessment attempt(s) marked for review`);
    }
    const passedAttempts = dashboard.recentAttempts.filter((a) => a.passed);
    if (passedAttempts.length > 0) {
      skills.add(`${passedAttempts.length} passed architecture concept check(s)`);
    }
  }

  if (challengeOverview) {
    for (const ch of challengeOverview.challenges) {
      const def = getChallenge(ch.challengeId);
      if (!def) continue;
      if (ch.status === "completed") {
        skills.add(`${def.title} (best score ${ch.bestScore ?? 100}/100)`);
        understood.add(def.objective);
      } else if (ch.status === "in-progress") {
        improve.add(`${def.title} in progress (best ${ch.bestScore ?? 0}/100 — pass at ${def.passScore})`);
      }
    }
  }

  let recommendedAction: LearnerInsightsSummary["recommendedAction"] = {
    title: "Explore Lesson 01: Request Journey",
    reason: "Start with the interactive end-to-end distributed request journey in 3D/2D.",
    href: "/lesson",
  };

  if (challengeOverview?.recommendedNextChallengeId) {
    const nextCh = getChallenge(challengeOverview.recommendedNextChallengeId);
    if (nextCh) {
      recommendedAction = {
        title: `Challenge: ${nextCh.title}`,
        reason: nextCh.summary,
        href: `/challenges/${nextCh.id}`,
      };
    }
  } else if (dashboard?.recommendedNext) {
    recommendedAction = {
      title: dashboard.recommendedNext.lessonTitle,
      reason: `Continue ${dashboard.recommendedNext.pathTitle} (${dashboard.recommendedNext.courseTitle}).`,
      href: `/learn/${dashboard.recommendedNext.pathId}/${dashboard.recommendedNext.courseId}/${dashboard.recommendedNext.lessonId}`,
    };
  }

  return {
    understoodConcepts: [...understood],
    improvementAreas: [...improve],
    demonstratedSkills: [...skills],
    recommendedAction,
  };
}
