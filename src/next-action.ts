import { viewOf, type Goal } from "./goals.ts";
import type { Board } from "./host.ts";
import { orderedLinks, type Link, type TaskView } from "./links.ts";
import { canCheck } from "./task-check.ts";

type NextAction = { link: Link; task: TaskView };

export function nextAction(goal: Goal, board: Board): NextAction | undefined {
  if (goal.status !== "active" || goal.archivedAt !== null || goal.summary || board.readError ||
      board.creates.some(item => item.link.goalId === goal.id)) return;
  const score = viewOf(goal, board);
  if (score.state !== "ready" || score.achieved) return;

  // Keep detail order within each group. The first overdue task wins outright.
  const { day, time } = board.clock;
  let today: NextAction | undefined, other: NextAction | undefined;
  for (const link of orderedLinks(board.byGoal.get(goal.id) ?? [], board.orders.get(goal.id))) {
    const task = board.tasks.get(link.taskId);
    if (task?.status !== "ready" || task.repeating || !canCheck(task)) continue;
    if (task.due && (task.due < day || (task.due === day && task.dueTime && task.dueTime <= time))) {
      return { link, task };
    }
    if (task.due === day) today ??= { link, task };
    else other ??= { link, task };
  }
  return today ?? other;
}
