import { focusPlan } from "./focus-card.ts";
import { progressOf, type Goal } from "./goals.ts";
import { advice, healthOf } from "./health.ts";
import type { Board } from "./host.ts";
import { inputsFor } from "./links.ts";
import { blocked, nextAction, topActions } from "./next.ts";

export type Filter = Goal["status"] | "archived";
export type OverviewCard = { goal: Goal; view: ReturnType<typeof viewOf> };
export const category = (goal: Goal): Filter => goal.archivedAt !== null ? "archived" : goal.status;

export function viewOf(goal: Goal, source: Board) {
  return progressOf(goal, source.results.get(goal.id) ?? [], inputsFor(goal.id, source));
}

export function focusOutlook({ goal, view }: OverviewCard, board: Board) {
  const health = healthOf(goal, view, board);
  const next = nextAction(goal, board);
  const reason = next ? undefined : blocked(goal, board, view.evaluation);
  const recovering = board.creates.some(item => item.link.goalId === goal.id);
  // A ready task or a concrete blocker takes precedence. Only a cumulative
  // amount can be split into work for today, never a latest reading.
  const mode = goal.progress;
  const split = !recovering && reason?.key === "needsValue" && mode?.kind === "sum" && health?.left
    ? advice(mode, view.evaluation.score, board.clock.day, goal.due) : undefined;
  return { health, next, reason, recovering, split };
}

export function overviewPlan(board: Board, filter: Filter) {
  const counts = { active: 0, paused: 0, completed: 0, archived: 0 };
  const cards: OverviewCard[] = [];
  const plan = filter === "active" ? focusPlan(board) : undefined;
  let focus: OverviewCard | undefined;
  for (const goal of board.goals) {
    const status = category(goal);
    counts[status]++;
    if (status !== filter) continue;
    const card = { goal, view: viewOf(goal, board) };
    // The published card requires every link to be visible, even action-only
    // links. Keep the goal accessible in the list if its card cannot be shown.
    if (goal === plan?.goal && card.view.evaluation.score.state !== "incomplete" &&
        plan.links.every(link => board.tasks.has(link.taskId))) focus = card;
    else cards.push(card);
  }
  // Take the panel's actual three before removing the focus step. Never
  // promote a fourth task, or a second task from the same goal, to fill a gap.
  const steps = filter === "active" ? topActions(board).filter(action => action.goal !== focus?.goal) : [];
  return { counts, focus, steps, cards };
}
