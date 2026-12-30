import type { Goal } from "./goals.ts";
import type { Evaluation, Result } from "./progress.ts";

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
