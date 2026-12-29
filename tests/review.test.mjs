import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, progressOf, reopenGoal, transition } from "../src/goals.ts";
import { healthOf } from "../src/health.ts";
import { dailyHistory, seriesFor } from "../src/history.ts";
import { groupLinks, inputsFor } from "../src/links.ts";
import { completionRecords } from "../src/periods.ts";
import { reviewExport, reviewOf, reviewPeriod } from "../src/review.ts";
import { reviewKey, reviewNotes } from "../src/review-note.ts";

const today = "2027-01-03", at = Date.parse("2027-01-03T12:00:00+08:00");
const week = reviewPeriod("week", today, "monday");
const sum = { kind: "sum", start: 5, target: 500, unit: "页" };
const latest = { kind: "latest", start: 80, target: 70, unit: "kg" };
const frequency = { kind: "frequency", by: "times", target: 50, period: { unit: "week", target: 4 } };
const goal = (id, progress = sum) => createGoal(id, { name: `目标 ${id}`, description: "not exported", start: null,
  due: null, icon: null, color: null, progress }, 100);
const entry = (id, day, value, resultId = null) => ({ id, goalId: "g", resultId, day, value, kind: resultId === "l" ? "latest" : "sum",
  at: Date.parse(`${day}T00:00Z`), time: "08:00", revoked: false, note: "sensitive entry note" });
const link = (taskId, role = "count") => ({ taskId, role, goalId: "g", resultId: null, linkedAt: 100 });
function board(parent = goal("g"), entries = []) {
  return { goals: [parent], results: new Map(), entries: new Map([["g", entries]]), tasks: new Map(), byGoal: new Map(),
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

test("S17 daily rows exactly match S16 deltas and winning readings for independent results; one goal, two days", () => {
  const source = board(goal("g", { kind: "results" }), [entry("before", "2026-12-27", 55, "s"),
    entry("a", week.from, .1, "s"), entry("b", today, .2, "s"), entry("old", week.from, 78, "l"),
    entry("y", today, 74, "l"), entry("z", today, 75, "l"), { ...entry("revoked", today, 111, "s"), revoked: true },
    entry("future", "2027-01-04", 3, "s")]);
  const children = [sum, latest].map((progress, i) => ({ goalId: "g", id: i ? "l" : "s", title: `r${i}`, progress }));
  source.results.set("g", children);
  const before = structuredClone(source);
  const result = report(source);
  assert.equal(result.withRecords, 1);
  assert.equal(result.days, 2);
  const actual = result.active[0].series;
  assert.deepEqual(actual.map(s => s.value), [.3, 75]);
  const expected = seriesFor(source.goals[0], children).map(series => dailyHistory(source.goals[0], series, source).points
    .filter(p => p.day >= week.from && p.day <= week.to).map(p => ({ day: p.day, value: p.delta ?? p.value })));
  assert.deepEqual(actual.map(s => s.days), expected);
  assert.deepEqual(source, before);
  source.entries.get("g").find(e => e.id === "z").revoked = true;
  assert.equal(report(source).active[0].series[1].value, 74);
});

test("S17 achievement uses retained confirmation, not the scoring threshold, archive time or current goal health", () => {
  const original = goal("g"), rows = [entry("a", week.from, 495)];
  const source = board(original, rows);
  const input = inputsFor("g", source);
  assert.equal(report(source).completed, 0);
  source.goals[0] = transition(original, "archive", at, [], input);
  assert.equal(report(source).completed, 0);
  const confirmed = completeGoal(original, [], Date.parse("2026-12-27T16:00Z"), input);
  source.goals[0] = transition(confirmed, "archive", at);
  assert.equal(report(source).active[0].completedOn, week.from);
  source.zone = "America/Los_Angeles";
  assert.equal(report(source).completed, 0);
  assert.equal(report(source).withRecords, 1);
  source.zone = "Asia/Shanghai";
  source.goals[0] = reopenGoal(confirmed, at);
  assert.equal(report(source).completed, 0);
});

test("S17 finite daily values whose period addition overflows become a missing series, never a JSON null", () => {
  const source = board(goal("g", { ...sum, start: -Number.MAX_VALUE }), [
    entry("a", week.from, Number.MAX_VALUE), entry("b", today, Number.MAX_VALUE),
  ]);
  assert.equal(dailyHistory(source.goals[0], seriesFor(source.goals[0], [])[0], source).points.length, 2);
  const data = json(source);
  assert.deepEqual(data.goals, []);
  assert.ok(data.missing.includes("incomplete_sources"));
});

test("S17 real-time stalls use S10; past gaps ignore later records and are not historical health scores", () => {
  const source = board(goal("g"), [entry("a", "2026-12-26", 10)]);
  const g = source.goals[0];
  const health = healthOf(g, progressOf(g, [], inputsFor(g.id, source)), source);
  assert.equal(report(source).gaps[0].idle, health.stalled.days);
  assert.equal(health.stalled.days, 7);
  assert.deepEqual(json(source).goals, []); // No activity within this week.
  source.entries.get("g")[0] = entry("a", "2026-12-27", 10);
  assert.deepEqual(report(source).gaps, []);
  source.entries.set("g", [entry("b", "2026-12-24", 1), entry("c", today, 1)]);
  const past = reviewOf(source, reviewPeriod("month", "2026-12-31", "monday"));
  assert.equal(past.current, false);
  assert.equal(past.gaps[0].idle, 7);
  assert.equal(report(source).gaps.length, 0);
  source.entries.clear();
  assert.deepEqual(report(source).gaps, []);
  source.entries.set("g", [entry("b", "2026-12-24", 1)]);
  source.goals[0] = transition(g, "pause", at);
  assert.deepEqual(report(source).gaps, []);
});

test("S17 native records use done day, deduplication and distinct days; inaccessible links remove unverifiable series", () => {
  const source = board(goal("g", frequency));
  const base = { task_id: "secret-id", due: "2026-11-01", done: week.from, again: 0 };
  const rows = completionRecords([base, base, { ...base, again: 1 }, { ...base, again: 2, deleted: true },
    { ...base, again: 3, done: today }, { ...base, again: 4, done: "2026-12-01" }], new Set([base.task_id])).get(base.task_id);
  source.tasks.set(base.task_id, { id: base.task_id, title: "private-title", status: "ready", occurrences: rows,
    repeating: true, completionDays: rows.map(row => row.done) });
  source.byGoal = groupLinks([link(base.task_id)]);
  assert.equal(json(source).goals[0].series[0].value, 3);
  source.goals[0] = goal("g", { ...frequency, by: "days" });
  assert.equal(json(source).goals[0].series[0].value, 2);
  assert.doesNotMatch(JSON.stringify(json(source)), /secret-id|private-title|2026-11-01|2026-12-01/);
  source.byGoal = groupLinks([link(base.task_id), link("hidden")]);
  assert.deepEqual(json(source).goals, []);
  assert.ok(json(source).missing.includes("incomplete_sources"));
  assert.throws(() => json(source, "goal:g"), RangeError);
  source.deleted.add("hidden");
  assert.equal(json(source).goals[0].series[0].value, 2);
});

test("S17 only dated one-offs, retained milestones and in-range data are projected; no foreign fields or journal in one goal", () => {
  const source = board(goal("g", { kind: "tasks" }));
  source.tasks.set("task", { id: "task", title: "native-title", status: "done", doneAt: at, repeating: false });
  source.byGoal = groupLinks([link("task")]);
  source.goals.push(goal("other", { kind: "results" }));
  source.results.set("other", [{ id: "m", goalId: "other", title: "milestone-title", progress: { kind: "milestone", doneAt: at } }]);
  const journal = { version: 1, note: "private reflection\n\"字\"", step: "next step" };
  const all = json(source, "all", journal);
  assert.deepEqual(all.goals.map(g => g.series[0].kind), ["tasks", "milestone"]);
  assert.equal(all.review.note, journal.note);
  assert.equal(all.weekStart, "monday");
  assert.equal(all.timeZone, "Asia/Shanghai");
  const single = json(source, "goal:g", journal);
  assert.equal(single.goals.length, 1);
  assert.doesNotMatch(JSON.stringify(single), /private reflection|next step|other|not exported|native-title|milestone-title/);
  source.tasks.get("task").doneAt = undefined;
  assert.ok(json(source).missing.includes("incomplete_sources"));
  assert.equal(json(source, "goal:other").missing.length, 0);
  source.results.get("other")[0].progress.doneAt = null;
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
