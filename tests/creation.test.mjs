import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, goalStore } from "../src/goals.ts";
import { resolveCreate, taskCreation, writableFolder } from "../src/creation.ts";
import { samePosition, taskView } from "../src/links.ts";

const now = 1_795_000_000_000;
const goal = createGoal("g", { name: "阅读", icon: null, color: null, description: "", start: null, due: null }, now);
const completed = completeGoal(goal, now + 1, { tasks: [{ id: "previous", status: "done" }] });
const root = { id: "root", parent_id: null, name: "parent" };
const folder = { id: "chosen", parent_id: root.id, name: "private folder" };
const draft = { goalId: "g", role: "count", folderId: folder.id, title: " private title ", start: "2028-02-28", due: "2028-02-29" };
const error = code => Object.assign(new Error(code), { code });

function fixture() {
  const records = new Map([["goal:g", goal]]);
  const events = [], attempts = [];
  let sequence = 0;
  const storage = {
    async keys() { return [...records.keys()]; },
    async get(key) { return structuredClone(records.get(key)); },
    async set(key, value) { events.push([key, value.step]); records.set(key, structuredClone(value)); },
    async remove(key) { events.push([key, "remove"]); records.delete(key); },
  };
  const data = { tasks: [], folders: [root, folder], shares: [] };
  const host = {
    context: { user: "me" }, storage, id: () => `id${++sequence}`, data: async () => data,
    async apply(ops) {
      attempts.push(ops);
      const [op] = ops;
      events.push([op.op, op.id]);
      data.tasks.push({ ...op, status: "ready" });
    },
  };
  const reload = () => {
    const store = goalStore(storage, async id => {
      const row = (await host.data()).tasks.find(task => task.id === id);
      return row && taskView(row);
    });
    const resolve = (item, action = "link") => resolveCreate(storage, store, item, action);
    return { store, creation: taskCreation(host, store), resolve };
  };
  return { storage, data, records, events, attempts, host, reload, ...reload() };
}

test("S05 journal precedes one native batch, then the existing link and cleanup, even on double submit", async () => {
  const { creation, attempts, data, events, records } = fixture();
  const expected = await creation.destination(goal.id);
  assert.deepEqual(expected, goal);
  const first = creation.submit({ ...draft, expected });
  await assert.rejects(creation.submit(draft), { code: "too_fast" });
  await first;
  assert.deepEqual(attempts, [[{ op: "task.create", id: "id2", title: "private title", start: draft.start, folder_id: "chosen", due: { date: draft.due } }]]);
  assert.deepEqual(events, [["create:id1", "verify"], ["task.create", "id2"], ["create:id1", "link"],
    ["link:id2", undefined], ["create:id1", "remove"]]);
  assert.equal(data.tasks.length, 1);
  const saved = records.get("link:id2");
  assert.ok(Number.isSafeInteger(saved.linkedAt));
  assert.deepEqual(saved, { version: 2, taskId: "id2", goalId: goal.id, role: "count", linkedAt: saved.linkedAt });
  assert.doesNotMatch(JSON.stringify([...records]), /private|chosen/);
});

test("S05 a task created in the root skips folder checks and sends no folder_id", async () => {
  const { creation, attempts, records, data } = fixture();
  const expected = await creation.destination(goal.id);
  await creation.submit({ ...draft, folderId: null, expected });
  assert.deepEqual(attempts, [[{ op: "task.create", id: "id2", title: "private title", start: draft.start, due: { date: draft.due } }]]);
  assert.equal("folder_id" in data.tasks[0], false);
  assert.deepEqual([...records.keys()].sort(), ["goal:g", "link:id2"]);
  assert.doesNotMatch(JSON.stringify(records.get("link:id2")), /private|chosen/);
});

test("S05 an interrupted root creation keeps a null folder in its journal", async () => {
  const { host, creation, records, reload } = fixture();
  host.apply = async () => { throw error("failed"); };
  await assert.rejects(creation.submit({ ...draft, folderId: null }), { code: "pending" });
  const [item] = (await reload().store.list()).creates;
  assert.equal(item.folderId, null);
  assert.ok(records.has("create:" + item.operationId));
});

test("S05 folder checks include scope, loops, archived ancestors, plugin access and shared viewers", () => {
  const share = { folder_id: root.id, owner: "other", members: ["me"], viewers: [] };
  const check = (parent, shares = [share], child = folder) => writableFolder({ folders: [parent, child], shares }, "me", folder.id);
  assert.equal(check(root), folder.name);
  assert.equal(check(root, [{ ...share, owner: "me", members: [] }]), folder.name);
  for (const patch of [{ viewers: ["me"] }, { members: [] }]) {
    assert.throws(() => check(root, [{ ...share, ...patch }]), { code: "folder_readonly" });
  }
  assert.throws(() => check({ ...root, plugin: { access: "view" } }), { code: "folder_readonly" });
  assert.throws(() => check({ ...root, archived_at: 0 }), { code: "folder_archived" });
  assert.throws(() => check(root, [], { ...folder, archived_at: now }), { code: "folder_archived" });
  assert.throws(() => check({ ...root, id: "invisible" }), { code: "folder_missing" });
  assert.throws(() => check({ ...root, parent_id: folder.id }), { code: "folder_missing" });
});

test("S05 dates are required and the range is checked before any write", async () => {
  for (const patch of [{ start: "" }, { due: "" }, { start: "2028-03-01" }, { start: "2026-02-29" },
    { folderId: "missing" }, { folderId: "" }]) {
    const { creation, events, attempts } = fixture();
    await assert.rejects(creation.submit({ ...draft, ...patch }), { code: patch.folderId ? "folder_missing" : "invalid" });
    assert.deepEqual(events, []);
    assert.deepEqual(attempts, []);
  }
});

test("S05 reject invalid destinations, changed access and a failed or unacknowledged journal before apply", async () => {
  for (const patch of [{ title: " " }, { due: "2026-02-29" }, { goalId: "other" }, { goalId: null },
    { expected: { ...goal, name: "changed" } }]) {
    const { creation, events } = fixture();
    await assert.rejects(creation.submit({ ...draft, ...patch }));
    assert.deepEqual(events, []);
  }
  for (const problem of ["completed", "removed", "denied", "quota", "lost"]) {
    const { storage, creation, records, attempts, data } = fixture();
    const { set } = storage;
    storage.set = async (key, value) => {
      if (problem === "quota") throw error("invalid");
      await set(key, value);
      if (problem === "lost") throw error("failed");
      if (problem === "denied") data.folders = [];
      if (problem === "completed") records.set("goal:g", completed);
      if (problem === "removed") records.delete("goal:g");
    };
    await assert.rejects(creation.submit(draft));
    assert.deepEqual(attempts, []);
    assert.equal(records.has("create:id1"), false);
  }
});

test("S05 native refusal frees a draft; an unknown outcome never matches by title or reuses an ID", async () => {
  const { host, creation, records, data, reload } = fixture();
  const apply = host.apply;
  const ids = [];
  for (const code of ["forbidden", "invalid", "not_found", "conflict", "failed"]) {
    host.apply = async ([op]) => { ids.push(op.id); throw error(code); };
    data.tasks = [{ ...draft, id: "same-title", title: draft.title.trim(), status: "ready" }];
    await assert.rejects(creation.submit(draft), { code: code === "failed" ? "pending" : code === "invalid" ? "rejected" : code });
    assert.equal(records.size, code === "failed" ? 2 : 1);
  }
  const { store, resolve, creation: reopened } = reload();
  const [item] = (await store.list()).creates;
  await assert.rejects(reopened.submit(draft), { code: "unfinished" });
  await assert.rejects(resolve(item), { code: "unavailable" });
  assert.equal(records.has("link:same-title"), false);
  await resolve(item, "dismiss");
  host.apply = apply;
  await reopened.submit(draft);
  assert.equal(new Set([...ids, data.tasks[1].id]).size, 6);
});

test("S05 link or checkpoint failure survives restart; lost replies and cleanup are idempotent", async () => {
  for (const fault of ["applyReply", "checkpoint", "link", "linkReply", "cleanup"]) {
    const { host, creation, storage, reload, data, records, attempts, events } = fixture();
    const { apply } = host, { set, remove } = storage;
    host.apply = async ops => { await apply(ops); if (fault === "applyReply") throw error("failed"); };
    storage.set = async (key, value) => {
      if (fault === "checkpoint" && value.step === "link" || fault === "link" && key.startsWith("link:")) throw error("failed");
      await set(key, value);
      if (fault === "linkReply" && key.startsWith("link:")) throw error("failed");
    };
    storage.remove = async key => { if (fault === "cleanup") throw error("failed"); await remove(key); };
    if (fault === "applyReply") await creation.submit(draft);
    else {
      await assert.rejects(creation.submit(draft), { code: fault === "cleanup" ? "cleanup" : "binding" });
      const { store, resolve } = reload();
      const [item] = (await store.list()).creates;
      assert.doesNotMatch(JSON.stringify(item), /private|2028-02-29/);
      await assert.rejects(store.remove(goal), { code: "unfinished" });
      await assert.rejects(store.save(completed, goal), { code: "unfinished" });
      assert.deepEqual(records.get("goal:g"), goal);
      storage.set = set;
      storage.remove = remove;
      data.tasks[0].title = "renamed after commit";
      await resolve(item, records.has("link:id2") ? "cleanup" : "link");
      await assert.rejects(resolve(item), { code: "conflict" });
    }
    assert.equal(attempts.length, 1, fault);
    assert.equal(data.tasks.length, 1, fault);
    assert.equal(events.filter(([key]) => key.startsWith("link:")).length, 1, fault);
    assert.deepEqual([...records.keys()], ["goal:g", "link:id2"], fault);
  }
});

test("S05 journal recovery links only once and preserves the recorded legacy role on cleanup retry", async () => {
  const { storage, data, records, resolve, attempts, events } = fixture();
  const link = { version: 2, taskId: "t", goalId: goal.id, role: "action", linkedAt: now };
  const item = { version: 1, operationId: "id1", step: "link", folderId: folder.id, link };
  assert.equal(samePosition({ ...link, linkedAt: now + 1 }, item.link), true);
  assert.equal(samePosition({ ...link, goalId: "other" }, item.link), false);
  assert.equal(samePosition({ ...link, role: "count" }, item.link), true);
  data.tasks.push({ id: "t", title: "read", status: "ready", folder_id: folder.id });
  records.set("create:id1", item);
  await assert.rejects(resolve(item, "cleanup"), { code: "conflict" });
  assert.equal(records.has("link:t"), false);
  const remove = storage.remove;
  storage.remove = async () => { throw error("failed"); };
  await assert.rejects(resolve(item), { code: "cleanup" });
  assert.deepEqual(records.get("link:t"), link);
  assert.equal(samePosition(records.get("link:t"), item.link), true);
  assert.deepEqual(records.get("create:id1"), item);
  storage.remove = remove;
  await resolve(item, "cleanup");
  assert.deepEqual(events, [["link:t", undefined], ["create:id1", "remove"]]);
  assert.equal(attempts.length, 0);
});

test("S05 stale recovery never overwrites a moved link, a newer journal or an unknown version", async () => {
  const { creation, storage, records, store, resolve, attempts } = fixture();
  storage.remove = async () => { throw error("failed"); };
  await assert.rejects(creation.submit(draft), { code: "cleanup" });
  const [item] = (await store.list()).creates;
  records.delete("link:id2");
  await assert.rejects(resolve(item, "cleanup"), { code: "conflict" });
  assert.equal(records.has("link:id2"), false);
  const other = { ...item.link, goalId: "other" };
  records.set("goal:other", createGoal("other", { name: "其他", icon: null, color: null, description: "", start: null, due: null }, now));
  records.set("link:id2", other);
  await assert.rejects(resolve(item), { code: "conflict" });
  records.set("create:id1", { ...item, version: 9 });
  await assert.rejects(resolve(item, "dismiss"), { code: "conflict" });
  const view = await store.list();
  assert.equal(view.invalid, 1);
  assert.deepEqual(view.creates, []);
  assert.deepEqual(view.links.get("id2"), other);
  assert.equal(attempts.length, 1);
});
