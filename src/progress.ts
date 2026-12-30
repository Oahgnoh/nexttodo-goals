import { periodRange, validDay, validPeriod, type Calendar, type Frequency, type Period, type PeriodScore } from "./periods.ts";
import { fullWeight, matchesWeights, validWeights, type ResultsMode } from "./weights.ts";

export type Numeric = { kind: "sum" | "latest"; start: number; target: number; unit: string; wholeUnits?: boolean; period?: Period };
export type Simple = { kind: "tasks" } | Numeric | Frequency;
export type Mode = Simple | ResultsMode;
export type ResultMode = Simple | { kind: "milestone"; doneAt: number | null };
export type Result = {
  version: 1;
  id: string;
  goalId: string;
  title: string;
  order: number;
  due: string | null;
  progress: ResultMode;
};
export type Score = {
  state: "ready" | "unset" | "incomplete";
  ratio: number | null;
  percent: number | null;
  achieved: boolean;
  current: number | null;
  total: number | null;
  period?: PeriodScore;
};
export type Evaluation = { score: Score; parts: Score[] };

// Snapshots only. No host events, persisted percentages or completion history.
type Task = {
  id: string;
  role: "count" | "action";
  status: "ready" | "waiting" | "paused" | "done" | "dropped" | "deleted" | "invisible";
  repeating?: boolean;
  completionDays?: readonly string[];
};
type Entry = { id: string; value: number; at: number; day?: string; revoked?: boolean };
export type Input = { tasks?: readonly Task[]; entries?: readonly Entry[]; incomplete?: boolean };
export type Inputs = { root?: Input; byResult?: ReadonlyMap<string, Input>; incomplete?: boolean; calendar?: Calendar };

function invalid(): never {
  throw Object.assign(new Error("invalid"), { code: "invalid" });
}

function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function simple({ kind, start, target, unit, wholeUnits, period, by }: Record<string, unknown>): boolean {
  if (kind === "frequency") return start === undefined && unit === undefined && wholeUnits === undefined &&
    (by === "times" || by === "days") && typeof target === "number" &&
    Number.isSafeInteger(target) && target > 0 && validPeriod(period, by);
  if (by !== undefined || (period !== undefined && (kind !== "sum" || !validPeriod(period)))) return false;
  if (kind === "tasks") return true;
  return typeof start === "number" && Number.isFinite(start) && typeof target === "number" &&
    Number.isFinite(target) && text(unit) && (wholeUnits === undefined || typeof wholeUnits === "boolean") &&
    ((kind === "sum" && target > start) || (kind === "latest" && target !== start));
}

export function validMode(value: unknown): value is Mode {
  return object(value) && (value.kind === "results" ? value.period === undefined && value.by === undefined &&
    (value.weights === undefined || validWeights(value.weights)) : simple(value));
}

export function validResultMode(value: unknown): value is ResultMode {
  return object(value) && (simple(value) ||
    (value.kind === "milestone" && value.period === undefined && value.by === undefined &&
      (value.doneAt === null || timestamp(value.doneAt))));
}

// Use the decimal values that survive JSON round trips. A fixed scale covers even
// 5e-324 and avoids overflow when subtracting opposite finite extremes.
const places = 340;
const one = 10n ** BigInt(places);
function decimal(value: number): bigint {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [integer, fraction = ""] = mantissa.split(".");
  return BigInt(integer + fraction) * 10n ** BigInt(places + Number(exponent) - fraction.length);
}

// A single exact pass over dated increments, without scoring every prefix.
export function runningAmount(start: number) {
  let amount = decimal(start);
  return (increments: readonly number[]) => {
    let added = 0n;
    for (const value of increments) added += decimal(value);
    amount += added;
    return { value: Number(`${amount}e-${places}`), delta: Number(`${added}e-${places}`) };
  };
}

// Subtract the measured values at the same decimal scale as the score. A gap
// which overflows or disappears in the displayed reading isn't actionable.
export function remainingAmount(score: Pick<Score, "achieved" | "current" | "total">) {
  if (score.achieved || score.total === null || score.current === null) return;
  const gap = decimal(score.total) - decimal(score.current);
  const amount = Math.abs(Number(`${gap}e-${places}`));
  if (amount > 0 && Number.isFinite(amount)) return amount;
}

type Fraction = { numerator: bigint; denominator: bigint };
type Reading = "unset" | "incomplete" | ({ current: number; total: number; period?: PeriodScore } & Fraction);

// Keep the exact fraction through averaging. Truncating 1/3 and 2/3 separately
// would make their sum slightly less than 1, enough to lose a rounding tie.
function gcd(a: bigint, b: bigint) {
  while (b) [a, b] = [b, a % b];
  return a;
}

function contribution(numerator: bigint, denominator: bigint): Fraction {
  if (denominator < 0n) return contribution(-numerator, -denominator);
  if (numerator <= 0n) return { numerator: 0n, denominator: 1n };
  if (numerator >= denominator) return { numerator: 1n, denominator: 1n };
  const factor = gcd(numerator, denominator);
  return { numerator: numerator / factor, denominator: denominator / factor };
}

function display(reading: Reading): Score {
  if (typeof reading === "string") {
    return { state: reading, ratio: null, percent: null, achieved: false, current: null, total: null };
  }
  const { current, total, numerator, denominator } = reading;
  const achieved = numerator === denominator;
  const rounded = (numerator * 200n + denominator) / (denominator * 2n);
  // Converting a nearly complete fraction to a Number can itself round up to 1.
  return {
    state: "ready", current, total, achieved,
    ...(reading.period ? { period: reading.period } : {}),
    ratio: achieved ? 1 : Math.min(1 - Number.EPSILON / 2, Number(`${numerator * one / denominator}e-${places}`)),
    percent: achieved ? 100 : Math.min(99, Number(rounded)),
  };
}

function count(tasks: readonly Task[]): Reading {
  if (!Array.isArray(tasks)) invalid();
  const seen = new Map<string, Task>();
  let current = 0, total = 0;
  for (const task of tasks) {
    if (!text(task?.id) || (task.role !== "count" && task.role !== "action") ||
        (task.repeating !== undefined && typeof task.repeating !== "boolean")) invalid();
    const previous = seen.get(task.id);
    if (previous) {
      if (previous.status !== task.status || previous.role !== task.role || !!previous.repeating !== !!task.repeating) invalid();
      continue;
    }
    seen.set(task.id, task);
    if (task.role === "action" || task.repeating || task.status === "deleted" || task.status === "dropped") continue;
    if (task.status === "invisible") return "incomplete";
    if (task.status === "done") current++;
    else if (task.status !== "ready" && task.status !== "waiting" && task.status !== "paused") invalid();
    total++;
  }
  return total ? { current, total, numerator: BigInt(current), denominator: BigInt(total) } : "unset";
}

function numeric(mode: Numeric, entries: readonly Entry[], calendar?: Calendar): Reading {
  if (!Array.isArray(entries)) invalid();
  const seen = new Map<string, Entry>();
  const start = decimal(mode.start), target = decimal(mode.target);
  const range = mode.period && calendar && periodRange(mode.period.unit, calendar);
  let value = start, subtotal = 0n;
  let latest: Entry | undefined;
  for (const entry of entries) {
    if (!text(entry?.id) || !timestamp(entry.at) || !Number.isFinite(entry.value) ||
        (mode.kind === "sum" && entry.value <= 0) || (entry.revoked !== undefined && typeof entry.revoked !== "boolean")) invalid();
    const previous = seen.get(entry.id);
    if (previous) {
      if (previous.at !== entry.at || previous.day !== entry.day || previous.value !== entry.value || !!previous.revoked !== !!entry.revoked) invalid();
      continue;
    }
    seen.set(entry.id, entry);
    if (entry.revoked) continue;
    if (mode.kind === "sum") {
      const delta = decimal(entry.value);
      value += delta;
      if (range) {
        if (!entry.day || !validDay(entry.day)) return "incomplete";
        if (entry.day >= range.from && entry.day <= range.to) subtotal += delta;
      }
    } else if (!latest || entry.at > latest.at || (entry.at === latest.at && entry.id > latest.id)) latest = entry;
  }
  if (latest) value = decimal(latest.value);
  const current = Number(`${value}e-${places}`);
  if (!Number.isFinite(current)) invalid();
  const result: Reading = { current, total: mode.target, ...contribution(value - start, target - start) };
  if (range && mode.period) {
    const amount = Number(`${subtotal}e-${places}`);
    if (!Number.isFinite(amount)) return "incomplete";
    result.period = { ...range, current: amount, total: mode.period.target, achieved: subtotal >= decimal(mode.period.target) };
  }
  return result;
}

function frequency(mode: Frequency, tasks: readonly Task[], calendar?: Calendar): Reading {
  if (!Array.isArray(tasks)) invalid();
  const seen = new Set<string>();
  const days = mode.by === "days" ? new Set<string>() : undefined;
  const range = calendar && periodRange(mode.period.unit, calendar);
  let current = 0, amount = 0;
  for (const task of tasks) {
    if (!text(task?.id) || (task.role !== "count" && task.role !== "action")) invalid();
    if (task.role === "action" || task.status === "deleted") continue;
    if (task.status === "invisible" || !Array.isArray(task.completionDays)) return "incomplete";
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    // Neither ending nor dropping a repeat creates a completion. Valid past
    // records remain evidence even after the host removes the repeat rule.
    for (const day of task.completionDays) {
      if (days?.has(day)) continue;
      days?.add(day);
      current++;
      if (range && day >= range.from && day <= range.to) amount++;
    }
  }
  if (!seen.size) return "unset";
  const total = mode.target;
  const result: Reading = { current, total, ...contribution(BigInt(current), BigInt(total)) };
  if (range) result.period = { ...range, current: amount, total: mode.period.target, achieved: amount >= mode.period.target };
  return result;
}

function read(mode: ResultMode, input: Input = {}, calendar?: Calendar): Reading {
  if (!validResultMode(mode)) invalid();
  if (mode.kind === "milestone") {
    const done = mode.doneAt !== null;
    return { current: done ? 1 : 0, total: 1, numerator: done ? 1n : 0n, denominator: 1n };
  }
  if (input.incomplete) return "incomplete";
  if (mode.kind === "frequency") return frequency(mode, input.tasks ?? [], calendar);
  return mode.kind === "tasks" ? count(input.tasks ?? []) : numeric(mode, input.entries ?? [], calendar);
}

export function measure(mode: ResultMode, input?: Input, calendar?: Calendar): Score {
  return display(read(mode, input, calendar));
}

export function evaluate(mode: Mode | null, results: readonly Result[] = [], inputs: Inputs = {}): Evaluation {
  if (results.length && mode?.kind !== "results") invalid();
  if (inputs.incomplete && mode?.kind !== "results") return { score: display("incomplete"), parts: [] };
  if (mode === null) return { score: display("unset"), parts: [] };
  if (!validMode(mode)) invalid();
  if (mode.kind !== "results") return { score: measure(mode, inputs.root, inputs.calendar), parts: [] };

  const parts: Score[] = [];
  const seen = new Set<string>();
  const matched = matchesWeights(mode, results);
  let numerator = 0n, denominator = 1n, current = 0, incomplete = !!inputs.incomplete || !matched;
  for (const result of results) {
    if (!text(result?.id) || seen.has(result.id) || !text(result.goalId) || result.goalId !== results[0].goalId) invalid();
    seen.add(result.id);
    const part = read(result.progress, inputs.byResult?.get(result.id), inputs.calendar);
    parts.push(display(part));
    if (part === "incomplete") incomplete = true;
    else if (part !== "unset" && matched) {
      const units = mode.weights ? BigInt(Math.round(mode.weights[result.id] * 100)) : 1n;
      const factor = gcd(denominator, part.denominator);
      numerator = numerator * (part.denominator / factor) + part.numerator * units * (denominator / factor);
      denominator *= part.denominator / factor;
      if (part.numerator === part.denominator) current++;
    }
  }
  // An empty task result still occupies its whole share, but contributes zero.
  const total = parts.length;
  const score = display(incomplete ? "incomplete" : !total ? "unset" :
    { current, total, numerator, denominator: denominator * BigInt(mode.weights ? fullWeight : total) });
  return { score, parts };
}
