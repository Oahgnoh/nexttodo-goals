import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, decodeGoal, editGoal, goalStore, progressOf, reopenGoal, transition } from "../src/goals.ts";
import { evaluate, validMode } from "../src/progress.ts";
import { groupLinks, inputsFor } from "../src/links.ts";

const equal = { kind: "results" };
const custom = { ...equal, weights: { a: 40, b: 20, c: 40 } };
const fields = { name: "写书", description: "", start: null, due: null, icon: null, color: null };
const original = { ...createGoal("g", fields, 1), progress: custom };
const results = ["a", "b", "c"].map((id, order) => ({ id, order, goalId: "g", version: 1, title: id, due: null,
  progress: { kind: "sum", start: 0, target: 100, unit: "页" } }));
const score = percent => ({ state: "ready", percent, ratio: percent / 100, achieved: percent === 100, current: percent, total: 100 });
const task = { id: "x", status: "done", repeating: false };
const link = { version: 1, taskId: "x", goalId: "g", resultId: "b", role: "count", linkedAt: 1 };
const inputs = { root: { tasks: [{ ...task, role: "count" }] } };

function fixture(goal = original) {
  const data = new Map([["goal:g", goal], ...results.map(row => [`result:g:${row.id}`, row]), ["link:x", link]]);
  const events = [], reads = [];
  const storage = {
    keys: async () => [...data.keys()],
    get: async key => { reads.push(key); return structuredClone(data.get(key)); },
    set: async (key, value) => { events.push(key); data.set(key, structuredClone(value)); },
    remove: async key => { events.push(key); data.delete(key); },
  };
  const reload = () => goalStore(storage, async () => task);
  return { data, events, reads, storage, reload, store: reload() };
}

test("S12 no weighting configuration, valid or invalid, can be created, evaluated or written", async () => {
  const { store, events } = fixture();
  for (const weights of [undefined, null, [], {}, { a: 100, b: 0 }, { a: 110, b: -10 }, { a: "100" }, { a: NaN }, { a: Infinity },
    { a: 99.99 }, { a: 50, b: 50.01 }, { a: 99.999, b: 0.001 }, { "": 100 }, { a: 33.33, b: 33.33, c: 33.34 }, custom.weights]) {
    const progress = weights === undefined ? equal : { ...equal, weights };
    assert.equal(validMode(progress), false);
    assert.throws(() => evaluate(progress, inputs), { code: "invalid" });
    assert.throws(() => createGoal("other", { ...fields, progress }, 2), { code: "invalid" });
    await assert.rejects(store.save({ ...original, progress }), { code: "invalid" });
  }
  for (const method of ["saveWeights", "saveResult", "removeResult", "getResults"]) assert.equal(method in store, false);
  assert.deepEqual(events, []);
});

for (const [progress, percent] of [[equal, 63], [custom, 60]]) {
  test(`S12 frozen ${percent}% archive stays historical until restored; never infer a task count`, () => {
    const summary = { at: 2, results, evaluation: { parts: [50, 80, 60].map(score), score: { ...score(percent), current: 0, total: 3 } } };
    const archived = { ...original, progress, updatedAt: 2, archivedAt: 2, summary };
    const before = structuredClone(archived);
    const goal = decodeGoal(archived, "g");
    assert.equal(goal.summary.historical, true);
    assert.deepEqual(goal.previousTracking, { progress, summary });
    assert.equal(progressOf(goal, inputs).evaluation.score.percent, percent);
    assert.deepEqual(Object.keys(goal.summary.evaluation), ["score"]);
    assert.deepEqual(archived, before);
    const restored = transition(goal, "restore", 4);
    assert.equal(progressOf(restored).evaluation.score.state, "unset");
    assert.equal(progressOf(restored, inputs).evaluation.score.percent, 100);
    assert.deepEqual(decodeGoal(restored, "g"), restored);
    assert.equal(decodeGoal({ ...archived, summary: { ...summary, results: [] } }, "g"), undefined);
  });
}

test("S12 reopening an older completion removes its historical label from any new snapshot", async () => {
  const summary = { at: 2, results, evaluation: { parts: results.map(() => score(100)), score: { ...score(100), current: 3, total: 3 } } };
  const { store, reload } = fixture({ ...original, updatedAt: 2, status: "completed", summary });
  const completed = await store.get("g");
  assert.equal(completed.summary.historical, true);
  const active = reopenGoal(completed, 3);
  await store.save(active, completed);
  assert.throws(() => completeGoal(active, 4), { code: "conflict" });
  const done = completeGoal(active, 4, inputs);
  await store.save(done, active);
  const saved = await reload().get("g");
  assert.deepEqual(saved.summary, { at: 4, evaluation: evaluate({ kind: "tasks" }, inputs) });
  assert.deepEqual(saved.previousTracking.summary, summary);
});

test("S12 historical references count once at the goal; stale roles, scope loss and undo do not mutate storage", async () => {
  const { store, data, events, reads } = fixture();
  const before = structuredClone(data);
  const board = await store.list();
  assert.equal(board.invalid, 0);
  assert.equal(reads.some(k => k.startsWith("result:")), false);
  const [goal] = board.goals;
  const refs = { ...board, byGoal: groupLinks(board.links.values()), tasks: new Map(), deleted: new Set() };
  const current = () => progressOf(goal, inputsFor("g", refs)).evaluation.score;
  assert.equal(current().state, "incomplete");
  refs.tasks.set("x", task);
  assert.deepEqual([current().current, current().total, current().percent], [1, 1, 100]);
  refs.tasks.set("x", { ...task, status: "ready" });
  assert.equal(current().percent, 0);
  await assert.rejects(store.saveLink({ ...link, resultId: "a" }, link), { code: "conflict" });
  await assert.rejects(store.saveLink({ ...link, resultId: null }, { ...link, role: "action" }), { code: "conflict" });
  assert.deepEqual(events, []);
  assert.deepEqual(data, before);
  await store.saveLink({ ...link, resultId: null, role: "action" }, link);
  assert.deepEqual(events, ["link:x"]);
  assert.deepEqual(data.get("link:x"), { ...link, resultId: null, role: "action" });
});

test("S12 interrupted allocation data is opaque; a remote change cannot be overwritten on edit", async () => {
  const allocationChange = { mode: equal, remove: "b" };
  const { data, store, events } = fixture({ ...original, allocationChange });
  const goal = await store.get("g");
  assert.deepEqual(goal.previousTracking.allocationChange, allocationChange);
  const edited = editGoal(goal, { ...fields, name: "Revised" }, 3);
  data.set("goal:g", original);
  await assert.rejects(store.save(edited, goal), { code: "conflict" });
  assert.deepEqual(data.get("goal:g"), original);
  assert.deepEqual(events, []);
});

test("S12 confirmed cleanup never removes a reassigned link, foreign result or newer schema", async () => {
  for (const patch of [{ goalId: "other" }, { id: "x" }, { version: 2 }]) {
    const { store, data, events } = fixture();
    data.set("result:g:b", { ...results[1], ...patch });
    await assert.rejects(store.remove(await store.get("g")), { code: "conflict" });
    assert.deepEqual(events, []);
  }
  const { store, data, reload, storage } = fixture();
  const { remove } = storage;
  storage.remove = async k => { if (k === "result:g:b") throw new Error("interrupted"); await remove(k); };
  await assert.rejects(store.remove(await store.get("g")), /interrupted/);
  const moved = { ...link, goalId: "other", resultId: null };
  data.set("link:x", moved);
  storage.remove = remove;
  await reload().retryRemoval("g");
  assert.deepEqual([...data], [["link:x", moved]]);
});
