import { viewOf, type Goal } from "./goals.ts";
import type { Board } from "./host.ts";
import type { Score } from "./progress.ts";

export type Filter = Goal["status"] | "archived";
export type OverviewCard = { goal: Goal; score: Score };
export type ListTools = { query: string; order: "default" | "due" | "name" };
export const category = (goal: Goal): Filter => goal.archivedAt !== null ? "archived" : goal.status;
export const isPinned = (goal: Goal) => goal.pinned === true && category(goal) === "active";

// Pinning changes only the active overview. Unpinning restores the prior
// edit order; pausing and resuming a goal retains its place among pins.
export function togglePin(goal: Goal): Goal {
  if (category(goal) !== "active") throw Object.assign(new Error(), { code: "conflict" });
  const next = { ...goal };
  if (goal.pinned) delete next.pinned;
  else next.pinned = true;
  return next;
}

// Only the local list is filtered/sorted. Keep the board and its tie order intact.
export function matchingCards(cards: OverviewCard[], tools: ListTools, language: string) {
  const query = tools.query.trim().toLocaleLowerCase(language);
  const matches = cards.filter(({ goal }) => !query || goal.name.toLocaleLowerCase(language).includes(query));
  if (tools.order === "due") {
    matches.sort(({ goal: a }, { goal: b }) => a.due === b.due ? 0 :
      !a.due ? 1 : !b.due ? -1 : a.due < b.due ? -1 : 1);
  } else if (tools.order === "name") {
    const collator = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
    matches.sort((a, b) => collator.compare(a.goal.name, b.goal.name));
  }
  // Stable partition after the selected sort so each group follows it too.
  return matches.sort((a, b) => Number(isPinned(b.goal)) - Number(isPinned(a.goal)));
}

export function overviewPlan(board: Board, filter: Filter) {
  const counts = { active: 0, paused: 0, completed: 0, archived: 0 };
  const cards: OverviewCard[] = [];
  for (const goal of board.goals) {
    const status = category(goal);
    counts[status]++;
    if (status !== filter) continue;
    cards.push({ goal, score: viewOf(goal, board) });
  }
  return { counts, cards };
}
