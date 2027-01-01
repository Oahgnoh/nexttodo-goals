import { viewOf, type Goal } from "./goals.ts";
import type { References } from "./links.ts";

type Source = References & { goals: Goal[] };

// Only the count is local. Keep the complete input (including invisible
// references) for scoring, exactly as on the goal page.
export function folderGoals(folder: string | undefined, board?: Source) {
  if (!folder || !board) return [];
  return board.goals.flatMap(goal => {
    if (goal.archivedAt !== null) return [];
    let count = 0;
    for (const link of board.byGoal.get(goal.id) ?? []) {
      if (board.tasks.get(link.taskId)?.folderId === folder) count++;
    }
    if (!count) return [];
    return [{ goal, count, score: viewOf(goal, board) }];
  }).sort((a, b) => b.goal.updatedAt - a.goal.updatedAt || a.goal.id.localeCompare(b.goal.id));
}
