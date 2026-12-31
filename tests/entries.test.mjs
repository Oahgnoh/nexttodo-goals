import test from "node:test";
import assert from "node:assert/strict";
import { completeGoal, createGoal, editGoal, goalStore, progressOf, reopenGoal, transition } from "../src/goals.ts";

const now = Date.parse("2026-12-20T08:00:00Z");
const pages = { kind: "sum", start: 0, target: 300, unit: "页" };
const weight = { kind: "latest", start: 80, target: 70, unit: "kg" };
const frequency = { kind: "frequency", by: "days", target: 30, period: { unit: "week", target: 3 } };
const fields = { name: "Book", description: "Goal notes", start: null, due: null, icon: null, color: null };
const root = createGoal("book", fields, now);
const row = (id, value) => ({ version: 1, id, goalId: "book", resultId: null, kind: "sum", day: "2026-12-20",
  time: "08:00", at: now, value, note: "private note", revoked: false, createdAt: now, updatedAt: now });
const tasks = { root: { tasks: [{ id: "a", status: "done", role: "count" }] } };

function setup(progress = pages) {
  const data = new Map([["goal:book", { ...root, progress }], ["entry:book:a", row("a", 300)],
    ["entry:book:b", { ...row("b", 90), revoked: true }], ["entry:book2:a", { ...row("a", 75), goalId: "book2" }]]);
  const writes = [], reads = [];
  const storage = {
    async keys() { return [...data.keys()]; },
    async get(key) { reads.push(key); return structuredClone(data.get(key)); },
    async set(key, value) { writes.push(key); data.set(key, structuredClone(value)); },
    async remove(key) { writes.push(key); data.delete(key); },
  };
  return { data, writes, reads, store: goalStore(storage), storage };
}

for (const progress of [pages, weight, frequency, null]) {
  test(`S06 ${progress?.kind ?? "deferred"} goals read only task data; edits keep historical records intact`, async () => {
    const { data, reads, writes, store, storage } = setup(progress);
    const before = structuredClone(data);
    const snapshot = await store.list();
    const [goal] = snapshot.goals;
    assert.equal(snapshot.invalid, 0);
    assert.deepEqual(goal.progress, { kind: "tasks" });
    assert.equal(progressOf(goal).evaluation.score.state, "unset");
    assert.equal(progressOf(goal, tasks).evaluation.score.percent, 100);
    assert.deepEqual(reads, ["goal:book"]);
    assert.deepEqual(writes, []);
    assert.deepEqual(data, before);
    assert.throws(() => createGoal("new", { ...fields, progress }, now), { code: "invalid" });
    assert.throws(() => editGoal(goal, { ...fields, progress }, now + 1), { code: "invalid" });
    const edited = editGoal(goal, { ...fields, name: "Edited" }, now + 1);
    await store.save(edited, goal);
    assert.deepEqual(writes, ["goal:book"]);
    assert.deepEqual(await goalStore(storage).get("book"), edited);
    if (progress) assert.deepEqual(edited.previousTracking, { progress, summary: null });
    for (const [key, value] of before) if (key.startsWith("entry:")) assert.deepEqual(data.get(key), value);
    assert.equal(reads.some(k => k.startsWith("entry:")), false);
    assert.equal("saveEntry" in store || "getEntries" in store || "switchMode" in store, false);
  });
}

test("S06 stale edits never overwrite a concurrent change of former tracking data", async () => {
  const { data, writes, store } = setup();
  const goal = await store.get("book");
  const changed = { ...root, progress: { ...pages, target: 400 } };
  data.set("goal:book", changed);
  await assert.rejects(store.save(editGoal(goal, fields, now + 1), goal), { code: "conflict" });
  await assert.rejects(store.remove(goal), { code: "conflict" });
  assert.deepEqual(data.get("goal:book"), changed);
  assert.deepEqual(writes, []);
});

test("S06 lost acknowledgement and throttled edits retry the original goal without rewriting history", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const { store, storage, writes } = setup();
  const before = await store.get("book"), after = editGoal(before, { ...fields, name: "Changed" }, now + 1);
  const { set } = storage;
  storage.set = async () => { throw Object.assign(new Error(), { code: "too_fast" }); };
  await assert.rejects(store.save(after, before), { code: "too_fast" });
  storage.set = async (...args) => { await set(...args); throw new Error("lost"); };
  await assert.rejects(store.save(after, before), { code: "too_fast" });
  assert.deepEqual(writes, []);
  t.mock.timers.tick(2100);
  await assert.rejects(store.save(after, before), /lost/);
  storage.set = set;
  await goalStore(storage).save(after, before);
  assert.deepEqual(writes, ["goal:book"]);
  assert.deepEqual(await store.get("book"), after);
});

test("S06 pause, completion, archive and reopen never use old amounts or copy logs into summaries", async () => {
  const { store, data } = setup();
  const goal = await store.get("book");
  const paused = transition(goal, "pause", now + 1);
  await store.save(paused, goal);
  assert.throws(() => completeGoal(paused, now + 2, tasks), { code: "conflict" });
  const active = transition(paused, "resume", now + 2);
  await store.save(active, paused);
  assert.throws(() => completeGoal(active, now + 3), { code: "conflict" });
  const completed = completeGoal(active, now + 3, tasks);
  await store.save(completed, active);
  assert.doesNotMatch(JSON.stringify(completed.summary), /private note|revoked|entry:|target|historical/);
  data.set("entry:book:a", row("a", 0.1));
  assert.equal(progressOf(await store.get("book")).evaluation.score.current, 1);
  const reopened = reopenGoal(completed, now + 4);
  await store.save(reopened, completed);
  assert.equal(progressOf(reopened).evaluation.score.state, "unset");
  const archived = transition(reopened, "archive", now + 5);
  await store.save(archived, reopened);
  assert.equal(progressOf(await store.get("book"), tasks).evaluation.score.percent, null);
});

test("S06 unknown record versions, mismatched owners and malformed IDs stop deletion before any write", async () => {
  for (const patch of [{ version: 9 }, { goalId: "other" }, { id: "b" }, { id: "" }]) {
    const { store, writes, data } = setup();
    data.set("entry:book:a", { ...row("a", 60), ...patch });
    const before = structuredClone(data);
    await assert.rejects(store.remove(await store.get("book")), { code: "conflict" });
    assert.deepEqual(data, before);
    assert.deepEqual(writes, []);
  }
});

test("S06 explicit whole-goal deletion resumes after interruption and never removes another goal's logs", async () => {
  const { store, data, storage, writes } = setup();
  const { remove } = storage;
  storage.remove = async key => { if (key === "entry:book:b") throw new Error("offline"); await remove(key); };
  await assert.rejects(store.remove(await store.get("book")), /offline/);
  const reboot = goalStore(storage);
  const n = writes.length;
  assert.deepEqual((await reboot.list()).cleanup, ["book"]);
  assert.equal(writes.length, n);
  storage.remove = remove;
  await reboot.retryRemoval("book");
  assert.deepEqual([...data.keys()], ["entry:book2:a"]);
  assert.equal(writes.filter(k => k === "entry:book:a").length, 1);
});
