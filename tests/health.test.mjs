import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, editGoal, isGoal, progressOf, reopenGoal, transition } from "../src/goals.ts";
import { advice, healthOf } from "../src/health.ts";
import { healthStrings, healthSummary } from "../src/health-view.ts";
import { groupLinks, inputsFor, taskView } from "../src/links.ts";
import { actionClock } from "../src/task-state.ts";
import { measure } from "../src/progress.ts";

const zone = "Asia/Shanghai";
const at = day => Date.parse(`${day}T12:00:00+08:00`);
const today = "2027-02-01";
const base = createGoal("g", { name: "Run", description: "", start: "2027-01-26", due: "2027-02-04",
  icon: null, color: null }, at("2027-01-01"));
const even = editGoal(base, { ...base, evenPace: true }, at("2027-01-02"));
const done = (id, day = today) => ({ id, status: "done", done_at: at(day) });
const open = { id: "open", status: "ready" };
const counted = (current, total, day = today) => Array.from({ length: total }, (_, i) =>
  ({ ...(i < current ? done(String(i), day) : { id: String(i), status: "waiting" }), role: "count" }));
function check(goal = even, { day = today, tasks = [open], links, incomplete = false } = {}) {
  const source = { ...actionClock([], zone, at(day), true), tasks: new Map(tasks.map(row => [row.id, taskView(row)])),
    byGoal: groupLinks(links ?? tasks.map(({ id, role }) => ({ version: 2, taskId: id, goalId: goal.id, role: role ?? "count", linkedAt: goal.createdAt }))),
    incomplete: new Set(incomplete ? [goal.id] : []), deleted: new Set() };
  return healthOf(goal, progressOf(goal, inputsFor(goal.id, source)), source);
}

test("UI02 regular cards select one warning without changing the full health assessment", () => {
  const behind = check(even, { tasks: counted(2, 5) });
  const combined = { ...behind, near: 2, stalled: { since: "2027-01-10", days: 7 } };
  const notice = patch => healthSummary(healthStrings.zh, { ...combined, ...patch });
  assert.deepEqual(notice({ phase: "overdue" }), { tone: "error", symbol: "clock", text: "已逾期" });
  assert.deepEqual(notice({ phase: "upcoming" }), { tone: "muted", symbol: "clock", text: "尚未开始" });
  assert.equal(notice({ near: 1 }).text, "今天截止");
  assert.equal(notice({}).text, "临近截止");
  assert.equal(notice({ near: undefined }).text, "进度落后");
  assert.equal(Number(behind.comparison.points.toFixed(2)), -20);
  assert.equal(notice({ near: undefined, comparison: undefined }).text, "停滞");
  assert.equal(healthSummary(healthStrings.en, behind).tone, "warn");
  assert.equal(healthSummary(healthStrings.en, check(even, { tasks: counted(3, 5) })), undefined);
  assert.deepEqual([combined.near, combined.comparison.status, combined.stalled.days], [2, "behind", 7]);
});

test("S10 opt in explicitly, retain the preference on rename, reject malformed preferences", () => {
  assert.equal(isGoal(base, "g"), true);
  assert.equal(check(base).comparison, undefined);
  assert.equal(check(base).time, undefined);
  assert.equal(editGoal(even, { ...base, name: "new" }, at(today)).evenPace, true);
  assert.equal(check(editGoal(even, { ...base, evenPace: false }, at(today))).comparison, undefined);
  assert.equal(isGoal({ ...base, evenPace: "yes" }, "g"), false);
  assert.equal(isGoal({ ...base, evenPace: 1 }, "g"), false);
});

test("S10 40% vs 60% is 20 points behind across months; compare before rounding and include ±10", () => {
  const compare = (n, total) => check(even, { tasks: counted(n, total) }).comparison;
  assert.deepEqual(check().time, { elapsed: 6, total: 10, percent: 60 });
  assert.equal(compare(4, 10).status, "behind");
  assert.ok(Math.abs(compare(4, 10).points + 20) < 1e-10);
  for (const [n, status] of [[4999, "behind"], [5000, "onTrack"], [6000, "onTrack"], [7000, "onTrack"], [7001, "ahead"]]) {
    assert.equal(compare(n, 10000).status, status);
  }
  // 0.4 - 0.3 is slightly above 0.1 in binary.
  assert.equal(check(even, { day: "2027-01-29", tasks: counted(2, 5, "2027-01-29") }).comparison.status, "onTrack");
});

test("S10 inclusive start and deadline, 3 vs 4 days, not started, overdue, same day and missing dates", () => {
  const on = day => check(even, { day });
  assert.equal(on("2027-01-25").phase, "upcoming");
  assert.equal(on("2027-01-25").comparison, undefined);
  assert.equal(on(even.start).time.percent, 0);
  assert.equal(on(today).near, undefined);
  assert.equal(on("2027-02-02").near, 3);
  assert.equal(on(even.due).near, 1);
  assert.equal(on(even.due).time.percent, 90);
  const late = on("2027-02-05");
  assert.equal(late.time.percent, 100);
  assert.equal(late.phase, "overdue");
  assert.equal(late.comparison, undefined);
  assert.equal(late.near, undefined);
  for (const dates of [{ start: today, due: today }, { start: null }, { due: null }]) {
    assert.equal(check({ ...even, ...dates }).comparison, undefined);
  }
  assert.equal(check({ ...even, due: today, start: today }).near, 1);
  assert.equal(check({ ...even, start: "2028-02-28", due: "2028-03-02" }, { day: "2028-03-01" }).time.percent, 50);
});

test("S10 quiet for paused, frozen, achieved, empty, incomplete and lost scopes", () => {
  assert.equal(check(transition(even, "pause", at(today))), undefined);
  const completed = completeGoal(even, at(today), { tasks: counted(1, 1) });
  assert.equal(check(completed), undefined);
  assert.equal(check(reopenGoal(completed, at(today))).comparison.status, "behind");
  assert.equal(check(even, { tasks: [done("a")] }), undefined);
  for (const tasks of [[], [{ ...open, due: { repeat: {} } }]]) {
    assert.equal(check(even, { tasks }), undefined);
  }
  assert.ok(check(even, { tasks: [{ ...open, role: "action" }] }), "legacy action roles count as one-off work");
  assert.equal(check(even, { incomplete: true }), undefined);
  for (const role of ["count", "action"]) {
    const links = [open.id, "lost"].map(taskId => ({ version: 2, taskId, goalId: "g", role: taskId === "lost" ? role : "count", linkedAt: even.createdAt }));
    assert.equal(check(even, { links }), undefined);
  }
});

test("S10 task deadlines do not override a goal's calendar or create an early warning", () => {
  const tasks = ["2027-01-31", today, "2027-02-03"].map(date => ({ id: date, status: "ready", due: { date } }));
  const h = check(base, { tasks });
  assert.equal(h.comparison, undefined);
  assert.equal(healthSummary(healthStrings.zh, h), undefined);
  assert.equal(h.left, 4);
  assert.equal(check(base, { tasks, day: "2027-02-02" }).near, 3);
  assert.equal(check(base, { tasks, day: "2027-02-05" }).phase, "overdue");
});

test("S10 7 full idle calendar days require a completion, not creation, edits, undone or future tasks", () => {
  const goal = editGoal(base, { ...base, start: null, due: null, name: "Renamed" }, at(today));
  const old = done("old", "2027-01-24");
  const idle = (...tasks) => check(goal, { tasks: [open, ...tasks] }).stalled;
  assert.equal(idle(), undefined);
  assert.equal(idle(done("a", "2027-01-25")), undefined);
  assert.deepEqual(idle(old, { ...done("a"), status: "ready" }), { since: "2027-01-24", days: 7 });
  assert.equal(idle(old, done("a")), undefined);
  assert.equal(idle(old, done("a", "2027-02-02")), undefined);
  assert.equal(check(even, { tasks: [open, old] }).stalled, undefined, "only six days since the start");
  assert.equal(idle({ ...old, done_at: Date.parse("2027-01-24T16:00:00Z") }), undefined, "already the 25th in Shanghai");
});

test("S10 task order is immaterial; reverting the last completion can restore a stall", () => {
  const goal = { ...base, start: null };
  const tasks = [open, done("a", "2027-01-24"), done("b", "2027-01-20"), done("c")];
  assert.equal(check(goal, { tasks }).stalled, undefined);
  assert.equal(check(goal, { tasks: tasks.toReversed() }).stalled, undefined);
  tasks.at(-1).status = "ready";
  assert.deepEqual(check(goal, { tasks }).stalled, { since: "2027-01-24", days: 7 });
});

test("S10 use scored one-offs including legacy actions; dropped tasks and repeats stay excluded", () => {
  const goal = { ...base, start: null };
  const tasks = [done("a", "2027-01-24"), { ...done("b"), role: "action" }, { ...done("c"), status: "dropped" },
    { ...done("d"), due: { repeat: {} } }, open, done("e", "2027-01-21")];
  const h = () => check(goal, { tasks }).stalled;
  assert.equal(h(), undefined, "legacy action completion is the latest completion");
  tasks[1].status = "dropped";
  assert.equal(h().days, 7);
  tasks[0].done_at = null;
  assert.equal(h(), undefined, "missing completion time");
  tasks[0].status = "waiting";
  assert.equal(h().days, 10);
});

test("S10 36 tasks over 9 days = 4/day; use only the goal deadline and verified incomplete scores", () => {
  const score = measure({ tasks: counted(64, 100) });
  const split = due => advice(score, "2027-01-27", due);
  assert.deepEqual(split(even.due), { amount: 36, left: 9, daily: 4 });
  assert.equal(split("2027-01-28").daily, 18);
  assert.equal(split("2027-01-27").daily, 36);
  for (const due of [null, "2027-01-26"]) assert.deepEqual(split(due), { amount: 36, left: null, daily: null });
  for (const input of [{ incomplete: true }, {}, { tasks: counted(4, 4) }]) {
    assert.equal(advice(measure(input), today, even.due), undefined);
  }
});

test("S10 discrete daily suggestions count one-offs including legacy actions and always round up", () => {
  const tasks = counted(0, 5);
  const read = () => advice(measure({ tasks }), today, even.due);
  assert.deepEqual(read(), { amount: 5, left: 4, daily: 2 });
  tasks.push({ ...open, role: "action" });
  assert.deepEqual(read(), { amount: 6, left: 4, daily: 2 });
  tasks[0].status = "done";
  assert.deepEqual(read(), { amount: 5, left: 4, daily: 2 });
  tasks.splice(2, 3);
  assert.deepEqual(read(), { amount: 2, left: 4, daily: 1 });
});

test("S10 calendar wakes at the next local midnight without a single linked task, including DST", () => {
  const clock = actionClock([], "America/New_York", Date.parse("2027-03-14T05:30Z"), true);
  assert.equal(clock.wake, Date.parse("2027-03-15T04:00Z"));
  assert.equal(check({ ...even, start: "2027-03-13", due: "2027-03-16" }, { day: "2027-03-15" }).time.percent, 50);
});
