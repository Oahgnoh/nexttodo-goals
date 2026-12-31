import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, progressOf, reopenGoal, transition } from "../src/goals.ts";
import { healthOf } from "../src/health.ts";
import { dailyHistory } from "../src/history.ts";
import { groupLinks, inputsFor } from "../src/links.ts";
import { activityOf, reviewExport, reviewOf, reviewPeriod } from "../src/review.ts";
import { reviewKey, reviewNotes } from "../src/review-note.ts";

const today = "2027-01-03", at = Date.parse("2027-01-03T20:00:00+08:00");
const week = reviewPeriod("week", today, "monday");
const goal = id => createGoal(id, { name: `目标 ${id}`, description: "not exported", start: null,
  due: null, icon: null, color: null, progress: { kind: "tasks" } }, 100);
const task = (id, day = today) => ({ id, title: `private-title:${id}`, status: "done", repeating: false, doneAt: Date.parse(`${day}T08:00Z`) });
const link = (taskId, goalId = "g", role = "count") => ({ taskId, role, goalId, resultId: null, linkedAt: 100 });
function board(parent = goal("g"), tasks = []) {
  return { goals: [parent], tasks: new Map(tasks.map(row => [row.id, row])), byGoal: groupLinks(tasks.map(row => link(row.id, parent.id))),
    incomplete: new Set(), deleted: new Set(), readError: false, invalid: 0, clock: { day: today }, at,
    calendar: { today, weekStart: "monday" }, zone: "Asia/Shanghai" };
}
const report = source => reviewOf(source, week);
const json = (source, scope = "all", journal) => JSON.parse(JSON.stringify(reviewExport(report(source), scope, journal, "0.17.0")));

test("S17 host calendar weeks include both years, Sunday start, leap day and full years without UTC drift", () => {
  assert.deepEqual(week, { unit: "week", from: "2026-12-28", to: "2027-01-03" });
  assert.deepEqual(reviewPeriod("week", "2027-01-01", "sunday"), { unit: "week", from: "2026-12-27", to: "2027-01-02" });
  assert.equal(reviewPeriod("week", today, "sunday").from, today);
  assert.equal(reviewPeriod("month", "2028-02-17", "monday").to, "2028-02-29");
  assert.deepEqual(reviewPeriod("year", "2024-02-29", "monday"), { unit: "year", from: "2024-01-01", to: "2024-12-31" });
  assert.throws(() => reviewPeriod("year", "2026-02-29", "sunday"), RangeError);
});

test("S17 daily rows exactly match S16 dated one-offs; one goal, two days, three tasks", () => {
  const source = board(goal("g"), [task("before", "2026-12-27"), task("a", week.from), task("b"), task("c"),
    { ...task("undone"), status: "ready" }, task("future", "2027-01-04")]);
  const before = structuredClone(source);
  const result = report(source);
  assert.equal(result.withRecords, 1);
  assert.equal(result.days, 2);
  const actual = result.active[0].series;
  const expected = dailyHistory(source.goals[0], source).points.filter(p => p.day >= week.from && p.day <= week.to)
    .map(p => ({ day: p.day, value: p.value }));
  assert.deepEqual(actual, [{ kind: "tasks", value: 3, days: expected }]);
  assert.deepEqual(expected, [{ day: week.from, value: 1 }, { day: today, value: 2 }]);
  assert.deepEqual(activityOf(result, today).map(day => day.count), [1, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(source, before);
  source.tasks.get("c").status = "ready";
  assert.equal(report(source).active[0].series[0].value, 2);
});

test("S17 achievement uses retained confirmation, not the scoring threshold, archive time or current goal health", () => {
  const original = goal("g"), rows = [task("a", week.from)];
  const source = board(original, rows);
  const input = inputsFor("g", source);
  assert.equal(report(source).completed, 0);
  source.goals[0] = transition(original, "archive", at, input);
  assert.equal(report(source).completed, 0);
  const confirmed = completeGoal(original, Date.parse("2026-12-27T16:00Z"), input);
  source.goals[0] = transition(confirmed, "archive", at);
  assert.equal(report(source).active[0].completedOn, week.from);
  source.zone = "America/Los_Angeles";
  assert.equal(report(source).completed, 0);
  assert.equal(report(source).withRecords, 1);
  source.zone = "Asia/Shanghai";
  source.goals[0] = reopenGoal(confirmed, at);
  assert.equal(report(source).completed, 0);
});

test("S17 impossible timestamps become missing data, never a JSON null or invented day", () => {
  const source = board(goal("g"), [NaN, Number.MAX_VALUE, -1].map((doneAt, i) => ({ ...task(`bad-${i}`), doneAt })));
  assert.deepEqual(dailyHistory(source.goals[0], source), { points: [], incomplete: true });
  const data = json(source);
  assert.deepEqual(data.goals, []);
  assert.ok(data.missing.includes("incomplete_sources"));
  assert.doesNotMatch(JSON.stringify(data), /bad-|null/);
});

test("S17 real-time stalls use S10; past gaps ignore later records and are not historical health scores", () => {
  const open = { id: "open", status: "waiting", repeating: false };
  const source = board(goal("g"), [task("a", "2026-12-26"), open]);
  const g = source.goals[0];
  const health = healthOf(g, progressOf(g, inputsFor(g.id, source)), source);
  assert.equal(report(source).gaps[0].idle, health.stalled.days);
  assert.equal(health.stalled.days, 7);
  assert.deepEqual(json(source).goals, []); // No activity within this week.
  source.tasks.set("a", task("a", "2026-12-27"));
  assert.deepEqual(report(source).gaps, []);
  source.tasks.set("a", task("a", "2026-12-24"));
  source.tasks.set("c", task("c"));
  source.byGoal = groupLinks([link("a"), link("c"), link("open")]);
  const past = reviewOf(source, reviewPeriod("month", "2026-12-31", "monday"));
  assert.equal(past.current, false);
  assert.equal(past.gaps[0].idle, 7);
  assert.equal(report(source).gaps.length, 0);
  source.byGoal.clear();
  assert.deepEqual(report(source).gaps, []);
  source.byGoal = groupLinks([link("a"), link("open")]);
  source.goals[0] = transition(g, "pause", at);
  assert.deepEqual(report(source).gaps, []);
});

test("S17 native records use actual done day; inaccessible links remove unverifiable series", () => {
  const source = board(goal("g"), [{ ...task("secret-id", week.from), due: "2026-11-01" }, task("b"), task("old", "2026-12-01"),
    { ...task("repeat"), repeating: true }, task("action")]);
  const links = [link("secret-id"), link("b"), link("old"), link("repeat"), link("action", "g", "action")];
  source.byGoal = groupLinks(links);
  assert.deepEqual(json(source).goals[0].series, [{ kind: "tasks", value: 2, days: [{ day: week.from, value: 1 }, { day: today, value: 1 }] }]);
  assert.doesNotMatch(JSON.stringify(json(source)), /secret-id|private-title|2026-11-01|2026-12-01/);
  source.byGoal = groupLinks([...links, link("hidden")]);
  assert.deepEqual(json(source).goals, []);
  assert.ok(json(source).missing.includes("incomplete_sources"));
  assert.throws(() => json(source, "goal:g"), RangeError);
  source.deleted.add("hidden");
  assert.equal(json(source).goals[0].series[0].value, 2);
});

test("S17 only dated one-offs and in-range data are projected; no foreign fields or journal in one goal", () => {
  const source = board(goal("g"));
  source.tasks.set("task", { id: "task", title: "native-title", status: "done", doneAt: at, repeating: false });
  source.byGoal = groupLinks([link("task"), link("b", "other")]);
  source.goals.push(goal("other"));
  source.tasks.set("b", task("b"));
  const journal = { version: 1, note: "private reflection\n\"字\"", step: "next step" };
  const all = json(source, "all", journal);
  assert.deepEqual(all.goals.map(g => g.series[0].kind), ["tasks", "tasks"]);
  assert.deepEqual(Object.keys(all.basis), ["range", "tasks", "completedOn", "omitted"]);
  assert.equal(all.review.note, journal.note);
  assert.equal(all.weekStart, "monday");
  assert.equal(all.timeZone, "Asia/Shanghai");
  const single = json(source, "goal:g", journal);
  assert.equal(single.goals.length, 1);
  assert.doesNotMatch(JSON.stringify(single), /private reflection|next step|other|not exported|native-title|private-title/);
  source.tasks.get("task").doneAt = undefined;
  assert.ok(json(source).missing.includes("incomplete_sources"));
  assert.equal(json(source, "goal:other").missing.length, 0);
  source.tasks.get("b").status = "waiting";
  assert.deepEqual(json(source).goals, []);
});

function memory() {
  const db = new Map();
  const actions = [];
  const storage = { get: async key => db.get(key), set: async (key, value) => { actions.push("set"); db.set(key, value); },
    remove: async key => { actions.push("remove"); db.delete(key); } };
  return { db, actions, storage, ...reviewNotes(storage) };
}

test("S17 journals are independent even on a shared start date, retry-safe on lost acknowledgement, and cleared only explicitly", async () => {
  const mem = memory();
  const year = reviewPeriod("year", today, "monday"), month = reviewPeriod("month", today, "monday");
  const write = mem.storage.set;
  mem.storage.set = async (...args) => { await write(...args); throw Error("lost"); };
  await assert.rejects(mem.save(year, undefined, "年度", "明年"), /lost/);
  mem.storage.set = write;
  const first = await mem.save(year, undefined, "年度", "明年");
  assert.deepEqual(mem.actions, ["set"]);
  await mem.save(month, undefined, "", "月计划");
  assert.equal(mem.db.size, 2);
  assert.deepEqual(await mem.read(year), first);
  await mem.save(year, first, "", "");
  assert.equal(await mem.read(year), undefined);
  assert.equal((await mem.read(month)).step, "月计划");
  assert.deepEqual(mem.actions, ["set", "set", "remove"]);
});

test("S17 invalid stored notes, stale edits, duplicate submissions, excessive input and throttling never overwrite valid data", async () => {
  const mem = memory();
  const key = reviewKey(week);
  mem.db.set(key, { version: 2, note: "future", step: "keep" });
  assert.equal(await mem.read(week), null);
  await assert.rejects(mem.save(week, undefined, "x", "y"), { code: "conflict" });
  assert.ok(json(board(), "all", null).missing.includes("unreadable_review"));
  mem.db.clear();
  await assert.rejects(mem.save(week, undefined, "a".repeat(401), ""), { code: "invalid" });
  await assert.rejects(mem.save(week, undefined, "", "b".repeat(201)), { code: "invalid" });
  const first = mem.save(week, undefined, "first", "");
  await assert.rejects(mem.save(week, undefined, "second", ""), { code: "too_fast" });
  const before = await first;
  await assert.rejects(mem.save(week, undefined, "stale", ""), { code: "conflict" });
  let calls = 0;
  mem.storage.set = async () => { calls++; throw { code: "too_fast" }; };
  for (let i = 0; i < 2; i++) await assert.rejects(mem.save(week, before, "update", ""), { code: "too_fast" });
  assert.equal(calls, 1);
  assert.deepEqual(await mem.read(week), before);
  assert.deepEqual(mem.actions, ["set"]);
});
