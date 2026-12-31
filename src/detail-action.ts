import type { Goal } from "./goals.ts";
import type { Score } from "./progress.ts";

// Existing panels send a bare goal ID. An optional section must not resolve
// arbitrary controls or actions; ':' cannot be part of a stored ID.
export function detailDestination(item: string) {
  const [id, section, extra] = item.split(":");
  if (extra !== undefined || (section !== undefined && section !== "links" && section !== "info" && section !== "history")) return;
  return { id, section };
}

// Never fold setup, a correction prompt or a recovery.
export function shouldFoldLinks(links: number, blocked: boolean, needsSource: boolean) {
  return !blocked && !needsSource && links > 0;
}

export function detailAction(goal: Goal, score: Score,
    state: { recovering: boolean; restricted: boolean; hasNext: boolean }) {
  if (state.recovering) return "recover";
  if (state.restricted || score.state === "incomplete") return "retry";
  if (goal.archivedAt !== null) return "restore";
  if (goal.status === "completed") return "viewSummary";
  if (goal.status === "paused") return "resume";
  if (score.achieved) return "complete";
  return state.hasNext ? "openTask" : "addTask";
}
