import type { Goal } from "./goals.ts";
import type { Evaluation, Result } from "./progress.ts";

export const detailLabels = {
  zh: { moreInfo: "更多信息", calculation: "如何计算", openNext: "打开下一步事项" },
  en: { moreInfo: "More info", calculation: "How it works", openNext: "Next step · Open task" },
};

export function canConfirmGoal(goal: Goal, evaluation: Evaluation,
    state: { recovering: boolean; restricted: boolean }): boolean {
  return !state.recovering && !state.restricted && goal.status === "active" &&
    goal.archivedAt === null && goal.summary === null && evaluation.score.state === "ready" &&
    evaluation.score.achieved;
}

// Existing panels send a bare goal ID. An optional section must not resolve
// arbitrary controls or actions; ':' cannot be part of a stored ID.
export function detailDestination(item: string) {
  const [id, section, extra] = item.split(":");
  if (extra !== undefined || (section !== undefined && section !== "links" && section !== "info" && section !== "history")) return;
  return { id, section };
}

// The numeric log is the work surface; task and composite histories are
// supporting evidence. Never fold setup, a correction prompt or a recovery.
export function detailLayout(goal: Goal, links: number, blocked: boolean, needsSource: boolean) {
  const kind = goal.progress?.kind;
  const numeric = kind === "sum" || kind === "latest";
  const foldable = !blocked && !needsSource && (numeric || (kind && links > 0));
  return { numeric, foldLinks: !!foldable, linksOpen: !numeric || links > 0 };
}

// Presentation only. Scores, including the absence of a frequency source, and
// the order of ready tasks come from the same projections as the overview.
export function detailAction(goal: Goal, { score, parts }: Evaluation, results: Result[],
    state: { recovering: boolean; restricted: boolean; hasNext: boolean }) {
  if (state.recovering) return "recover";
  if (state.restricted || score.state === "incomplete") return "retry";
  if (goal.archivedAt !== null) return "restore";
  if (goal.status === "completed") return "viewSummary";
  if (goal.status === "paused") return "resume";
  if (score.achieved) return "complete";
  switch (goal.progress?.kind) {
    case undefined: return "setProgress";
    case "sum": return "recordProgress";
    case "latest": return "updateValue";
    case "tasks": return state.hasNext ? "openTask" : "addTask";
    case "frequency":
      if (score.state === "unset") return "linkRepeat";
      return state.hasNext ? "openTask" : "viewTasks";
    case "results": {
      if (!results.length) return "addResult";
      if (state.hasNext) return "openTask";
      // Prefer a result the user can update now over a waiting task group.
      const index = results.findIndex(({ progress }, i) => !parts[i].achieved &&
        (progress.kind === "sum" || progress.kind === "latest" || progress.kind === "milestone"));
      const target = index >= 0 ? index : parts.findIndex(part => !part.achieved);
      return results[target] ?? "addResult";
    }
  }
}
