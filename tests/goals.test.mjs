import assert from "node:assert/strict";
import test from "node:test";
import {
  completeGoal, createGoal, decodeGoal, editGoal, goalStore, progressOf, reopenGoal, transition, validate,
} from "../src/goals.ts";

const fields = { name: "  读书  ", description: "", icon: null, color: null, start: null, due: null };
const tasks = { kind: "tasks" };
const first = Object.freeze(createGoal("a", fields, 10));
const second = createGoal("b", { ...fields, name: "写作", color: "purple", icon: "pen" }, 20);
const snapshot = { result: "300 页", basis: "累计阅读" };
const metric = { kind: "sum", start: 0, target: 300, unit: "页" };
const retired = [null, metric, { kind: "latest", unit: "kg", start: 80, target: 70 },
  { kind: "frequency", by: "times", target: 100, period: { unit: "week", target: 3 } }, { kind: "results" }];
const empty = { incomplete: new Set(), cleanup: [], creates: [], links: new Map(), invalidLinks: new Set(), hasTemplates: false };
const conflict = { code: "conflict" };
const invalid = { code: "invalid" };
const inputs = (...statuses) => ({ root: { tasks: statuses.map((status, i) => ({ id: `private-${i}`, role: "count", status })) } });
const achieved = inputs("done");
const action = { version: 1, taskId: "t", goalId: "a", resultId: null, role: "action", linkedAt: 10 };
const journal = { version: 1, operationId: "op", folderId: "f", step: "verify", link: action };
const entry = { version: 1, id: "x", goalId: "a", resultId: null, kind: "sum", value: 10, day: "2026-12-20",
  time: "09:00", at: 12, createdAt: 12, updatedAt: 12, note: "", revoked: false };
const child = { version: 1, goalId: "a", id: "one", title: "通过验收", due: null, order: 0,
  progress: { kind: "milestone", doneAt: null } };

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

test("UI04 new goals start with completed tasks, even if the caller supplied no mode", () => {
  assert.deepEqual(first.progress, tasks);
  assert.deepEqual(createGoal("a", { ...fields, progress: tasks }, 10), first);
  assert.deepEqual(editGoal(first, fields, 11), { ...first, updatedAt: 11 });
  assert.equal(progressOf(first).evaluation.score.state, "unset");
  assert.equal(progressOf(first, achieved).evaluation.score.percent, 100);
});

test("UI04 removed methods and mixed drafts cannot enter creation or edits", () => {
  for (const progress of [...retired, { kind: "milestone", doneAt: null }, { ...tasks, weights: { one: 100 } },
    { ...tasks, start: 0 }, { ...tasks, unit: "页" }, { ...tasks, by: "days" }, { ...tasks, period: { unit: "week", target: 1 } }]) {
    assert.throws(() => createGoal("x", { ...fields, progress }, 12), invalid);
    assert.throws(() => editGoal(first, { ...fields, progress }, 12), invalid);
  }
});

test("trim names and validate optional calendar days without timezone rollover", () => {
  assert.equal(first.name, "读书");
  assert.deepEqual(first.progress, tasks);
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
  assert.throws(() => createGoal("a", { ...fields, name: " " }, 0), invalid);
  assert.throws(() => editGoal(first, { ...fields, due: "2026-02-30" }, 11), invalid);
});

test("edit only form fields and keep the prior state through archive/restore", () => {
  const paused = transition(first, "pause", 11);
  const name = "长中文目标".repeat(120);
  const changes = { name, description: "正文\n第二行", icon: "book", color: "#dDeeFF", start: null, due: "2026-10-10" };
  const edited = editGoal(paused, { ...second, ...changes, version: 2, archivedAt: 8, summary: snapshot }, 12);
  assert.deepEqual(edited, { ...paused, ...changes, updatedAt: 12 });
  assert.equal(edited.status, "paused");
  assert.throws(() => transition(paused, "pause", 12), conflict);
  for (const action of ["resume", "restore", "complete"]) assert.throws(() => transition(first, action, 12), conflict);
  for (const goal of [edited, first]) {
    const archived = transition(goal, "archive", 13);
    assert.deepEqual(archived, { ...goal, archivedAt: 13, updatedAt: 13, summary: { ...progressOf(goal), at: 13 } });
    for (const action of ["archive", "pause", "resume"]) assert.throws(() => transition(archived, action, 14), conflict);
    assert.throws(() => editGoal(archived, fields, 14), conflict);
    assert.throws(() => completeGoal(archived, 14, achieved), conflict);
    assert.deepEqual(transition(archived, "restore", 14), { ...goal, updatedAt: 14 });
  }
  assert.equal(transition(edited, "resume", 15).status, "active");
});

test("only a fully achieved active goal can complete; preserve the snapshot until explicit reopen", () => {
  assert.throws(() => completeGoal(transition(first, "pause", 11), 12, achieved), conflict);
  for (const data of [undefined, inputs(), inputs("done", "waiting"), inputs("done", "invisible"), inputs("deleted")]) {
    assert.throws(() => completeGoal(first, 12, data), conflict);
  }
  const items = structuredClone(achieved);
  const done = completeGoal(first, 12, items);
  items.root.tasks[0].status = "ready";
  assert.equal(done.summary.at, 12);
  assert.deepEqual(Object.keys(done.summary).sort(), ["at", "evaluation"]);
  assert.equal(progressOf(done, items).evaluation.score.percent, 100);
  assert.throws(() => editGoal(done, fields, 13), conflict);
  assert.throws(() => transition(done, "pause", 13), conflict);
  assert.throws(() => completeGoal(done, 13, achieved), conflict);
  assert.throws(() => reopenGoal(first, 13), conflict);
  const archived = transition(done, "archive", 13);
  assert.throws(() => reopenGoal(archived, 14), conflict);
  const restored = transition(archived, "restore", 14);
  assert.deepEqual(restored, { ...done, updatedAt: 14 });
  const reopened = reopenGoal(restored, 15);
  assert.deepEqual(reopened, { ...first, updatedAt: 15 });
  assert.equal(progressOf(reopened, items).evaluation.score.percent, 0);
  const paused = transition(first, "pause", 16);
  const saved = transition(paused, "archive", 17, inputs("done", "waiting"));
  assert.equal(progressOf(saved).evaluation.score.percent, 50);
  assert.equal(saved.summary.at, 17);
  const live = transition(saved, "restore", 18);
  assert.equal(live.status, "paused");
  assert.equal(progressOf(live, items).evaluation.score.percent, 0);
});

test("fixture-only scored data follows live, paused, confirmed, archived and reopened views", () => {
  const data = inputs("done", "waiting", "waiting", "ready");
  const [a, b, c, d] = data.root.tasks;
  const score = goal => progressOf(goal, data).evaluation.score;
  const finish = () => completeGoal(first, 18, data);
  assert.equal(score(first).percent, 25);
  const paused = transition(first, "pause", 12);
  b.status = c.status = "done";
  assert.equal(score(paused).percent, 75);
  d.status = "done";
  assert.equal(score(first).achieved, true);
  assert.throws(() => completeGoal(paused, 14, data), conflict);
  c.status = d.status = "ready";
  assert.equal(score(first).percent, 50);
  assert.throws(finish, conflict);
  c.status = "invisible";
  assert.equal(score(first).percent, null);
  assert.throws(finish, conflict);
  assert.throws(() => transition(first, "archive", 16, data), conflict);
  c.status = d.status = "done";
  const done = finish();
  assert.doesNotMatch(JSON.stringify(done), /private|taskId/);
  assert.deepEqual([done.summary.evaluation.score.current, done.summary.evaluation.score.total], [4, 4]);
  c.status = d.status = "waiting";
  const archived = transition(done, "archive", 19, data);
  assert.equal(archived.summary.at, 18);
  assert.equal(score(archived).percent, 100);
  const reopened = reopenGoal(transition(archived, "restore", 20), 21);
  assert.equal(score(reopened).percent, 50);
  a.status = "ready";
  assert.equal(score(reopened).percent, 25);
});

test("freeze exact task totals and reject rounded or incomplete success", () => {
  const data = inputs(...Array(199).fill("done"), "waiting");
  assert.equal(progressOf(first, data).evaluation.score.percent, 99);
  assert.throws(() => completeGoal(first, 12, data), conflict);
  data.root.tasks[199].status = "done";
  assert.throws(() => completeGoal(first, 12, { ...data, incomplete: true }), conflict);
  const done = completeGoal(first, 12, data);
  data.root.tasks.length = 1;
  assert.equal(progressOf(done, data).evaluation.score.current, 200);
  assert.equal(progressOf(reopenGoal(done, 13), data).evaluation.score.current, 1);
  assert.doesNotMatch(JSON.stringify(done), /private/);
});

test("one key per goal, reload from storage, duplicate saves and isolated removal", async () => {
  const { map, store, storage, writes } = memory([["prefs", { language: "en" }]]);
  assert.deepEqual(await store.list(), { ...empty, goals: [], invalid: 0 });
  await Promise.all([store.save(first), store.save(first), store.save(second)]);
  const loaded = goalStore(storage);
  assert.deepEqual(await loaded.list(), { ...empty, goals: [first, second], invalid: 0 });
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
  const bad = [false, [], {}, { id: "different" }, { version: 0 }, { version: 3 }, { name: " " }, { status: "unknown" },
    { color: "#fff" }, { icon: "unknown" }, { description: 4 }, { progress: 0 }, { due: "2027-02-29" }, { updatedAt: 5 },
    { archivedAt: "yesterday" }, { status: "completed" }, { summary: snapshot }, { progress: { kind: "unknown" } },
    { progress: { kind: "latest" } }, { progress: { kind: "frequency" } }, { progress: { kind: "results", weights: false } }];
  const entries = bad.map((record, i) => [`goal:${i}`, record && !Array.isArray(record) && Object.keys(record).length
    ? { ...first, id: String(i), ...record } : record]);
  const { store, map, writes } = memory([["goal:b", second], ...entries]);
  assert.deepEqual(await store.list(), { ...empty, goals: [second], invalid: bad.length });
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
  assert.equal(map.get("goal:a").name, edit.name);
  map.set("goal:a", Object.fromEntries(Object.entries(edit).reverse()));
  await store.save(transition(edit, "pause", 11), edit);
  assert.equal(map.get("goal:a").status, "paused");
});

test("S02 records upgrade on explicit save only, including archives and old completed snapshots", async () => {
  const old = { ...first, version: 1, progress: null };
  const frozen = { ...old, id: "f", archivedAt: 11, updatedAt: 11 };
  const done = { ...old, id: "d", status: "completed", summary: { ...snapshot, completedAt: 10 } };
  const { map, store, storage, writes } = memory([["goal:a", old], ["goal:f", frozen], ["goal:d", done]]);
  const rows = await store.list();
  assert.equal(rows.invalid, 0);
  assert.deepEqual(await store.get("a"), first);
  assert.equal((await store.get("f")).summary.at, 11);
  assert.deepEqual((await store.get("d")).summary.legacy, snapshot);
  assert.deepEqual(writes, []);
  const next = editGoal(first, { ...fields, name: "新名称" }, 12);
  const { set } = storage;
  storage.set = async () => { throw new Error("disk full"); };
  await assert.rejects(store.save(next, first));
  assert.deepEqual(map.get("goal:a"), old);
  storage.set = set;
  await store.save(next, first);
  await store.save(next, first);
  assert.deepEqual(writes, ["goal:a"]);
  assert.equal(map.get("goal:a").version, 2);
  for (const progress of retired) assert.throws(() => editGoal(next, { ...fields, progress }, 13), invalid);
  assert.deepEqual(map.get("goal:a").progress, tasks);
});

test("UX01 every retired configuration becomes task-based, leaving unrelated data and all other fields intact", async () => {
  const original = createGoal("a", { ...fields, description: "保留说明", icon: "book", color: "blue", start: "2026-01-01",
    due: "2027-01-01", evenPace: true }, 10);
  const untouched = [["goal:b", second], ["result:a:one", child], ["link:t", action], ["create:op", journal], ["entry:a:x", entry],
    ["focus:card", { version: 1, goalId: "a", language: "zh" }]];
  for (const progress of retired) {
    const old = { ...original, progress };
    const { store, writes, map } = memory([...untouched, ["goal:a", old]]);
    const active = await store.get("a");
    assert.deepEqual(active, { ...original, ...(progress && { previousTracking: { progress, summary: null } }) });
    assert.equal(progressOf(active, achieved).evaluation.score.percent, 100);
    assert.deepEqual(writes, []);
    const next = editGoal(active, { ...active, name: "new" }, 13);
    await store.save(next, active);
    await store.save(next, active);
    assert.deepEqual(await store.get("a"), next);
    assert.deepEqual([...map], [...untouched, ["goal:a", next]]);
    assert.deepEqual(writes, ["goal:a"]);
  }
});

test("UX01 retired tracking cannot be written directly or through a mode switch", async () => {
  const { store, map, writes } = memory([["goal:a", first], ["link:t", action]]);
  for (const name of ["canChangeMode", "changeMode", "saveWeights", "saveEntry", "saveResult", "removeResult", "getResults", "getEntries"]) {
    assert.equal(name in store, false);
  }
  for (const progress of [...retired, { ...tasks, weights: { one: 100 } }, { kind: "milestone", doneAt: null }]) {
    await assert.rejects(store.save({ ...first, progress }, first), invalid);
  }
  assert.deepEqual(map.get("link:t"), action);
  assert.deepEqual(writes, []);
  assert.deepEqual(await store.get("a"), first);
});

test("UX01 preserve staged legacy information and reject stale edits even at the same timestamp", async () => {
  const progress = { kind: "results", weights: { one: 100 } };
  const allocationChange = { id: "one", adding: false, mode: { kind: "results" }, at: 10 };
  const old = { ...first, progress, allocationChange };
  for (const current of [undefined, { ...old, name: "已改名" }, { ...old, version: 9 }, { ...old, allocationChange: { ...allocationChange, at: 11 } },
    { id: "a", version: 2, deleting: true }, { id: "a", version: 1, copying: true }]) {
    const { store, map, writes } = memory([["goal:a", old]]);
    const active = await store.get("a");
    assert.deepEqual(active.previousTracking, { progress, summary: null, allocationChange });
    if (current) map.set("goal:a", current); else map.delete("goal:a");
    await assert.rejects(store.save(editGoal(active, fields, 12), active), current ? conflict : { code: "not_found" });
    assert.deepEqual(writes, []);
  }
});

test("UX01 guard confirmation against interrupted task creation and malformed or stale references", async () => {
  for (const step of ["link", "verify"]) {
    const { store, map, writes } = memory([["goal:a", first]]);
    map.set("create:op", { ...journal, step });
    await assert.rejects(store.save(completeGoal(first, 11, achieved), first), { code: "unfinished" });
    await assert.rejects(store.save(transition(first, "archive", 11), first), { code: "unfinished" });
    await assert.rejects(store.remove(first), { code: "unfinished" });
    assert.deepEqual(writes, []);
  }
  for (const [key, value] of [["entry:a:x", false], ["entry:a:x", { ...entry, id: "bad" }], ["entry:a:x", { ...entry, goalId: "ab" }],
    ["link:t", { ...action, version: 9 }], ["result:a:one", { ...child, goalId: "ab" }], ["result:a:one", {}]]) {
    const { store, writes } = memory([["goal:a", first], [key, value]]);
    await assert.rejects(store.remove(first), conflict);
    assert.deepEqual(writes, []);
  }
});

test("UX01 serialized local writes and new parent data during checks do not slip past the guard", async () => {
  const local = memory([["goal:a", first]]);
  const saved = local.store.save(editGoal(first, { ...fields, name: "rename" }, 12), first);
  const remove = local.store.remove(first);
  await saved;
  await assert.rejects(remove, conflict);
  assert.deepEqual(local.writes, ["goal:a"]);
  for (const operation of [store => store.remove(first), store => store.save(completeGoal(first, 13, achieved), first)]) {
    const { store, storage, map, writes } = memory([["goal:a", first], ["create:op", { ...journal, link: { ...action, goalId: "b" } }]]);
    const { get } = storage;
    storage.get = async k => {
      if (k === "create:op") map.set("goal:a", { ...first, name: "并发" });
      return get(k);
    };
    await assert.rejects(operation(store), conflict);
    assert.deepEqual(writes, []);
  }
});

test("UX01 read errors fail closed, failed saves retry and lost replies never duplicate a write", async () => {
  const old = { ...first, progress: metric };
  const { store, storage, map, writes } = memory([["goal:a", old]]);
  const loaded = await store.get("a");
  const next = editGoal(loaded, { ...fields, name: "edited" }, 12);
  const { get, set } = storage;
  storage.get = async () => { throw new Error("read failed"); };
  await assert.rejects(store.save(next, loaded), /read failed/);
  storage.get = get;
  storage.set = async () => { throw new Error("full"); };
  await assert.rejects(store.save(next, loaded), /full/);
  assert.deepEqual(map.get("goal:a"), old);
  storage.set = async (...args) => { await set(...args); throw new Error("lost reply"); };
  await assert.rejects(store.save(next, loaded), /lost reply/);
  storage.set = set;
  await goalStore(storage).save(next, loaded);
  assert.deepEqual(next, map.get("goal:a"));
  map.set("goal:a", { ...next, name: "edited elsewhere" });
  await assert.rejects(store.save(next, loaded), conflict);
  assert.deepEqual(writes, ["goal:a"]);
});

test("old frozen task snapshots accept empty arrays, preserve the total and reject invalid components", () => {
  const done = completeGoal(first, 12, achieved);
  const summary = { ...done.summary, results: [], evaluation: { ...done.summary.evaluation, parts: [] } };
  assert.deepEqual(decodeGoal({ ...done, summary }, "a"), done);
  for (const patch of [{ at: 0 }, { at: 13 }, { results: [child] }, { results: null }, { evaluation: { ...summary.evaluation, parts: [null] } },
    { evaluation: { ...summary.evaluation, parts: null } }, { evaluation: null }, { evaluation: { score: {}, parts: [] } }]) {
    assert.equal(decodeGoal({ ...done, summary: { ...summary, ...patch } }, "a"), undefined);
  }
  for (const patch of [{ achieved: false }, { ratio: 0 }, { percent: null }, { state: "unknown" }, { current: Infinity }, { total: NaN }]) {
    const evaluation = { score: { ...done.summary.evaluation.score, ...patch } };
    assert.equal(decodeGoal({ ...done, summary: { ...done.summary, evaluation } }, "a"), undefined);
  }
});

test("unreadable legacy records never load on refresh and block destructive cleanup", async () => {
  const { store, storage, writes } = memory([["goal:a", first], ["result:a:one", { ...child, version: 9 }], ["entry:a:x", entry]]);
  const reads = [];
  const { get } = storage;
  storage.get = async key => { reads.push(key); return get(key); };
  assert.deepEqual(await store.list(), { ...empty, goals: [first], invalid: 0 });
  assert.deepEqual(reads, ["goal:a"]);
  await assert.rejects(store.remove(first), conflict);
  assert.deepEqual(writes, []);
});

test("interrupted multi-key deletion can be continued after reload, with no writes during refresh", async () => {
  const { store, map, storage, writes } = memory([["goal:a", first], ["goal:b", second], ["result:a:one", child], ["entry:a:x", entry]]);
  const { remove } = storage;
  storage.remove = async key => { if (key === "entry:a:x") throw new Error("offline"); await remove(key); };
  await assert.rejects(store.remove(first), /offline/);
  storage.remove = remove;
  const fresh = goalStore(storage);
  const view = await fresh.list();
  assert.deepEqual(view.cleanup, ["a"]);
  assert.deepEqual(view.goals, [second]);
  await assert.rejects(fresh.save(first), conflict);
  await assert.rejects(fresh.retryRemoval("b"), conflict);
  assert.deepEqual(writes, ["goal:a", "result:a:one"]);
  await fresh.retryRemoval("a");
  assert.deepEqual([...map], [["goal:b", second]]);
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
