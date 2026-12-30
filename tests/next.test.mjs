import assert from "node:assert/strict";
import test from "node:test";
import { actionClock, annotateTasks, blocked, nextAction, topActions, waitingFor } from "../src/next.ts";
import { groupLinks, taskView } from "../src/links.ts";
import { createGoal, goalStore } from "../src/goals.ts";
import { detailAction, detailDestination, detailLayout } from "../src/detail-action.ts";
import { focusOutlook, overviewPlan, viewOf } from "../src/overview.ts";

const now = Date.parse("2026-12-29T02:30:00Z");
const zone = "Asia/Shanghai";
const date = "2026-12-29";
const goal = id => createGoal(id, { name: id, icon: null, color: null, description: "", start: null, due: null,
  progress: { kind: "tasks" } }, now);
const root = goal("g");
const task = (id, status = "ready", due = null) => ({ id, title: `title-${id}`, folder_id: null, status, due, assignees: [] });
const link = (taskId, goalId = "g", resultId = null) => ({ taskId, goalId, resultId, role: "action", version: 1, linkedAt: now });
const wait = { score: { state: "ready", achieved: false }, parts: [] };
test("UI03 only empty numeric links start folded; setup and blocked states stay exposed", () => {
  for (const kind of ["sum", "latest", "tasks", "frequency", "results", null]) {
    const goal = { progress: kind && { kind } };
    const numeric = kind === "sum" || kind === "latest";
    assert.deepEqual(detailLayout(goal, 0, false, false), { numeric, foldLinks: numeric, linksOpen: !numeric });
    assert.equal(detailLayout(goal, 2, false, false).linksOpen, true);
    assert.equal(detailLayout(goal, 2, false, true).foldLinks, false);
    assert.equal(detailLayout(goal, 2, true, false).foldLinks, false);
  }
});

test("UI03 accept existing goal items and only read-only section destinations", () => {
  assert.deepEqual(detailDestination("g"), { id: "g", section: undefined });
  for (const section of ["links", "history", "info"]) assert.deepEqual(detailDestination(`g:${section}`), { id: "g", section });
  for (const item of ["g:remove", "g:history:other", "g:", "g:complete"]) assert.equal(detailDestination(item), undefined);
});

test("UX02 recovery and incomplete reads precede lifecycle, completion and ready tasks", () => {
  const choose = (patch, state = {}, score = { achieved: true }) => detailAction({ ...root, ...patch },
    { score, parts: [] }, [], { hasNext: true, ...state });
  const frozen = { archivedAt: now, status: "completed" };
  assert.equal(choose(frozen, { recovering: true }), "recover");
  assert.equal(choose(frozen, { restricted: true }), "retry");
  assert.equal(choose({ status: "paused" }, {}, { state: "incomplete" }), "retry");
  assert.equal(choose(frozen), "restore");
  assert.equal(choose({ status: "completed" }), "viewSummary");
  assert.equal(choose({ status: "paused" }), "resume");
  assert.equal(choose({}), "complete");
});

test("UX02 use the actual scoring mode and distinguish zero check-ins from no source", () => {
  const choose = (kind, hasNext, state = "ready") => detailAction({ ...root, progress: kind && { kind } },
    { score: { state, achieved: false }, parts: [] }, [], { hasNext });
  for (const hasNext of [false, true]) {
    assert.equal(choose(null, hasNext, "unset"), "setProgress");
    assert.equal(choose("results", hasNext, "unset"), "addResult");
    assert.equal(choose("sum", hasNext), "recordProgress");
    assert.equal(choose("latest", hasNext), "updateValue");
    assert.equal(choose("tasks", hasNext), hasNext ? "openTask" : "addTask");
    assert.equal(choose("frequency", hasNext, "unset"), "linkRepeat");
    assert.equal(choose("frequency", hasNext), hasNext ? "openTask" : "viewTasks");
  }
});

test("UX02 prefer ready native work, then an unfinished editable subgoal, then task setup", () => {
  const results = ["tasks", "sum", "milestone", "latest"].map((kind, id) => ({ id, progress: { kind } }));
  const parts = [false, true, false, false].map(achieved => ({ achieved }));
  const choose = hasNext => detailAction({ ...root, progress: { kind: "results" } }, { ...wait, parts }, results, { hasNext });
  assert.equal(choose(true), "openTask");
  for (const i of [2, 3, 0]) {
    assert.equal(choose(false), results[i]);
    parts[i].achieved = true;
  }
});

function board(rows, links = rows.map(r => link(r.id)), options = {}) {
  const data = { user: { id: "me" }, folders: [], shares: [], tasks: rows, dependencies: [], ...options };
  const watched = new Set(links.map(l => l.taskId));
  const tasks = new Map(rows.filter(row => watched.has(row.id)).map(row => [row.id, taskView(row)]));
  annotateTasks(data, tasks);
  return { goals: [root], tasks, byGoal: groupLinks(links), results: new Map(), deleted: new Set(),
    ...actionClock(tasks.values(), zone, now) };
}

test("S07 parallel prerequisites across folders explain a wait but never unlock the task locally", () => {
  const source = (a, b, c) => board([{ ...task("a", a), folder_id: "books" }, task("b", b),
    { ...task("c", c), folder_id: "publisher" }], [link("c")], {
    dependencies: [{ before: "a", after: "c" }, { before: "b", after: "c" }],
  });
  for (const [a, b, expected] of [["ready", "paused", "title-a / title-b"], ["done", "ready", "title-b"],
    ["done", "dropped", undefined], ["ready", "done", "title-a"]]) {
    const s = source(a, b, "waiting");
    assert.equal(nextAction(root, s), undefined);
    assert.equal(blocked(root, s, wait).detail, expected);
    assert.equal(s.tasks.size, 1);
  }
  assert.equal(nextAction(root, source("done", "done", "ready")).task.id, "c");
  assert.equal(nextAction(root, source("ready", "done", "ready")).task.id, "c", "trust even an unexpected ready status");
});

test("S07 no guessed names for scoped or repeating predecessors; time is explanatory only", () => {
  const s = board([task("t", "waiting"), task("cycle", "ready", { date, repeat: {} })], [link("t")], {
    dependencies: [{ before: "outside", after: "t" }, { before: "cycle", after: "t" }],
  });
  assert.deepEqual(blocked(root, s, wait), { key: "waiting" });
  const row = s.tasks.get("t");
  Object.assign(row, { start: date, startTime: "10:31" });
  assert.deepEqual(waitingFor(row, s.clock), { key: "notStarted", detail: `${date} 10:31` });
  assert.equal(actionClock([row], zone, now).wake, now + 60_000);
  s.clock.time = "10:31";
  assert.equal(blocked(root, s, wait).key, "waiting");
  assert.equal(nextAction(root, s), undefined);
});

test("S07 only the user's visible ready actions in active goals; no obsolete result position", () => {
  const s = board([task("a"), task("w", "waiting"), task("p", "paused"), task("d", "done"), task("x", "dropped")]);
  for (const change of [{ status: "paused" }, { status: "completed" }, { archivedAt: now }]) {
    assert.equal(nextAction({ ...root, ...change }, s), undefined);
  }
  s.byGoal.get("g")[0].resultId = "gone";
  assert.deepEqual(topActions(s), []);
  const mixed = { ...root, progress: { kind: "results" } };
  s.results.set("g", [{ id: "gone", progress: { kind: "tasks" } }]);
  assert.equal(nextAction(mixed, s).task.id, "a");
  s.tasks.delete("a");
  assert.equal(blocked(mixed, s, wait).key, "hiddenTask");
  assert.deepEqual(topActions(s), []);
});

test("S07 excludes another assignee, archived ancestors, viewers and hidden plugin lists", () => {
  const row = { ...task("t"), folder_id: "child" };
  const fixture = (parent, shares = [], assignees = []) => board([{ ...row, assignees }], [link("t")], {
    folders: [{ id: "child", parent_id: "parent" }, { id: "parent", parent_id: null, ...parent }], shares,
  });
  const share = { folder_id: "parent", owner: "other", members: ["me"], viewers: ["me"] };
  for (const [s, key] of [[fixture({}, [], ["other"]), "assignedAway"], [fixture({ archived_at: 0 }), "folderArchived"],
    [fixture({}, [share]), "readOnly"], [fixture({ plugin: { access: "view" } }), "readOnly"],
    [fixture({ plugin: { access: "edit", show: ["tree"] } }), "notListed"]]) {
    assert.equal(blocked(root, s, wait).key, key);
    assert.deepEqual(topActions(s), []);
  }
  assert.equal(nextAction(root, fixture({}, [{ ...share, viewers: [] }], ["other", "me"])).task.id, "t");
});

test("S07 task deadline bands, equal times, date-only end of day and stable undated ties", () => {
  const rows = [task("z"), task("q"), task("f", "ready", { date: "2027-01-01", time: "00:00" }),
    task("d", "ready", { date }), task("y", "ready", { date, time: "23:59" }),
    task("b", "ready", { date, time: "10:31" }), task("a", "ready", { date, time: "10:31" }),
    task("c", "ready", { date, time: "10:30" }), task("e", "ready", { date: "2026-12-28" })];
  const s = board(rows);
  assert.equal(s.wake, now + 60_000);
  for (const [id, band] of [["e", "overdue"], ["c", "overdue"], ["a", "today"], ["b", "today"], ["y", "today"],
    ["d", "today"], ["f", "upcoming"], ["q", "noDue"], ["z", "noDue"]]) {
    const action = nextAction(root, s);
    assert.deepEqual([action.task.id, action.band], [id, band]);
    s.tasks.delete(id);
  }
});

test("S07 local midnight, DST, device-zone override and no timer for undated tasks", () => {
  const future = taskView(task("future", "ready", { date: "2027-03-15" }));
  assert.equal(actionClock([future], zone, now).wake, Date.parse("2026-12-29T16:00Z"));
  assert.equal(actionClock([future], "America/Los_Angeles", now).clock.day, "2026-12-28");
  assert.equal(actionClock([future], "America/New_York", Date.parse("2027-03-14T05:05Z")).wake, Date.parse("2027-03-15T04:00Z"));
  assert.equal(board([task("undated")]).wake, undefined);
});

test("S07 top three use the same winner per goal, sorted globally and independent of input order", () => {
  const rows = ["z", "b", "a", "d", "q", "c"].map(id => task(id));
  const s = board(rows, rows.map(row => link(row.id, row.id === "b" ? "a" : row.id)));
  s.goals = ["q", "d", "a", "c", "z"].map(goal);
  for (const order of [s.goals, [...s.goals].reverse()]) {
    assert.deepEqual(topActions({ ...s, goals: order }).map(a => a.task.id), ["a", "c", "d"]);
  }
});

function overviewBoard() {
  const ids = ["e", "a", "b", "c", "d"];
  const links = ids.map(id => link(id, id === "b" ? "a" : id));
  const rows = ids.map(id => task(id, "ready", { date, time: "12:00" }));
  return { ...board(rows, links), goals: ["e", "c", "d", "a"].map(goal), links: new Map(links.map(l => [l.taskId, l])),
    entries: new Map(), incomplete: new Set(), focus: { version: 1, goalId: "c", language: "zh" } };
}

test("UI01 focus uses inclusive calendar days, real remaining amounts and only actionable sums", () => {
  const source = { ...overviewBoard(), creates: [], ...actionClock([], zone, Date.parse("2026-12-30T06:32Z")) };
  const progress = { kind: "sum", start: 0, target: 300, unit: "页" };
  const goal = { ...root, progress, start: "2026-12-15", due: "2027-01-04", evenPace: true };
  source.entries.set("g", [100, 20].map((value, i) => ({ id: String(i), resultId: null, value, at: now + i })));
  function outlook(patch = {}) {
    const record = { ...goal, ...patch };
    return focusOutlook({ goal: record, view: viewOf(record, source) }, source);
  }
  assert.deepEqual(outlook().split, { amount: 180, left: 6, daily: 30, whole: false, decrease: false });
  assert.equal(outlook({ due: "2026-12-30" }).health.left, 1);
  assert.equal(outlook({ start: "2026-12-31" }).health.phase, "upcoming");
  assert.equal(outlook({ due: date }).health.phase, "overdue");
  for (const patch of [{ due: null }, { start: "2026-12-31" }, { due: date }, { status: "paused" },
    { progress: null }, { progress: { ...progress, target: 120 } }, { progress: { ...progress, kind: "latest" } },
    { progress: { kind: "latest", unit: "kg", start: 80, target: 70 } }]) assert.equal(outlook(patch).split, undefined);
  source.incomplete.add("g");
  assert.equal(outlook().split, undefined);
  source.incomplete.clear();
  source.creates.push({ link: link("g") });
  assert.equal(outlook().split, undefined);
  source.creates.length = 0;
  source.byGoal.set("g", [link("a")]);
  assert.equal(outlook().next.task.id, "a");
  assert.equal(outlook().split, undefined);
  source.tasks.get("a").status = "waiting";
  assert.equal(outlook().reason.key, "waiting");
  assert.equal(outlook().split, undefined);
});

test("UX04 remove only the displayed focus winner from the panel's three, never refill or reorder", () => {
  const source = overviewBoard();
  const panel = () => topActions(source).map(a => a.task.id);
  assert.deepEqual(panel(), ["a", "c", "d"]);
  for (const id of ["c", "e", "missing", undefined]) {
    source.focus = id && { ...source.focus, goalId: id };
    const { counts, focus, steps, cards } = overviewPlan(source, "active");
    assert.equal(counts.active, 4);
    assert.equal(focus?.goal.id, ["e", "c"].includes(id) ? id : undefined);
    assert.deepEqual(cards.map(c => c.goal.id), ["e", "c", "d", "a"].filter(g => g !== id));
    assert.deepEqual(steps.map(a => a.task.id), panel().filter(taskId => taskId !== id));
  }
  assert.deepEqual(panel(), ["a", "c", "d"]);
});

test("UX04 an ineligible focus stays in its own filter; an invisible reference is not deletion or zero", () => {
  const source = overviewBoard();
  const active = () => overviewPlan(source, "active");
  const row = source.tasks.get("c");
  source.tasks.delete("c");
  assert.equal(active().focus, undefined);
  assert.equal(active().cards.find(c => c.goal.id === "c").view.evaluation.score.percent, null);
  source.deleted.add("c");
  assert.equal(active().focus, undefined, "the published card also requires every action-only link");
  source.deleted.clear();
  source.tasks.set("c", row);
  source.incomplete.add("c");
  assert.equal(active().focus, undefined);
  source.incomplete.clear();
  assert.equal(active().focus.goal.id, "c");
  for (const status of ["paused", "completed", "archived"]) {
    source.goals[1] = { ...goal("c"), ...(status === "archived" ? { archivedAt: now } : { status }) };
    const other = overviewPlan(source, status);
    assert.equal(active().focus, undefined);
    assert.equal(other.focus, undefined);
    assert.deepEqual(other.steps, []);
    assert.equal(other.counts.active, 3);
    assert.deepEqual(other.cards.map(c => c.goal.id), ["c"]);
  }
});

test("S07 distinguish no links, paused, ended, numeric actions, confirmation and incomplete reads", () => {
  const n = { kind: "latest", start: 80, target: 70, unit: "kg" };
  const s = board([]);
  assert.equal(blocked(root, s, wait).key, "notLinked");
  assert.equal(blocked(root, board([task("p", "paused")]), wait).key, "taskPaused");
  assert.equal(blocked(root, board([task("d", "done")]), wait).key, "noneReady");
  assert.equal(blocked({ ...root, progress: n }, s, wait).key, "needsValue");
  s.results.set(root.id, [{ progress: n }]);
  assert.equal(blocked(root, s, { ...wait, parts: [{ achieved: false }] }).key, "needsValue");
  assert.equal(blocked(root, s, { ...wait, parts: [{ achieved: true }] }).key, "notLinked");
  assert.equal(blocked(root, s, { score: { achieved: true } }).key, "ready");
  assert.equal(blocked(root, s, { score: { state: "incomplete" } }).key, "incomplete");
});

test("S07 Next reads only goal, result and link records; no numeric history or pending journal", async () => {
  const data = { "goal:g": root, "link:a": link("a") };
  const store = goalStore({ keys: async () => [...Object.keys(data), "entry:g:x", "create:pending"], get: async key => {
    assert.ok(key in data, key);
    return data[key];
  } });
  const s = await store.list(true);
  assert.equal(s.goals[0].id, "g");
  assert.equal(s.links.size, 1);
});
