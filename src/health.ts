import { groupEntries, isNumeric, newestFirst, type Entry } from "./entries.ts";
import { localMinute } from "./entry-time.ts";
import type { Goal } from "./goals.ts";
import type { References } from "./links.ts";
import { remainingAmount, type Evaluation, type Mode, type Numeric, type Result, type ResultMode, type Score } from "./progress.ts";

type Source = Pick<References, "byGoal" | "tasks" | "entries"> & { clock: { day: string }; zone: string; at: number };
type View = { results: Result[]; evaluation: Evaluation };
type Time = { elapsed: number; total: number; percent: number };
type Comparison = { status: "ahead" | "onTrack" | "behind"; points: number };
export type Health = {
  phase: "upcoming" | "overdue" | "active";
  time?: Time;
  comparison?: Comparison;
  left?: number;
  near?: number;
  stalled?: { since: string; days: number };
  dueMilestones: Set<string>;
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

function lastGain(mode: Numeric, entries: Entry[]) {
  const rows = entries.filter(e => !e.revoked).sort(newestFirst);
  if (mode.kind === "sum") return rows[0]?.at;

  // Only the winning reading at each instant can advance the result. An
  // unchanged value or a step away from the target is not a new gain.
  let previous = mode.start, last: number | undefined;
  const increasing = mode.target > mode.start;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (rows[i - 1]?.at === row.at) continue;
    const value = increasing ? Math.min(mode.target, Math.max(mode.start, row.value)) :
      Math.max(mode.target, Math.min(mode.start, row.value));
    if (increasing ? value > previous : value < previous) last = row.at;
    previous = value;
  }
  return last;
}

function stall(goal: Goal, results: Result[], source: Source) {
  const entries = groupEntries(source.entries.get(goal.id) ?? []);
  let last: number | undefined;
  function gain(at: number | undefined) {
    if (at !== undefined && (last === undefined || at > last)) last = at;
  }
  if (isNumeric(goal.progress)) gain(lastGain(goal.progress, entries.get(null) ?? []));
  for (const { progress, id } of results) {
    if (progress.kind === "milestone") gain(progress.doneAt ?? undefined);
    if (isNumeric(progress)) gain(lastGain(progress, entries.get(id) ?? []));
  }
  let lastDay: string | undefined;
  for (const link of source.byGoal.get(goal.id) ?? []) {
    const task = source.tasks.get(link.taskId);
    if (link.role !== "count" || !task) continue;
    if (task.completionDays) {
      for (const day of task.completionDays) if (!lastDay || day > lastDay) lastDay = day;
      continue;
    }
    if (task.status !== "done" || task.repeating) continue;
    // A completion with unknown timing might be more recent than all others.
    if (task.doneAt == null || !Number.isSafeInteger(task.doneAt) || task.doneAt < 0) return;
    gain(task.doneAt);
  }
  if (last !== undefined && last > source.at) return;
  const dated = last === undefined ? undefined : localMinute(last, source.zone).day;
  const since = dated && (!lastDay || dated > lastDay) ? dated : lastDay;
  if (since) return idleGap(since, goal.start, source.clock.day);
}

// Exclude the last observation, the open day and dates before the start.
export function idleGap(since: string, start: string | null, openDay: string) {
  const idle = start && since < start ? days(start, openDay) : days(since, openDay) - 1;
  if (idle >= 7) return { since, days: idle };
}

// S03 already handles setup, lost access, completion and frozen summaries. Do
// not turn those states (or an unconfigured share) into a schedule judgment.
export function healthOf(goal: Goal, { results, evaluation }: View, source: Source): Health | undefined {
  const { score, parts } = evaluation;
  if (goal.status !== "active" || goal.archivedAt !== null || score.achieved || score.ratio === null ||
      parts.some(part => part.state !== "ready")) return;
  const { start, due } = goal;
  const today = source.clock.day;
  const phase = start && today < start ? "upcoming" : due && today > due ? "overdue" : "active";
  const health: Health = { phase, dueMilestones: new Set() };
  if (goal.evenPace && start && due && start !== due) {
    health.time = timeProgress(start, due, today);
    if (phase === "active") health.comparison = compare(score.ratio, health.time);
  }
  if (phase === "upcoming") return health;
  for (const result of results) {
    if (result.progress.kind === "milestone" && result.progress.doneAt === null && result.due && result.due <= today) {
      health.dueMilestones.add(result.id);
    }
  }
  if (phase === "active" && due) {
    const left = days(today, due) + 1;
    health.left = left;
    if (left <= 3) health.near = left;
  }
  health.stalled = stall(goal, results, source);
  return health;
}

// Keep different units separate. A child cannot extend the parent's time
// budget. A daily split is arithmetic, not a prediction of task availability.
export function advice(mode: Mode | ResultMode, score: Score, today: string, due: string | null, childDue?: string | null) {
  if (mode.kind === "results" || mode.kind === "milestone") return;
  const amount = remainingAmount(score);
  if (amount === undefined) return;
  const deadline = childDue && (!due || childDue < due) ? childDue : due;
  const left = deadline && deadline >= today ? days(today, deadline) + 1 : null;
  const whole = mode.kind === "tasks" || mode.kind === "frequency" || !!mode.wholeUnits;
  const average = mode.kind === "frequency" && mode.by === "days" ? null : left && amount / left;
  const daily = average ? (whole ? Math.ceil(average) : average) : null;
  return { amount, left, daily, whole, decrease: mode.kind === "latest" && mode.target < mode.start };
}
