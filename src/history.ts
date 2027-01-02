import { clockIn } from "./entry-time.ts";
import type { Goal } from "./goals.ts";
import type { References } from "./links.ts";
import { shiftDay, validDay } from "./periods.ts";

export type Evidence = { title: string; at: number; time: string; id: string; goalId: string; goalName: string };
export type DayPoint = { day: string; value: number; sources: Evidence[] };
export type WindowSize = 7 | 30 | 90 | "all";
type Source = References & { zone: string; at: number; clock: { day: string } };

// Use only currently attributable completions. Neither a frozen score nor a
// task's creation date is evidence of a particular day's activity.
export function dailyHistory(scope: Goal | Goal[], board: Source) {
  const days = new Map<string, Evidence[]>();
  const seen = new Set<string>();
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
      if (seen.has(id)) continue;
      if (at == null || !Number.isSafeInteger(at) || at < 0 || at > 8.64e15) { incomplete = true; continue; }
      if (at > board.at) continue;
      clock ??= clockIn(board.zone);
      const [day, time] = clock(at).split("T");
      if (!day || !validDay(day)) { incomplete = true; continue; }
      if (day > board.clock.day) continue;
      seen.add(id);
      const rows = days.get(day) ?? [];
      rows.push({ title, id, at, time: time.slice(0, 5), goalId: goal.id, goalName: goal.name });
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
export const ordinal = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export function historyWindow(points: DayPoint[], today: string, range: WindowSize) {
  const from = range === "all" ? points[0]?.day ?? today : shiftDay(today, 1 - range);
  const visible = points.filter(p => p.day >= from && p.day <= today);
  const to = range === "all" ? visible.at(-1)?.day ?? today : today;
  return { from, to, visible };
}

type Week = { day: string; end: string; value: number; average: number; days: DayPoint[] };

// A sparse series has no zero-valued observations. Only days with evidence
// enter the denominator, including dates just before the visible window.
function rollingAverage(points: DayPoint[], from: string, to: string, sparse: boolean) {
  const samples: { day: string; value: number | null }[] = [];
  const first = shiftDay(from, -6);
  let left = 0;
  while (left < points.length && points[left].day < first) left++;
  let right = left, sum = 0;
  for (let day = from; day <= to;) {
    const start = shiftDay(day, -6);
    while (right < points.length && points[right].day <= day) sum += points[right++].value;
    while (left < right && points[left].day < start) sum -= points[left++].value;
    const active = right - left;
    samples.push({ day, value: active ? sum / active : null });
    if (day === to) break;
    // In all-time mode one break suffices, even for a gap spanning decades.
    if (sparse && !active) {
      if (!points[right]) break;
      day = points[right].day;
    } else day = shiftDay(day, 1);
  }
  return samples;
}

// Only the last two fixed windows are needed. Walk back over day totals,
// never over the full set of tasks for each of the comparisons.
function tally(points: DayPoint[], end: string, length: number) {
  const start = shiftDay(end, 1 - length);
  let total = 0, active = 0;
  for (let i = points.length - 1; i >= 0 && points[i].day >= start; i--) {
    if (points[i].day > end) continue;
    total += points[i].value;
    active++;
  }
  return { total, active };
}

export type Analysis = ReturnType<typeof analyze>;
export function analyze(data: ReturnType<typeof dailyHistory>, today: string, range: WindowSize) {
  const { points, incomplete } = data;
  const view = historyWindow(points, today, range);
  const byGoal = new Map<string, number>();
  const weekdays: number[] = Array(7).fill(0);
  const slots: number[] = Array(6).fill(0);
  const heat: number[][] = slots.map(() => Array(7).fill(0));
  const weeks: Week[] = [];
  let peak: DayPoint | undefined, total = 0;
  for (const point of view.visible) {
    const { day, value, sources } = point;
    total += value;
    if (!peak || value >= peak.value) peak = point; // Latest date wins ties.
    // 1970-01-01 was Thursday (Monday = 0). The key is already zoned.
    const weekday = (ordinal(day) % 7 + 10) % 7;
    weekdays[weekday] += value;
    for (const { goalId, time } of sources) {
      byGoal.set(goalId, (byGoal.get(goalId) ?? 0) + 1);
      const slot = Math.floor(Number(time.slice(0, 2)) / 4);
      heat[slot][weekday]++;
      slots[slot]++;
    }
    let week = weeks.at(-1);
    if (!week || day > week.end) {
      const monday = shiftDay(day, -weekday), sunday = shiftDay(day, 6 - weekday);
      week = { day: monday < view.from ? view.from : monday, end: sunday > view.to ? view.to : sunday,
        value: 0, average: 0, days: [] };
      weeks.push(week);
    }
    week.days.push(point);
    week.value += value;
    week.average = week.value / week.days.length;
  }
  const active = view.visible.length, average = active ? total / active : 0;
  const distribution = [...byGoal].map(([goalId, count]) => ({ goalId, count, percent: count * 100 / total }))
    .sort((a, b) => b.count - a.count || a.goalId.localeCompare(b.goalId));
  const prior = !incomplete && active && range !== "all" ? tally(points, shiftDay(today, -range), range) : undefined;
  const comparison = prior?.total ? {
    percent: (total - prior.total) * 100 / prior.total,
    days: active - prior.active,
    average: average - prior.total / prior.active,
  } : undefined;
  // The overview compares only the chosen window. Keep the independent
  // seven-day series available without walking calendar gaps on every render.
  return { view, total, active, average, peak, comparison, change: prior?.total ? total - prior.total : undefined,
    distribution, weekdays, heat, slots, weeks,
    get recent() {
      const last = tally(points, today, 7);
      const previous = !incomplete && last.total ? tally(points, shiftDay(today, -7), 7).total : 0;
      return last.total ? { total: last.total, previous: previous || undefined } : undefined;
    },
    get rolling() { return rollingAverage(points, view.from, view.to, range === "all"); },
  };
}

// At most two observed values per screen column, preserving both extrema.
// Keep the original day positions for hit testing even when columns merge.
export function plot(window: ReturnType<typeof historyWindow>) {
  const { from, to, visible } = window;
  const start = ordinal(from), span = ordinal(to) - start;
  const position = (day: string) => span ? (ordinal(day) - start) * 200 / span : 100;
  let low = visible[0].value, high = low;
  const columns = new Map<number, { min: number; max: number }>();
  for (const { day, value } of visible) {
    const x = Math.round(position(day));
    const column = columns.get(x) ?? { min: value, max: value };
    column.min = Math.min(column.min, value);
    column.max = Math.max(column.max, value);
    columns.set(x, column);
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const height = (value: number) => 100 * value / high;
  return { low, high, columns, height, span, position };
}

// One pager across dates, including a day that straddles a page boundary.
// Slice only the visible tasks, without making another copy of the full log.
export function recordPage(days: DayPoint[], page: number, size = 8) {
  const total = days.reduce((sum, day) => sum + day.value, 0);
  const last = Math.max(0, Math.ceil(total / size) - 1);
  const index = Math.max(0, Math.min(page, last));
  const groups = [];
  let skip = index * size, remaining = size;
  for (let i = days.length - 1; i >= 0 && remaining; i--) {
    const { day, sources, value } = days[i];
    if (skip >= value) { skip -= value; continue; }
    const rows = sources.slice(skip, skip + remaining);
    groups.push({ day, rows, offset: skip, value });
    remaining -= rows.length;
    skip = 0;
  }
  return { index, last, total, groups };
}
