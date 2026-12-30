import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, editGoal, goalStore, progressOf, reopenGoal, transition } from "../src/goals.ts";
import { candidates, estimate, taskSetup } from "../src/task-setup.ts";
import { groupLinks, inputsFor, taskView } from "../src/links.ts";

const now = 1_795_000_000_000;
const goal = (id, progress) => createGoal(id, { name: id, description: "", icon: null, color: null,
  due: null, start: null, progress }, now);
const tasks = { kind: "tasks" };
const metric = { kind: "sum", start: 0, target: 300, unit: "页" };
const book = goal("book", tasks), review = goal("review", { kind: "results" });
const result = (id, progress) => ({ version: 1, goalId: review.id, id, title: id, progress, order: 0, due: null });
const submit = result("submit", tasks), read = result("read", metric);
const link = (taskId, goalId = "book", resultId = null, role = "count") =>
  ({ version: 1, taskId, goalId, resultId, role, linkedAt: now + 1 });
const task = (id, status = "ready", folder_id = "inbox", due = null) =>
  ({ id, status, folder_id, title: `private-${id}`, due, description: "private notes", tags: ["private tag"] });
const conflict = { code: "conflict" };

function setup() {
  const data = new Map([["goal:book", book], ["goal:review", review], ["goal:pages", goal("pages", metric)],
    ["result:review:submit", submit], ["result:review:read", read]]);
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
    const { links, results, incomplete, entries } = await store.list();
    const refs = { byGoal: groupLinks(links.values()), incomplete, deleted, entries,
      tasks: new Map([...native.values()].map(t => [t.id, taskView(t)])) };
    const inputs = inputsFor(owner.id, refs);
    return { inputs, ...progressOf(owner, results.get(owner.id) ?? [], inputs).evaluation };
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
  const moved = link("a", "review", "submit");
  await assert.rejects(store.saveLink(moved), conflict);
  await store.saveLink(moved, a);
  assert.deepEqual(writes, ["link:a", "link:b", "link:a"]);
  assert.equal((await view(book)).score.percent, 0);
  assert.equal((await view(review)).score.percent, 50);
  await assert.rejects(store.unlink(a), conflict);
  const action = { ...moved, role: "action" };
  await assert.rejects(store.saveLink(action, a), conflict);
  await store.saveLink(action, moved);
  assert.equal((await view(review)).score.percent, 0);
  await store.unlink(action);
  await store.unlink(action);
  assert.equal(data.has("link:a"), false);
  assert.deepEqual(data.get("link:b"), b);
  assert.deepEqual(native, original);
  assert.doesNotMatch(JSON.stringify([...data]), /private|library|inbox|work/);
});

test("validate live permission, task type, owner, result and exact schema before writing", async () => {
  const { store, data, writes } = setup();
  for (const row of [link("r"), link("a", "pages"), link("a", "review"), link("a", "review", "read"),
    link("a", "book", "submit", "action"), link("a", "review", "missing", "action")]) {
    await assert.rejects(store.saveLink(row), conflict);
  }
  await assert.rejects(store.saveLink(link("unknown")), { code: "unavailable" });
  await assert.rejects(store.saveLink(link("a", "missing")), conflict);
  for (const patch of [{ title: "private" }, { version: 2 }, { linkedAt: NaN }, { role: "other" }, { taskId: "" }]) {
    await assert.rejects(store.saveLink({ ...link("a"), ...patch }), { code: "invalid" });
  }
  data.set("goal:book", transition(book, "archive", now + 2));
  await assert.rejects(store.saveLink(link("a")), conflict);
  assert.deepEqual(writes, []);
  await store.saveLink(link("a", "review", null, "action"));
  await store.saveLink(link("r", "review", "submit", "action"));
  await store.saveLink(link("b", "review", "read", "action"));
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
  const { store, native, view, data, writes } = setup();
  data.delete("result:review:read");
  const row = link("a", "review", "submit");
  await store.saveLink(row);
  assert.equal((await view(review)).score.percent, 100);
  native.delete("a");
  const hidden = await view(review);
  assert.equal(hidden.parts[0].percent, null);
  assert.equal(hidden.score.percent, null);
  assert.throws(() => completeGoal(review, [submit], now + 3, hidden.inputs), conflict);
  native.set("a", task("a", "done"));
  const done = completeGoal(review, [submit], now + 4, (await view(review)).inputs);
  await store.save(done, review);
  await assert.rejects(store.saveLink(link("b", "review", "submit")), conflict);
  await store.unlink(row);
  assert.equal((await view(done)).score.percent, 100);
  assert.equal((await view(reopenGoal(done, now + 5))).score.percent, 0);
  assert.deepEqual(writes, ["link:a", "goal:review", "link:a"]);
  assert.doesNotMatch(JSON.stringify(done), /private|taskId|folder_id/);
});

test("do not delete linked results or overwrite unknown versions; incomplete state is isolated", async () => {
  const { store, data, writes, view } = setup();
  const row = link("a", "review", "submit");
  await store.saveLink(row);
  await assert.rejects(store.removeResult(submit), { code: "linked" });
  await store.unlink(row);
  await store.removeResult(submit);
  data.set("link:a", { ...row, version: 9 });
  assert.ok((await store.list()).invalidLinks.has("a"));
  assert.equal((await view(review)).score.state, "incomplete");
  assert.equal((await view(book)).score.state, "unset");
  await assert.rejects(store.saveLink(link("a")), conflict);
  await assert.rejects(store.remove(review), conflict);
  assert.equal(data.get("link:a").version, 9);
  assert.deepEqual(writes, ["link:a", "link:a", "result:review:submit"]);
});

test("resume deletion after interruption without losing rebindings or changing native tasks", async () => {
  const { store, storage, native, data } = setup();
  const original = structuredClone(native);
  const a = link("a", "review", "submit"), b = link("b", "review", null, "action");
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

async function planFixture(ids = ["a", "b"]) {
  const base = setup();
  const { store, data, native, deleted } = base;
  const previous = goal("book", null);
  data.set("goal:book", previous);
  for (const id of ["a", "b", "d", "r"]) data.set(`link:${id}`, link(id, "book", null, "action"));
  const next = editGoal(previous, { ...previous, name: "new name", progress: tasks }, now + 2);
  const read = async () => {
    const board = await store.list();
    return { ...board, byGoal: groupLinks(board.links.values()), readError: false, deleted,
      tasks: new Map([...native].map(([id, t]) => [id, taskView(t)])) };
  };
  const rows = candidates(await read(), "book");
  const plan = taskSetup(store, read, previous, next, rows, new Set(ids));
  return { ...base, rows, next, previous, plan, read };
}

test("UX03 preview estimates match final progress, exclude repeats and drops, and suppress incomplete totals", async () => {
  const { rows, view, plan, next, writes, data } = await planFixture();
  assert.equal(estimate(rows, new Set()).state, "unset");
  assert.equal(estimate(rows, new Set(["a", "r", "d"])).percent, 100);
  assert.equal(estimate(rows, new Set(["a"]), "new").percent, 50);
  const hidden = rows.map(row => row.task.id === "b" ? { ...row, task: undefined } : row);
  assert.equal(estimate(hidden, new Set(["a"])).percent, null);
  assert.deepEqual(writes, []);
  await plan.run();
  assert.deepEqual((await view(next)).score, estimate(rows, new Set(["a", "b"])));
  assert.deepEqual(writes, ["goal:book", "link:a", "link:b"]);
  assert.doesNotMatch(JSON.stringify([...data]), /private/);
  await assert.rejects(planFixture(["r"]), conflict);
  await assert.rejects(planFixture(["d"]), conflict);
  await assert.rejects(planFixture(["unknown"]), conflict);
});

test("UX03 preflight detects silent permission, completion, repeat, parent and ownership changes before any writes", async () => {
  for (const change of [
    ({ native }) => native.delete("a"), ({ native }) => native.get("b").status = "done",
    ({ native }) => native.get("b").due = { repeat: {} }, ({ native }) => native.get("b").status = "dropped",
    ({ data }) => data.set("goal:book", goal("book", metric)), ({ data }) => data.set("link:a", link("a", "review", "submit")),
    ({ data }) => data.set("link:b", { ...data.get("link:b"), linkedAt: now + 3 }),
    ({ data }) => data.set("link:c", link("c", "book", null, "action")),
  ]) {
    const f = await planFixture();
    change(f);
    await assert.rejects(f.plan.run(), conflict);
    assert.deepEqual(f.writes, []);
  }
});

test("UX03 retry only the missing link; never reinstate removed or remotely changed successful rows", async () => {
  for (const fault of ["rejected", "lost", "reassigned", "reverted", "changed owner"]) {
    const { storage, data, plan, writes } = await planFixture();
    const { set } = storage;
    storage.set = async (key, value) => {
      if (key !== "link:b") return set(key, value);
      if (fault === "lost") await set(key, value);
      throw new Error("interrupted");
    };
    if (fault === "lost") await plan.run();
    else {
      await assert.rejects(plan.run(), /interrupted/);
      assert.deepEqual(plan.state, { done: 1, total: 2, parentSaved: true, uncertain: false });
      storage.set = set;
      if (fault === "reassigned") data.set("link:b", link("b", "review", "submit"));
      if (fault === "reverted") data.set("link:a", link("a", "book", null, "action"));
      if (fault === "changed owner") data.set("goal:book", { ...data.get("goal:book"), name: "another device" });
      if (fault !== "rejected") {
        await assert.rejects(plan.run(), conflict);
        assert.deepEqual(writes, ["goal:book", "link:a"]);
        continue;
      }
    }
    await plan.run();
    assert.deepEqual(writes, ["goal:book", "link:a", "link:b"]);
  }
});

test("UX03 stop large selections below the shared write limit; continue without rewriting confirmed keys", async () => {
  const { store, read, data, native, previous, next, writes } = await planFixture();
  const ids = Array.from({ length: 52 }, (_, i) => `extra-${i}`);
  for (const id of ids) {
    data.set(`link:${id}`, link(id, "book", null, "action"));
    native.set(id, task(id));
  }
  const plan = taskSetup(store, read, previous, next, candidates(await read(), "book"), new Set(ids));
  await assert.rejects(plan.run(), { code: "too_fast" });
  assert.equal(plan.state.done, 50);
  assert.equal(writes.length, 51);
  await plan.run();
  assert.equal(writes.length, 53);
  assert.equal(new Set(writes).size, 53);
});
