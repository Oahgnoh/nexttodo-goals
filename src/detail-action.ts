import type { Goal } from "./goals.ts";
import type { Evaluation } from "./progress.ts";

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

// Never fold setup, a correction prompt or a recovery.
export function detailLayout(_goal: Goal, links: number, blocked: boolean, needsSource: boolean) {
  return { foldLinks: !blocked && !needsSource && links > 0, linksOpen: true };
}

export function detailAction(goal: Goal, { score }: Evaluation,
    state: { recovering: boolean; restricted: boolean; hasNext: boolean }) {
  if (state.recovering) return "recover";
  if (state.restricted || score.state === "incomplete") return "retry";
  if (goal.archivedAt !== null) return "restore";
  if (goal.status === "completed") return "viewSummary";
  if (goal.status === "paused") return "resume";
  if (score.achieved) return "complete";
  return state.hasNext ? "openTask" : "addTask";
}
