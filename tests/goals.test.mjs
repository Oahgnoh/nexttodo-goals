import assert from "node:assert/strict";
import test from "node:test";
import {
  completeGoal, createGoal, editGoal, goalStore, reopenGoal, transition, validate,
} from "../src/goals.ts";

const fields = { name: "  读书  ", description: "", icon: null, color: null, start: null, due: null };
const first = Object.freeze(createGoal("a", fields, 10));
const second = createGoal("b", { ...fields, name: "写作", color: "purple", icon: "pen" }, 20);
const snapshot = { result: "300 页", basis: "累计阅读" };
const conflict = { code: "conflict" };

function memory(entries = []) {
  const map = new Map(entries);
  const writes = [];
  const storage = {
    async keys() { return [...map.keys()]; },
    async get(key) { return structuredClone(map.get(key)); },
    async set(key, value) { writes.push(key); map.set(key, structuredClone(value)); },
    async remove(key) { writes.push(key); map.delete(key); },
  };
  return { map, storage, writes, store: goalStore(storage) };
}

test("trim names and validate optional calendar days without timezone rollover", () => {
  assert.equal(first.name, "读书");
  assert.equal(first.progress, null);
  assert.equal(validate(fields), null);
  assert.equal(validate({ ...fields, name: " \t　" }), "name");
  for (const day of ["", "2026-2-03", "2026-02-29", "1900-02-29", "2025-04-31", "2024-00-10",
    "2024-13-01", "2024-01-00", "2024-12-32", "0000-02-02", "2024-03-01T00:00:00Z"]) {
    assert.equal(validate({ ...fields, start: day }), "start", day);
    assert.equal(validate({ ...fields, due: day }), "due", day);
  }
  for (const day of ["0001-01-01", "2000-02-29", "2024-02-29", "9999-12-31"]) {
    assert.equal(validate({ ...fields, start: day }), null);
    assert.equal(validate({ ...fields, due: day }), null);
    assert.equal(validate({ ...fields, start: day, due: day }), null);
  }
  assert.equal(validate({ ...fields, start: "2025-01-01", due: "2024-12-31" }), "range");
  assert.throws(() => createGoal("a", { ...fields, name: " " }, 0), { code: "invalid" });
  assert.throws(() => editGoal(first, { ...fields, due: "2026-02-30" }, 11), { code: "invalid" });
});

test("edit only form fields and keep the prior state through archive/restore", () => {
  const paused = transition(first, "pause", 11);
  const name = "长中文目标".repeat(120);
  const changes = { name, description: "正文\n第二行", icon: "book", color: "#dDeeFF", start: null, due: "2026-10-10" };
  const edited = editGoal(paused, { ...second, ...changes, version: 2, archivedAt: 8, summary: snapshot }, 12);
  assert.deepEqual(edited, { ...paused, ...changes, updatedAt: 12 });
  assert.equal(edited.status, "paused");
  assert.throws(() => transition(paused, "pause", 12), conflict);
  assert.throws(() => transition(first, "resume", 12), conflict);
  assert.throws(() => transition(first, "restore", 12), conflict);
  assert.throws(() => transition(first, "complete", 12), conflict);
  for (const goal of [edited, first]) {
    const archived = transition(goal, "archive", 13);
    assert.deepEqual(archived, { ...goal, archivedAt: 13, updatedAt: 13 });
    for (const action of ["archive", "pause", "resume"]) assert.throws(() => transition(archived, action, 14), conflict);
    assert.throws(() => editGoal(archived, fields, 14), conflict);
    assert.throws(() => completeGoal(archived, snapshot, 14), conflict);
    assert.deepEqual(transition(archived, "restore", 14), { ...goal, updatedAt: 14 });
  }
  assert.equal(transition(edited, "resume", 15).status, "active");
});

test("only an active goal can complete; preserve the summary until explicit reopen", () => {
  assert.throws(() => completeGoal(transition(first, "pause", 11), snapshot, 12), conflict);
  assert.throws(() => completeGoal(first, { ...snapshot, result: "" }, 12), { code: "invalid" });
  const done = completeGoal(first, snapshot, 12);
  assert.deepEqual(done.summary, { ...snapshot, completedAt: 12 });
  assert.throws(() => editGoal(done, fields, 13), conflict);
  assert.throws(() => transition(done, "pause", 13), conflict);
  assert.throws(() => completeGoal(done, snapshot, 13), conflict);
  assert.throws(() => reopenGoal(first, 13), conflict);
  const archived = transition(done, "archive", 13);
  assert.throws(() => reopenGoal(archived, 14), conflict);
  const restored = transition(archived, "restore", 14);
  assert.deepEqual(restored, { ...done, updatedAt: 14 });
  assert.deepEqual(reopenGoal(restored, 15), { ...first, updatedAt: 15 });
});

test("one key per goal, reload from storage, duplicate saves and isolated removal", async () => {
  const { map, store, storage, writes } = memory([["prefs", { language: "en" }]]);
  assert.deepEqual(await store.list(), { goals: [], invalid: 0 });
  await Promise.all([store.save(first), store.save(first), store.save(second)]);
  const loaded = goalStore(storage);
  assert.deepEqual(await loaded.list(), { goals: [first, second], invalid: 0 });
  const next = editGoal(first, { ...fields, name: "读完这本书", color: "#123abc" }, 14);
  await loaded.save(next, first);
  await loaded.save(next, first);
  assert.deepEqual(await store.get("a"), next);
  await loaded.remove(next);
  assert.equal(await store.get("a"), undefined);
  assert.deepEqual([...map], [["prefs", { language: "en" }], ["goal:b", second]]);
  assert.deepEqual(writes, ["goal:a", "goal:b", "goal:a", "goal:a"]);
  await assert.rejects(loaded.save(next, first), { code: "not_found" });
  await assert.rejects(loaded.remove(next), { code: "not_found" });
});

test("bad records and unknown versions are counted but never modified", async () => {
  const bad = [false, [], {}, { id: "different" }, { version: 0 }, { version: 2 }, { name: " " }, { status: "unknown" },
    { color: "#fff" }, { icon: "unknown" }, { description: 4 }, { progress: 0 }, { due: "2027-02-29" }, { updatedAt: 5 },
    { archivedAt: "yesterday" }, { status: "completed" }, { summary: snapshot }];
  const entries = bad.map((record, i) => [`goal:${i}`, record && !Array.isArray(record) && Object.keys(record).length
    ? { ...first, id: String(i), ...record } : record]);
  const { store, map, writes } = memory([["goal:b", second], ...entries]);
  assert.deepEqual(await store.list(), { goals: [second], invalid: bad.length });
  for (const i of bad.keys()) {
    const goal = createGoal(String(i), fields, 15);
    await assert.rejects(store.get(goal.id), conflict);
    await assert.rejects(store.save(goal), conflict);
    await assert.rejects(store.remove(goal), conflict);
  }
  assert.deepEqual(writes, []);
  assert.deepEqual([...map], [["goal:b", second], ...entries]);
});

test("same-millisecond edits and stale deletes do not overwrite newer data", async () => {
  const { store, map, writes } = memory([["goal:a", first]]);
  const edit = editGoal(first, { ...fields, name: "new" }, 10);
  const pause = transition(first, "pause", 10);
  const firstSave = store.save(edit, first);
  const staleSave = store.save(pause, first);
  await firstSave;
  await assert.rejects(staleSave, conflict);
  await assert.rejects(store.remove(first), conflict);
  await assert.rejects(store.save(first), conflict);
  await assert.rejects(store.save(second, first), conflict);
  assert.deepEqual(writes, ["goal:a"]);
  assert.deepEqual(map.get("goal:a"), edit);
  map.set("goal:a", Object.fromEntries(Object.entries(edit).reverse()));
  await store.save(transition(edit, "pause", 11), edit);
  assert.equal(map.get("goal:a").status, "paused");
});

test("propagate storage errors and retry a stable ID after a failed or unacknowledged write", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const { store, storage, map, writes } = memory([["goal:b", second]]);
  const limited = Object.assign(new Error("limit"), { code: "too_fast" });
  const { set, get } = storage;
  storage.set = async () => { throw limited; };
  await assert.rejects(store.save(first), (error) => error === limited);
  assert.deepEqual([...map], [["goal:b", second]]);
  storage.set = async (...args) => { await set(...args); throw limited; };
  await assert.rejects(store.save(first), { code: "too_fast" });
  assert.deepEqual(writes, []);
  t.mock.timers.tick(2000);
  await assert.rejects(store.save(first), (error) => error === limited);
  storage.set = set;
  t.mock.timers.tick(2000);
  await store.save(first);
  assert.deepEqual(writes, ["goal:a"]);
  storage.remove = async () => { throw limited; };
  await assert.rejects(store.remove(first), (error) => error === limited);
  assert.deepEqual(await store.get("a"), first);
  storage.get = async () => { throw limited; };
  await assert.rejects(store.list(), (error) => error === limited);
  storage.get = get;
  assert.deepEqual([...map], [["goal:b", second], ["goal:a", first]]);
});
