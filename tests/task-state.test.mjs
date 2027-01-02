import assert from "node:assert/strict";
import test from "node:test";
import { actionClock, annotateTasks, blocked, hasReadyTask, waitingFor } from "../src/task-state.ts";
import { groupLinks, taskView } from "../src/links.ts";
import { completeGoal, createGoal, reopenGoal, transition, viewOf } from "../src/goals.ts";
import { detailAction, detailDestination } from "../src/detail-action.ts";
import { overviewPlan } from "../src/overview.ts";
import { healthOf } from "../src/health.ts";

const now = Date.parse("2026-12-29T02:30:00Z");
const zone = "Asia/Shanghai";
const date = "2026-12-29";
const goal = id => createGoal(id, { name: id, icon: null, color: null, description: "", start: null, due: null }, now);
const root = goal("g");
const completed = g => completeGoal(g, now, { tasks: [{ id: g.id, status: "done" }] });
const task = (id, status = "ready", due = null) => ({ id, title: `title-${id}`, folder_id: null, status, due, assignees: [] });
const link = (taskId, goalId = "g") => ({ taskId, goalId, role: "action", version: 2, linkedAt: now });
const wait = { state: "ready", achieved: false };
test("UI03 accept existing goal items and only read-only section destinations", () => {
  assert.deepEqual(detailDestination("g"), { id: "g", section: undefined });
  for (const section of ["links", "history", "info"]) assert.deepEqual(detailDestination(`g:${section}`), { id: "g", section });
  for (const item of ["g:remove", "g:history:other", "g:", "g:complete"]) assert.equal(detailDestination(item), undefined);
});

test("UX02 recovery and incomplete reads precede lifecycle, completion and ready states", () => {
  const choose = (patch, state = {}, score = { achieved: true }) => detailAction({ ...root, ...patch }, score, state);
  const frozen = completed(root);
  assert.equal(choose(frozen, { recovering: true }), "recover");
  assert.equal(choose(frozen, { restricted: true }), "retry");
  assert.equal(choose({ status: "paused" }, {}, { state: "incomplete" }), "retry");
  assert.equal(choose(frozen, {}, { state: "incomplete" }), "retry");
  assert.equal(choose(frozen), "viewSummary");
  assert.equal(choose({ status: "paused" }), "resume");
  assert.equal(choose({}), "complete");
});

test("UX02 active goals without confirmation add tasks and never confirm a partial read", () => {
  for (const state of ["unset", "ready"]) {
    const score = { state, achieved: false };
    assert.equal(detailAction(root, score, {}), "addTask");
    assert.equal(detailAction(root, score, { recovering: true }), "recover");
    assert.equal(detailAction(root, score, { restricted: true }), "retry");
    assert.equal(detailAction({ ...root, status: "paused" }, score, {}), "resume");
  }
  const source = board([task("a"), task("b")], [{ ...link("a"), role: "count" }, link("b")]);
  source.incomplete = new Set();
  assert.equal(detailAction(root, viewOf(root, source), {}), "addTask");
  source.tasks.get("a").status = "done";
  assert.equal(detailAction(root, viewOf(root, source), {}), "addTask");
  source.tasks.delete("b");
  assert.equal(detailAction(root, viewOf(root, source), {}), "retry");
  source.deleted.add("b");
  assert.equal(detailAction(root, viewOf(root, source), {}), "complete");
});

function board(rows, links = rows.map(r => link(r.id)), options = {}) {
  const data = { user: { id: "me" }, folders: [], shares: [], tasks: rows, dependencies: [], ...options };
  const watched = new Set(links.map(l => l.taskId));
  const tasks = new Map(rows.filter(row => watched.has(row.id)).map(row => [row.id, taskView(row)]));
  annotateTasks(data, tasks);
  return { goals: [root], tasks, byGoal: groupLinks(links), deleted: new Set(),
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
    assert.equal(hasReadyTask(root, s), false);
    assert.equal(blocked(root, s, wait).detail, expected);
    assert.equal(s.tasks.size, 1);
  }
  assert.equal(hasReadyTask(root, source("done", "done", "ready")), true);
  assert.equal(hasReadyTask(root, source("ready", "done", "ready")), true, "trust even an unexpected ready status");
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
  assert.equal(hasReadyTask(root, s), false);
});

test("S07 only visible ready tasks in active goals count as available work", () => {
  const s = board([task("a"), task("w", "waiting"), task("p", "paused"), task("d", "done"), task("x", "dropped")]);
  const frozen = completed(root);
  assert.equal(hasReadyTask(transition(root, "pause", now), s), false);
  assert.equal(hasReadyTask(frozen, s), false);
  assert.equal(hasReadyTask(reopenGoal(frozen, now), s), true);
  assert.equal(hasReadyTask(root, s), true);
  s.tasks.delete("a");
  assert.equal(blocked(root, s, wait).key, "hiddenTask");
  assert.equal(hasReadyTask(root, s), false);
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
    assert.equal(hasReadyTask(root, s), false);
  }
  assert.equal(hasReadyTask(root, fixture({}, [{ ...share, viewers: [] }], ["other", "me"])), true);
});

test("linked task deadlines share the page clock without changing availability or panel timers", () => {
  for (const status of ["waiting", "paused", "ready", "done", "dropped"]) {
    const row = taskView(task("t", status, { date, time: "10:31" }));
    if (status === "ready") row.restricted = "readOnly";
    const finished = status === "done" || status === "dropped";
    assert.equal(actionClock([row], zone, now, true).wake, finished ? Date.parse("2026-12-29T16:00Z") : now + 60_000);
    assert.equal(actionClock([row], zone, now).wake, undefined);
  }
  const waiting = { ...taskView(task("w", "waiting", { date, time: "10:33" })), start: date, startTime: "10:32" };
  assert.equal(actionClock([waiting], zone, now, true).wake, now + 120_000);
  assert.equal(actionClock([waiting], zone, now + 120_000, true).wake, now + 180_000);
});

test("S07 local midnight, DST, device-zone override and no timer for undated tasks", () => {
  const future = taskView(task("future", "ready", { date: "2027-03-15" }));
  assert.equal(actionClock([future], zone, now).wake, Date.parse("2026-12-29T16:00Z"));
  assert.equal(actionClock([future], "America/Los_Angeles", now).clock.day, "2026-12-28");
  assert.equal(actionClock([future], "America/New_York", Date.parse("2027-03-14T05:05Z")).wake, Date.parse("2027-03-15T04:00Z"));
  assert.equal(board([task("undated")]).wake, undefined);
});

function overviewBoard() {
  const ids = ["e", "a", "b", "c", "d"];
  const links = ids.map(id => link(id, id === "b" ? "a" : id));
  const rows = ids.map(id => task(id, "ready", { date, time: "12:00" }));
  return { ...board(rows, links), goals: ["e", "c", "d", "a"].map(goal), links: new Map(links.map(l => [l.taskId, l])),
    incomplete: new Set() };
}

test("UI01 outlook uses inclusive calendar days and live tasks without numeric projections", () => {
  const source = { ...overviewBoard(), creates: [], ...actionClock([], zone, Date.parse("2026-12-30T06:32Z")) };
  const goal = { ...root, start: "2026-12-15", due: "2027-01-04", evenPace: true };
  source.byGoal.set("g", [{ ...link("a"), role: "count" }]);
  function outlook(patch = {}) {
    const record = { ...goal, ...patch };
    const score = viewOf(record, source);
    const health = healthOf(record, score, source);
    const ready = hasReadyTask(record, source);
    const reason = ready ? undefined : blocked(record, source, score);
    const recovering = source.creates.some(item => item.link.goalId === record.id);
    return { health, ready, reason, recovering };
  }
  assert.equal(outlook().health.left, 6);
  assert.equal(outlook().health.comparison.status, "behind");
  assert.equal(outlook().health.time.total, 21);
  assert.equal(outlook({ due: "2026-12-30" }).health.left, 1);
  assert.equal(outlook({ start: "2026-12-31" }).health.phase, "upcoming");
  assert.equal(outlook({ due: date }).health.phase, "overdue");
  assert.equal(outlook({ due: null }).health.left, undefined);
  assert.equal(outlook({ status: "paused" }).health, undefined);
  assert.equal(outlook({ status: "paused" }).ready, false);
  assert.equal(outlook({ evenPace: false }).health.comparison, undefined);
  source.incomplete.add("g");
  assert.equal(outlook().health, undefined);
  source.incomplete.clear();
  source.creates.push({ link: link("g") });
  assert.equal(outlook().recovering, true);
  source.creates.length = 0;
  assert.equal(outlook().recovering, false);
  assert.equal(outlook().ready, true);
  assert.equal(outlook().reason, undefined);
  source.tasks.get("a").status = "waiting";
  assert.equal(outlook().reason.key, "waiting");
  assert.equal(outlook().ready, false);
  assert.equal("split" in outlook(), false);
  source.tasks.get("a").status = "done";
  assert.equal(outlook().reason.key, "ready");
  assert.equal(outlook().health, undefined);
});

test("UX04 overview lists every matching goal once", () => {
  const source = overviewBoard();
  const { counts, cards } = overviewPlan(source, "active");
  assert.deepEqual(counts, { active: 4, paused: 0, completed: 0 });
  assert.equal("focus" in overviewPlan(source, "active"), false);
  assert.deepEqual(cards.map(c => c.goal.id), ["e", "c", "d", "a"]);
  assert.equal("steps" in overviewPlan(source, "active"), false);
});

test("UX04 overview keeps incomplete scores and splits goals by status", () => {
  const source = overviewBoard();
  const active = () => overviewPlan(source, "active");
  const row = source.tasks.get("c");
  source.tasks.delete("c");
  assert.equal(active().cards.find(c => c.goal.id === "c").score.percent, null);
  source.tasks.set("c", row);
  source.incomplete.add("c");
  assert.equal(active().cards.find(c => c.goal.id === "c").score.state, "incomplete");
  source.incomplete.clear();
  for (const g of [transition(goal("c"), "pause", now), completed(goal("c"))]) {
    source.goals[1] = g;
    const other = overviewPlan(source, g.status);
    assert.deepEqual(other.counts, { active: 3, paused: 0, completed: 0, [g.status]: 1 });
    assert.deepEqual(other.cards.map(c => c.goal.id), ["c"]);
    assert.equal(other.cards[0].score.percent, g.status === "completed" ? 100 : 0);
    assert.deepEqual(active().cards.map(c => c.goal.id), ["e", "d", "a"]);
  }
});

test("S07 distinguish no links, paused, ended, deleted, confirmation and incomplete reads", () => {
  const s = board([]);
  assert.equal(blocked(root, s, wait).key, "notLinked");
  assert.equal(blocked(root, board([task("p", "paused")]), wait).key, "taskPaused");
  assert.equal(blocked(root, board([task("d", "done")]), wait).key, "noneReady");
  assert.equal(blocked(root, board([task("x", "dropped")]), wait).key, "noneReady");
  s.byGoal.set("g", [link("missing")]);
  assert.equal(blocked(root, s, wait).key, "hiddenTask");
  s.deleted.add("missing");
  assert.equal(blocked(root, s, wait).key, "noneReady");
  assert.equal(blocked(root, s, { achieved: true }).key, "ready");
  assert.equal(blocked(root, s, { state: "incomplete" }).key, "incomplete");
});
