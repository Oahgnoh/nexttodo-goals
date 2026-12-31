import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, measure, validMode } from "../src/progress.ts";

const tasks = Object.freeze({ kind: "tasks" });
const pages = Object.freeze({ kind: "sum", start: 0, target: 300, unit: "页" });
const weight = Object.freeze({ kind: "latest", start: 80, target: 70, unit: "kg" });
const results = Object.freeze({ kind: "results" });
const task = (id, status, role = "count") => ({ id, status, role });
const ready = (current, total, ratio, percent) => ({ state: "ready", current, total, ratio, percent, achieved: ratio === 1 });
const unset = { state: "unset", current: null, total: null, ratio: null, percent: null, achieved: false };
const incomplete = { ...unset, state: "incomplete" };
const invalid = { code: "invalid" };

function refused(mode) {
  assert.equal(validMode(mode), false);
  assert.throws(() => measure(mode), invalid);
  assert.throws(() => evaluate(mode), invalid);
  assert.throws(() => evaluate(mode, { incomplete: true }), invalid);
}

test("only completed tasks are a valid live configuration, including for an empty goal", () => {
  assert.equal(validMode(tasks), true);
  for (const mode of [null, pages, weight, results, { kind: "frequency", by: "days", target: 4, period: { unit: "week", target: 2 } },
    { ...pages, start: -5, target: 0 }, { ...weight, start: -10 }, { kind: "results", weights: { a: 100 } }]) refused(mode);
  for (const doneAt of [null, 0, Date.now(), 8.64e15, undefined, -1, 0.1, "0", false, NaN, Infinity, 8.64e15 + 1, Number.MAX_SAFE_INTEGER + 1]) {
    refused({ kind: "milestone", doneAt });
  }
});

test("reject malformed or mixed configurations, including settings added to the task method", () => {
  const bad = [undefined, null, false, 0, [], {}, "tasks", { kind: "other" }, { ...pages, start: 301 }, Object.create(tasks)];
  for (const extra of ["unit", "period", "by", "weights", "target", "doneAt", "start", "wholeUnits"]) bad.push({ ...tasks, [extra]: 1 });
  for (const mode of [pages, weight]) {
    bad.push({ ...mode, target: mode.start });
    for (const unit of ["", " \t　", undefined, null, 12]) bad.push({ ...mode, unit });
    for (const value of [NaN, Infinity, -Infinity, "2", true, undefined, null]) {
      bad.push({ ...mode, start: value }, { ...mode, target: value });
    }
  }
  for (const mode of bad) refused(mode);
});

test("an empty denominator is unset, not zero or an achieved goal", () => {
  assert.deepEqual(evaluate(tasks), { score: unset });
  assert.deepEqual(measure(tasks, { tasks: [] }), unset);
  assert.deepEqual(measure(tasks, { tasks: [task("a", "dropped"), task("b", "deleted"), task("c", "done", "action"),
    { ...task("d", "done"), repeating: true }] }), unset);
  assert.deepEqual(measure(tasks, { tasks: [task("x", "ready")] }), ready(0, 1, 0, 0));
});

test("recount current one-off tasks after undo, pause, deletion and restoration", () => {
  const a = task("a", "done");
  const others = [task("b", "done"), task("c", "waiting"), task("d", "dropped")];
  const root = { tasks: [a, ...others] };
  assert.deepEqual(evaluate(tasks, { root }).score, ready(2, 3, 2 / 3, 67));
  assert.deepEqual(measure(tasks, { tasks: [task("a", "ready"), ...others] }), ready(1, 3, 1 / 3, 33));
  assert.deepEqual(measure(tasks, { tasks: [...root.tasks, { ...a }, task("e", "paused"), task("f", "deleted"),
    task("g", "done", "action"), { ...task("h", "done"), repeating: true }] }), ready(2, 4, 0.5, 50));
  assert.deepEqual(measure(tasks, { tasks: [a, task("c", "deleted")] }), ready(1, 1, 1, 100));
  assert.deepEqual(measure(tasks, { tasks: [a, task("c", "ready")] }), ready(1, 2, 0.5, 50));
});

test("invisible is not deleted: suppress scores until all counted data is visible", () => {
  const work = { tasks: [task("a", "done"), task("b", "invisible")] };
  assert.deepEqual(measure(tasks, work), incomplete);
  assert.deepEqual(measure(tasks, { incomplete: true }), incomplete);
  assert.deepEqual(evaluate(tasks, { root: work }), { score: incomplete });
  work.tasks[1].status = "done";
  assert.deepEqual(evaluate(tasks, { root: work }), { score: ready(2, 2, 1, 100) });
  assert.deepEqual(evaluate(tasks, { root: work, incomplete: true }), { score: incomplete });
  assert.deepEqual(evaluate(tasks, { root: { ...work, incomplete: true } }), { score: incomplete });
});

test("neither increments nor revoked readings can affect task completion", () => {
  const entries = [{ id: "a", value: 60, at: 10 }, { id: "b", value: 90, at: 11 }];
  for (const values of [entries, [...entries, entries[1]], entries.map(e => ({ ...e, revoked: true })), []]) {
    assert.throws(() => measure(pages, { entries: values }), invalid);
    assert.deepEqual(measure(tasks, { entries: values }), unset);
    assert.deepEqual(measure(tasks, { entries: values, tasks: [task("a", "done")] }), ready(1, 1, 1, 100));
  }
});

test("timestamps, backfills, ties and regressions do not order task completion", () => {
  const a = { id: "a", value: 75, at: 99 }, b = { id: "b", value: 78, at: 98 };
  for (const entries of [[a], [a, b], [{ ...a, revoked: true }, b], [a, { ...b, at: 99 }], [b, a], [{ ...a, value: 82, at: 100 }]]) {
    assert.throws(() => measure(weight, { entries }), invalid);
    assert.deepEqual(measure(tasks, { entries, tasks: [task("a", "waiting"), task("b", "done")] }), ready(1, 2, 0.5, 50));
  }
});

test("past completion events never count a repeating or action-only task", () => {
  for (const status of ["done", "ready", "waiting", "paused", "dropped", "deleted"]) {
    const stale = { doneAt: 1, completionDays: ["2026-12-20", "2026-12-21"] };
    assert.deepEqual(measure(tasks, { tasks: [{ ...task("r", status), ...stale, repeating: true }] }), unset);
    assert.deepEqual(measure(tasks, { tasks: [{ ...task("a", status, "action"), ...stale }] }), unset);
  }
});

test("no nested or weighted aggregate is exposed by a task evaluation", () => {
  const work = { tasks: [task("a", "done"), task("b", "waiting")] };
  const byResult = new Map([["work", work], ["other", { incomplete: true }]]);
  assert.throws(() => evaluate(results, { byResult }), invalid);
  assert.deepEqual(evaluate(tasks, { byResult }), { score: unset });
  assert.deepEqual(evaluate(tasks, { byResult, root: work }), { score: ready(1, 2, 0.5, 50) });
  assert.throws(() => evaluate(tasks, [{ id: "a", progress: tasks }]), invalid);
});

test("ordering, repeated snapshots and unrelated data never change the denominator", () => {
  const root = Object.freeze([task("a", "done"), task("b", "ready"), task("c", "waiting")].map(Object.freeze));
  for (const list of [root, [...root].reverse(), [...root, ...root], [...root, task("other", "done", "action")]]) {
    assert.deepEqual(evaluate(tasks, { root: { tasks: list } }), { score: ready(1, 3, 1 / 3, 33) });
  }
});

function count(done, total) {
  return measure(tasks, { tasks: Array.from({ length: total }, (_, i) => task(String(i), i < done ? "done" : "ready")) });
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

test("extreme numeric readings cannot overflow a task score or trigger false achievement", () => {
  for (const value of [Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE, Infinity, NaN]) {
    const entries = [{ id: "a", value, at: 0 }, { id: "b", value, at: 1 }];
    for (const mode of [pages, weight]) assert.throws(() => measure(mode, { entries }), invalid);
    assert.deepEqual(measure(tasks, { entries, tasks: [task("a", "ready")] }), ready(0, 1, 0, 0));
  }
});

test("reject invalid snapshots and conflicting duplicate IDs", () => {
  for (const row of [null, {}, task(" ", "done"), task(0, "done"), task("a", "unknown"), task("a", "done", "other"),
    { ...task("a", "done"), repeating: "no" }]) assert.throws(() => measure(tasks, { tasks: [row] }), invalid);
  for (const row of [task("a", "waiting"), task("a", "done", "action"), { ...task("a", "done"), repeating: true }]) {
    assert.throws(() => measure(tasks, { tasks: [task("a", "done"), row] }), invalid);
  }
  for (const list of [null, "", {}, 1, true]) assert.throws(() => measure(tasks, { tasks: list }), invalid);
});

test("reject non-object input envelopes and legacy child argument lists", () => {
  for (const value of [null, 42, false, "a", [], [{ id: "a", goalId: "g", progress: tasks }]]) {
    assert.throws(() => measure(tasks, value), invalid);
    assert.throws(() => evaluate(tasks, value), invalid);
    assert.throws(() => evaluate(tasks, { root: value }), invalid);
  }
});
