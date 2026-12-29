import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, measure, validMode, validResultMode } from "../src/progress.ts";

const now = 1_789_000_000_000;
const tasks = Object.freeze({ kind: "tasks" });
const pages = Object.freeze({ kind: "sum", start: 0, target: 300, unit: "页" });
const weight = Object.freeze({ kind: "latest", start: 80, target: 70, unit: "kg" });
const results = Object.freeze({ kind: "results" });
const milestone = (doneAt) => ({ kind: "milestone", doneAt });
const task = (id, status, role = "count") => ({ id, status, role });
const entry = (id, value, at = now) => ({ id, value, at });
const result = (id, progress, order = 0) => ({ version: 1, goalId: "g", id, title: id, order, due: null, progress });
const ready = (current, total, ratio, percent) => ({ state: "ready", current, total, ratio, percent, achieved: ratio === 1 });
const unset = { state: "unset", current: null, total: null, ratio: null, percent: null, achieved: false };
const incomplete = { ...unset, state: "incomplete" };
const invalid = { code: "invalid" };

test("root and result configuration have distinct, non-nesting mode sets", () => {
  for (const mode of [tasks, pages, weight, { ...pages, start: -5, target: 0 }, { ...weight, start: -10 }]) {
    assert.equal(validMode(mode), true);
    assert.equal(validResultMode(mode), true);
  }
  assert.equal(validMode(results), true);
  assert.equal(validResultMode(results), false);
  assert.throws(() => measure(results), invalid);
  for (const at of [null, 0, now, 8.64e15]) {
    assert.equal(validMode(milestone(at)), false);
    assert.equal(validResultMode(milestone(at)), true);
    assert.throws(() => evaluate(milestone(at)), invalid);
  }
  for (const at of [undefined, -1, 0.1, "0", false, NaN, Infinity, 8.64e15 + 1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validResultMode(milestone(at)), false);
    assert.throws(() => measure(milestone(at)), invalid);
  }
});

test("reject missing units, non-finite bounds, zero spans and descending sums", () => {
  const bad = [undefined, null, false, 0, [], {}, "tasks", { kind: "other" }, { ...pages, start: 301 }];
  for (const mode of [pages, weight]) {
    bad.push({ ...mode, target: mode.start });
    for (const unit of ["", " \t　", undefined, null, 12]) bad.push({ ...mode, unit });
    for (const value of [NaN, Infinity, -Infinity, "2", true, undefined, null]) {
      bad.push({ ...mode, start: value }, { ...mode, target: value });
    }
  }
  for (const mode of bad) {
    assert.equal(validMode(mode), false);
    assert.equal(validResultMode(mode), false);
    assert.throws(() => measure(mode), invalid);
    if (mode !== null) assert.throws(() => evaluate(mode), invalid);
  }
});

test("no mode and empty denominators are unset, unlike a numeric baseline", () => {
  for (const mode of [null, tasks, results]) assert.deepEqual(evaluate(mode), { score: unset, parts: [] });
  assert.deepEqual(measure(tasks, { tasks: [task("a", "dropped"), task("b", "deleted"), task("c", "done", "action"),
    { ...task("d", "done"), repeating: true }] }), unset);
  assert.deepEqual(evaluate(pages), { score: ready(0, 300, 0, 0), parts: [] });
  assert.deepEqual(evaluate(weight), { score: ready(80, 70, 0, 0), parts: [] });
  assert.deepEqual(measure({ ...pages, start: 100 }), ready(100, 300, 0, 0));
});

test("recount current one-off tasks after undo, pause, deletion and restoration", () => {
  const a = task("a", "done");
  const others = [task("b", "done"), task("c", "waiting"), task("d", "dropped")];
  const root = { tasks: [a, ...others] };
  assert.deepEqual(evaluate(tasks, [], { root }).score, ready(2, 3, 2 / 3, 67));
  assert.deepEqual(measure(tasks, { tasks: [task("a", "ready"), ...others] }), ready(1, 3, 1 / 3, 33));
  assert.deepEqual(measure(tasks, { tasks: [...root.tasks, { ...a }, task("e", "paused"), task("f", "deleted"),
    task("g", "done", "action"), { ...task("h", "done"), repeating: true }] }), ready(2, 4, 0.5, 50));
  assert.deepEqual(measure(tasks, { tasks: [a, task("c", "deleted")] }), ready(1, 1, 1, 100));
  assert.deepEqual(measure(tasks, { tasks: [a, task("c", "ready")] }), ready(1, 2, 0.5, 50));
});

test("invisible is not deleted: suppress scores until all counted data is visible", () => {
  const list = [result("pass", milestone(now)), result("work", tasks)];
  const work = { tasks: [task("a", "done"), task("b", "invisible")] };
  const byResult = new Map([["work", work]]);
  assert.deepEqual(measure(tasks, work), incomplete);
  assert.deepEqual(measure(tasks, { incomplete: true }), incomplete);
  assert.deepEqual(evaluate(results, list, { byResult }), { score: incomplete, parts: [ready(1, 1, 1, 100), incomplete] });
  byResult.set("work", { tasks: [task("a", "done"), task("b", "done")] });
  assert.deepEqual(evaluate(results, list, { byResult }).score, ready(2, 2, 1, 100));
  assert.deepEqual(measure(pages, { incomplete: true, entries: [entry("a", 300)] }), incomplete);
});

test("sum starts at its baseline and derives from distinct active increments", () => {
  const a = Object.freeze(entry("a", 60)), b = Object.freeze(entry("b", 90));
  const entries = Object.freeze([a, b]);
  assert.deepEqual(evaluate(pages, [], { root: { entries } }).score, ready(150, 300, 0.5, 50));
  assert.deepEqual(measure(pages, { entries: [a, { ...b, revoked: true }] }), ready(60, 300, 0.2, 20));
  assert.deepEqual(measure(pages, { entries: [a, b, { ...b }] }), ready(150, 300, 0.5, 50));
  assert.deepEqual(measure({ ...pages, start: 100 }, { entries: [a] }), ready(160, 300, 0.3, 30));
  assert.deepEqual(measure(pages, { tasks: [task("a", "done")] }), ready(0, 300, 0, 0));
  assert.deepEqual(measure({ ...pages, target: 600 }, { entries }), ready(150, 600, 0.25, 25));
});

test("latest uses effective time then stable ID; backfill, undo and regression recompute", () => {
  const newest = entry("a", 75), backfill = entry("z", 78, now - 1);
  const read = (...entries) => measure(weight, { entries });
  assert.deepEqual(read(newest), ready(75, 70, 0.5, 50));
  assert.deepEqual(read(newest, backfill), ready(75, 70, 0.5, 50));
  assert.deepEqual(read({ ...newest, revoked: true }, backfill), ready(78, 70, 0.2, 20));
  assert.deepEqual(read({ ...newest, revoked: true }), ready(80, 70, 0, 0));
  const tie = entry("b", 72);
  assert.deepEqual(read(tie, newest), ready(72, 70, 0.8, 80));
  assert.deepEqual(read(newest, tie), read(tie, newest));
  assert.deepEqual(read(newest, entry("b", 82, now + 1)), ready(82, 70, 0, 0));
  assert.deepEqual(read(entry("b", 65)), ready(65, 70, 1, 100));
  assert.deepEqual(measure({ ...weight, start: -10, target: 10 }, { entries: [entry("a", 0, 0)] }), ready(0, 10, 0.5, 50));
});

test("a milestone reflects only an explicit mark, including a timestamp of zero", () => {
  const input = { tasks: [task("prep", "done")], entries: [entry("a", 300)] };
  assert.deepEqual(measure(milestone(null), input), ready(0, 1, 0, 0));
  for (const at of [0, now]) assert.deepEqual(measure(milestone(at), input), ready(1, 1, 1, 100));
  assert.deepEqual(measure(milestone(null), input), ready(0, 1, 0, 0));
});

test("equal shares include unstarted and unset results, capping contributions before averaging", () => {
  const list = [result("read", pages, 1), result("pass", milestone(null), 0)];
  const byResult = new Map([["read", { entries: [entry("a", 60), entry("b", 90)] }]]);
  assert.deepEqual(evaluate(results, list, { byResult }), {
    score: ready(0, 2, 0.25, 25), parts: [ready(150, 300, 0.5, 50), ready(0, 1, 0, 0)],
  });
  byResult.set("read", { entries: [entry("a", 420)] });
  const over = ready(420, 300, 1, 100);
  assert.deepEqual(evaluate(results, list, { byResult }), { score: ready(1, 2, 0.5, 50), parts: [over, ready(0, 1, 0, 0)] });
  const empty = result("empty", tasks);
  assert.deepEqual(evaluate(results, [empty, list[0]], { byResult }), { score: ready(1, 2, 0.5, 50), parts: [unset, over] });
  assert.deepEqual(evaluate(results, [empty]), { score: ready(0, 1, 0, 0), parts: [unset] });
});

test("result ID determines the input, never order or root actions; undo recomputes the whole goal", () => {
  const list = Object.freeze([result("read", pages), result("submit", tasks)]);
  const byResult = new Map([["submit", { tasks: [task("B", "waiting")] }],
    ["read", { entries: [entry("a", 60), entry("b", 90)] }], ["unrelated", { incomplete: true }]]);
  const root = { tasks: [task("A", "done")], entries: [entry("root", 300)], incomplete: true };
  const score = () => evaluate(results, list, { root, byResult }).score;
  assert.deepEqual(score(), ready(0, 2, 0.25, 25));
  assert.deepEqual(evaluate(results, [...list].reverse(), { root, byResult }).parts, [ready(0, 1, 0, 0), ready(150, 300, 0.5, 50)]);
  byResult.set("read", { entries: [...byResult.get("read").entries, entry("c", 150)] });
  byResult.set("submit", { tasks: [task("B", "done")] });
  assert.deepEqual(score(), ready(2, 2, 1, 100));
  byResult.set("submit", { tasks: [task("B", "ready")] });
  assert.deepEqual(score(), ready(1, 2, 0.5, 50));
  assert.deepEqual(evaluate(pages, [], { byResult }).score, ready(0, 300, 0, 0));
});

test("decimal arithmetic preserves tenths, nonzero starts and tiny scientific units", () => {
  const add = (start, target, ...values) => measure({ ...pages, start, target }, {
    entries: values.map((value, i) => entry(String(i), value)),
  });
  assert.deepEqual(add(0, 0.3, 0.1, 0.2), ready(0.3, 0.3, 1, 100));
  assert.deepEqual(add(0.7, 1, 0.1, 0.1, 0.1), ready(1, 1, 1, 100));
  assert.deepEqual(add(-0.3, 0.3, 0.2, 0.1), ready(0, 0.3, 0.5, 50));
  assert.deepEqual(add(1e-8, 3e-8, 1e-8), ready(2e-8, 3e-8, 0.5, 50));
  assert.deepEqual(add(0, 1e-323, Number.MIN_VALUE), ready(Number.MIN_VALUE, 1e-323, 0.5, 50));
  assert.deepEqual(add(0, 200, 29), ready(29, 200, 0.145, 15));
});

test("use unrounded parts and reserve 100 percent for an exact or exceeded target", () => {
  const fraction = { ...pages, target: 1 };
  const list = [result("a", fraction), result("b", fraction)];
  const byResult = new Map([["a", { entries: [entry("a", 0.004)] }], ["b", { entries: [entry("b", 0.005)] }]]);
  const low = evaluate(results, list, { byResult });
  assert.deepEqual(low.parts.map((part) => part.percent), [0, 1]);
  assert.deepEqual(low.score, ready(0, 2, 0.0045, 0));
  byResult.set("a", { entries: [entry("a", 1)] });
  byResult.set("b", { entries: [entry("b", 0.9999999999999999)] });
  const high = evaluate(results, list, { byResult });
  for (const score of [high.score, high.parts[1]]) {
    assert.equal(score.percent, 99);
    assert.equal(score.achieved, false);
    assert.ok(score.ratio < 1);
  }
  const many = Array.from({ length: 200 }, (_, i) => task(String(i), i === 0 ? "waiting" : "done"));
  assert.deepEqual(measure(tasks, { tasks: many }), ready(199, 200, 0.995, 99));
});

test("round exact half points only at display, without a floating-point tie or a truncated mean", () => {
  const mode = { ...pages, target: 200 };
  const percent = n => measure(mode, { entries: [entry("a", 28), entry("b", n)] }).percent;
  assert.equal(percent(0.9999999999999999), 14);
  assert.equal(percent(1), 15);
  const list = [result("a", tasks), result("b", tasks), ...Array.from({ length: 6 }, (_, i) => result(String(i), milestone(null)))];
  const byResult = new Map([
    ["a", { tasks: [task("1", "done"), task("2", "ready"), task("3", "ready")] }],
    ["b", { tasks: [task("4", "done"), task("5", "done"), task("6", "ready")] }],
  ]);
  assert.deepEqual(evaluate(results, list, { byResult }).score, ready(0, 8, 0.125, 13));
});

test("finite extremes do not overflow the span, yield NaN or cause false achievement", () => {
  const max = Number.MAX_VALUE;
  for (const start of [-max, max]) {
    const mode = { ...weight, start, target: -start };
    assert.deepEqual(measure(mode, { entries: [entry("a", 0)] }), ready(0, -start, 0.5, 50));
  }
  const sum = { ...pages, start: -max, target: max };
  assert.deepEqual(measure(sum, { entries: [entry("a", max), entry("b", max)] }), ready(max, max, 1, 100));
  const tinyGap = measure({ ...weight, start: -max, target: 1 }, { entries: [entry("a", 0)] });
  assert.equal(tinyGap.percent, 99);
  assert.equal(tinyGap.achieved, false);
  assert.throws(() => measure(pages, { entries: [entry("a", max), entry("b", max)] }), invalid);
});

test("reject invalid increments, readings, timestamps and conflicting snapshots", () => {
  for (const value of [0, -0, -1, -Number.MIN_VALUE]) {
    assert.throws(() => measure(pages, { entries: [entry("a", value)] }), invalid);
  }
  for (const mode of [pages, weight]) {
    for (const value of [NaN, Infinity, -Infinity, "2", false, null, undefined]) {
      assert.throws(() => measure(mode, { entries: [entry("a", value)] }), invalid);
    }
    for (const at of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, "10"]) {
      assert.throws(() => measure(mode, { entries: [entry("a", 1, at)] }), invalid);
    }
    for (const entries of [[null], [entry(" ", 1)], [{ ...entry("a", 1), revoked: "yes" }], [entry("a", 1), entry("a", 2)]]) {
      assert.throws(() => measure(mode, { entries }), invalid);
    }
  }
  for (const list of [[null], [task("a", "unknown")], [task("a", "done"), task("a", "waiting")]]) {
    assert.throws(() => measure(tasks, { tasks: list }), invalid);
  }
});

test("reject duplicate, ownerless, mixed-goal or nested results rather than miscount them", () => {
  const a = result("a", milestone(now)), b = result("b", tasks);
  for (const mode of [null, tasks, weight, pages]) assert.throws(() => evaluate(mode, [a]), invalid);
  for (const list of [[a, a], [{ ...a, goalId: "" }], [a, { ...b, goalId: "other" }], [result("a", results)]]) {
    assert.throws(() => evaluate(results, list), invalid);
  }
});
