import assert from "node:assert/strict";
import test from "node:test";
import { createGoal, viewOf } from "../src/goals.ts";
import { groupLinks } from "../src/links.ts";
import { nextAction } from "../src/next-action.ts";

const goal = createGoal("g", { name: "Read", description: "", start: null, due: null, icon: null, color: null }, 1);
const day = "2028-03-01";
const task = (id, fields = {}) => ({ id, title: id, folderId: null, status: "ready", repeating: false,
  start: null, due: null, ...fields });
const link = (taskId, linkedAt) => ({ version: 2, taskId, goalId: goal.id, role: "count", linkedAt });

function board(...tasks) {
  return {
    byGoal: groupLinks(tasks.map(({ id }, i) => link(id, i))), tasks: new Map(tasks.map(row => [row.id, row])),
    orders: new Map(), creates: [], incomplete: new Set(), deleted: new Set(), readError: false,
    clock: { day, time: "10:00" },
  };
}

test("next action uses the board's clock, including the exact due minute, then today, then other tasks", () => {
  const source = board(task("later", { due: "2028-03-02" }), task("today", { due: day }),
    task("timed", { due: day, dueTime: "10:00" }), task("yesterday", { due: "2028-02-29" }));
  assert.equal(nextAction(goal, source).task.id, "timed");
  source.clock.time = "09:59";
  assert.equal(nextAction(goal, source).task.id, "yesterday");
  source.tasks.get("yesterday").status = "done";
  assert.equal(nextAction(goal, source).task.id, "today");
  source.tasks.get("today").status = "done";
  assert.equal(nextAction(goal, source).task.id, "timed");
  source.tasks.get("timed").status = "done";
  assert.equal(nextAction(goal, source).task.id, "later");
});

test("next action keeps manual order within every group without mutating the snapshot", () => {
  for (const due of ["2028-02-29", day, "2028-03-15", null]) {
    const source = board(task("a", { due }), task("b", { due }));
    source.orders.set(goal.id, [["b", 1], ["a", 0]]);
    const before = structuredClone(source);
    const item = nextAction(goal, source);
    assert.equal(item.task, source.tasks.get("b"));
    assert.equal(item.link, source.byGoal.get(goal.id)[1]);
    assert.deepEqual(source, before);
  }
});

test("next action ignores stale positions and keeps chronological, then task ID order for unsorted links", () => {
  const source = board(task("a"), task("b"), task("c", { due: "2028-03-02" }));
  source.byGoal = groupLinks([link("b", 2), link("a", 2), link("c", 3)]);
  source.orders.set(goal.id, [["c", 1]]);
  assert.equal(nextAction(goal, source).task.id, "a");
  source.orders.set(goal.id, [["c", 3]]);
  assert.equal(nextAction(goal, source).task.id, "c");
});

test("next action skips non-ready, restricted and repeating tasks even if they are overdue or checkable", () => {
  const skip = [
    ...["waiting", "paused", "done", "dropped"].map(status => ({ status })),
    ...["readOnly", "assignedAway", "folderArchived", "notListed"].map(restricted => ({ restricted })),
    { repeating: true, completions: 5 }, { repeating: true, due: null },
  ].map((fields, i) => task(`skip-${i}`, { due: "2028-02-01", ...fields }));
  assert.equal(nextAction(goal, board(...skip)), undefined);
  assert.equal(nextAction(goal, board(...skip, task("eligible"))).task.id, "eligible");
  const source = board(task("done", { status: "done" }), task("repeat", { repeating: true, due: day }));
  assert.equal(viewOf(goal, source).achieved, true);
  assert.equal(nextAction(goal, source), undefined);
  assert.equal(nextAction(goal, board()), undefined);
});

test("next action requires a live active goal and a complete read with no recovery pending for that goal", () => {
  const source = board(task("a"));
  const summary = { current: 0, total: 1, at: 2 };
  for (const fields of [{ status: "paused" }, { status: "completed" }, { archivedAt: 2 }, { summary }]) {
    assert.equal(nextAction({ ...goal, ...fields }, source), undefined);
  }
  assert.equal(nextAction(goal, { ...source, readError: true }), undefined);
  assert.equal(nextAction(goal, { ...source, incomplete: new Set([goal.id]) }), undefined);
  source.creates.push({ link: { ...link("pending", 2), goalId: "other" } });
  assert.equal(nextAction(goal, source).task.id, "a");
  source.creates.push({ link: link("pending-here", 3) });
  assert.equal(nextAction(goal, source), undefined);
});

test("an invisible link blocks recommendations, unlike a confirmed deletion", () => {
  const source = board(task("a"), task("b"));
  source.tasks.delete("b");
  assert.equal(nextAction(goal, source), undefined);
  source.deleted.add("b");
  assert.equal(nextAction(goal, source).task.id, "a");
});
