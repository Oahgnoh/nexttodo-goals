import { newestFirst, type Entry } from "./entries.ts";
import { clockIn } from "./entry-time.ts";
import type { Goal } from "./goals.ts";
import type { References } from "./links.ts";
import { shiftDay, validDay, type Occurrence } from "./periods.ts";
import { runningAmount, type Result, type ResultMode } from "./progress.ts";

export type Series = { id: string | null; title: string; mode: ResultMode };
export type Evidence = { kind: "entry"; entry: Entry } |
  { kind: "completion"; taskId: string; title: string; row: Occurrence } |
  { kind: "task" | "milestone"; title: string; at: number; time: string; id: string };
export type DayPoint = { day: string; value: number; delta?: number; sources: Evidence[] };
export type WindowSize = 7 | 30 | 90 | "all";
type Source = References & { zone: string; at: number; clock: { day: string } };

export function seriesFor(goal: Goal, results: Result[]): Series[] {
  if (goal.progress?.kind === "results") return results.map(r => ({ id: r.id, title: r.title, mode: r.progress }));
  return goal.progress ? [{ id: null, title: goal.name, mode: goal.progress }] : [];
}

function compare(a: string, b: string) { return a === b ? 0 : a < b ? -1 : 1; }
function order(a: Evidence, b: Evidence) {
  if (a.kind === "entry" && b.kind === "entry") return newestFirst(a.entry, b.entry);
  if (a.kind === "completion" && b.kind === "completion") return compare(a.taskId, b.taskId) ||
    compare(a.row.due, b.row.due) || a.row.again - b.row.again;
  if ("at" in a && "at" in b) return b.at - a.at || compare(a.id, b.id);
  return 0;
}

// Current, attributable evidence only. No reconstruction from a goal's current
// target, result weights, archived score, creation time or a task's counter.
export function dailyHistory(goal: Goal, series: Series, board: Source) {
  const { mode, id } = series;
  const days = new Map<string, Evidence[]>();
  const points: DayPoint[] = [];
  let incomplete = false;
  const unavailable = { points, incomplete: true };
  if (board.incomplete.has(goal.id)) return unavailable;
  function add(day: string, evidence: Evidence) {
    if (!day || !validDay(day)) { incomplete = true; return; }
    if (day > board.clock.day) return;
    const rows = days.get(day) ?? [];
    rows.push(evidence);
    days.set(day, rows);
  }
  let clock: ReturnType<typeof clockIn> | undefined;
  function dated(kind: "task" | "milestone", id: string, title: string, at?: number) {
    if (at == null || !Number.isSafeInteger(at) || at < 0 || at > 8.64e15) { incomplete = true; return; }
    if (at > board.at) return;
    clock ??= clockIn(board.zone);
    const [day, time] = clock(at).split("T");
    add(day, { kind, title, id, at, time: time.slice(0, 5) });
  }
  if (mode.kind === "sum" || mode.kind === "latest") {
    // The store already validates one row per entry id and matching mode.
    for (const entry of board.entries.get(goal.id) ?? []) {
      if (entry.resultId !== id || entry.revoked || entry.at > board.at) continue;
      add(entry.day, { kind: "entry", entry });
    }
  } else if (mode.kind === "milestone") {
    if (mode.doneAt !== null && id !== null) dated("milestone", id, series.title, mode.doneAt);
  } else {
    for (const link of board.byGoal.get(goal.id) ?? []) {
      if (link.resultId !== id || link.role !== "count" || board.deleted.has(link.taskId)) continue;
      const task = board.tasks.get(link.taskId);
      // Never present a partial series as the total after scope loss.
      if (!task) return unavailable;
      if (mode.kind === "frequency") {
        if (!task.occurrences) return unavailable;
        for (const row of task.occurrences) add(row.done, { kind: "completion", taskId: task.id, title: task.title, row });
      } else if (!task.repeating && task.status === "done") dated("task", task.id, task.title, task.doneAt);
    }
  }
  const accumulate = mode.kind === "sum" ? runningAmount(mode.start) : undefined;
  for (const day of [...days.keys()].sort()) {
    const sources = days.get(day)!.sort(order);
    const first = sources[0];
    if (first.kind === "entry") {
      if (accumulate) {
        const total = accumulate(sources.filter(s => s.kind === "entry").map(s => s.entry.value));
        if (!Number.isFinite(total.value) || !Number.isFinite(total.delta)) return { points: [], incomplete: true };
        points.push({ day, sources, ...total });
      } else points.push({ day, sources, value: first.entry.value });
    } else {
      const once = mode.kind === "frequency" && mode.by === "days";
      points.push({ day, sources, value: once ? 1 : sources.length });
    }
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
export function plot(window: ReturnType<typeof historyWindow>, counts: boolean) {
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
  // Scaling before subtraction also handles readings near ±Number.MAX_VALUE.
  const base = counts ? 0 : low;
  const scale = Math.max(Math.abs(base), Math.abs(high)) || 1;
  const y = (value: number) => base === high ? 40 : 76 - 72 * (value / scale - base / scale) / (high / scale - base / scale);
  return { low, high, columns, y };
}
