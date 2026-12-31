import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, goalStore, progressOf, reopenGoal, transition } from "../src/goals.ts";
import { groupLinks, inputsFor, taskView } from "../src/links.ts";

const now = 1_795_000_000_000;
const goal = id => createGoal(id, { name: id, description: "", icon: null, color: null, due: null, start: null }, now);
const book = goal("book"), review = goal("review");
const link = (taskId, goalId = "book", resultId = null, role = "count") =>
  ({ version: 1, taskId, goalId, resultId, role, linkedAt: now + 1 });
const task = (id, status = "ready", folder_id = "inbox", due = null) =>
  ({ id, status, folder_id, title: `private-${id}`, due, description: "private notes", tags: ["private tag"] });
const conflict = { code: "conflict" };

function setup() {
  const data = new Map([["goal:book", book], ["goal:review", review], ["goal:pages", goal("pages")]]);
  const native = new Map([task("a", "done", "library"), task("b", "waiting", "work"), task("c", "paused"),
    task("d", "dropped"), task("r", "ready", "work", { date: "2026-12-29", repeat: { every: 1 } })].map(row => [row.id, row]));
  const writes = [];
  const storage = {
    async keys() { return [...data.keys()]; },
    async get(key) { return structuredClone(data.get(key)); },
    async set(key, value) { data.set(key, structuredClone(value)); writes.push(key); },
    async remove(key) { data.delete(key); writes.push(key); },
  };
  const store = goalStore(storage, async id => native.has(id) ? taskView(native.get(id)) : undefined);
  const deleted = new Set();
  async function view(owner) {
    const { links, incomplete } = await store.list();
    const refs = { byGoal: groupLinks(links.values()), incomplete, deleted,
      tasks: new Map([...native.values()].map(t => [t.id, taskView(t)])) };
    const inputs = inputsFor(owner.id, refs);
    return { inputs, ...progressOf(owner, inputs).evaluation };
  }
  return { store, storage, native, data, view, writes, deleted };
}

test("one key per task: duplicate, role change, move, stale move and unlink across folders", async () => {
  const { store, native, data, writes, view } = setup();
  const original = structuredClone(native);
  const a = link("a"), b = link("b");
  await Promise.all([store.saveLink(a), store.saveLink({ ...a, linkedAt: now + 2 }), store.saveLink(b)]);
  assert.deepEqual(writes, ["link:a", "link:b"]);
  assert.equal((await view(book)).score.percent, 50);
  const moved = link("a", "review");
  await assert.rejects(store.saveLink(moved), conflict);
  await store.saveLink(moved, a);
  assert.deepEqual(writes, ["link:a", "link:b", "link:a"]);
  assert.equal((await view(book)).score.percent, 0);
  assert.equal((await view(review)).score.percent, 100);
  await assert.rejects(store.unlink(a), conflict);
  const action = { ...moved, role: "action" };
  await assert.rejects(store.saveLink(action, a), conflict);
  await store.saveLink(action, moved);
  assert.equal((await view(review)).score.state, "unset");
  await store.unlink(action);
  await store.unlink(action);
  assert.equal(data.has("link:a"), false);
  assert.deepEqual(data.get("link:b"), b);
  assert.deepEqual(native, original);
  assert.doesNotMatch(JSON.stringify([...data]), /private|library|inbox|work/);
});

test("validate live permission, task type, owner and exact schema before writing", async () => {
  const { store, data, writes } = setup();
  for (const row of [link("r"), link("a", "review", "submit"), link("a", "review", "read"),
    link("a", "book", "submit", "action"), link("a", "review", "missing", "action")]) {
    await assert.rejects(store.saveLink(row), conflict);
  }
  await assert.rejects(store.saveLink(link("unknown")), { code: "unavailable" });
  await assert.rejects(store.saveLink(link("a", "missing")), conflict);
  for (const patch of [{ title: "private" }, { version: 2 }, { linkedAt: NaN }, { role: "other" }, { taskId: "" }, { resultId: "" }]) {
    await assert.rejects(store.saveLink({ ...link("a"), ...patch }), { code: "invalid" });
  }
  data.set("goal:book", transition(book, "archive", now + 2));
  await assert.rejects(store.saveLink(link("a")), conflict);
  assert.deepEqual(writes, []);
  await store.saveLink(link("a", "review", null, "action"));
  await store.saveLink(link("r", "review", null, "action"));
  await store.saveLink(link("b", "review"));
  await store.saveLink(link("c", "pages", null, "action"));
  assert.equal(writes.length, 4);
});

test("derive by current status, not event counts, and never persist a task or running score", async () => {
  const { store, data, native, view, writes, deleted } = setup();
  for (const id of native.keys()) await store.saveLink(link(id, "book", null, id === "r" ? "action" : "count"));
  const before = structuredClone(data);
  const check = async (current, total, percent) => {
    const { score } = await view(book);
    assert.deepEqual([score.current, score.total, score.percent], [current, total, percent]);
  };
  await check(1, 3, 33);
  native.get("b").status = "done";
  await check(2, 3, 67);
  native.get("a").status = "ready";
  native.get("r").completions = { count: 999 };
  native.get("r").due.date = "2027-01-02";
  await check(1, 3, 33);
  native.get("r").status = "done";
  native.get("r").due = null;
  native.get("d").status = "ready";
  await check(1, 4, 25);
  native.get("d").status = "dropped";
  native.delete("a");
  assert.equal((await view(book)).score.state, "incomplete");
  deleted.add("a");
  await check(1, 2, 50);
  native.set("a", task("a", "done"));
  await check(2, 3, 67);
  assert.deepEqual(data, before);
  assert.equal(writes.length, 5);
});

test("lost access hides even an otherwise complete aggregate; restoration, freeze and reopen derive again", async () => {
  const { store, native, view, writes } = setup();
  const row = link("a", "review");
  await store.saveLink(row);
  assert.equal((await view(review)).score.percent, 100);
  native.delete("a");
  const hidden = await view(review);
  assert.equal(hidden.inputs.incomplete, true);
  assert.equal(hidden.score.percent, null);
  assert.throws(() => completeGoal(review, now + 3, hidden.inputs), conflict);
  native.set("a", task("a", "done"));
  const done = completeGoal(review, now + 4, (await view(review)).inputs);
  await store.save(done, review);
  await assert.rejects(store.saveLink(link("b", "review")), conflict);
  await store.unlink(row);
  assert.equal((await view(done)).score.percent, 100);
  assert.equal((await view(reopenGoal(done, now + 5))).score.state, "unset");
  assert.deepEqual(writes, ["link:a", "goal:review", "link:a"]);
  assert.doesNotMatch(JSON.stringify(done), /private|taskId|folder_id/);
});

test("unknown link versions cannot be overwritten or deleted; incomplete state is isolated", async () => {
  const { store, data, writes, view } = setup();
  const row = link("a", "review", "submit");
  data.set("link:a", { ...row, version: 9 });
  assert.ok((await store.list()).invalidLinks.has("a"));
  assert.equal((await view(review)).score.state, "incomplete");
  assert.equal((await view(book)).score.state, "unset");
  await assert.rejects(store.saveLink(link("a")), conflict);
  await assert.rejects(store.unlink(row), conflict);
  await assert.rejects(store.remove(review), conflict);
  assert.equal(data.get("link:a").version, 9);
  assert.deepEqual(writes, []);
});

test("resume deletion after interruption without losing rebindings or changing native tasks", async () => {
  const { store, storage, native, data } = setup();
  const original = structuredClone(native);
  const a = link("a", "review"), b = link("b", "review", null, "action");
  await store.saveLink(a);
  await store.saveLink(b);
  await store.saveLink(link("c"));
  const { remove } = storage;
  storage.remove = async key => { if (key === "link:b") throw new Error("offline"); await remove(key); };
  await assert.rejects(store.remove(review), /offline/);
  assert.deepEqual((await store.list()).cleanup, ["review"]);
  await assert.rejects(store.saveLink(a), conflict);
  storage.remove = remove;
  await store.saveLink(link("b"), b);
  await store.retryRemoval("review");
  assert.deepEqual(data.get("link:b"), link("b"));
  assert.deepEqual(data.get("link:c"), link("c"));
  assert.deepEqual([...data.keys()], ["goal:book", "goal:pages", "link:b", "link:c"]);
  assert.deepEqual(native, original);
});

test("old task positions aggregate once by owner; only an explicit change writes a direct position", async () => {
  const { store, data, writes, view } = setup();
  const prior = link("a", "book", "retired");
  data.set("link:a", prior);
  data.set("link:b", link("b"));
  data.set("link:r", link("r", "book", "other"));
  data.set("link:d", link("d", "book", "other"));
  const state = await store.list();
  assert.equal(state.invalid, 0);
  assert.deepEqual(state.links.get("a"), prior);
  const { score, inputs } = await view(book);
  assert.deepEqual([score.current, score.total, score.percent], [1, 2, 50]);
  assert.equal(inputs.root.tasks.length, 4);
  assert.deepEqual(writes, []);
  await assert.rejects(store.saveLink(link("a"), { ...prior, resultId: "elsewhere" }), conflict);
  await assert.rejects(store.saveLink(prior, prior), conflict);
  await store.saveLink(link("a"), prior);
  assert.deepEqual(data.get("link:a"), link("a"));
  assert.deepEqual(writes, ["link:a"]);
  assert.deepEqual((await view(book)).score, score);
});

test("preflight detects silent permission, completion, repeat, parent and ownership changes before writes", async () => {
  for (const change of [
    ({ native }) => native.delete("a"), ({ native }) => native.get("a").status = "ready",
    ({ native }) => native.get("a").due = { repeat: {} }, ({ native }) => native.get("a").status = "dropped",
    ({ native }) => native.get("a").folder_id = "other", ({ native }) => native.get("a").title = "edited",
    ({ data }) => data.set("goal:book", { ...book, name: "edited" }), ({ data }) => data.set("link:a", link("a", "review", "submit")),
    ({ data }) => data.set("link:a", { ...link("a"), linkedAt: now + 3 }),
  ]) {
    const f = setup();
    const expected = { parent: book, task: taskView(f.native.get("a")) };
    change(f);
    await assert.rejects(f.store.saveLink(link("a"), undefined, expected), { code: f.native.has("a") ? "conflict" : "unavailable" });
    assert.deepEqual(f.writes, []);
  }
});

test("retry only an unacknowledged link; never overwrite a changed position or owner", async () => {
  for (const fault of ["rejected", "lost", "reassigned", "reverted", "changed owner"]) {
    const { storage, data, native, store, writes } = setup();
    const { set } = storage;
    const expected = { parent: book, task: taskView(native.get("b")) };
    const save = () => store.saveLink(link("b"), undefined, expected);
    storage.set = async (key, value) => {
      if (fault === "lost") await set(key, value);
      throw new Error("interrupted");
    };
    await assert.rejects(save(), /interrupted/);
    storage.set = set;
    if (fault === "reassigned") data.set("link:b", link("b", "review", "submit"));
    if (fault === "reverted") data.set("link:b", link("b", "book", null, "action"));
    if (fault === "changed owner") data.set("goal:book", { ...book, name: "another device" });
    if (fault !== "rejected" && fault !== "lost") {
      await assert.rejects(save(), conflict);
      assert.deepEqual(writes, []);
      continue;
    }
    await save();
    await save();
    assert.deepEqual(writes, ["link:b"]);
  }
});

test("large existing sets are calculated in memory without rewriting confirmed keys", async () => {
  const { store, data, native, view, writes } = setup();
  for (let i = 0; i < 120; i++) {
    const id = `extra-${i}`;
    data.set(`link:${id}`, link(id, "book", i % 2 ? null : "old"));
    native.set(id, task(id, i < 60 ? "done" : "waiting"));
  }
  assert.equal((await view(book)).score.percent, 50);
  assert.deepEqual(writes, []);
  await store.saveLink(link("a"));
  const { score } = await view(book);
  assert.deepEqual([score.current, score.total], [61, 121]);
  assert.deepEqual(writes, ["link:a"]);
  assert.doesNotMatch(JSON.stringify([...data]), /private/);
});
