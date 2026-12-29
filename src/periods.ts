import type { Data } from "@nexttodo/plugin";

export type Calendar = { today: string; weekStart: "monday" | "sunday" };
export type Period = { unit: "day" | "week" | "month"; target: number };
export type Frequency = { kind: "frequency"; by: "times" | "days"; target: number; period: Period };
export type PeriodScore = { from: string; to: string; current: number; total: number; achieved: boolean };

export function validDay(value: string | null) {
  if (value === null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && day > 0 && day <= days[month - 1];
}

export function validPeriod(value: unknown, by?: Frequency["by"]): value is Period {
  if (!value || typeof value !== "object") return false;
  const { unit, target } = value as Period;
  if (unit !== "day" && unit !== "week" && unit !== "month") return false;
  if (!Number.isFinite(target) || target <= 0 || (by && !Number.isSafeInteger(target))) return false;
  return by !== "days" || target <= { day: 1, week: 7, month: 31 }[unit];
}

// Work on the host's local *date keys*, not instants or 24-hour intervals.
function key(date: Date) {
  return [String(date.getUTCFullYear()).padStart(4, "0"), String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0")].join("-");
}

export function nextDay(today: string) {
  const date = new Date(today + "T00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return key(date);
}

export function periodRange(unit: Period["unit"], { today, weekStart }: Calendar) {
  if (unit === "day") return { from: today, to: today };
  const date = new Date(today + "T00:00Z");
  if (unit === "month") {
    date.setUTCMonth(date.getUTCMonth() + 1, 0);
    return { from: today.slice(0, 8) + "01", to: key(date) };
  }
  const offset = (date.getUTCDay() + (weekStart === "sunday" ? 0 : 6)) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  const from = key(date);
  date.setUTCDate(date.getUTCDate() + 6);
  return { from, to: key(date) };
}

// SDK 1.10 identifies a completion by (task_id, due, again), not by done.
// A tombstone wins over stale copies. Conflicting live days cannot be guessed.
export function completionDays(rows: Data["completions"], ids: Set<string>) {
  const groups = new Map<string, Map<string, string | null>>();
  const invalid = new Set<string>();
  for (const id of ids) groups.set(id, new Map());
  for (const { task_id, due, again, done, deleted } of rows) {
    const group = groups.get(task_id);
    if (!group) continue;
    if (!due || !validDay(due) || !Number.isSafeInteger(again) || again < 0 ||
        (deleted !== undefined && typeof deleted !== "boolean")) {
      invalid.add(task_id);
      continue;
    }
    const key = `${due}:${again}`;
    const previous = group.get(key);
    if (deleted || previous === null) group.set(key, null);
    else if (!done || !validDay(done) || (previous !== undefined && previous !== done)) group.set(key, "");
    else group.set(key, done);
  }
  const result = new Map<string, string[]>();
  for (const [id, group] of groups) {
    const days = [...group.values()].filter((day): day is string => day !== null);
    if (!invalid.has(id) && !days.includes("")) result.set(id, days);
  }
  return result;
}
