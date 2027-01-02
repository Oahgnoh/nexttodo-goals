import { dailyHistory } from "./history.ts";
import type { Board } from "./host.ts";
import { viewOf, type CompletionActivity, type Goal } from "./goals.ts";

// Freeze only evidence that is complete for this goal. dailyHistory deliberately
// marks missing links, inaccessible tasks and malformed completion times as
// incomplete, so a missing timestamp can never become a guessed active day.
export function completionActivity(goal: Goal, board: Board): CompletionActivity | undefined {
  const history = dailyHistory(goal, board);
  if (history.incomplete || history.points.length === 0) return;
  const included = history.points.reduce((sum, point) => sum + point.value, 0);
  const score = viewOf(goal, board);
  if (score.total === null || included !== score.total) return;
  return { activeDays: history.points.length };
}
