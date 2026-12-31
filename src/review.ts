import { clockIn } from "./entry-time.ts";
import { progressOf } from "./goals.ts";
import { healthOf, idleGap } from "./health.ts";
import { dailyHistory, seriesFor, type DayPoint, type Series } from "./history.ts";
import type { Board } from "./host.ts";
import { inputsFor } from "./links.ts";
import { periodRange, shiftDay, validDay, type Calendar } from "./periods.ts";
import { runningAmount } from "./progress.ts";
import type { Journal } from "./review-note.ts";

export type Unit = "week" | "month" | "year";
export type Span = { unit: Unit; from: string; to: string };
export type ActivityBucket = { key: string; from: string; to: string; count: number };

export function reviewPeriod(unit: Unit, today: string, weekStart: Calendar["weekStart"]): Span {
  if (!today || !validDay(today)) throw new RangeError("Invalid review date");
  const year = today.slice(0, 4);
  return unit === "year" ? { unit, from: year + "-01-01", to: year + "-12-31" } :
    { unit, ...periodRange(unit, { today, weekStart }) };
}

// Use the same sparse observations as the timeline, not the difference between
// two progress scores. Never pass through evidence, cumulative values or IDs of
// native tasks to the review/export projection.
function rollup({ mode, id, title }: Series, points: DayPoint[]) {
  const days = points.map(p => ({ day: p.day, value: p.delta ?? p.value }));
  const value = mode.kind === "latest" ? days.at(-1)!.value : mode.kind === "sum" ?
    runningAmount(0)(days.map(d => d.value)).value : days.reduce((sum, d) => sum + d.value, 0);
  return {
    ...(id !== null && { resultId: id, title }), kind: mode.kind,
    ...("unit" in mode && { unit: mode.unit }), ...(mode.kind === "frequency" && { by: mode.by }), value, days,
  };
}

type Source = Pick<Board, "goals" | "results" | "byGoal" | "entries" | "tasks" | "incomplete" | "deleted" |
  "zone" | "clock" | "calendar" | "at" | "invalid" | "readError">;
export type Report = ReturnType<typeof reviewOf>;
export function reviewOf(board: Source, period: Span) {
  const { from, to } = period;
  const current = from <= board.clock.day && board.clock.day <= to;
  const inRange = (day: string) => from <= day && day <= to;
  const local = clockIn(board.zone);
  const rows = board.goals.map(goal => {
    const results = board.results.get(goal.id) ?? [];
    const series: ReturnType<typeof rollup>[] = [];
    let missing = board.incomplete.has(goal.id);
    let last = "";
    for (const item of seriesFor(goal, results)) {
      const { points, incomplete } = dailyHistory(goal, item, board);
      missing ||= incomplete;
      const visible: DayPoint[] = [];
      for (const point of points) {
        if (point.day > to) break;
        if (point.day > last) last = point.day;
        if (point.day >= from) visible.push(point);
      }
      if (visible.length) {
        const metric = rollup(item, visible);
        if (Number.isFinite(metric.value)) series.push(metric);
        else missing = true; // JSON would turn an overflowing period total into null.
      }
    }
    // A frozen archive can also have a score of 100%. Only a retained explicit
    // confirmation has a completion date. Reopening removes that evidence.
    const confirmed = goal.status === "completed" && goal.summary && goal.summary.at <= board.at ?
      local(goal.summary.at).split("T")[0] : undefined;
    const completedOn = confirmed && inRange(confirmed) ? confirmed : undefined;
    let idle: number | undefined;
    if (!missing) {
      const inputs = inputsFor(goal.id, board);
      if (current) {
        idle = healthOf(goal, progressOf(goal, results, inputs), board)?.stalled?.days;
      } else if (!inputs.incomplete && last && to < board.clock.day && (!confirmed || confirmed > to) &&
          (goal.archivedAt === null || local(goal.archivedAt).split("T")[0] > to)) {
        // No historical lifecycle/target snapshots. A gap in observations is
        // knowable; the health status of a past goal is not.
        idle = idleGap(last, null, shiftDay(to, 1))?.days;
      }
    }
    return { id: goal.id, name: goal.name, series, completedOn, idle, missing };
  });
  // Storage key order can change across two otherwise identical reads.
  const active = rows.filter(row => row.series.length || row.completedOn).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const gaps = rows.filter(row => row.idle !== undefined);
  const dates = new Set(active.flatMap(row => row.series.flatMap(s => s.days.map(d => d.day))));
  return {
    period, current, timeZone: board.zone, weekStart: board.calendar.weekStart, active, gaps,
    withRecords: active.filter(row => row.series.length).length, days: dates.size,
    completed: active.filter(row => row.completedOn).length,
    incomplete: !!board.invalid || rows.some(row => row.missing), readError: board.readError,
  };
}

// Count distinct goals with dated observations, never amounts or completions.
// A week/month bucket is one day; a year bucket is one month. Past days with no
// observations stay visible as empty buckets, while future buckets are omitted.
export function activityOf(report: Report, today: string): ActivityBucket[] {
  const { unit, from, to } = report.period;
  const end = to < today ? to : today;
  if (!validDay(today) || from > end) return [];
  const buckets = new Map<string, Omit<ActivityBucket, "count"> & { goals: Set<string> }>();
  if (unit === "year") {
    const lastMonth = end.slice(0, 7);
    for (let month = 1; month <= 12; month++) {
      const key = `${from.slice(0, 4)}-${String(month).padStart(2, "0")}`;
      if (key > lastMonth) break;
      const year = Number(key.slice(0, 4)), m = Number(key.slice(5));
      const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
      buckets.set(key, { key, from: `${key}-01`, to: `${key}-${String(last).padStart(2, "0")}`, goals: new Set() });
    }
  } else {
    for (let day = from; day <= end; day = shiftDay(day, 1)) buckets.set(day, { key: day, from: day, to: day, goals: new Set() });
  }
  for (const row of report.active) {
    for (const series of row.series) {
      for (const point of series.days) {
        const key = unit === "year" ? point.day.slice(0, 7) : point.day;
        buckets.get(key)?.goals.add(row.id);
      }
    }
  }
  return [...buckets.values()].map(({ key, from, to, goals }) => ({ key, from, to, count: goals.size }));
}

// Build from an explicit allowlist. A single-goal file never inherits the
// period-wide journal, totals, missing counts or names from other goals.
export function reviewExport(report: Report, scope: string, journal: Journal, pluginVersion: string) {
  const all = scope === "all";
  const selected = report.active.filter(row => all || scope === `goal:${row.id}`);
  if (!all && selected.length !== 1) throw new RangeError("Select an available goal");
  const missing: string[] = [];
  if (!selected.length) missing.push("no_dated_activity");
  if (all ? report.incomplete : selected[0].missing) missing.push("incomplete_sources");
  if (report.readError) missing.push("host_unavailable");
  if (all && journal === null) missing.push("unreadable_review");
  return {
    version: 1, pluginVersion, timeZone: report.timeZone, weekStart: report.weekStart,
    period: report.period, scope, missing,
    basis: {
      range: "Inclusive calendar dates; only observed days up to now, no zero filling or historical percentages.",
      sum: "Daily additions, excluding start and earlier increments; value is the period sum.",
      latest: "Last effective reading per saved day, ties by ID; value is the last observed day.",
      frequency: "Current counted links, deduplicated live completions by actual day, counted by times or distinct days.",
      tasks: "Currently completed counted one-off tasks with known completion time.",
      milestone: "Retained manual achievement date.", completedOn: "Retained goal confirmation date, not archive date.",
      omitted: "No task details, source notes, out-of-period records or health inferences.",
    },
    goals: selected.map(({ id, name, completedOn, series }) => ({ id, name, completedOn, series })),
    ...(all && journal && { review: { note: journal.note, step: journal.step } }),
  };
}
