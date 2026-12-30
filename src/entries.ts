import type { Goal } from "./goals.ts";
import type { Calendar } from "./periods.ts";
import { measure, type Mode, type Numeric, type ResultMode, type Score } from "./progress.ts";

// `at` decides which reading wins. Keep the original local day and clock
// alongside it so travel or a later change of time zone never re-dates a log.
export type Entry = {
  version: 1;
  id: string;
  goalId: string;
  resultId: string | null;
  kind: Numeric["kind"];
  day: string;
  time: string;
  at: number;
  value: number;
  note: string;
  revoked: boolean;
  createdAt: number;
  updatedAt: number;
};

export function isNumeric(mode: Mode | ResultMode | null | undefined): mode is Numeric {
  return mode?.kind === "sum" || mode?.kind === "latest";
}

// This label is only for an enabled control. A revoked entry still exists;
// neither a zero total nor another subgoal's history implies a first entry.
export function entryAction(mode: Numeric, entries: readonly Entry[] = [], resultId: string | null = null) {
  if (mode.kind === "latest") return "updateValue";
  return entries.some(row => row.resultId === resultId) ? "recordProgress" : "firstEntry";
}

// Always pass the whole goal's score. inputsFor already distinguishes a hidden
// link from a known deletion, even when the selected numeric part looks ready.
export function canAddEntry(goal: Goal, mode: Mode | ResultMode | null | undefined, total: Score,
    pending: readonly { link: { goalId: string } }[]): mode is Numeric {
  return isNumeric(mode) && goal.status === "active" && goal.archivedAt === null && !goal.summary &&
    total.state === "ready" && !pending.some(item => item.link.goalId === goal.id);
}

// Presets describe an increment in a known unit, never a guess based on the goal's title.
export function increments(mode: Numeric): number[] {
  if (mode.kind !== "sum") return [];
  switch (mode.unit.trim().toLowerCase()) {
    case "页": case "page": case "pages": return [10, 20, 50];
    case "分钟": case "min": case "minute": case "minutes": return [5, 15, 30];
    case "公里": case "千米": case "km": return [1, 3, 5];
    case "本": case "次": case "个": case "book": case "books": return [1, 2, 5];
    default: return [];
  }
}

// The caller supplies the entries for just this position. A correction replaces
// its old ID; an earlier reading can be saved without becoming the latest one.
export function previewEntry(mode: Numeric, entries: readonly Entry[], draft: Entry, calendar: Calendar) {
  const others = entries.filter(e => e.id !== draft.id);
  const superseded = mode.kind === "latest" && others.some(e => !e.revoked && newestFirst(e, draft) < 0);
  const score = measure(mode, { entries: [...others, draft] }, calendar);
  if (score.state !== "ready" || score.current === null || score.total === null || score.percent === null) {
    throw Object.assign(new Error("overflow"), { code: "overflow" });
  }
  return { score, superseded };
}

export function parseNumber(input: string) {
  const text = input.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return NaN;
  const value = Number(text);
  // Do not turn an out-of-range reading into zero by underflow.
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(text.split(/e/i)[0]))) return NaN;
  return value;
}

export function newestFirst(a: Entry, b: Entry) {
  // Match progress.ts's stable tie-break, not locale-sensitive text ordering.
  return b.at - a.at || (a.id === b.id ? 0 : a.id > b.id ? -1 : 1);
}

export function groupEntries(entries: readonly Entry[]) {
  const groups = new Map<string | null, Entry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.resultId) ?? [];
    group.push(entry);
    groups.set(entry.resultId, group);
  }
  return groups;
}
