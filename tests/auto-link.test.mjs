import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, goalStore } from "../src/goals.ts";
import { taskView } from "../src/links.ts";
import {
  baselineOf, createAutoRule, folderTreeIds, inFolderTree, isAutoRule, parentMap, reconcileAutoLinks, rulesOverlap,
} from "../src/auto-link.ts";

const now = 1_795_000_000_000;
const fields = { name: "阅读", description: "", icon: null, color: null, start: null, due: null };
const goal = id => createGoal(id, fields, now);
const done = (id, goalId = "g") => completeGoal(goal(goalId), now + 1, { tasks: [{ id: "x", status: "done" }] });
const link = (taskId, goalId = "g", linkedAt = now + 1) =>
  ({ version: 2, taskId, goalId, role: "count", linkedAt });
const task = (id, folder_id, created_at = now, extra = {}) =>
  ({ id, folder_id, title: `title-${id}`, status: "ready", created_at, due: null, start: null, ...extra });
const folders = [
  { id: "root", parent_id: null },
  { id: "branch", parent_id: "root" },
  { id: "leaf", parent_id: "branch" },
  { id: "other", parent_id: null },
];

function board(entries = [], native = [], options = {}) {
  const data = new Map(entries);
  const writes = [];
  const fail = options.fail ?? (() => undefined);
  const storage = {
    async keys() { return [...data.keys()]; },
    async get(key) { return structuredClone(data.get(key)); },
    async set(key, value) {
      const error = fail("set", key, value);
      if (error) throw error;
      writes.push(key);
      data.set(key, structuredClone(value));
    },
    async remove(key) {
      const error = fail("remove", key);
      if (error) throw error;
      writes.push(key);
      data.delete(key);
    },
  };
  const visible = new Map(native.map(row => [row.id, row]));
  const store = goalStore(storage, async id => visible.has(id) ? taskView(visible.get(id)) : undefined);
  const snapshot = {
    user: { id: "me" }, folders: options.folders ?? folders, tasks: native,
    dependencies: [], completions: [], shares: [], people: [], attachments: [],
  };
  return { data, writes, store, storage, visible, snapshot };
}

test("auto rules are strictly validated and baselines are normalized", () => {
  const rule = createAutoRule("g", "root", ["b", "a", "a", ""], now);
  assert.deepEqual(rule, { version: 1, goalId: "g", folderId: "root", baseline: ["a", "b"], createdAt: now });
  assert.equal(isAutoRule(rule, "g"), true);
  assert.equal(isAutoRule(rule, "other"), false);
  assert.equal(isAutoRule({ ...rule, version: 2 }, "g"), false);
  assert.equal(isAutoRule({ ...rule, folderId: "a:b" }, "g"), false);
  assert.equal(isAutoRule({ ...rule, extra: 1 }, "g"), false);
  assert.equal(isAutoRule({ ...rule, baseline: ["b", "a"] }, "g"), false);
  assert.equal(isAutoRule({ ...rule, baseline: ["a", "a"] }, "g"), false);
  assert.equal(isAutoRule({ ...rule, createdAt: 1.5 }, "g"), false);
  assert.deepEqual(baselineOf(["b", 1, "a", null, "a"]), ["a", "b"]);
  assert.throws(() => createAutoRule("g", "a:b", [], now), { code: "invalid" });
});

test("folder ancestry handles descendants, roots, cycles and overlapping scopes", () => {
  const parents = parentMap(folders);
  assert.deepEqual([...folderTreeIds(folders, "root")], ["root", "branch", "leaf"]);
  assert.equal(inFolderTree("leaf", "root", parents), true);
  assert.equal(inFolderTree("root", "root", parents), true);
  assert.equal(inFolderTree(null, "root", parents), false);
  assert.equal(inFolderTree("other", "root", parents), false);
  assert.equal(rulesOverlap("root", "leaf", parents), true);
  assert.equal(rulesOverlap("root", "other", parents), false);
  const cyclic = parentMap([{ id: "a", parent_id: "b" }, { id: "b", parent_id: "a" }]);
  assert.equal(inFolderTree("a", "root", cyclic), false);
  assert.deepEqual([...folderTreeIds([{ id: "a", parent_id: "b" }, { id: "b", parent_id: "a" }], "a")], ["a", "b"]);
});

test("store parses rules and skips, rejects corruption, and removes rules with their goal", async () => {
  const rule = createAutoRule("g", "root", [], now);
  const { data, store, writes } = board([
    ["goal:g", goal("g")], ["auto:g", rule], ["skip:t1", true], ["skip:t2", "bad"], ["auto:missing", rule],
  ]);
  const listed = await store.list();
  assert.equal(listed.invalid, 2);
  assert.deepEqual(listed.rules.get("g"), rule);
  assert.deepEqual([...listed.skips], ["t1"]);

  await store.setSkip("t3");
  assert.equal(data.get("skip:t3"), true);
  await store.setSkip("t3");
  assert.equal(writes.at(-1), "skip:t3");
  await store.clearSkip("t1");
  assert.equal(data.has("skip:t1"), false);
  await store.clearSkip("t1"); // No redundant write.
  const before = writes.length;
  await store.clearSkip("t1");
  assert.equal(writes.length, before);

  await store.removeRule("g", rule);
  assert.equal(data.has("auto:g"), false);
  await assert.rejects(store.saveRule({ ...rule, baseline: ["b", "a"] }, rule), { code: "invalid" });
  await assert.rejects(store.saveRule(rule, { ...rule, folderId: "other" }), { code: "conflict" });
  await store.saveRule(rule);
  const finished = completeGoal(goal("g"), now + 2, { tasks: [{ id: "x", status: "done" }] });
  await store.save(finished, goal("g"));
  await assert.rejects(store.saveRule(createAutoRule("g", "root", [], now + 3)), { code: "conflict" });

  await store.remove(finished);
  assert.equal(data.has("auto:g"), false);
});

test("reconciliation links only new tasks in the folder subtree and respects baselines and skips", async () => {
  const native = [
    task("old", "branch"), task("deep", "leaf", now + 1), task("rootNew", "root", now + 2),
    task("outside", "other", now + 3), task("unfiled", null, now + 4),
    task("excluded", "leaf", now + 5), task("already", "leaf", now + 6),
    task("archived", "archivedChild", now + 7),
    task("repeat", "leaf", now + 8, { due: { date: "2028-01-01", repeat: { every: 1 } } }),
  ];
  const rule = createAutoRule("g", "root", ["old"], now);
  const withArchived = [...folders, { id: "archivedChild", parent_id: "root", archived_at: now }];
  const { store, data, snapshot } = board([["goal:g", goal("g")], ["auto:g", rule], ["link:already", link("already")],
    ["skip:excluded", true]], native, { folders: withArchived });
  const result = await reconcileAutoLinks(store, async () => snapshot, {
    rules: new Map([["g", rule]]), skips: new Set(["excluded"]), links: new Map([["already", link("already")]]),
    goals: [goal("g")],
  });
  assert.deepEqual(result.added.map(item => item.taskId), ["deep", "rootNew"]);
  assert.equal(result.throttled, false);
  assert.equal(result.skipped, 2); // Archived folder and repeating task are left alone.
  assert.equal(data.get("link:deep").goalId, "g");
  assert.equal(data.get("link:rootNew").goalId, "g");
  assert.equal(data.has("link:old"), false);
  assert.equal(data.has("link:outside"), false);
  assert.equal(data.has("link:unfiled"), false);
  assert.equal(data.has("link:excluded"), false);
  assert.equal(data.get("link:already").goalId, "g");
  // Restricted folders and repeating tasks are visible but not auto-linked.
  assert.equal(data.has("link:archived"), false);
  assert.equal(data.has("link:repeat"), false);
});

test("completed goals, missing folders, throttles and conflicts never corrupt existing links", async () => {
  const finished = done("g");
  const active = goal("g");
  const rule = createAutoRule("g", "root", [], now);
  const native = [task("a", "branch", now + 1), task("b", "leaf", now + 2), task("c", "leaf", now + 3)];
  const completedBoard = board([["goal:g", finished], ["auto:g", rule]], native);
  const skipped = await reconcileAutoLinks(completedBoard.store, async () => completedBoard.snapshot, {
    rules: new Map([["g", rule]]), skips: new Set(), links: new Map(), goals: [finished],
  });
  assert.equal(skipped.added.length, 0);
  assert.equal(completedBoard.data.has("link:a"), false);

  const missingFolder = board([["goal:g", active], ["auto:g", { ...rule, folderId: "gone" }]], native);
  assert.equal((await reconcileAutoLinks(missingFolder.store, async () => missingFolder.snapshot, {
    rules: new Map([["g", { ...rule, folderId: "gone" }]]), skips: new Set(), links: new Map(), goals: [active],
  })).added.length, 0);

  const limited = board([["goal:g", active], ["auto:g", rule]], native, {
    fail: (kind, key) => key === "link:b" ? Object.assign(new Error("too_fast"), { code: "too_fast" }) : undefined,
  });
  const partial = await reconcileAutoLinks(limited.store, async () => limited.snapshot, {
    rules: new Map([["g", rule]]), skips: new Set(), links: new Map(), goals: [active],
  });
  assert.deepEqual(partial.added.map(item => item.taskId), ["a"]);
  assert.equal(partial.throttled, true);
  assert.equal(limited.data.get("link:a").goalId, "g");
  assert.equal(limited.data.has("link:b"), false);
  assert.equal(limited.data.has("link:c"), false);

  const conflicting = board([["goal:g", active], ["auto:g", rule], ["link:c", link("c", "other")]], native, {
    fail: (kind, key, value) => key === "link:a" && value?.goalId === "g" ?
      Object.assign(new Error("conflict"), { code: "conflict" }) : undefined,
  });
  const mixed = await reconcileAutoLinks(conflicting.store, async () => conflicting.snapshot, {
    rules: new Map([["g", rule]]), skips: new Set(), links: new Map([["c", link("c", "other")]]), goals: [active],
  });
  assert.deepEqual(mixed.added.map(item => item.taskId), ["b"]);
  assert.equal(mixed.skipped, 1);
  assert.equal(conflicting.data.get("link:c").goalId, "other");
});

test("the per-pass limit leaves room for the host write budget", async () => {
  const native = Array.from({ length: 10 }, (_, i) => task(`t${i}`, "branch", now + i + 1));
  const rule = createAutoRule("g", "root", [], now);
  const { store, snapshot, data } = board([["goal:g", goal("g")], ["auto:g", rule]], native);
  const first = await reconcileAutoLinks(store, async () => snapshot, {
    rules: new Map([["g", rule]]), skips: new Set(), links: new Map(), goals: [goal("g")],
  }, 3);
  assert.deepEqual(first.added.map(item => item.taskId), ["t0", "t1", "t2"]);
  assert.equal(data.has("link:t3"), false);
});
