import assert from "node:assert/strict";
import test from "node:test";
import { createGoal, goalStore } from "../src/goals.ts";
import { dailyHistory, historyWindow, plot, recordPage } from "../src/history.ts";
import { shiftDay } from "../src/periods.ts";
import { groupLinks, taskView } from "../src/links.ts";

const today = "2028-03-01", now = Date.parse("2028-03-01T12:00:00+08:00");
const goal = createGoal("g", { name: "测试", start: null, due: null, color: null, icon: null, description: "" }, now);
const done = (id, day = today, time = "09:00") => taskView({ id, title: id, status: "done", done_at: Date.parse(`${day}T${time}:00+08:00`) });
const link = (taskId, role = "count", goalId = "g") => ({ version: 2, taskId, role, goalId, linkedAt: now });
function board(visible = [], links = visible.map(t => link(t.id))) {
  return { clock: { day: today }, zone: "Asia/Shanghai", at: now, deleted: new Set(), incomplete: new Set(),
    byGoal: groupLinks(links), tasks: new Map(visible.map(task => [task.id, task])) };
}
const history = source => dailyHistory(goal, source);
const values = result => result.points.map(p => [p.day, p.value]);
const days = source => values(history(source));

test("S16 daily totals preserve same-day completions and earlier dates across a leap-month boundary", () => {
  const source = board([done("b"), done("a", "2028-02-29"), done("c"), done("d", "2027-12-31")]);
  const { points } = history(source);
  assert.deepEqual(values({ points }), [["2027-12-31", 1], ["2028-02-29", 1], [today, 2]]);
  const week = historyWindow(points, today, 7);
  assert.deepEqual([week.from, week.to, week.visible.map(p => p.value)], ["2028-02-24", today, [1, 2]]);
  assert.equal(historyWindow(points, today, 30).from, "2028-02-01");
  assert.equal(historyWindow(points, today, 90).from, "2027-12-03");
  assert.equal(historyWindow(points, today, "all").from, "2027-12-31");
  assert.equal(historyWindow(points, "2029-01-01", 7).visible.length, 0);
});

test("S16 a correction moves one contribution; undo and redo use the host snapshot without mutating it", () => {
  const a = done("a", "2028-01-31"), b = done("b", "2028-02-01");
  const source = board([b, a]), copy = structuredClone(source);
  assert.deepEqual(days(source), [["2028-01-31", 1], ["2028-02-01", 1]]);
  assert.deepEqual(source, copy);
  source.tasks.set("b", { ...b, doneAt: a.doneAt });
  assert.deepEqual(days(source), [["2028-01-31", 2]]);
  source.tasks.set("b", { ...b, status: "ready" });
  assert.deepEqual(days(source), [["2028-01-31", 1]]);
  source.tasks.set("b", b);
  assert.deepEqual(days(source), [["2028-01-31", 1], ["2028-02-01", 1]]);
});

test("S16 task sources sort by newest instant then ID, independent of snapshot order", () => {
  const rows = [done("b"), done("z", today, "07:00"), done("a"), done("c", "2028-02-29")];
  for (const order of [rows, rows.toReversed()]) {
    const result = history(board(order));
    assert.deepEqual(values(result), [["2028-02-29", 1], [today, 3]]);
    assert.deepEqual(result.points[1].sources.map(s => s.id), ["a", "b", "z"]);
    assert.deepEqual(result.points[1].sources.map(s => s.time), ["09:00", "09:00", "07:00"]);
  }
  assert.deepEqual(days(board(rows.slice(1, 3))), [[today, 2]]);
});

test("S16 only this goal's links contribute; an archive never invents activity or percentages", () => {
  const source = board([done("a"), done("b", "2028-02-29")], [link("a"), link("b", "count", "other")]);
  const trace = history(source);
  const frozen = { ...goal, archivedAt: now, summary: { at: now, current: 98, total: 120 } };
  assert.deepEqual(dailyHistory(frozen, source), trace);
  assert.deepEqual(values(trace), [[today, 1]]);
  assert.deepEqual(values(dailyHistory({ ...goal, id: "other" }, source)), [["2028-02-29", 1]]);
  assert.deepEqual(dailyHistory(frozen, board()), { points: [], incomplete: false });
  assert.doesNotMatch(JSON.stringify(trace), /percent|ratio|total|current/);
});

test("all goals merge same-day tasks in time order across statuses, never snapshots or orphan links", () => {
  const summary = { at: now, current: 99, total: 99 };
  const goals = [goal, { ...goal, id: "p", status: "paused", name: "暂停" },
    { ...goal, id: "c", status: "completed", summary }, { ...goal, id: "r", archivedAt: now, summary }];
  const rows = [done("a"), done("b", today, "11:00"), done("c", "2028-02-29"), done("d", "2027-12-31"), done("orphan")];
  const source = board(rows, rows.map((task, i) => link(task.id, "count", goals[i]?.id ?? "missing")));
  const before = structuredClone(source);
  const result = dailyHistory(goals, source);
  assert.equal(result.incomplete, false);
  assert.deepEqual(values(result), [["2027-12-31", 1], ["2028-02-29", 1], [today, 2]]);
  assert.deepEqual(result.points.at(-1).sources.map(s => [s.id, s.goalName]), [["b", "暂停"], ["a", "测试"]]);
  assert.deepEqual(dailyHistory(goals.toReversed(), source), result);
  assert.deepEqual(dailyHistory([], source), { incomplete: false, points: [] });
  assert.deepEqual(source, before);
});

test("all goals omit an entire inaccessible series, flag the subtotal and recover on known deletion", () => {
  const other = { ...goal, id: "other", name: "其他" };
  const source = board([done("a"), done("b")], [link("a"), link("hidden"), link("b", "count", other.id)]);
  const read = () => dailyHistory([goal, other], source);
  assert.deepEqual(read(), { ...dailyHistory(other, source), incomplete: true });
  source.deleted.add("hidden");
  assert.equal(read().incomplete, false);
  assert.deepEqual(values(read()), [[today, 2]]);
  source.incomplete.add(other.id);
  assert.deepEqual(read(), { ...history(source), incomplete: true });
});

test("S16 repeating tasks and host counters cannot contribute; changing a counted task to repeat removes it", () => {
  const a = { ...done("a"), repeating: true, completions: 900, completionDays: [today] };
  const b = { ...done("b"), completions: 800, completionDays: [today, today] };
  const source = board([a, b]);
  assert.deepEqual(days(source), [[today, 1]]);
  assert.equal(history(source).points[0].sources[0].id, "b");
  source.tasks.set("b", { ...b, repeating: true });
  assert.deepEqual(history(source), { points: [], incomplete: false });
  source.tasks.set("a", { ...a, repeating: false, status: "ready" });
  assert.deepEqual(days(source), []);
  source.tasks.set("a", done("a", "2028-01-01"));
  assert.deepEqual(days(source), [["2028-01-01", 1]]);
});

test("S16 count only attributable one-off completions and re-date timestamps across zones", () => {
  const at = Date.parse("2027-12-31T16:01Z");
  const native = (id, more = {}) => taskView({ id, title: id, done_at: at, status: "done", ...more });
  const source = board([native("a"), native("b", { status: "dropped" }), native("c", { due: { repeat: {} } }),
    native("d", { status: "ready" }), native("e"), native("f")],
    [link("a"), link("b"), link("c"), link("d"), link("e", "action"), link("f", "count", "other")]);
  assert.deepEqual(days(source), [["2028-01-01", 2]]);
  assert.equal(history(source).points[0].sources[0].time, "00:01");
  source.zone = "America/Los_Angeles";
  assert.deepEqual(days(source), [["2027-12-31", 2]]);
  assert.equal(history(source).points[0].sources[0].time, "08:01");
  source.tasks.set("a", native("a", { status: "ready" }));
  assert.deepEqual(days(source), [["2027-12-31", 1]]);
});

test("S16 no date, no evidence: future, missing and undone sources do not become zeroes or synthetic events", () => {
  assert.deepEqual(days(board()), []);
  assert.deepEqual(days(board([done("a", today, "18:00"), done("b", "2028-03-10"), { ...done("c"), status: "ready" }])), []);
  for (const doneAt of [undefined, NaN, -1, Number.MAX_VALUE]) {
    const result = history(board([{ id: "a", status: "done", doneAt }]));
    assert.deepEqual(result, { points: [], incomplete: true });
  }
});

test("S16 invisible counted links suppress their series; known deletions are distinct, no title retained", () => {
  const source = board([{ id: "a", title: "private", status: "done", doneAt: now }], [link("a"), link("b")]);
  assert.deepEqual(history(source), { points: [], incomplete: true });
  source.deleted.add("b");
  assert.deepEqual(days(source), [[today, 1]]);
  source.deleted.clear();
  source.tasks.set("b", { id: "b", status: "done", doneAt: now });
  assert.deepEqual(days(source), [[today, 2]]);
});

test("S16 existing storage decodes without writes or history keys; invalid links suppress a partial curve", async () => {
  const db = new Map([["goal:g", goal], ["link:a", link("a")], ["link:b", link("b")]]);
  const store = goalStore({ keys: async () => [...db.keys()], get: async key => db.get(key) });
  const read = async () => {
    const snapshot = await store.list();
    return history({ ...board([done("a"), done("b")], [...snapshot.links.values()]), ...snapshot });
  };
  assert.deepEqual(values(await read()), [[today, 2]]);
  db.set("link:b", { ...db.get("link:b"), taskId: "a" });
  assert.deepEqual(await read(), { incomplete: true, points: [] });
  assert.equal(db.size, 3);
});

test("S16 sparse chart preserves date gaps and scales one or more counts from zero", () => {
  const points = history(board([done("a", "2028-02-26"), done("b"), done("c")])).points;
  const graph = plot(historyWindow(points, today, 7));
  assert.deepEqual([...graph.columns.keys()], [67, 200]);
  assert.deepEqual([graph.height(0), graph.height(graph.low), graph.height(graph.high)], [0, 50, 100]);
  assert.equal(graph.span, 6);
  assert.equal(Math.round(graph.position("2028-02-26")), 67);
  const single = plot(historyWindow(points.slice(0, 1), today, "all"));
  assert.deepEqual([...single.columns.keys()], [100]);
  assert.equal(single.height(single.high), 100);
  assert.equal(single.position("2028-02-26"), 100);
});

test("record pages preserve every task across split days, ties and shrinking results", () => {
  const rows = Array.from({ length: 21 }, (_, i) => done(`task${i}`, i < 5 ? today : i < 19 ? "2028-02-29" : "2028-02-01"));
  const { points } = history(board(rows));
  const read = i => recordPage(points, i);
  const pages = [read(0), read(1), read(2)];
  assert.deepEqual(pages.map(p => p.groups.map(g => [g.day, g.offset, g.rows.length, g.value])), [
    [[today, 0, 5, 5], ["2028-02-29", 0, 3, 14]], [["2028-02-29", 3, 8, 14]],
    [["2028-02-29", 11, 3, 14], ["2028-02-01", 0, 2, 2]],
  ]);
  assert.deepEqual(pages.flatMap(p => p.groups.flatMap(g => g.rows)), points.toReversed().flatMap(p => p.sources));
  assert.equal(read(0).total, 21);
  assert.deepEqual(read(40), pages[2]);
  assert.deepEqual(recordPage([], 2), { index: 0, last: 0, total: 0, groups: [] });
});

test("S16 long log retains daily extrema and values outside the viewport", t => {
  const rows = Array.from({ length: 3000 }, (_, i) => {
    const day = shiftDay(today, -i);
    return i % 2 ? [done(`a${i}`, day)] : [done(`a${i}`, day), done(`b${i}`, day)];
  }).flat();
  const source = board(rows);
  const started = performance.now();
  const { points } = history(source);
  const graph = plot(historyWindow(points, today, "all"));
  const week = historyWindow(points, today, 7);
  const elapsed = performance.now() - started;
  t.diagnostic(`${rows.length} tasks → ${points.length} daily totals → ${graph.columns.size} columns in ${elapsed.toFixed(1)} ms`);
  assert.equal(points.length, 3000);
  assert.deepEqual([graph.low, graph.high, week.visible[0].value, week.visible.at(-1).value], [1, 2, 2, 2]);
  assert.ok(graph.columns.size <= 201 && elapsed < 3000);
  assert.equal(graph.columns.get(0).min, 1);
  assert.equal(graph.columns.get(200).max, 2);
  assert.ok(graph.position(points[1].day) > graph.position(points[0].day));
  assert.equal(Math.round(graph.position(points[1].day)), 0);
  assert.ok([...graph.columns.values()].every(column => column.min < column.max));
});

test("S16 long records: aggregate and plot 50,000 tasks without a dense calendar or an unbounded chart", t => {
  const rows = Array.from({ length: 50_000 }, (_, i) => done(`t${i}`, shiftDay(today, -(i % 5000))));
  const started = performance.now();
  const { points } = history(board(rows));
  const graph = plot(historyWindow(points, today, "all"));
  const elapsed = performance.now() - started;
  t.diagnostic(`50,000 completions → ${points.length} dates → ${graph.columns.size} columns in ${elapsed.toFixed(1)} ms`);
  assert.equal(points.length, 5000);
  assert.ok(points.every(p => p.value === 10 && p.sources.length === 10));
  assert.ok(graph.columns.size <= 201 && elapsed < 4000);
});
