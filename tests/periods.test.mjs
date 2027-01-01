import assert from "node:assert/strict";
import test from "node:test";
import { nextDay, shiftDay, validDay } from "../src/periods.ts";
import { formatDayLabel } from "../src/date-label.ts";
import { measure } from "../src/progress.ts";
import { completeGoal, createGoal, editGoal, goalStore, isGoal, progressOf, transition } from "../src/goals.ts";
import { inputsFor, groupLinks } from "../src/links.ts";
import { actionClock } from "../src/task-state.ts";
import { healthOf } from "../src/health.ts";
import { dailyHistory } from "../src/history.ts";

const now = Date.parse("2027-01-01T02:00:00Z");
const today = "2027-01-01";
const goal = createGoal("g", { name: "读书", description: "", start: today, due: "2027-12-31", icon: null, color: null }, now);
const task = (id, day = today) => ({ id, role: "count", repeating: false, status: "done", doneAt: Date.parse(`${day}T00:15:00+08:00`) });
const link = ({ id, role }) => ({ version: 2, taskId: id, goalId: "g", role, linkedAt: now });
function board(rows, zone = "Asia/Shanghai", at = now) {
  return { ...actionClock([], zone, at),
    tasks: new Map(rows.map(row => [row.id, row])), byGoal: groupLinks(rows.map(link)),
    incomplete: new Set(), deleted: new Set(), readError: false, invalid: 0 };
}
const history = source => dailyHistory(goal, source);
const score = source => progressOf(goal, inputsFor(goal.id, source));

test("S11 daily counts span years and overall progress never resets", () => {
  const rows = Array.from({ length: 100 }, (_, i) => i < 30 ? task(String(i), i < 18 ? "2026-12-27" : today) :
    { ...task(String(i)), status: "ready" });
  rows.push({ ...task("legacy-action"), role: "action" });
  const source = board(rows), result = score(source);
  assert.deepEqual([result.current, result.total, result.percent], [31, 101, 31]);
  assert.deepEqual(history(source).points.map(p => [p.day, p.value]), [["2026-12-27", 18], [today, 13]]);
  assert.deepEqual(measure({ tasks: [...rows, { ...rows[0] }] }), result);
  const next = board(rows, "Asia/Shanghai", Date.parse("2027-01-04T02:00Z"));
  assert.deepEqual(history(next), history(source));
  assert.equal(score(next).current, 31);
});

test("S11 same-day completions, correction across years, undo and redo change history but not the stored goal", () => {
  const source = board([task("a"), task("b"), task("c", "2026-12-31")]);
  const original = structuredClone(goal);
  const read = () => [history(source).points.find(p => p.day === today)?.value, score(source).current];
  assert.deepEqual(read(), [2, 3]);
  source.tasks.get("b").status = "ready";
  assert.deepEqual(read(), [1, 2]);
  source.tasks.set("b", task("b"));
  source.tasks.set("c", task("c"));
  assert.deepEqual(read(), [3, 3]);
  source.tasks.get("b").doneAt = undefined;
  assert.equal(history(source).incomplete, true);
  assert.deepEqual(read(), [2, 3]);
  assert.deepEqual(goal, original);
});

test("S11 local calendar boundaries, leap day and year rollover", () => {
  assert.equal(shiftDay("2028-03-01", -1), "2028-02-29");
  assert.equal(shiftDay(today, -1), "2026-12-31");
  const read = zone => history(board([task("a")], zone)).points.map(({ day, value }) => ({ day, value }));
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

test("S11 repeats never contribute progress or history, regardless of status or host counters", () => {
  for (const status of ["done", "dropped", "ready", "paused"]) {
    const repeat = { ...task("a"), status, repeating: true, completions: { count: 999 }, completionDays: [today] };
    const source = board([repeat]);
    assert.deepEqual(history(source).points, []);
    assert.equal(score(source).state, "unset");
    source.tasks.get("a").repeating = false;
    assert.equal(history(source).points.length, status === "done" ? 1 : 0);
    assert.equal(score(source).current, status === "done" ? 1 : status === "dropped" ? null : 0);
  }
});

test("S11 no fabricated zeroes on lost scope, conflicting identity or invalid dates", () => {
  const source = board([task("a"), task("b")]);
  source.tasks.delete("b");
  assert.equal(score(source).state, "incomplete");
  assert.deepEqual(history(source), { points: [], incomplete: true });
  source.deleted.add("b");
  assert.equal(score(source).current, 1);
  assert.equal(history(source).points.length, 1);
  assert.throws(() => measure({ tasks: [task("a"), { ...task("a"), status: "ready" }] }), { code: "invalid" });
  for (const date of ["2027-02-29", "2027-00-01", "2027-04-31", "0000-12-01", "1", NaN]) assert.equal(validDay(date), false);
  assert.equal(validDay("2000-02-29"), true);
  assert.equal(validDay("1900-02-29"), false);
  assert.equal(nextDay("2028-02-28"), "2028-02-29");
});

test("S11 a day is lost only after its last counted task is undone, regardless of order", () => {
  const a = task("a"), b = task("b"), old = task("old", "2026-12-26");
  const read = rows => {
    const source = board(rows);
    return [history(source).points.length, score(source).current];
  };
  assert.deepEqual(read([a, b, old]), [2, 3]);
  a.status = "waiting";
  assert.deepEqual(read([a, b, old]), [2, 2]);
  b.status = "ready";
  assert.deepEqual(read([old, b, a]), [1, 1]);
  assert.deepEqual(read([task("b"), task("old", "2026-12-30")]), [2, 2]);
});

test("S11 changing a goal's dates never resets task counts", () => {
  const input = { tasks: [task("a", "2026-01-01")] };
  const edited = editGoal(goal, { ...goal, start: "2027-02-01", due: "2027-02-28" }, now + 1);
  assert.equal(progressOf(goal, input).current, 1);
  assert.deepEqual(progressOf(edited, input), progressOf(goal, input));
});

test("S11 activity never auto-completes a goal while any counted task is open", () => {
  const source = board([task("a"), { ...task("b"), status: "ready" }]);
  const inputs = inputsFor(goal.id, source);
  const result = measure(inputs);
  assert.equal(history(source).points.length, 1);
  assert.equal(result.percent, 50);
  assert.equal(result.achieved, false);
  assert.throws(() => completeGoal(goal, now, inputs), { code: "conflict" });
});

test("S11 archives retain only counts and time; restore and pause derive live task progress", () => {
  const input = { tasks: [task("a"), task("b"), task("c")] };
  const frozen = transition(goal, "archive", now, input);
  assert.ok(isGoal(frozen, goal.id));
  assert.deepEqual(frozen.summary, { at: now, current: 3, total: 3 });
  assert.doesNotMatch(JSON.stringify(frozen), /completionDays|task_id|doneAt|again/);
  input.tasks[0].status = "waiting";
  assert.equal(progressOf(frozen, input).current, 3);
  const restored = transition(frozen, "restore", now);
  assert.equal(progressOf(restored, input).current, 2);
  assert.equal(progressOf(transition(goal, "pause", now), input).current, 2);
});

test("S11 store accepts repeat links without counting them, and host repeat dates cannot trigger a stall", async () => {
  const owner = { ...goal, start: null };
  const storage = new Map([["goal:g", owner]]);
  const rows = [task("a"), { ...task("open"), status: "ready" }, { ...task("r"), repeating: true, completionDays: ["2026-12-24"] }];
  const store = goalStore({ keys: async () => [...storage.keys()], get: async key => storage.get(key),
    set: async (key, data) => storage.set(key, data) }, async id => rows.find(row => row.id === id));
  await store.saveLink(link(rows[2]));
  assert.equal(storage.size, 2);
  await store.saveLink(link(rows[0]));
  await store.saveLink(link(rows[1]));
  assert.equal(storage.size, 4);
  const records = await store.list();
  assert.equal(records.invalid, 0);
  const source = { ...board(rows), ...records, byGoal: groupLinks(records.links.values()) };
  const result = progressOf(owner, inputsFor(owner.id, source));
  assert.equal(result.percent, 50);
  assert.equal(healthOf(owner, result, source).stalled, undefined);
  assert.equal(dailyHistory(owner, source).points[0].value, 1);
});

test("date labels use Countdown's readable form with weekday and keep invalid values intact", () => {
  assert.equal(formatDayLabel("2027-01-01", "zh"), "2027年1月1日 周五");
  assert.equal(formatDayLabel("2027-01-06", "zh"), "2027年1月6日 周三");
  assert.equal(formatDayLabel("2027-01-31", "zh"), "2027年1月31日 周日");
  assert.equal(formatDayLabel("2028-02-29", "zh"), "2028年2月29日 周二");
  assert.equal(formatDayLabel("2027-01-01", "en"), "Fri, Jan 1, 2027");
  assert.equal(formatDayLabel("2028-02-29", "en"), "Tue, Feb 29, 2028");
  assert.equal(formatDayLabel("2027-02-29", "zh"), "2027-02-29");
  assert.equal(formatDayLabel("", "en"), "");
});
