import assert from "node:assert/strict";
import test from "node:test";
import { completionDays, periodRange, validPeriod } from "../src/periods.ts";
import { evaluate, measure, validMode, validResultMode } from "../src/progress.ts";
import { completeGoal, createGoal, decodeGoal, editGoal, goalStore, progressOf, transition } from "../src/goals.ts";
import { canCount, inputsFor, groupLinks } from "../src/links.ts";
import { actionClock } from "../src/next.ts";
import { healthOf } from "../src/health.ts";

const now = Date.parse("2027-01-01T02:00:00Z");
const today = "2027-01-01";
const calendar = { today, weekStart: "monday" };
const km = { kind: "sum", start: 0, target: 100, unit: "km", period: { unit: "week", target: 20 } };
const frequency = { kind: "frequency", by: "times", target: 30, period: { unit: "week", target: 3 } };
const goal = createGoal("g", { name: "读书", description: "", start: today, due: "2027-12-31", icon: null, color: null,
  progress: frequency }, now);
const entry = (id, day, value) => ({ id, day, value, at: Date.parse(`${day}T00:15:00+08:00`) });
const rows = [entry("old", "2026-12-27", 18), entry("this", today, 12)];
const record = (done, again = 0, task_id = "r", due = "2026-12-20") => ({ task_id, due, again, done });
const task = (completionDays, id = "r") => ({ id, role: "count", repeating: true, status: "ready", completionDays });
const count = (records, by = "times", ids = ["r"]) => {
  const days = completionDays(records, new Set(ids));
  return measure({ ...frequency, by }, { tasks: ids.map(id => task(days.get(id), id)) }, calendar);
};

test("S11 18 last week + 12 this week: 12/20 and 30/100, unchanged by duplicated IDs or actions", () => {
  const result = measure(km, { entries: [...rows, { ...rows[0] }], tasks: [task([today])] }, calendar);
  assert.deepEqual([result.current, result.total, result.percent], [30, 100, 30]);
  assert.deepEqual(result.period, { from: "2026-12-28", to: "2027-01-03", current: 12, total: 20, achieved: false });
  assert.equal(measure({ ...km, start: 5 }, { entries: rows }, calendar).period.current, 12, "no baseline each week");
  const next = measure(km, { entries: rows }, { ...calendar, today: "2027-01-04" });
  assert.deepEqual([next.period.current, next.current], [0, 30]);
});

test("S11 manual same-day values, backfill, edit across years, revoke, restore and decimal precision", () => {
  const entries = [entry("a", today, 0.1), entry("b", today, 0.2), entry("c", "2026-12-31", 4)];
  const read = () => {
    const score = measure({ ...km, period: { unit: "month", target: 0.3 } }, { entries }, calendar);
    return [score.period.current, score.period.achieved, score.current];
  };
  assert.deepEqual(read(), [0.3, true, 4.3]);
  entries[1].revoked = true;
  assert.deepEqual(read(), [0.1, false, 4.1]);
  entries[1].revoked = false;
  entries[2] = entry("c", today, 4);
  assert.deepEqual(read(), [4.3, true, 4.3]);
  assert.equal(measure(km, { entries: [{ id: "unknown", value: 1, at: now }] }, calendar).state, "incomplete");
});

test("S11 local calendar boundaries, Sunday vs Monday, leap month and year rollover", () => {
  const range = (unit, day, weekStart = "monday") => periodRange(unit, { today: day, weekStart });
  assert.deepEqual(range("week", "2027-01-03"), { from: "2026-12-28", to: "2027-01-03" });
  assert.deepEqual(range("week", "2027-01-03", "sunday"), { from: "2027-01-03", to: "2027-01-09" });
  assert.deepEqual(range("month", "2028-02-27"), { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(range("month", "2026-12-31"), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(range("day", today), { from: today, to: today });
  const read = zone => measure({ ...km, period: { unit: "day", target: 10 } }, { entries: rows },
    { today: actionClock([], zone, now).clock.day, weekStart: "monday" });
  assert.equal(read("Asia/Shanghai").period.current, 12);
  assert.equal(read("America/Los_Angeles").period.current, 0);
  assert.equal(read("America/Los_Angeles").current, 30, "the original entry date and history stay put");
});

test("S11 the first instant of a new period need not be midnight, or even the next date", () => {
  for (const [zone, when, before, after] of [
    ["America/Santiago", "2026-09-06T04:00:00Z", "2026-09-05", "2026-09-06"],
    ["Pacific/Apia", "2011-12-30T10:00:00Z", "2011-12-29", "2011-12-31"],
    ["Asia/Shanghai", "2026-12-31T16:00:00Z", "2026-12-31", "2027-01-01"],
  ]) {
    const boundary = Date.parse(when);
    const { clock, wake } = actionClock([], zone, boundary - 30_000, true);
    assert.equal(clock.day, before);
    assert.equal(wake, boundary);
    assert.equal(actionClock([], zone, wake).clock.day, after);
  }
});

test("S11 completion identity includes occurrence, task and again, but statistics use done; count days across tasks", () => {
  const first = record(today), second = record(today, 1), other = record(today, 0, "b");
  const records = [first, second, other, { ...first }, record("2026-12-27", 0, "r", today), record(today, 2, "outside")];
  const times = count(records, "times", ["r", "b"]);
  const days = count(records, "days", ["r", "b"]);
  assert.deepEqual([times.period.current, times.period.achieved, times.current, times.achieved], [3, true, 4, false]);
  assert.deepEqual([days.period.current, days.period.achieved, days.current], [1, false, 2]);
  assert.equal(count([first, second]).period.current, 2);
  assert.equal(count([first, second], "days").period.current, 1);
});

test("S11 host correction, delete, restore, undo, skipped and ended repeats need no deltas", () => {
  const records = [record(today), record(today, 1)];
  records[1].done = "2026-12-27";
  assert.deepEqual([count(records).period.current, count(records).current], [1, 2]);
  records[0].deleted = true;
  assert.equal(count([...records, record(today)]).period.current, 0);
  records[0].deleted = false;
  assert.equal(count(records).period.current, 1);
  records.shift();
  assert.equal(count(records).period.current, 0);
  for (const status of ["done", "dropped", "ready", "paused"]) {
    const completed = { ...task([today]), status, repeating: false, completions: { count: 999 } };
    const s = measure(frequency, { entries: rows, tasks: [completed, { ...task([today], "other"), role: "action" }] }, calendar);
    assert.deepEqual([s.current, s.period.current], [1, 1]);
  }
  assert.equal(count([]).current, 0);
});

test("S11 no fabricated zeroes on missing scope, unknown completion history or inconsistent identity", () => {
  assert.equal(measure(frequency, {}, calendar).state, "unset");
  assert.equal(measure(frequency, { tasks: [task(undefined)] }, calendar).state, "incomplete");
  assert.equal(measure(frequency, { tasks: [{ ...task([]), status: "invisible" }] }, calendar).state, "incomplete");
  for (const records of [[record(today), record("2026-12-31")], [record("2027-02-29")], [record(today, -1)]]) {
    assert.equal(count(records).state, "incomplete");
  }
  assert.equal(count([record(today), record("2026-12-31", 0, "other")]).current, 1);
});

test("S11 a day is lost only after its last valid record is undone, regardless of task or record order", () => {
  const a = record(today), b = record(today, 0, "b"), old = record("2026-12-26", 1);
  const read = rows => ["days", "times"].map(by => {
    const { current, period } = count(rows, by, ["r", "b"]);
    return [period.current, current];
  });
  assert.deepEqual(read([a, b, old, a]), [[1, 2], [2, 3]]);
  const undoA = { ...a, deleted: true }, undoB = { ...b, deleted: true };
  assert.deepEqual(read([a, b, old, undoA]), [[1, 2], [1, 2]]);
  assert.deepEqual(read([undoB, undoA, old, b, a]), [[0, 1], [0, 1]]);
  assert.deepEqual(read([b, { ...old, done: "2026-12-30" }]), [[2, 2], [2, 2]]);
});

test("S11 frequency setup is explicit, immutable by source, and never resets latest readings", () => {
  assert.equal(canCount(goal, undefined, { repeating: true }), true);
  assert.equal(canCount(goal, undefined, { repeating: false }), false);
  assert.equal(canCount({ ...goal, progress: km }, undefined, { repeating: true }), false);
  for (const [unit, max] of [["day", 1], ["week", 7], ["month", 31]]) {
    assert.equal(validPeriod({ unit, target: max }, "days"), true);
    assert.equal(validPeriod({ unit, target: max + 1 }, "days"), false);
  }
  for (const part of [{ by: "all" }, { target: 0 }, { target: 1.5 }, { period: null }, { period: { unit: "week", target: 1.2 } }]) {
    assert.equal(validMode({ ...frequency, ...part }), false);
  }
  assert.throws(() => editGoal(goal, { ...goal, progress: { ...frequency, by: "days" } }, now), { code: "conflict" });
  assert.equal(validMode({ ...km, kind: "latest" }), false);
  assert.equal(validMode({ ...frequency, start: 10, unit: "km" }), false);
  assert.equal(validMode({ ...km, by: "days" }), false);
  assert.equal(validMode({ kind: "results", period: km.period }), false);
  assert.equal(validResultMode({ kind: "milestone", doneAt: null, period: km.period }), false);
  const latest = { kind: "latest", start: 0, target: 100, unit: "kg" };
  const score = measure(latest, { entries: rows }, { ...calendar, today: "2027-02-01" });
  assert.equal(score.current, 12);
  assert.equal(score.period, undefined);
});

test("S11 period success never finishes a result or goal, and lifetime progress alone contributes to the average", () => {
  const results = [km, frequency].map((progress, i) => ({ goalId: "g", id: String(i), progress }));
  const inputs = { calendar, byResult: new Map([["0", { entries: rows }], ["1", { tasks: [task([today, today, today])] }]]) };
  const view = evaluate({ kind: "results" }, results, inputs);
  assert.equal(view.parts[1].period.achieved, true);
  assert.deepEqual([view.parts[0].percent, view.parts[1].percent, view.score.percent], [30, 10, 20]);
  assert.throws(() => completeGoal(goal, [], now, { calendar, root: inputs.byResult.get("1") }), { code: "conflict" });
});

test("S11 snapshots freeze period boundaries and totals without completion rows; restore and pause derive live data", () => {
  const input = { calendar, root: { tasks: [task([today, today, today])] } };
  const frozen = transition(goal, "archive", now, [], input);
  assert.ok(decodeGoal(frozen, goal.id));
  assert.doesNotMatch(JSON.stringify(frozen), /completionDays|task_id|again/);
  input.calendar = { ...calendar, today: "2027-01-04" };
  assert.equal(progressOf(frozen, [], input).evaluation.score.period.current, 3);
  const restored = transition(frozen, "restore", now);
  assert.equal(progressOf(restored, [], input).evaluation.score.period.current, 0);
  assert.equal(progressOf(transition(goal, "pause", now), [], input).evaluation.score.current, 3);
});

test("S11 counted repeats use completion days for stalls, never done_at when the repeat was ended", async () => {
  const link = { version: 1, taskId: "r", goalId: "g", role: "count", resultId: null, linkedAt: now };
  const owner = { ...goal, start: null };
  const storage = new Map([["goal:g", owner]]);
  const store = goalStore({ keys: async () => [...storage.keys()], get: async key => storage.get(key),
    set: async (key, data) => storage.set(key, data) }, async () => ({ id: "r", repeating: true }));
  await store.saveLink(link);
  const records = await store.list();
  assert.equal(records.invalid, 0);
  const source = { ...records, calendar, ...actionClock([], "Asia/Shanghai", now), byGoal: groupLinks(records.links.values()),
    tasks: new Map([["r", { id: "r", status: "done", repeating: false, doneAt: now, completionDays: ["2026-12-24"] }]]), deleted: new Set() };
  const view = progressOf(owner, [], inputsFor(owner.id, source));
  assert.equal(healthOf(owner, view, source).stalled.days, 7);
  await assert.rejects(store.entryTarget(owner.id, null), { code: "conflict" });
});
