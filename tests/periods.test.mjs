import assert from "node:assert/strict";
import test from "node:test";
import { nextDay, periodRange, shiftDay, validDay } from "../src/periods.ts";
import { evaluate, measure, validMode } from "../src/progress.ts";
import { completeGoal, createGoal, decodeGoal, editGoal, goalStore, progressOf, transition } from "../src/goals.ts";
import { canCount, inputsFor, groupLinks } from "../src/links.ts";
import { actionClock } from "../src/next.ts";
import { healthOf } from "../src/health.ts";
import { activityOf, reviewOf, reviewPeriod } from "../src/review.ts";

const now = Date.parse("2027-01-01T02:00:00Z");
const today = "2027-01-01";
const calendar = { today, weekStart: "monday" };
const mode = { kind: "tasks" };
const goal = createGoal("g", { name: "读书", description: "", start: today, due: "2027-12-31", icon: null, color: null,
  progress: mode }, now);
const task = (id, day = today) => ({ id, role: "count", repeating: false, status: "done", doneAt: Date.parse(`${day}T00:15:00+08:00`) });
const link = ({ id, role }) => ({ version: 1, taskId: id, goalId: "g", role, resultId: null, linkedAt: now });
function board(rows, zone = "Asia/Shanghai", at = now) {
  const timing = actionClock([], zone, at);
  return { ...timing, goals: [goal], calendar: { ...calendar, today: timing.clock.day },
    tasks: new Map(rows.map(row => [row.id, row])), byGoal: groupLinks(rows.map(link)),
    incomplete: new Set(), deleted: new Set(), readError: false, invalid: 0 };
}
const report = (source, unit = "week") => reviewOf(source, reviewPeriod(unit, source.clock.day, source.calendar.weekStart));
const score = source => progressOf(goal, inputsFor(goal.id, source)).evaluation.score;

test("S11 previous and current week counts change with the window, but overall progress never resets", () => {
  const rows = Array.from({ length: 100 }, (_, i) => i < 30 ? task(String(i), i < 18 ? "2026-12-27" : today) :
    { ...task(String(i)), status: "ready" });
  rows.push({ ...task("not-counted"), role: "action" });
  const source = board(rows), result = score(source);
  assert.deepEqual([result.current, result.total, result.percent], [30, 100, 30]);
  assert.equal(report(source).active[0].series[0].value, 12);
  assert.deepEqual(measure(mode, { tasks: [...rows, { ...rows[0] }] }), result);
  const next = board(rows, "Asia/Shanghai", Date.parse("2027-01-04T02:00Z"));
  assert.deepEqual([report(next).withRecords, score(next).current], [0, 30]);
});

test("S11 same-day completions, correction across years, undo and redo change the review but not the stored goal", () => {
  const source = board([task("a"), task("b"), task("c", "2026-12-31")]);
  const original = structuredClone(goal);
  const read = () => [report(source, "month").active[0].series[0].value, score(source).current];
  assert.deepEqual(read(), [2, 3]);
  source.tasks.get("b").status = "ready";
  assert.deepEqual(read(), [1, 2]);
  source.tasks.set("b", task("b"));
  source.tasks.set("c", task("c"));
  assert.deepEqual(read(), [3, 3]);
  source.tasks.get("b").doneAt = undefined;
  assert.equal(report(source, "month").incomplete, true);
  assert.deepEqual(read(), [2, 3]);
  assert.deepEqual(goal, original);
});

test("S11 local calendar boundaries, Sunday vs Monday, leap month and year rollover", () => {
  const range = (unit, day, weekStart = "monday") => periodRange(unit, { today: day, weekStart });
  assert.deepEqual(range("week", "2027-01-03"), { from: "2026-12-28", to: "2027-01-03" });
  assert.deepEqual(range("week", "2027-01-03", "sunday"), { from: "2027-01-03", to: "2027-01-09" });
  assert.deepEqual(range("month", "2028-02-27"), { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(range("month", "2026-12-31"), { from: "2026-12-01", to: "2026-12-31" });
  assert.equal(shiftDay(today, -1), "2026-12-31");
  const read = zone => report(board([task("a")], zone), "month").active[0].series[0].days;
  assert.deepEqual(read("Asia/Shanghai"), [{ day: today, value: 1 }]);
  assert.deepEqual(read("America/Los_Angeles"), [{ day: "2026-12-31", value: 1 }]);
  assert.equal(score(board([task("a")], "America/Los_Angeles")).current, 1);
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

test("S11 review totals count task IDs while activity counts each goal only once per date", () => {
  const source = board([task("a"), task("b"), task("c"), task("d", "2026-12-27")]);
  const result = report(source);
  assert.deepEqual([result.days, result.withRecords, result.active[0].series[0].value], [1, 1, 3]);
  assert.equal(score(source).current, 4);
  assert.deepEqual(activityOf(result, today).map(bucket => bucket.count), [0, 0, 0, 0, 1]);
  source.calendar.weekStart = "sunday";
  assert.equal(report(source).days, 2);
  assert.equal(report(source).active[0].series[0].value, 4);
});

test("S11 repeats never contribute period activity, regardless of status or host counters", () => {
  for (const status of ["done", "dropped", "ready", "paused"]) {
    const repeat = { ...task("a"), status, repeating: true, completions: { count: 999 }, completionDays: [today] };
    const source = board([repeat, { ...task("b"), role: "action" }]);
    assert.equal(report(source).withRecords, 0);
    assert.equal(score(source).state, "unset");
    source.tasks.get("a").repeating = false;
    assert.equal(report(source).withRecords, status === "done" ? 1 : 0);
    assert.equal(score(source).current, status === "done" ? 1 : status === "dropped" ? null : 0);
  }
});

test("S11 no fabricated zeroes on lost scope, conflicting identity or invalid dates", () => {
  const source = board([task("a"), task("b")]);
  source.tasks.delete("b");
  assert.equal(score(source).state, "incomplete");
  assert.equal(report(source).incomplete, true);
  assert.deepEqual(report(source).active, []);
  source.deleted.add("b");
  assert.equal(score(source).current, 1);
  assert.equal(report(source).withRecords, 1);
  assert.throws(() => measure(mode, { tasks: [task("a"), { ...task("a"), status: "ready" }] }), { code: "invalid" });
  for (const date of ["2027-02-29", "2027-00-01", "2027-04-31", "0000-12-01", "1", NaN]) assert.equal(validDay(date), false);
  assert.equal(validDay("2000-02-29"), true);
  assert.equal(validDay("1900-02-29"), false);
  assert.equal(nextDay("2028-02-28"), "2028-02-29");
});

test("S11 a day is lost only after its last counted task is undone, regardless of order", () => {
  const a = task("a"), b = task("b"), old = task("old", "2026-12-26");
  const read = rows => {
    const source = board(rows);
    return [report(source).days, score(source).current];
  };
  assert.deepEqual(read([a, b, old]), [1, 3]);
  a.status = "waiting";
  assert.deepEqual(read([a, b, old]), [1, 2]);
  b.status = "ready";
  assert.deepEqual(read([old, b, a]), [0, 1]);
  assert.deepEqual(read([task("b"), task("old", "2026-12-30")]), [2, 2]);
});

test("S11 goal setup and editing reject retired period modes and never reset task counts", () => {
  assert.equal(canCount(goal, { repeating: true }), false);
  assert.equal(canCount(goal, { repeating: false }), true);
  const period = { unit: "week", target: 3 };
  for (const progress of [{ kind: "frequency", by: "times", target: 30, period }, { kind: "sum", start: 0, target: 9, unit: "m", period },
    { kind: "tasks", period }, { kind: "tasks", by: "days" }]) {
    assert.equal(validMode(progress), false);
    assert.throws(() => createGoal("fresh", { ...goal, progress }, now), { code: "invalid" });
    assert.throws(() => editGoal(goal, { ...goal, progress }, now), { code: "invalid" });
  }
  const input = { tasks: [task("a", "2026-01-01")] };
  assert.equal(measure(mode, input).current, 1);
  assert.equal(measure(mode, input).period, undefined);
});

test("S11 activity never auto-completes a goal while any counted task is open", () => {
  const source = board([task("a"), { ...task("b"), status: "ready" }]);
  const inputs = inputsFor(goal.id, source);
  const view = evaluate(mode, inputs);
  assert.equal(report(source).days, 1);
  assert.equal(view.score.percent, 50);
  assert.equal(view.score.achieved, false);
  assert.throws(() => completeGoal(goal, now, inputs), { code: "conflict" });
});

test("S11 archived totals retain no period or source rows; restore and pause derive live task progress", () => {
  const input = { root: { tasks: [task("a"), task("b"), task("c")] } };
  const frozen = transition(goal, "archive", now, input);
  assert.ok(decodeGoal(frozen, goal.id));
  assert.doesNotMatch(JSON.stringify(frozen), /completionDays|task_id|doneAt|again|period/);
  input.root.tasks[0].status = "waiting";
  assert.equal(progressOf(frozen, input).evaluation.score.current, 3);
  const restored = transition(frozen, "restore", now);
  assert.equal(progressOf(restored, input).evaluation.score.current, 2);
  assert.equal(progressOf(transition(goal, "pause", now), input).evaluation.score.current, 2);
});

test("S11 store rejects counted repeats, and stale check-in dates cannot trigger a stall", async () => {
  const owner = { ...goal, start: null };
  const storage = new Map([["goal:g", owner]]);
  const rows = [task("a"), { ...task("open"), status: "ready" }, { ...task("r"), repeating: true, completionDays: ["2026-12-24"] }];
  const store = goalStore({ keys: async () => [...storage.keys()], get: async key => storage.get(key),
    set: async (key, data) => storage.set(key, data) }, async id => rows.find(row => row.id === id));
  await assert.rejects(store.saveLink(link(rows[2])), { code: "conflict" });
  assert.equal(storage.size, 1);
  await store.saveLink(link(rows[0]));
  await store.saveLink(link(rows[1]));
  await store.saveLink(link({ ...rows[2], role: "action" }));
  const records = await store.list();
  assert.equal(records.invalid, 0);
  const source = { ...board(rows), ...records, byGoal: groupLinks(records.links.values()) };
  const view = progressOf(owner, inputsFor(owner.id, source));
  assert.equal(view.evaluation.score.percent, 50);
  assert.equal(healthOf(owner, view, source).stalled, undefined);
  assert.equal(report(source).active[0].series[0].value, 1);
});
