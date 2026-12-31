import assert from "node:assert/strict";
import test from "node:test";
import { measure } from "../src/progress.ts";

const task = (id, status, role = "count") => ({ id, status, role });
const ready = (current, total, ratio, percent) => ({ state: "ready", current, total, ratio, percent, achieved: ratio === 1 });
const unset = { state: "unset", current: null, total: null, ratio: null, percent: null, achieved: false };
const incomplete = { ...unset, state: "incomplete" };
const invalid = { code: "invalid" };

test("an empty denominator is unset, not zero or an achieved goal", () => {
  assert.deepEqual(measure(), unset);
  assert.deepEqual(measure({ tasks: [] }), unset);
  assert.deepEqual(measure({ tasks: [task("a", "dropped"), task("b", "deleted"), task("c", "dropped", "action"),
    task("d", "dropped", "count"), { ...task("g", "done"), repeating: true }] }), unset);
  assert.deepEqual(measure({ tasks: [task("a", "dropped"), task("b", "deleted"),
    { ...task("d", "done"), repeating: true }] }), unset);
  assert.deepEqual(measure({ tasks: [task("x", "ready")] }), ready(0, 1, 0, 0));
});

test("recount current one-off tasks after undo, pause, deletion and restoration", () => {
  const a = task("a", "done");
  const others = [task("b", "done"), task("c", "waiting"), task("d", "dropped")];
  assert.deepEqual(measure({ tasks: [a, ...others] }), ready(2, 3, 2 / 3, 67));
  assert.deepEqual(measure({ tasks: [task("a", "ready"), ...others] }), ready(1, 3, 1 / 3, 33));
  assert.deepEqual(measure({ tasks: [a, ...others, { ...a }, task("e", "paused"), task("f", "deleted"),
    task("g", "done", "action"), { ...task("h", "done"), repeating: true }] }), ready(3, 5, 0.6, 60));
  assert.deepEqual(measure({ tasks: [a, task("c", "deleted")] }), ready(1, 1, 1, 100));
  assert.deepEqual(measure({ tasks: [a, task("c", "ready")] }), ready(1, 2, 0.5, 50));
});

test("invisible is not deleted: suppress scores until all counted data is visible", () => {
  const work = { tasks: [task("a", "done"), task("b", "invisible")] };
  assert.deepEqual(measure(work), incomplete);
  assert.deepEqual(measure({ incomplete: true }), incomplete);
  work.tasks[1].status = "done";
  assert.deepEqual(measure(work), ready(2, 2, 1, 100));
  assert.deepEqual(measure({ ...work, incomplete: true }), incomplete);
});

test("past completion events never count a repeating task; legacy action roles still count", () => {
  for (const status of ["done", "ready", "waiting", "paused", "dropped", "deleted"]) {
    const stale = { doneAt: 1, completionDays: ["2026-12-20", "2026-12-21"] };
    assert.deepEqual(measure({ tasks: [{ ...task("r", status), ...stale, repeating: true }] }), unset);
    assert.deepEqual(measure({ tasks: [{ ...task("a", status, "action"), ...stale }] }),
      ["dropped", "deleted"].includes(status) ? unset : status === "done" ? ready(1, 1, 1, 100) : ready(0, 1, 0, 0));
  }
});

test("ordering, repeated snapshots and unrelated data never change the denominator", () => {
  const rows = Object.freeze([task("a", "done"), task("b", "ready"), task("c", "waiting")].map(Object.freeze));
  for (const tasks of [rows, [...rows].reverse(), [...rows, ...rows]]) {
    assert.deepEqual(measure({ tasks }), ready(1, 3, 1 / 3, 33));
  }
  assert.deepEqual(measure({ tasks: [...rows, task("other", "done", "action")] }), ready(2, 4, 0.5, 50));
});

function count(done, total) {
  return measure({ tasks: Array.from({ length: total }, (_, i) => task(String(i), i < done ? "done" : "ready")) });
}

test("integer task fractions round at exact decimal half points", () => {
  assert.deepEqual(count(1, 10), ready(1, 10, 0.1, 10));
  assert.deepEqual(count(29, 200), ready(29, 200, 0.145, 15));
  assert.deepEqual(count(1, 8), ready(1, 8, 0.125, 13));
  assert.deepEqual(count(0, 200), ready(0, 200, 0, 0));
});

test("reserve 100 percent for exact achievement", () => {
  assert.deepEqual(count(199, 200), ready(199, 200, 0.995, 99));
  assert.deepEqual(count(999, 1000), ready(999, 1000, 0.999, 99));
  assert.deepEqual(count(1000, 1000), ready(1000, 1000, 1, 100));
});

test("round exact half points only at display, not in the retained ratio", () => {
  for (let i = 0; i < 200; i++) {
    const score = count(i, 200);
    assert.equal(score.ratio, i / 200);
    assert.equal(score.percent, Math.min(99, Math.floor((i + 1) / 2)));
    assert.equal(score.achieved, false);
  }
});

test("reject invalid snapshots and conflicting duplicate IDs", () => {
  for (const row of [null, {}, task(" ", "done"), task(0, "done"), task("a", "unknown"),
    { ...task("a", "done"), repeating: "no" }]) assert.throws(() => measure({ tasks: [row] }), invalid);
  for (const row of [task("a", "waiting"), { ...task("a", "done"), repeating: true }, task("a", "dropped")]) {
    assert.throws(() => measure({ tasks: [task("a", "done"), row] }), invalid);
  }
  assert.deepEqual(measure({ tasks: [task("a", "done"), { ...task("a", "done"), role: "action" }] }), ready(1, 1, 1, 100));
  assert.deepEqual(measure({ tasks: [task("a", "done", "other")] }), ready(1, 1, 1, 100));
  for (const list of [null, "", {}, 1, true]) assert.throws(() => measure({ tasks: list }), invalid);
});

test("reject non-object input envelopes and bare task lists", () => {
  for (const value of [null, 42, false, "a", [], [task("a", "done")]]) assert.throws(() => measure(value), invalid);
});
