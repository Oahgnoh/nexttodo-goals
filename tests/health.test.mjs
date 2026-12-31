import assert from "node:assert/strict";
import test from "node:test";
import { createGoal, decodeGoal, editGoal, progressOf, transition } from "../src/goals.ts";
import { advice, healthOf } from "../src/health.ts";
import { healthStrings, healthSummary } from "../src/health-view.ts";
import { groupLinks, inputsFor, taskView } from "../src/links.ts";
import { actionClock } from "../src/next.ts";
import { measure } from "../src/progress.ts";

const zone = "Asia/Shanghai";
const at = day => Date.parse(`${day}T12:00:00+08:00`);
const today = "2027-02-01";
const km = { kind: "sum", start: 0, target: 100, unit: "km" };
const base = createGoal("g", { name: "Run", description: "", start: "2027-01-26", due: "2027-02-04",
  icon: null, color: null, progress: km }, at("2027-01-01"));
const even = editGoal(base, { ...base, evenPace: true }, at("2027-01-02"));
const entry = (value, day = today, id = day) => ({ id, resultId: null, value, at: at(day) });
function check(goal = even, { day = today, rows = [], results = [], tasks = [], links = [], incomplete = false } = {}) {
  const source = { ...actionClock([], zone, at(day), true), entries: new Map([[goal.id, rows]]),
    tasks: new Map(tasks.map(row => [row.id, taskView(row)])), byGoal: groupLinks(links),
    incomplete: new Set(incomplete ? [goal.id] : []), deleted: new Set() };
  const view = progressOf(goal, results, inputsFor(goal.id, source));
  return healthOf(goal, view, source);
}

test("UI02 regular cards select one warning without changing the full health assessment", () => {
  const behind = check(even, { rows: [entry(40)] });
  const combined = { ...behind, near: 2, stalled: { since: "2027-01-10", days: 7 }, dueMilestones: new Set(["a", "b"]) };
  const notice = patch => healthSummary(healthStrings.zh, { ...combined, ...patch });
  assert.deepEqual(notice({ phase: "overdue" }), { tone: "error", symbol: "clock", text: "已逾期" });
  assert.equal(notice({}).text, "2 个子目标到期未完成");
  const dueMilestones = new Set();
  assert.equal(notice({ dueMilestones, near: 1 }).text, "今天截止");
  assert.equal(notice({ dueMilestones }).text, "临近截止");
  assert.equal(notice({ dueMilestones, near: undefined }).text, "进度落后");
  assert.equal(Number(behind.comparison.points.toFixed(2)), -20);
  assert.equal(notice({ dueMilestones, near: undefined, comparison: undefined }).text, "停滞");
  assert.equal(healthSummary(healthStrings.en, behind).tone, "warn");
  assert.equal(healthSummary(healthStrings.en, check(even, { rows: [entry(60)] })), undefined);
  assert.deepEqual([combined.dueMilestones.size, combined.near, combined.comparison.status, combined.stalled.days], [2, 2, "behind", 7]);
});

test("S10 opt in explicitly, retain the preference on rename, reject malformed preferences", () => {
  assert.equal(check(decodeGoal(base, "g")).comparison, undefined);
  assert.equal(check(base).time, undefined);
  assert.equal(editGoal(even, { ...base, name: "new" }, at(today)).evenPace, true);
  assert.equal(check(editGoal(even, { ...base, evenPace: false }, at(today))).comparison, undefined);
  assert.equal(decodeGoal({ ...base, evenPace: "yes" }, "g"), undefined);
  assert.equal(decodeGoal({ ...base, progress: { ...km, wholeUnits: "no" } }, "g"), undefined);
});

test("S10 40% vs 60% is 20 points behind across months; compare before rounding and include ±10", () => {
  const compare = value => check(even, { rows: [entry(value)] }).comparison;
  assert.deepEqual(check().time, { elapsed: 6, total: 10, percent: 60 });
  assert.equal(compare(40).status, "behind");
  assert.ok(Math.abs(compare(40).points + 20) < 1e-10);
  for (const [value, status] of [[49.99, "behind"], [50, "onTrack"], [60, "onTrack"], [70, "onTrack"], [70.01, "ahead"]]) {
    assert.equal(compare(value).status, status);
  }
  // 0.4 - 0.3 is slightly above 0.1 in binary.
  assert.equal(check(even, { day: "2027-01-29", rows: [entry(40, "2027-01-29")] }).comparison.status, "onTrack");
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

test("S10 quiet for paused, frozen, achieved, unset, incomplete and lost scopes", () => {
  for (const action of ["pause", "archive"]) assert.equal(check(transition(even, action, at(today))), undefined);
  assert.equal(check(even, { rows: [entry(105)] }), undefined);
  for (const progress of [null, { kind: "tasks" }, { kind: "results" }]) assert.equal(check({ ...even, progress }), undefined);
  assert.equal(check(even, { incomplete: true }), undefined);
  assert.equal(check(even, { links: [{ taskId: "lost", goalId: "g", role: "action", resultId: null }] }), undefined);
  const empty = { id: "t", goalId: "g", progress: { kind: "tasks" } };
  assert.equal(check({ ...even, progress: { kind: "results" } }, { results: [empty] }), undefined);
});

test("S10 only unmet milestones at their own deadlines flag a staged project", () => {
  const goal = { ...base, progress: { kind: "results" } };
  const stage = (id, due, doneAt = null) => ({ id, goalId: "g", due, progress: { kind: "milestone", doneAt } });
  const results = [stage("early", "2027-01-31"), stage("now", today), stage("open", null), stage("next", "2027-02-02"),
    stage("done", today, at(today)), { id: "measure", goalId: "g", due: today, progress: km }];
  const h = check(goal, { results });
  assert.equal(h.comparison, undefined);
  assert.deepEqual([...h.dueMilestones], ["early", "now"]);
  assert.equal(check(goal, { results, day: "2027-01-30" }).dueMilestones.size, 0);
  results[0].progress.doneAt = at(today);
  assert.deepEqual([...check(goal, { results }).dueMilestones], ["now"]);
});

test("S10 7 full idle calendar days require a gain, not creation, edits, undone or future entries", () => {
  const goal = editGoal(base, { ...base, start: null, due: null, name: "Renamed" }, at(today));
  const old = entry(20, "2027-01-24");
  const idle = (...rows) => check(goal, { rows }).stalled;
  assert.equal(idle(), undefined);
  assert.equal(idle(entry(20, "2027-01-25")), undefined);
  assert.deepEqual(idle(old, { ...entry(5), revoked: true }), { since: "2027-01-24", days: 7 });
  assert.equal(idle(old, entry(3)), undefined);
  assert.equal(idle(old, entry(3, "2027-02-02")), undefined);
  assert.equal(check(even, { rows: [old] }).stalled, undefined, "only six days since the start");
  assert.equal(idle({ ...old, at: Date.parse("2027-01-24T16:00:00Z") }), undefined, "already the 25th in Shanghai");
});

test("S10 a reading must move toward the target; tie-break by ID, ignore regressions", () => {
  const goal = { ...base, start: null, progress: { kind: "latest", start: 80, target: 70, unit: "kg" } };
  const readings = [entry(75, "2027-01-24"), entry(75, "2027-01-26"), entry(74, today, "a"), entry(77, today, "z")];
  assert.equal(check(goal, { rows: readings }).stalled.days, 7);
  readings.at(-1).revoked = true;
  assert.equal(check(goal, { rows: readings }).stalled, undefined);
});

test("S10 combine gains from scored tasks, manual milestones and numeric children without counting actions", () => {
  const goal = { ...base, start: null, progress: { kind: "results" } };
  const results = [{ id: "count", goalId: "g", progress: { kind: "tasks" } },
    { id: "sum", goalId: "g", progress: km }, { id: "m", goalId: "g", progress: { kind: "milestone", doneAt: at("2027-01-20") } }];
  const tasks = [{ id: "a", status: "done", done_at: at("2027-01-24") }, { id: "b", status: "done", done_at: at(today) },
    { id: "c", status: "dropped", done_at: at(today) }, { id: "d", status: "done", due: { repeat: {} }, done_at: at(today) }];
  const links = tasks.map(({ id }) => ({ taskId: id, goalId: "g", resultId: "count", role: id === "b" ? "action" : "count" }));
  const rows = [{ ...entry(5, "2027-01-21"), resultId: "sum" }];
  const h = () => check(goal, { results, tasks, links, rows }).stalled;
  assert.equal(h().days, 7);
  tasks[0].done_at = null;
  assert.equal(h(), undefined, "missing completion time");
  tasks[0].status = "waiting";
  assert.equal(h().days, 10);
  results[2].progress.doneAt = at(today);
  assert.equal(h(), undefined);
});

test("S10 36 km over 9 days = 4/day; use earliest deadline, no made-up date or mixed units", () => {
  const score = measure(km, { entries: [entry(64)] });
  const split = (due, child) => advice(km, score, "2027-01-27", due, child);
  assert.deepEqual(split(even.due), { amount: 36, left: 9, daily: 4, whole: false, decrease: false });
  assert.equal(split(even.due, "2027-01-28").daily, 18);
  assert.equal(split(even.due, "2027-02-05").daily, 4);
  assert.equal(split(null, "2027-01-27").daily, 36);
  for (const due of [null, "2027-01-26"]) assert.equal(split(due).daily, null);
  for (const kind of ["milestone", "results"]) assert.equal(advice({ kind }, score, today, even.due), undefined);
  assert.equal(advice(km, measure(km, { incomplete: true }), today, even.due), undefined);
  assert.equal(advice(km, measure(km, { entries: [entry(110)] }), today, even.due), undefined);
});

test("S10 discrete units round up, decimals and downward readings preserve direction and magnitude", () => {
  const mode = { kind: "tasks" };
  const tasks = Array.from({ length: 5 }, (_, i) => ({ id: String(i), status: "waiting", role: "count" }));
  assert.equal(advice(mode, measure(mode, { tasks }), today, even.due).daily, 2);
  const score = measure(km, { entries: [entry(95)] });
  assert.equal(advice(km, score, today, even.due).daily, 1.25);
  assert.equal(advice({ ...km, wholeUnits: true }, score, today, even.due).daily, 2);
  const down = { kind: "latest", start: 1, target: 0.1, unit: "kg" };
  const current = measure(down, { entries: [entry(0.3)] });
  assert.deepEqual(advice(down, current, today, even.due), { amount: 0.2, left: 4, daily: 0.05, whole: false, decrease: true });
  const extreme = { ...down, start: Number.MAX_VALUE, target: -Number.MAX_VALUE };
  assert.equal(advice(extreme, measure(extreme), today, even.due), undefined);
});

test("S10 calendar wakes at the next local midnight without a single linked task, including DST", () => {
  const clock = actionClock([], "America/New_York", Date.parse("2027-03-14T05:30Z"), true);
  assert.equal(clock.wake, Date.parse("2027-03-15T04:00Z"));
  assert.equal(check({ ...even, start: "2027-03-13", due: "2027-03-16" }, { day: "2027-03-15" }).time.percent, 50);
});
