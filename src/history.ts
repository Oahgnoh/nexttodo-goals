import { clockIn } from "./entry-time.ts";
import type { Goal } from "./goals.ts";
import type { References } from "./links.ts";
import { shiftDay, validDay } from "./periods.ts";

export type Evidence = { title: string; at: number; time: string; id: string; goalName: string };
export type DayPoint = { day: string; value: number; sources: Evidence[] };
export type WindowSize = 7 | 30 | 90 | "all";
type Source = References & { zone: string; at: number; clock: { day: string } };

// Use only currently attributable completions. Neither a frozen score nor a
// task's creation date is evidence of a particular day's activity.
export function dailyHistory(scope: Goal | Goal[], board: Source) {
  const days = new Map<string, Evidence[]>();
  const points: DayPoint[] = [];
  let incomplete = false;
  let clock: ReturnType<typeof clockIn> | undefined;
  // Each task has a single owner. Merge into one calendar, but check the whole
  // goal before adding any of its rows, just as in the single-goal view.
  for (const goal of Array.isArray(scope) ? scope : [scope]) {
    const links = board.byGoal.get(goal.id) ?? [];
    if (board.incomplete.has(goal.id) || links.some(({ taskId }) => !board.deleted.has(taskId) && !board.tasks.has(taskId))) {
      incomplete = true;
      continue;
    }
    for (const { taskId } of links) {
      if (board.deleted.has(taskId)) continue;
      const task = board.tasks.get(taskId)!;
      if (task.repeating || task.status !== "done") continue;
      const { id, title, doneAt: at } = task;
      if (at == null || !Number.isSafeInteger(at) || at < 0 || at > 8.64e15) { incomplete = true; continue; }
      if (at > board.at) continue;
      clock ??= clockIn(board.zone);
      const [day, time] = clock(at).split("T");
      if (!day || !validDay(day)) { incomplete = true; continue; }
      if (day > board.clock.day) continue;
      const rows = days.get(day) ?? [];
      rows.push({ title, id, at, time: time.slice(0, 5), goalName: goal.name });
      days.set(day, rows);
    }
  }
  for (const day of [...days.keys()].sort()) {
    const sources = days.get(day)!.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    points.push({ day, sources, value: sources.length });
  }
  return { points, incomplete };
}

// The inputs are local calendar keys, not instants. UTC here only numbers the
// dates so calendar subtraction crosses DST, leap days and year boundaries.
const ordinal = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export function historyWindow(points: DayPoint[], today: string, range: WindowSize) {
  const from = range === "all" ? points[0]?.day ?? today : shiftDay(today, 1 - range);
  const visible = points.filter(p => p.day >= from && p.day <= today);
  const to = range === "all" ? visible.at(-1)?.day ?? today : today;
  return { from, to, visible };
}

// At most two observed values per screen column, preserving both extrema.
// Gaps stay empty. The text timeline below the chart never loses a day.
export function plot(window: ReturnType<typeof historyWindow>) {
  const { from, to, visible } = window;
  const start = ordinal(from), span = ordinal(to) - start;
  let low = visible[0].value, high = low;
  const columns = new Map<number, { min: number; max: number }>();
  for (const { day, value } of visible) {
    const x = span ? Math.round((ordinal(day) - start) * 200 / span) : 100;
    const column = columns.get(x) ?? { min: value, max: value };
    column.min = Math.min(column.min, value);
    column.max = Math.max(column.max, value);
    columns.set(x, column);
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const y = (value: number) => 76 - 72 * (value / high);
  return { low, high, columns, y };
}
