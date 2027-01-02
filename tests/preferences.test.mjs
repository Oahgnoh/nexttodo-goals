import assert from "node:assert/strict";
import test from "node:test";

const key = "preferences:v1:me";
const defaults = { range: 30, weekly: false, info: false };
let page = 0;
const fresh = () => import(`../src/preferences.ts?page=${++page}`);

function install(t, initial) {
  const stored = new Map([[key, initial]]);
  const writes = [];
  const storage = {
    async get(k) { return structuredClone(stored.get(k)); },
    async set(k, value) {
      writes.push(k);
      stored.set(k, structuredClone(value));
    },
  };
  let synced = false;
  globalThis.nt = {
    context: { user: "me" }, device: { storage },
    get storage() { synced = true; throw new Error("Unexpected synced storage access"); },
  };
  t.after(() => {
    delete globalThis.nt;
    assert.equal(synced, false);
  });
  return { storage, stored, writes };
}

test("new pages restore explicit choices without writing defaults or sharing filters between goals", async t => {
  const { writes, stored } = install(t);
  const p = await fresh();
  await p.loadPreferences();
  assert.equal(p.getOrder(), "default");
  assert.deepEqual(p.getHistoryPreferences(), defaults);
  assert.equal(p.getTaskFilter("a"), "doable");
  assert.equal(p.getSummaryExpanded("a"), false);
  assert.deepEqual(writes, []);
  const changes = [p.setOrder("name"), p.setTaskFilter("a", "waiting"), p.setTaskFilter("b", "ended"),
    p.setSummaryExpanded("a", true), p.setHistoryRange("all"), p.setHistoryWeekly(true), p.setHistoryInfo(true)];
  assert.equal(p.getTaskFilter("a"), "waiting");
  assert.equal(p.getSummaryExpanded("a"), true);
  await Promise.all(changes);
  assert.deepEqual(writes, [key]);
  const next = await fresh();
  await next.loadPreferences();
  assert.equal(next.getOrder(), "name");
  assert.deepEqual(next.getHistoryPreferences(), { range: "all", weekly: true, info: true });
  assert.equal(next.getTaskFilter("a"), "waiting");
  assert.equal(next.getTaskFilter("b"), "ended");
  assert.equal(next.getSummaryExpanded("a"), true);
  assert.equal(next.getSummaryExpanded("b"), false);
  await Promise.all([next.forgetGoalPreferences("a"), next.setHistoryInfo(false), next.setHistoryWeekly(false)]);
  assert.equal(next.getTaskFilter("a"), "doable");
  assert.deepEqual(stored.get(key), {
    goals: { b: { taskFilter: "ended" } }, order: "name", range: "all", info: false, weekly: false,
  });
});

test("bad values fall back independently; unknown and private fields are never copied on save", async t => {
  const { stored, writes } = install(t, {
    order: "sort", query: "private", range: "7", weekly: 1, info: true,
    goals: { a: { taskFilter: "toString", summaryExpanded: true }, b: [], c: null,
      ["__proto__"]: { taskFilter: "unscheduled", summaryExpanded: "yes", day: "private" },
      ":all": { taskFilter: "ended" } },
  });
  const p = await fresh();
  await p.loadPreferences();
  assert.equal(p.getOrder(), "default");
  assert.deepEqual(p.getHistoryPreferences(), { ...defaults, info: true });
  assert.equal(p.getTaskFilter("a"), "doable");
  assert.equal(p.getSummaryExpanded("a"), true);
  assert.equal(p.getTaskFilter(":all"), "doable");
  assert.equal(p.getTaskFilter("__proto__"), "unscheduled");
  assert.equal(p.getSummaryExpanded("__proto__"), false);
  assert.deepEqual(writes, []);
  await p.setHistoryRange(7);
  assert.deepEqual(stored.get(key), { info: true, range: 7,
    goals: { a: { summaryExpanded: true }, ["__proto__"]: { taskFilter: "unscheduled" } } });
});

test("account switches never reuse old values or write a pending change under the new account", async t => {
  const { stored, writes } = install(t, { order: "due" });
  const p = await fresh();
  await p.loadPreferences();
  const old = p.setOrder("name");
  nt.context.user = "other";
  assert.equal(p.getOrder(), "default");
  await Promise.all([old, p.loadPreferences()]);
  await p.setTaskFilter("a", "allTasks");
  assert.deepEqual(writes, ["preferences:v1:other"]);
  assert.deepEqual(stored.get(writes[0]), { goals: { a: { taskFilter: "allTasks" } } });
  nt.context.user = "me";
  await p.loadPreferences();
  assert.equal(p.getOrder(), "due");
  assert.equal(p.getTaskFilter("a"), "doable");
});

test("delayed loads and overlapping edits keep the latest intent, merging unrelated fields from other pages", async t => {
  const { storage, stored } = install(t, { range: 90, order: "due", goals: { a: { taskFilter: "ended" } } });
  const p = await fresh();
  const loading = p.loadPreferences();
  assert.equal(p.loadPreferences(), loading);
  const first = p.setOrder("name");
  await loading;
  assert.equal(p.getOrder(), "name");
  assert.equal(p.getHistoryPreferences().range, 90);
  await first;
  stored.get(key).goals.a.taskFilter = "paused";
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const save = storage.set;
  storage.set = async (...args) => {
    started.resolve();
    await release.promise;
    await save(...args);
  };
  const pending = p.setSummaryExpanded("a", true);
  await started.promise;
  const last = p.setSummaryExpanded("a", false);
  assert.equal(p.getSummaryExpanded("a"), false);
  release.resolve();
  await Promise.all([pending, last]);
  assert.deepEqual(stored.get(key).goals.a, { taskFilter: "paused", summaryExpanded: false });
});

test("missing device API, read denial and quota errors do not block in-memory choices or overwrite data", async t => {
  const { storage, stored, writes } = install(t, { order: "due" });
  const p = await fresh();
  delete nt.device;
  await p.loadPreferences();
  await p.setHistoryRange(7);
  nt.device = { storage: { ...storage, get() { throw new Error("denied"); } } };
  await p.setOrder("name");
  nt.device.storage = { ...storage, async set() { throw new Error("quota"); } };
  await p.setTaskFilter("a", "waiting");
  assert.equal(p.getTaskFilter("a"), "waiting");
  assert.equal(p.getOrder(), "name");
  assert.equal(p.getHistoryPreferences().range, 7);
  assert.deepEqual(writes, []);
  assert.deepEqual(stored.get(key), { order: "due" });
});

test("old goal entries are dropped to stay under the device limit measured in UTF-8 bytes", async t => {
  const { stored } = install(t);
  const p = await fresh();
  await p.loadPreferences();
  await Promise.all(Array.from({ length: 500 }, (_, i) => p.setTaskFilter(`目标编号-${i}`, "unscheduled")));
  const saved = stored.get(key);
  assert.ok(Buffer.byteLength(JSON.stringify(saved)) < 20_000);
  assert.equal(saved.goals["目标编号-499"].taskFilter, "unscheduled");
  assert.equal(saved.goals["目标编号-0"], undefined);
});
