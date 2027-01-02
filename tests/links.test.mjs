import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, goalStore, progressOf, reopenGoal } from "../src/goals.ts";
import { groupLinks, inputsFor, moveLink, orderedLinks, samePosition, taskView } from "../src/links.ts";

const now = 1_795_000_000_000;
const goal = id => createGoal(id, { name: id, description: "", icon: null, color: null, due: null, start: null }, now);
const book = goal("book"), review = goal("review");
const completed = completeGoal(book, now + 2, { tasks: [{ id: "a", status: "done" }] });
const link = (taskId, goalId = "book", role = "count") =>
  ({ version: 2, taskId, goalId, role, linkedAt: now + 1 });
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
    return { inputs, score: progressOf(owner, inputs) };
  }
  return { store, storage, native, data, view, writes, deleted };
}

test("one key per task: duplicate, legacy role, move, stale move and unlink across folders", async () => {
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
  assert.equal(samePosition(action, moved), true);
  await store.saveLink(action, a);
  await store.saveLink(action, moved);
  assert.deepEqual(data.get("link:a"), moved);
  assert.equal((await view(review)).score.percent, 100);
  await store.unlink(moved);
  await store.unlink(moved);
  assert.equal(data.has("link:a"), false);
  assert.deepEqual(data.get("link:b"), b);
  assert.deepEqual(native, original);
  assert.doesNotMatch(JSON.stringify([...data]), /private|library|inbox|work/);
});

test("combined unlink rechecks native access and exact ownership before deletion and again before cleanup", async () => {
  const { store, data, native, writes, storage } = setup();
  const a = link("a"), moved = link("a", "review");
  const task = taskView(native.get("a"));
  const attempts = [];
  const deletion = { task, apply: async ops => { attempts.push(ops); } };
  for (const current of [undefined, moved, { ...a, linkedAt: a.linkedAt + 1 }]) {
    data.set("link:a", current);
    await assert.rejects(store.unlink(a, deletion), conflict);
    assert.deepEqual(data.get("link:a"), current);
  }
  data.set("link:a", a);
  for (const patch of [{ title: "changed" }, { folderId: "moved" }, { repeating: true }, { status: "paused" }]) {
    await assert.rejects(store.unlink(a, { ...deletion, task: { ...task, ...patch } }), conflict);
  }
  for (const current of [undefined, { ...task, restricted: "readOnly" }]) {
    const restricted = goalStore(storage, async (id, withAccess) => {
      assert.equal(id, "a");
      assert.equal(withAccess, true);
      return current;
    });
    await assert.rejects(restricted.unlink(a, deletion), { code: "unavailable" });
  }
  assert.deepEqual(attempts, []);
  await assert.rejects(store.unlink(a, { task, apply: async ops => {
    attempts.push(ops);
    data.set("link:a", moved);
  } }), conflict);
  assert.deepEqual(attempts, [[{ op: "task.delete", id: "a" }]]);
  assert.deepEqual(data.get("link:a"), moved);
  assert.deepEqual(writes, []);
});

test("linked task order survives reload, leaves hidden slots intact and treats a relink as new", async () => {
  const { store, storage, data, writes, view } = setup();
  const a = link("a"), b = link("b"), c = link("c"), r = link("r", "review");
  for (const row of [c, b, a, r]) await store.saveLink(row);
  const reload = async () => {
    const { links, orders } = await goalStore(storage).list({ includeOrders: true });
    return orderedLinks(groupLinks(links.values()).get("book"), orders.get("book"));
  };
  const initial = await reload();
  const progress = await view(book);
  assert.deepEqual(initial, [a, b, c]);
  const moved = moveLink(initial, [initial[0], initial[2]], 1, 0);
  assert.deepEqual(moved, [c, b, a]);
  writes.length = 0;
  await store.saveOrder("book", moved);
  await store.saveOrder("book", moved); // Lost reply.
  assert.deepEqual(writes, ["order:book"]);
  assert.deepEqual(await reload(), moved);
  assert.deepEqual(await view(book), progress);
  assert.equal((await store.list({ actionsOnly: true })).orders.size, 0);
  await store.unlink(c);
  assert.deepEqual(await reload(), [b, a]);
  const again = { ...c, linkedAt: now + 5 };
  await store.saveLink(again);
  assert.deepEqual(await reload(), [b, a, again]);
  data.set("order:review", [[r.taskId, r.linkedAt]]);
  await store.remove(book);
  assert.equal(data.has("order:book"), false);
  assert.deepEqual(data.get("order:review"), [[r.taskId, r.linkedAt]]);
  assert.deepEqual(data.get("link:r"), r);
});

test("linked task order refuses stale, malformed, foreign or frozen positions without overwriting data", async () => {
  const { store, data, writes } = setup();
  const a = link("a"), b = link("b");
  await store.saveLink(a);
  await store.saveLink(b);
  await store.saveOrder("book", [b, a]);
  const prior = data.get("order:book");
  writes.length = 0;
  await assert.rejects(store.saveOrder("book", [a, b]), conflict);
  await assert.rejects(store.saveOrder("book", [a, a], prior), { code: "invalid" });
  await assert.rejects(store.saveOrder("review", [a, b]), { code: "invalid" });
  data.set("goal:book", completed);
  await assert.rejects(store.saveOrder("book", [a, b], prior), conflict);
  data.set("goal:book", book);
  data.set("link:b", link("b", "review"));
  await assert.rejects(store.saveOrder("book", [a, b], prior), conflict);
  data.set("link:b", b);
  data.set("order:book", [["a", now], ["a", now]]);
  const snapshot = await store.list({ includeOrders: true });
  assert.equal(snapshot.invalid, 1);
  assert.equal(snapshot.orders.has("book"), false);
  await assert.rejects(store.saveOrder("book", [a, b]), conflict);
  await assert.rejects(store.remove(book), conflict);
  assert.deepEqual(writes, []);
});

test("validate live permission, task type, owner and exact schema before writing", async () => {
  const { store, data, writes } = setup();
  await store.saveLink(link("r", "review", "action"));
  await assert.rejects(store.saveLink(link("unknown")), { code: "unavailable" });
  for (const patch of [{ title: "private" }, { version: 9 }, { linkedAt: NaN }, { role: "other" }, { taskId: "" }, { goalId: "a:b" }]) {
    await assert.rejects(store.saveLink({ ...link("a"), ...patch }), { code: "invalid" });
  }
  data.set("goal:book", completed);
  for (const role of ["count", "action"]) {
    await assert.rejects(store.saveLink(link("a", "missing", role)), conflict);
    await assert.rejects(store.saveLink(link("a", "book", role)), conflict);
  }
  assert.deepEqual(writes, ["link:r"]);
  await store.saveLink(link("a", "review", "action"));
  await store.saveLink(link("b", "review"));
  await store.saveLink(link("c", "pages", "action"));
  assert.equal(writes.length, 4);
});

test("derive by current status, not event counts, and never persist a task or running score", async () => {
  const { store, data, native, view, writes, deleted } = setup();
  for (const id of native.keys()) await store.saveLink(link(id, "book", id === "r" ? "action" : "count"));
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
  await check(2, 5, 40);
  native.get("d").status = "dropped";
  native.delete("a");
  assert.equal((await view(book)).score.state, "incomplete");
  deleted.add("a");
  await check(2, 3, 67);
  native.set("a", task("a", "done"));
  await check(3, 4, 75);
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
  const row = link("a", "review");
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
  const a = link("a", "review"), b = link("b", "review", "action");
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

test("changes to task recurrence and status recalculate the score without rewriting links", async () => {
  const { store, data, native, writes, view } = setup();
  for (const id of ["a", "b", "r", "d"]) data.set(`link:${id}`, link(id));
  const state = await store.list();
  assert.equal(state.invalid, 0);
  assert.deepEqual(state.links.get("r"), link("r"));
  const recurring = native.get("r").due;
  native.get("r").due = null;
  native.get("d").status = "ready";
  assert.equal((await view(book)).score.percent, 25);
  native.get("r").due = recurring;
  native.get("d").status = "dropped";
  const { score, inputs } = await view(book);
  assert.deepEqual([score.current, score.total, score.percent], [1, 2, 50]);
  assert.equal(inputs.tasks.length, 4);
  await store.saveLink(link("r"), link("r"));
  assert.deepEqual(data.get("link:r"), link("r"));
  const action = link("r", "book", "action");
  await store.saveLink(action, { ...link("r"), linkedAt: now });
  assert.deepEqual(data.get("link:r"), link("r"));
  await store.saveLink(action, link("r"));
  assert.deepEqual(data.get("link:r"), link("r"));
  assert.deepEqual(writes, []);
  assert.deepEqual((await view(book)).score, score);
});

test("preflight detects silent permission, completion, repeat, parent and ownership changes before writes", async () => {
  for (const change of [
    ({ native }) => native.delete("a"), ({ native }) => native.get("a").status = "ready",
    ({ native }) => native.get("a").due = { repeat: {} }, ({ native }) => native.get("a").status = "dropped",
    ({ native }) => native.get("a").folder_id = "other", ({ native }) => native.get("a").title = "edited",
    ({ data }) => data.set("goal:book", { ...book, name: "edited" }), ({ data }) => data.set("link:a", link("a", "review")),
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
  for (const fault of ["rejected", "lost", "reassigned", "changed owner"]) {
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
    if (fault === "reassigned") data.set("link:b", link("b", "review"));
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
    data.set(`link:${id}`, link(id));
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
