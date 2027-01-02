import assert from "node:assert/strict";
import test from "node:test";
import { createGoal, goalStore } from "../src/goals.ts";
import { analyze, dailyHistory, historyWindow, ordinal, plot, recordPage } from "../src/history.ts";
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

test("S16 only this goal's links contribute; a completion snapshot never invents activity or percentages", () => {
  const source = board([done("a"), done("b", "2028-02-29")], [link("a"), link("b", "count", "other")]);
  const trace = history(source);
  const frozen = { ...goal, status: "completed", summary: { at: now, current: 120, total: 120 } };
  assert.deepEqual(dailyHistory(frozen, source), trace);
  assert.deepEqual(values(trace), [[today, 1]]);
  assert.deepEqual(values(dailyHistory({ ...goal, id: "other" }, source)), [["2028-02-29", 1]]);
  assert.deepEqual(dailyHistory(frozen, board()), { points: [], incomplete: false });
  assert.doesNotMatch(JSON.stringify(trace), /percent|ratio|total|current/);
});

test("all goals merge same-day tasks in time order across statuses, never snapshots or orphan links", () => {
  const summary = { at: now, current: 99, total: 99 };
  const goals = [goal, { ...goal, id: "p", status: "paused", name: "暂停" },
    { ...goal, id: "c", status: "completed", summary }, { ...goal, id: "r", status: "completed", summary }];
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
  assert.deepEqual(read(-1), pages[0]);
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
  const stats = analyze({ points, incomplete: false }, today, "all");
  assert.equal(stats.total, 50_000);
  assert.equal(stats.weeks.reduce((sum, w) => sum + w.value, 0), 50_000);
  assert.equal(stats.peak.day, today);
  assert.ok(stats.rolling.length === 5000 && stats.rolling.every(p => p.value === 10));
});

test("history dashboard: December fixture, equal names, percentages, daily high and recent week", () => {
  const counts = [2, 3, 0, 2, 4, 5, 2, 0, 3, 4, 3, 0, 6, 4, 2, 0, 3, 5, 7, 0, 3, 5, 4, 9, 0, 6, 3, 7, 4, 0];
  const totals = [36, 24, 16, 12, 8];
  const goals = totals.map((_, i) => ({ ...goal, id: `g${i}` }));
  const rows = counts.flatMap((n, i) => Array.from({ length: n }, (_, j) => done(`${i}-${j}`, shiftDay("2026-12-01", i))));
  const owners = totals.flatMap((count, i) => Array(count).fill(goals[i].id));
  const source = board(rows, rows.map(({ id }, i) => link(id, "count", owners[i])));
  const data = dailyHistory(goals, source);
  const stats = analyze(data, "2026-12-30", 30);
  assert.deepEqual([stats.total, stats.active, stats.average.toFixed(1), stats.peak.value, stats.peak.day],
    [96, 23, "4.2", 9, "2026-12-24"]);
  assert.equal(stats.comparison, undefined);
  assert.deepEqual(stats.recent, { total: 29, previous: 27 });
  assert.deepEqual(stats.distribution, totals.map((count, i) => ({ goalId: `g${i}`, count, percent: count * 100 / 96 })));
  assert.equal(stats.rolling.length, 30);
  assert.deepEqual(stats.rolling.at(-1), { day: "2026-12-30", value: 29 / 5 });
  assert.deepEqual(stats.weeks.map(w => [w.day, w.end, w.value, w.average]), [
    ["2026-12-01", "2026-12-06", 16, 16 / 5], ["2026-12-07", "2026-12-13", 18, 18 / 5],
    ["2026-12-14", "2026-12-20", 21, 21 / 5], ["2026-12-21", "2026-12-27", 30, 30 / 6],
    ["2026-12-28", "2026-12-30", 11, 11 / 2],
  ]);
  assert.deepEqual(stats.weeks.flatMap(w => w.days), stats.view.visible);
  const week = analyze(data, "2026-12-30", 7);
  assert.equal(week.comparison.percent, 200 / 27);
  assert.equal(week.rolling[0].value, (5 + 7 + 3 + 5 + 4 + 9) / 6);
  const single = analyze(dailyHistory(goals[1], source), "2026-12-30", 30);
  assert.deepEqual(single.distribution, [{ goalId: "g1", count: 24, percent: 100 }]);
  assert.ok(single.view.visible.every(d => d.sources.every(s => s.goalId === "g1")));
});

test("history comparisons cover exactly adjacent calendar windows across leap day and year boundaries", () => {
  for (const range of [7, 30, 90]) {
    const at = (offset, count) => Array.from({ length: count }, (_, i) => done(`${offset}-${i}`, shiftDay(today, offset)));
    const prior = [...at(-2 * range, 10), ...at(1 - 2 * range, 1), ...at(-range, 3)];
    const current = [...at(1 - range, 2), ...at(2 - range, 3), ...at(0, 4)];
    const data = history(board([...prior, ...current]));
    const result = analyze(data, today, range);
    assert.deepEqual(result.comparison, { percent: 125, days: 1, average: 1 });
    assert.equal(result.change, 5);
    assert.equal(analyze(data, today, "all").change, undefined);
    assert.equal(analyze(history(board(current)), today, range).change, undefined);
    assert.equal(analyze(history(board([...prior, ...at(0, 4)])), today, range).change, 0);
    assert.equal(analyze(history(board([...prior, ...at(0, 1)])), today, range).change, -3);
    assert.equal(result.rolling.length, range);
    assert.equal(result.rolling[0].value, 2.5);
    assert.equal(analyze(data, today, "all").comparison, undefined);
    assert.equal(analyze(history(board(prior)), today, range).comparison, undefined);
    assert.equal(analyze(history(board(current)), today, range).comparison, undefined);
    const incomplete = analyze({ ...data, incomplete: true }, today, range);
    assert.equal(incomplete.total, 9);
    assert.equal(incomplete.comparison, undefined);
    assert.equal(incomplete.change, undefined);
    assert.equal(incomplete.recent.previous, undefined);
    assert.deepEqual(analyze(history(board([...prior, ...at(0, 1)])), today, range).comparison,
      { percent: -75, days: -1, average: -1 });
  }
});

test("history rolling mean uses active days only, breaks at empty denominators, and skips long gaps", () => {
  const empty = analyze(history(board()), today, 7);
  assert.deepEqual([empty.peak, empty.comparison, empty.recent], [undefined, undefined, undefined]);
  assert.deepEqual([empty.weeks, empty.distribution, empty.view.visible], [[], [], []]);
  assert.ok(Number.isFinite(empty.average) && empty.rolling.every(p => p.value === null));
  const one = done("one", shiftDay(today, -8));
  const trace = history(board([one, done("two")]));
  const week = analyze(trace, today, 7);
  assert.deepEqual(week.rolling.map(p => p.value), [1, 1, 1, 1, 1, null, 1]);
  assert.deepEqual([week.active, week.total, week.average, week.peak.day], [1, 1, 1, today]);
  const old = analyze(history(board([one])), today, "all");
  assert.equal(old.recent, undefined);
  const sparse = analyze(history(board([done("old", "1970-01-02"), done("new")])), today, "all");
  assert.equal(sparse.rolling.length, 9);
  assert.deepEqual(sparse.rolling[7], { day: "1970-01-09", value: null });
  assert.equal(sparse.peak.day, today);
  assert.equal(sparse.weeks.length, 2);
});

test("history heatmap uses Monday first and half-open four-hour slots, without duplicate evidence", () => {
  const rows = ["00:00", "03:59", "04:00", "08:00", "12:00", "16:00", "20:00", "23:59"]
    .map(time => done(time, "2028-02-28", time));
  rows.push(done("sun", "2028-02-27", "23:59"));
  const source = board(rows, [link(rows[0].id), ...rows.map(r => link(r.id))]);
  const stats = analyze(dailyHistory([goal, goal], source), today, 7);
  assert.equal(stats.total, rows.length);
  assert.deepEqual(stats.weekdays, [8, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(stats.slots, [2, 1, 1, 1, 1, 3]);
  assert.deepEqual(stats.heat.map(row => row[0]), [2, 1, 1, 1, 1, 2]);
  assert.deepEqual(stats.heat[5], [2, 0, 0, 0, 0, 0, 1]);
  assert.equal(stats.heat.flat().reduce((sum, n) => sum + n, 0), rows.length);
});

test("history local-day heat and rolling counts span DST skips and repeated wall times", () => {
  const instants = ["2027-03-14T07:59Z", "2027-03-14T09:59Z", "2027-03-14T10:01Z", "2027-11-07T08:30Z", "2027-11-07T09:30Z"];
  const source = board(instants.map((at, i) => ({ ...done(`t${i}`), doneAt: Date.parse(at) })));
  source.zone = "America/Los_Angeles";
  const data = history(source);
  assert.deepEqual(values(data), [["2027-03-13", 1], ["2027-03-14", 2], ["2027-11-07", 2]]);
  const stats = analyze(data, today, "all");
  assert.deepEqual(stats.slots, [4, 0, 0, 0, 0, 1]);
  assert.equal(stats.heat[0][6], 4);
  assert.equal(stats.heat[5][5], 1);
  assert.equal(stats.rolling[1].value, 1.5);
  assert.equal(ordinal("2027-03-15") - ordinal("2027-03-14"), 1);
  assert.equal(ordinal("2027-11-08") - ordinal("2027-11-07"), 1);
});
