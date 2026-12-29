import type { Mode, Numeric, ResultMode } from "./progress.ts";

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
