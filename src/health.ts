import { localMinute } from "./entry-time.ts";
import type { Goal } from "./goals.ts";
import type { References } from "./links.ts";
import type { Evaluation, Score } from "./progress.ts";

type Source = Pick<References, "byGoal" | "tasks"> & { clock: { day: string }; zone: string; at: number };
type View = { evaluation: Evaluation };
type Time = { elapsed: number; total: number; percent: number };
type Comparison = { status: "ahead" | "onTrack" | "behind"; points: number };
export type Health = {
  phase: "upcoming" | "overdue" | "active";
  time?: Time;
  comparison?: Comparison;
  left?: number;
  near?: number;
  stalled?: { since: string; days: number };
};

// The inputs are already calendar keys in the selected zone. UTC here is only
// an ordinal scale: a 23-hour or 25-hour local day still counts as one day.
function days(from: string, to: string) {
  return (Date.parse(to + "T00:00Z") - Date.parse(from + "T00:00Z")) / 86_400_000;
}

function timeProgress(start: string, due: string, today: string): Time {
  const total = days(start, due) + 1;
  const elapsed = Math.max(0, Math.min(total, days(start, today)));
  const percent = elapsed === total ? 100 : Math.min(99, Math.round(100 * elapsed / total));
  return { elapsed, total, percent };
}

function compare(ratio: number, time: Time): Comparison {
  // Compare unrounded ratios, tolerating only binary round-off at ±10 points.
  const delta = ratio - time.elapsed / time.total;
  const status = Math.abs(delta) <= 0.1 + Number.EPSILON ? "onTrack" : delta < 0 ? "behind" : "ahead";
  return { status, points: delta * 100 };
}

function stall(goal: Goal, source: Source) {
  let last: number | undefined;
  for (const link of source.byGoal.get(goal.id) ?? []) {
    const task = source.tasks.get(link.taskId);
    if (link.role !== "count" || task?.status !== "done" || task.repeating) continue;
    // A completion with unknown timing might be more recent than all others.
    if (task.doneAt == null || !Number.isSafeInteger(task.doneAt) || task.doneAt < 0 || task.doneAt > source.at) return;
    if (last === undefined || task.doneAt > last) last = task.doneAt;
  }
  if (last !== undefined) return idleGap(localMinute(last, source.zone).day, goal.start, source.clock.day);
}

// Exclude the last observation, the open day and dates before the start.
export function idleGap(since: string, start: string | null, openDay: string) {
  const idle = start && since < start ? days(start, openDay) : days(since, openDay) - 1;
  if (idle >= 7) return { since, days: idle };
}

// No schedule judgment for frozen, complete or unverified goals.
export function healthOf(goal: Goal, { evaluation }: View, source: Source): Health | undefined {
  const { score } = evaluation;
  if (goal.status !== "active" || goal.archivedAt !== null || score.achieved || score.ratio === null) return;
  const { start, due } = goal;
  const today = source.clock.day;
  const phase = start && today < start ? "upcoming" : due && today > due ? "overdue" : "active";
  const health: Health = { phase };
  if (goal.evenPace && start && due && start !== due) {
    health.time = timeProgress(start, due, today);
    if (phase === "active") health.comparison = compare(score.ratio, health.time);
  }
  if (phase === "upcoming") return health;
  if (phase === "active" && due) {
    const left = days(today, due) + 1;
    health.left = left;
    if (left <= 3) health.near = left;
  }
  health.stalled = stall(goal, source);
  return health;
}

// A daily split is arithmetic, not a prediction of task availability.
export function advice(score: Score, today: string, due: string | null) {
  if (score.achieved || score.total === null || score.current === null) return;
  const amount = score.total - score.current;
  const left = due && due >= today ? days(today, due) + 1 : null;
  return { amount, left, daily: left ? Math.ceil(amount / left) : null };
}
