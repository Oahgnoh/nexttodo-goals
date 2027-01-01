import assert from "node:assert/strict";
import test from "node:test";
import { canCheck, taskUpdate } from "../src/task-check.ts";

const task = (status = "ready", extra = {}) => ({
  id: "task-a", folderId: "folder-a", title: "阅读一章", status, repeating: false, due: null, start: null, ...extra,
});

test("task checks write only completion, undo or the matching recurring occurrence", () => {
  for (const status of ["ready", "waiting"]) {
    const input = task(status);
    assert.equal(canCheck(input), true);
    assert.deepEqual(taskUpdate(input, "2028-02-15"), { op: "task.update", id: "task-a", done: true, today: "2028-02-15" });
    assert.deepEqual(input, task(status));
  }
  const done = task("done");
  assert.equal(canCheck(done), true);
  assert.deepEqual(taskUpdate(done, "2028-02-29"), { op: "task.update", id: "task-a", done: false });

  const recurring = task("ready", { repeating: true, due: "2028-02-15", completions: 3 });
  assert.equal(canCheck(recurring), true);
  assert.deepEqual(taskUpdate(recurring, "2028-02-15"), {
    op: "task.update", id: "task-a", done: true, today: "2028-02-15",
    occurrence: { due: "2028-02-15", completions: 3 },
  });
  assert.deepEqual(taskUpdate(task("waiting", { repeating: true, due: "2028-02-14" }), "2028-02-15"), {
    op: "task.update", id: "task-a", done: true, today: "2028-02-15",
    occurrence: { due: "2028-02-14", completions: 0 },
  });
  assert.deepEqual(recurring, task("ready", { repeating: true, due: "2028-02-15", completions: 3 }));
});

test("task checks leave unavailable or protected tasks untouched", () => {
  for (const row of [
    task("paused"), task("dropped"),
    task("ready", { restricted: "readOnly" }), task("ready", { restricted: "assignedAway" }),
    task("done", { restricted: "folderArchived" }), task("waiting", { repeating: true }),
    task("done", { repeating: true, due: "2028-02-15", restricted: "notListed" }),
  ]) {
    assert.equal(canCheck(row), false);
    assert.throws(() => taskUpdate(row, "2028-02-15"), error => error.code === "unavailable");
  }
  const finalOccurrence = task("done", { due: "2028-02-15", completions: 2 });
  assert.equal(canCheck(finalOccurrence), true);
  assert.deepEqual(taskUpdate(finalOccurrence, "2028-02-15"), { op: "task.update", id: "task-a", done: false });
});
