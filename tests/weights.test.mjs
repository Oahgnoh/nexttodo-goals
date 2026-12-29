import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, decodeGoal, goalStore, progressOf, reopenGoal, transition } from "../src/goals.ts";
import { evaluate, validMode } from "../src/progress.ts";
import { contributionLabel, matchesWeights, share, weightUnits } from "../src/weights.ts";

const equal = { kind: "results" };
const custom = { ...equal, weights: { a: 40, b: 20, c: 40 } };
const child = (id, order) => ({ id, order, goalId: "g", version: 1, title: id, due: null,
  progress: { kind: "sum", start: 0, target: 100, unit: "页" } });
const results = ["a", "b", "c"].map(child);
const parent = progress => createGoal("g", { name: "写书", description: "", start: null, due: null, icon: null, color: null, progress }, 1);
const inputs = (values = [50, 80, 60]) => ({ byResult: new Map(results.map(({ id }, i) =>
  [id, { entries: values[i] ? [{ id, at: 1, value: values[i] }] : [] }])) });
const weighted = (weights = custom.weights) => ({ kind: "results", weights });

test("S12 40/20/40 × 50/80/60 = 20+16+24 = 60; order and names never define ownership", () => {
  const view = evaluate(custom, results, inputs());
  assert.deepEqual(view.parts.map((part, i) => contributionLabel(part, share(custom, results[i], 3))), ["20", "16", "24"]);
  assert.deepEqual([view.score.percent, view.score.ratio, view.score.current, view.score.total], [60, 0.6, 0, 3]);
  assert.equal(evaluate(custom, [results[1], results[0], results[2]], inputs()).score.percent, 60);
  assert.equal(evaluate(equal, results, inputs()).score.percent, 63);
  assert.deepEqual(view.parts, evaluate(equal, results, inputs()).parts);
});

test("S12 percentages must be positive and sum to 100 exactly; two decimal places", () => {
  for (const bad of ["", " ", "0", "-1", "1e2", "0.001", "100.01", "Infinity", "NaN", "2x"]) assert.equal(weightUnits(bad), undefined);
  for (const weights of [null, [], {}, { a: 100, b: 0 }, { a: 110, b: -10 }, { a: "100" }, { a: NaN }, { a: Infinity },
    { a: 99.99 }, { a: 50, b: 50.01 }, { a: 99.999, b: 0.001 }, { "": 100 }]) {
    assert.equal(validMode(weighted(weights)), false);
    assert.throws(() => evaluate(weighted(weights), results, inputs()), { code: "invalid" });
  }
  assert.equal(validMode(weighted({ a: 33.33, b: 33.33, c: 33.34 })), true);
  assert.equal(validMode(weighted({ a: 0.01, b: 99.99 })), true);
});

test("S12 cap before weighting, keep unset shares, never round children or infer success from display", () => {
  const two = results.slice(0, 2);
  assert.equal(evaluate(weighted({ a: 30, b: 70 }), two, inputs([140, 0])).score.percent, 30);
  assert.equal(evaluate(weighted({ a: 10, b: 90 }), two, inputs([49.51, 50.51])).score.percent, 50);
  const tiny = evaluate(weighted({ a: 99.99, b: 0.01 }), two, inputs([100, 0]));
  assert.deepEqual([tiny.score.percent, tiny.score.achieved], [99, false]);
  const pending = [{ ...two[0], progress: { kind: "tasks" } }, two[1]];
  const state = evaluate(weighted({ a: 75, b: 25 }), pending, inputs([0, 100]));
  assert.deepEqual([state.score.percent, state.parts[0].state], [25, "unset"]);
  assert.equal(evaluate(custom, results, { ...inputs(), incomplete: true }).score.percent, null);
});

test("S12 missing, new and substituted result IDs suppress total and confirmation until reassigned", () => {
  for (const list of [[], results.slice(1), [...results, child("d", 4)], [child("d", 4), ...results.slice(1)]]) {
    assert.equal(matchesWeights(custom, list), false);
    assert.equal(evaluate(custom, list, inputs()).score.state, "incomplete");
    assert.throws(() => completeGoal(parent(custom), list, 2, inputs([100, 100, 100])), { code: "conflict" });
  }
});

test("S12 old equal goals and snapshots require no migration; weighted snapshots freeze until explicit reopen", () => {
  const old = parent(equal);
  const archived = transition(old, "archive", 2, results, inputs());
  const original = JSON.stringify(archived);
  assert.equal(progressOf(decodeGoal(archived, "g"), [], inputs([100, 100, 100])).evaluation.score.percent, 63);
  assert.equal(JSON.stringify(archived), original);
  assert.doesNotMatch(original, /weights/);
  const done = completeGoal(parent(custom), results, 3, inputs([100, 100, 100]));
  assert.ok(decodeGoal(done, "g"));
  assert.equal(progressOf(done, results, inputs()).evaluation.score.percent, 100);
  assert.equal(progressOf(reopenGoal(done, 4), results, inputs()).evaluation.score.percent, 60);
  assert.equal(progressOf(transition(archived, "restore", 4), results, inputs()).evaluation.score.percent, 63);
});

function fixture(mode = custom) {
  const goal = parent(mode);
  const data = new Map([["goal:g", goal], ...results.map(row => [`result:g:${row.id}`, row])]);
  const events = [];
  const failures = new Map();
  async function mutate(key, value) {
    const phase = failures.get(events.push(key));
    if (phase === "before") throw new Error("interruption");
    if (value) data.set(key, value); else data.delete(key);
    if (phase === "after") throw new Error("lost reply");
  }
  const reload = () => goalStore({ keys: async () => [...data.keys()], get: async key => data.get(key), set: mutate, remove: mutate });
  async function inspect() {
    const store = reload();
    const board = await store.list();
    assert.equal(board.invalid, 0);
    const current = await store.get("g");
    assert.deepEqual(current, board.goals[0]);
    return progressOf(current, board.results.get("g") ?? [], inputs()).evaluation.score.percent;
  }
  return { goal, data, events, failures, reload, inspect, store: reload() };
}

test("S12 a weight-only save updates one key, checks the old roster, and can restore default equal weights", async () => {
  const { store, goal, inspect, events } = fixture(equal);
  assert.equal(await inspect(), 63);
  await store.saveWeights(goal, results, custom, 2);
  assert.equal(await inspect(), 60);
  await assert.rejects(store.saveWeights(goal, results, equal, 3), { code: "conflict" });
  const current = await store.get("g");
  await assert.rejects(store.saveWeights(current, results.slice(1), equal, 3), { code: "conflict" });
  await assert.rejects(store.saveWeights(current, results, weighted({ a: 100 }), 3), { code: "invalid" });
  await store.saveWeights(current, results, equal, 3);
  assert.equal(await inspect(), 63);
  assert.deepEqual(events, ["goal:g", "goal:g"]);
});

test("S12 weighted add/delete require a full reviewed allocation and never bypass linked-result protection", async () => {
  const { store, data, events, goal } = fixture();
  const edit = { remove: results[1], entries: [] };
  await assert.rejects(store.saveResult(child("d", 3)), { code: "conflict" });
  await assert.rejects(store.removeResult(results[1]), { code: "conflict" });
  await assert.rejects(store.saveWeights(goal, results, custom, 2, edit), { code: "invalid" });
  data.set("link:x", { version: 1, taskId: "x", goalId: "g", resultId: "b", role: "action", linkedAt: 1 });
  await assert.rejects(store.saveWeights(goal, results, equal, 2, edit), { code: "linked" });
  assert.deepEqual(events, []);
});

test("S12 a link or entry arriving during allocation review cannot be silently deleted", async () => {
  const link = { version: 1, taskId: "x", goalId: "g", resultId: "b", role: "action", linkedAt: 2 };
  const entry = { version: 1, id: "x", goalId: "g", resultId: "b", kind: "sum", value: 4, day: "2027-01-02",
    time: "09:00", at: 2, createdAt: 2, updatedAt: 2, note: "", revoked: false };
  for (const [key, row, code] of [["link:x", link, "linked"], ["entry:g:x", entry, "conflict"]]) {
    const { data, goal, inspect } = fixture();
    const store = goalStore({ keys: async () => [...data.keys()], get: async k => data.get(k),
      set: async (k, v) => { data.set(k, v); if (v.allocationChange) data.set(key, row); },
      remove: async () => assert.fail("changed data was not reviewed") });
    await assert.rejects(store.saveWeights(goal, results, weighted({ a: 50, c: 50 }), 2,
      { remove: results[1], entries: [] }), { code });
    assert.deepEqual(data.get(key), row);
    assert.deepEqual(data.get("result:g:b"), results[1]);
    assert.equal(await inspect(), 60);
  }
});

test("S12 interrupted child change, reply loss and compaction failure resolve the right allocation without read writes", async () => {
  for (const [edit, mode, expected] of [[{ add: child("d", 3) }, weighted({ a: 20, b: 20, c: 20, d: 40 }), 38],
    [{ remove: results[1], entries: [] }, weighted({ a: 50, c: 50 }), 55]]) {
    for (const [index, phase] of [[1, "after"], [2, "before"], [2, "after"], [3, "before"]]) {
      const { goal, store, failures, inspect, events, reload } = fixture();
      failures.set(index, phase);
      const saving = store.saveWeights(goal, results, mode, 2, edit);
      if (index === 1 || (index === 2 && phase === "before")) {
        await assert.rejects(saving);
        const writes = events.length;
        assert.equal(await inspect(), 60);
        assert.equal(events.length, writes);
        await reload().saveWeights(goal, results, mode, 2, edit);
      } else await saving;
      const writes = events.length;
      assert.equal(await inspect(), expected);
      assert.equal(events.length, writes);
    }
  }
});
