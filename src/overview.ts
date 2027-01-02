import { viewOf, type Goal } from "./goals.ts";
import type { Board } from "./host.ts";
import type { Score } from "./progress.ts";

export type Filter = Goal["status"];
export type OverviewCard = { goal: Goal; score: Score };

export function overviewPlan(board: Board, filter: Filter) {
  const counts = { active: 0, paused: 0, completed: 0 };
  const cards: OverviewCard[] = [];
  for (const goal of board.goals) {
    counts[goal.status]++;
    if (goal.status !== filter) continue;
    cards.push({ goal, score: viewOf(goal, board) });
  }
  return { counts, cards };
}
