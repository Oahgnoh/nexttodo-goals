import assert from "node:assert/strict";
import test from "node:test";
import { createGoal, goalStore } from "../src/goals.ts";
import { dailyHistory, historyWindow, plot } from "../src/history.ts";
import { completionRecords, shiftDay } from "../src/periods.ts";
import { groupLinks, taskView } from "../src/links.ts";

const today = "2028-03-01", now = Date.parse("2028-03-01T12:00:00+08:00");
const sum = { kind: "sum", unit: "页", start: 10, target: 300 };
const latest = { kind: "latest", unit: "kg", start: 80, target: 70 };
const repeat = { kind: "frequency", by: "times", target: 100, period: { unit: "week", target: 3 } };
const tasks = { kind: "tasks" };
const goal = createGoal("g", { name: "测试", start: null, due: null, color: null, icon: null, description: "", progress: sum }, now);
const entry = (id, day, value, time = "09:00") => ({ version: 1, id, day, time, value, at: Date.parse(`${day}T${time}:00+08:00`),
  goalId: "g", resultId: null, kind: "sum", note: "", revoked: false, createdAt: now, updatedAt: now });
const link = (taskId, role = "count", resultId = null) => ({ version: 1, taskId, role, goalId: "g", resultId, linkedAt: now });
const occurrence = (task_id, done, again = 0) => ({ task_id, done, due: "2027-12-01", again });
function board(entries = [], links = [], visible = []) {
  return { clock: { day: today }, zone: "Asia/Shanghai", at: now, deleted: new Set(), incomplete: new Set(),
    entries: new Map([["g", entries]]), byGoal: groupLinks(links), tasks: new Map(visible.map(task => [task.id, task])) };
}
const history = (mode, source, id = null) => dailyHistory(goal, { id, title: "验收", mode }, source);
const values = result => result.points.map(p => [p.day, p.value]);
const days = (mode, source, id) => values(history(mode, source, id));

test("S16 cumulative days retain the baseline, same-day amounts and earlier totals across a leap-month boundary", () => {
  const source = board([entry("b", today, 90), entry("a", "2028-02-29", 60), entry("c", today, 5), entry("d", "2027-12-31", 25)]);
  const { points } = history(sum, source);
  assert.deepEqual(points.map(p => [p.day, p.delta, p.value]), [["2027-12-31", 25, 35], ["2028-02-29", 60, 95], [today, 95, 190]]);
  const week = historyWindow(points, today, 7);
  assert.deepEqual([week.from, week.to, week.visible.map(p => p.value)], ["2028-02-24", today, [95, 190]]);
  assert.equal(historyWindow(points, today, 30).from, "2028-02-01");
  assert.equal(historyWindow(points, today, 90).from, "2027-12-03");
  assert.equal(historyWindow(points, today, "all").from, "2027-12-31");
  assert.equal(historyWindow(points, "2029-01-01", 7).visible.length, 0);
});

test("S16 edits move one dated contribution, revoke and restore without mutating the input or rounding early", () => {
  const a = entry("a", "2028-01-31", .1), b = entry("b", "2028-02-01", .2);
  const source = board([b, a]), copy = structuredClone(source);
  assert.deepEqual(days(sum, source), [[a.day, 10.1], [b.day, 10.3]]);
  assert.deepEqual(source, copy);
  source.entries.set("g", [a, entry("b", a.day, .4)]);
  assert.deepEqual(days(sum, source), [[a.day, 10.5]]);
  source.entries.set("g", [a, { ...b, revoked: true }]);
  assert.deepEqual(days(sum, source), [[a.day, 10.1]]);
  source.entries.set("g", [a, b]);
  assert.deepEqual(days(sum, source), [[a.day, 10.1], [b.day, 10.3]]);
});

test("S16 latest is not a sum: backfill, tied instants, descending values and retraction reveal the previous reading", () => {
  const reading = (...args) => ({ ...entry(...args), kind: "latest" });
  const a = reading("a", today, 76), b = reading("b", today, 75), backfill = reading("c", "2028-02-29", 78);
  const earlier = reading("z", today, 77, "07:00");
  const rows = [a, earlier, b, backfill];
  for (const order of [rows, rows.toReversed()]) {
    const result = history(latest, board(order));
    assert.deepEqual(values(result), [[backfill.day, 78], [today, 75]]);
    assert.deepEqual(result.points[1].sources.map(s => s.entry.id), ["b", "a", "z"]);
    assert.equal(result.points[1].delta, undefined);
  }
  assert.deepEqual(days(latest, board([a, { ...b, revoked: true }, earlier])), [[today, 76]]);
});

test("S16 only the chosen result contributes; changing denominators, weights or target cannot invent history", () => {
  const source = board([{ ...entry("a", today, 60), resultId: "x" }, { ...entry("b", today, 90), resultId: "y" }]);
  const trace = history(sum, source, "x");
  const changed = { ...goal, progress: { kind: "results", weights: { x: 70, y: 30 } } };
  assert.deepEqual(dailyHistory(changed, { id: "x", mode: { ...sum, target: 180 } }, source), trace);
  assert.deepEqual(values(trace), [[today, 70]]);
  assert.deepEqual(days(sum, source, "y"), [[today, 100]]);
  assert.deepEqual(days(sum, source), []);
  assert.doesNotMatch(JSON.stringify(trace), /percent|ratio|weight|target/);
});

test("S16 linked repeats use actual done dates and retain each occurrence identity; tombstones win and days deduplicate across tasks", () => {
  const a = occurrence("a", "2027-12-31"), b = occurrence("b", "2027-12-31"), c = occurrence("a", "2028-01-01", 1);
  function snapshot(rows) {
    const groups = completionRecords(rows, new Set(["a", "b"]));
    return board([], [link("a"), link("b"), link("other", "action")], ["a", "b"].map(id =>
      ({ id, title: id, status: "done", completions: 900, occurrences: groups.get(id) })));
  }
  const source = snapshot([c, a, b, a, occurrence("other", today)]);
  assert.deepEqual(days(repeat, source), [[a.done, 2], [c.done, 1]]);
  assert.deepEqual(days({ ...repeat, by: "days" }, source), [[a.done, 1], [c.done, 1]]);
  assert.deepEqual(history(repeat, source).points[1].sources[0].row, { done: c.done, due: c.due, again: 1 });
  assert.deepEqual(days(repeat, snapshot([{ ...a, deleted: true }, a, b, { ...c, done: today }])), [[b.done, 1], [today, 1]]);
  for (const invalid of [{ ...a, done: today }, { ...a, again: -1 }, { ...a, done: "2028-02-30" }]) {
    assert.deepEqual(history(repeat, snapshot([a, b, invalid])), { incomplete: true, points: [] });
  }
});

test("S16 count only attributable one-off completions and re-date timestamps, not saved entry days, across zones", () => {
  const at = Date.parse("2027-12-31T16:01Z");
  const done = (id, more = {}) => taskView({ id, title: id, done_at: at, status: "done", ...more });
  const source = board([entry("e", "2028-01-01", 2)], [link("a"), link("b"), link("c"), link("d"), link("e", "action"), link("f", "count", "x")],
    [done("a"), done("b", { status: "dropped" }), done("c", { due: { repeat: {} } }), done("d", { status: "ready" }), done("e"), done("f")]);
  assert.deepEqual(days(tasks, source), [["2028-01-01", 1]]);
  assert.equal(history(tasks, source).points[0].sources[0].time, "00:01");
  source.zone = "America/Los_Angeles";
  assert.deepEqual(days(tasks, source), [["2027-12-31", 1]]);
  assert.deepEqual(days(sum, source), [["2028-01-01", 12]]);
  source.tasks.set("a", done("a", { status: "ready" }));
  assert.deepEqual(days(tasks, source), []);
  assert.deepEqual(days({ kind: "milestone", doneAt: at }, source, "m"), [["2027-12-31", 1]]);
  assert.deepEqual(days({ kind: "milestone", doneAt: null }, source, "m"), []);
});

test("S16 no date, no evidence: future, missing and revoked sources do not become zeroes or synthetic events", () => {
  for (const mode of [latest, sum, repeat, tasks]) assert.deepEqual(days(mode, board()), []);
  assert.deepEqual(days(sum, board([entry("a", today, 1, "18:00"), entry("b", "2028-03-10", 2), { ...entry("c", today, 1), revoked: true }])), []);
  for (const doneAt of [undefined, NaN, -1, Number.MAX_VALUE]) {
    const result = history(tasks, board([], [link("a")], [{ id: "a", status: "done", doneAt }]));
    assert.deepEqual(result, { points: [], incomplete: true });
  }
});

test("S16 invisible counted links suppress their series; known deletions are distinct, no title retained", () => {
  const source = board([], [link("a"), link("b")], [{ id: "a", title: "private", status: "done", doneAt: now }]);
  assert.deepEqual(history(tasks, source), { points: [], incomplete: true });
  source.deleted.add("b");
  assert.deepEqual(days(tasks, source), [[today, 1]]);
  source.deleted.clear();
  source.tasks.set("b", { id: "b", status: "done", doneAt: now });
  assert.deepEqual(days(tasks, source), [[today, 2]]);
});

test("S16 existing storage decodes without writes or history keys, invalid entries do not leave a partial curve", async () => {
  const db = new Map([["goal:g", goal], ["entry:g:a", entry("a", today, 3)], ["entry:g:b", entry("b", today, 2)]]);
  const store = goalStore({ keys: async () => [...db.keys()], get: async key => db.get(key) });
  const read = async () => history(sum, { ...board(), ...await store.list() });
  assert.deepEqual(values(await read()), [[today, 15]]);
  db.set("entry:g:b", { ...db.get("entry:g:b"), id: "a" });
  assert.deepEqual(await read(), { incomplete: true, points: [] });
  assert.equal(db.size, 3);
});

test("S16 sparse chart preserves date gaps, one reading and extreme values without invalid coordinates", () => {
  const records = [entry("a", "2028-02-26", -Number.MAX_VALUE), entry("b", today, Number.MAX_VALUE)];
  const points = history(latest, board(records.map(e => ({ ...e, kind: "latest" })))).points;
  const graph = plot(historyWindow(points, today, 7), false);
  assert.deepEqual([...graph.columns.keys()], [67, 200]);
  assert.deepEqual([graph.y(graph.low), graph.y(graph.high)], [76, 4]);
  const single = plot(historyWindow(points.slice(0, 1), today, "all"), false);
  assert.deepEqual([...single.columns.keys()], [100]);
  assert.equal(single.y(single.high), 40);
});

test("S16 long numeric log retains daily increments, extrema and running values outside the viewport", t => {
  const rows = Array.from({ length: 3000 }, (_, i) => entry(`e${i}`, shiftDay(today, -i), .1));
  const source = board(rows);
  const started = performance.now();
  const { points } = history(sum, source);
  const graph = plot(historyWindow(points, today, "all"), false);
  const week = historyWindow(points, today, 7);
  const elapsed = performance.now() - started;
  t.diagnostic(`3,000 manual entries → ${points.length} daily totals → ${graph.columns.size} columns in ${elapsed.toFixed(1)} ms`);
  assert.equal(points.length, 3000);
  assert.deepEqual([graph.low, graph.high, week.visible[0].value, week.visible.at(-1).delta], [10.1, 310, 309.4, .1]);
  assert.ok(graph.columns.size <= 201 && elapsed < 3000);
  assert.equal(graph.columns.get(0).min, 10.1);
  assert.equal(graph.columns.get(200).max, 310);
  assert.ok([...graph.columns.values()].every(column => column.min < column.max));
});

test("S16 long records: deduplicate, aggregate and plot 50,000 occurrences without a dense calendar or an unbounded chart", t => {
  const rows = Array.from({ length: 50_000 }, (_, i) => occurrence("r", shiftDay(today, -(i % 5000)), i));
  const started = performance.now();
  const occurrences = completionRecords(rows, new Set(["r"])).get("r");
  const { points } = history(repeat, board([], [link("r")], [{ id: "r", title: "跑步", occurrences }]));
  const graph = plot(historyWindow(points, today, "all"), true);
  const elapsed = performance.now() - started;
  t.diagnostic(`50,000 completions → ${points.length} dates → ${graph.columns.size} columns in ${elapsed.toFixed(1)} ms`);
  assert.equal(points.length, 5000);
  assert.ok(points.every(p => p.value === 10 && p.sources.length === 10));
  assert.ok(graph.columns.size <= 201 && elapsed < 4000);
});
