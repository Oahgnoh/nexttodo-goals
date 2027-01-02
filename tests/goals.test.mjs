import assert from "node:assert/strict";
import test from "node:test";
import {
  completeGoal, createGoal, editGoal, goalStore, isGoal, progressOf, reopenGoal, transition, validate,
} from "../src/goals.ts";

const fields = { name: "  读书  ", description: "", color: null, start: null, due: null };
const first = Object.freeze(createGoal("a", fields, 10));
const second = createGoal("b", { ...fields, name: "写作", color: "purple" }, 20);
const empty = { incomplete: new Set(), cleanup: [], creates: [], links: new Map(), orders: new Map(), invalidLinks: new Set() };
const conflict = { code: "conflict" };
const invalid = { code: "invalid" };
const inputs = (...statuses) => ({ tasks: statuses.map((status, i) => ({ id: `private-${i}`, role: "count", status })) });
const achieved = inputs("done");
const action = { version: 2, taskId: "t", goalId: "a", role: "action", linkedAt: 10 };
const journal = { version: 1, operationId: "op", folderId: "f", step: "verify", link: action };
const focus = { version: 1, goalId: "a", language: "zh" };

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

test("UI04 creation and edits persist only goal fields and derive progress from the current tasks", () => {
  assert.deepEqual(first, { ...fields, name: "读书", version: 3, id: "a", status: "active", createdAt: 10,
    updatedAt: 10, archivedAt: null, summary: null });
  const form = { ...fields, ...achieved, status: "completed", id: "other", summary: { at: 1, current: 1, total: 1 } };
  assert.deepEqual(createGoal("a", form, 10), first);
  assert.deepEqual(editGoal(first, form, 11), { ...first, updatedAt: 11 });
  assert.equal(progressOf(first).state, "unset");
  assert.equal(progressOf(first, achieved).percent, 100);
});

test("trim names and validate optional calendar days without timezone rollover", () => {
  assert.equal(first.name, "读书");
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

test("edit only form fields; only pause and resume can change the live state", () => {
  const paused = transition(first, "pause", 11);
  assert.deepEqual(paused, { ...first, status: "paused", updatedAt: 11 });
  const name = "长中文目标".repeat(120);
  const changes = { name, description: "正文\n第二行", color: "#dDeeFF", start: null, due: "2026-10-10" };
  const edited = editGoal(paused, { ...second, ...changes, version: 9, archivedAt: 8, summary: { at: 8, current: 1, total: 1 } }, 12);
  assert.deepEqual(edited, { ...paused, ...changes, updatedAt: 12 });
  assert.equal(edited.status, "paused");
  assert.throws(() => transition(paused, "pause", 12), conflict);
  assert.throws(() => transition(first, "resume", 12), conflict);
  for (const goal of [first, edited, completeGoal(first, 13, achieved)]) {
    for (const action of ["archive", "restore", "complete", "reopen", "unknown"]) {
      assert.throws(() => transition(goal, action, 14), conflict);
    }
  }
  assert.deepEqual(transition(edited, "resume", 15), { ...edited, status: "active", updatedAt: 15 });
});

test("only a fully achieved active goal can complete; preserve the snapshot until explicit reopen", () => {
  assert.throws(() => completeGoal(transition(first, "pause", 11), 12, achieved), conflict);
  for (const data of [undefined, inputs(), inputs("done", "waiting"), inputs("done", "invisible"), inputs("deleted")]) {
    assert.throws(() => completeGoal(first, 12, data), conflict);
  }
  const items = structuredClone(achieved);
  const done = completeGoal(first, 12, items);
  items.tasks[0].status = "ready";
  assert.deepEqual(done.summary, { at: 12, current: 1, total: 1 });
  assert.equal(progressOf(done, items).percent, 100);
  assert.throws(() => editGoal(done, fields, 13), conflict);
  assert.throws(() => transition(done, "pause", 13), conflict);
  assert.throws(() => transition(done, "resume", 13), conflict);
  assert.throws(() => completeGoal(done, 13, achieved), conflict);
  assert.throws(() => reopenGoal(first, 13), conflict);
  const reopened = reopenGoal(done, 15);
  assert.deepEqual(reopened, { ...first, updatedAt: 15 });
  assert.equal(progressOf(reopened, items).percent, 0);
  const paused = transition(reopened, "pause", 16);
  assert.throws(() => reopenGoal(paused, 17), conflict);
  assert.equal(paused.summary, null);
  assert.equal(progressOf(paused, inputs("done", "waiting")).percent, 50);
  const live = transition(paused, "resume", 18);
  assert.deepEqual(live, { ...first, updatedAt: 18 });
  assert.equal(progressOf(live, items).percent, 0);
});

test("fixture-only scored data follows live, paused, confirmed and reopened views", () => {
  const data = inputs("done", "waiting", "waiting", "ready");
  const [a, b, c, d] = data.tasks;
  const score = goal => progressOf(goal, data);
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
  assert.equal(score(paused).state, "incomplete");
  c.status = d.status = "done";
  const done = finish();
  assert.doesNotMatch(JSON.stringify(done), /private|taskId/);
  assert.deepEqual(done.summary, { at: 18, current: 4, total: 4 });
  c.status = d.status = "waiting";
  assert.equal(done.summary.at, 18);
  assert.equal(score(done).percent, 100);
  const reopened = reopenGoal(done, 21);
  assert.equal(score(reopened).percent, 50);
  a.status = "ready";
  assert.equal(score(reopened).percent, 25);
});

test("freeze exact task totals and reject rounded or incomplete success", () => {
  const data = inputs(...Array(199).fill("done"), "waiting");
  assert.equal(progressOf(first, data).percent, 99);
  assert.deepEqual(progressOf(transition(first, "pause", 11), data), progressOf(first, data));
  assert.throws(() => completeGoal(first, 12, data), conflict);
  data.tasks[199].status = "done";
  assert.throws(() => completeGoal(first, 12, { ...data, incomplete: true }), conflict);
  const done = completeGoal(first, 12, data);
  assert.deepEqual(done.summary, { at: 12, current: 200, total: 200 });
  assert.deepEqual(progressOf(done), progressOf(first, data));
  data.tasks.length = 1;
  assert.equal(progressOf(done, data).current, 200);
  assert.equal(progressOf(reopenGoal(done, 13), data).current, 1);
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

test("read legacy v3 snapshots without writes; save or remove the normalized goal explicitly", async () => {
  const confirmed = { at: 11, current: 2, total: 2 };
  for (const [status, summary] of [
    ["active", { at: 13, current: 1, total: 2 }],
    ["paused", { at: 13, current: null, total: null }],
    ["completed", confirmed],
  ]) {
    const base = { ...first, evenPace: true, updatedAt: 14 };
    const legacy = { ...base, status, summary, archivedAt: 13 };
    const expected = status === "completed" ? { ...base, status, summary: confirmed } : { ...base, status: "paused" };
    const entries = [["goal:a", legacy], ["goal:b", second]];
    const { store, writes, map } = memory(entries);
    assert.equal(isGoal(legacy, "a"), false);
    assert.deepEqual(await store.list(), { ...empty, goals: [expected, second], invalid: 0 });
    const loaded = await store.get("a");
    assert.deepEqual(loaded, expected);
    assert.equal(isGoal(loaded, "a"), true);
    assert.equal(progressOf(loaded, inputs("ready")).percent, status === "completed" ? 100 : 0);
    await assert.rejects(store.save(legacy, loaded), invalid);
    assert.deepEqual(writes, []);
    assert.deepEqual([...map], entries);

    const active = status === "completed" ? reopenGoal(loaded, 15) : transition(loaded, "resume", 15);
    await store.save(active, loaded);
    assert.deepEqual(map.get("goal:a"), { ...base, updatedAt: 15 });
    assert.deepEqual(await store.get("a"), active);
    await assert.rejects(store.remove(loaded), conflict);
    assert.deepEqual(writes, ["legacy:a:13", "goal:a"]);
    assert.deepEqual(map.get("legacy:a:13"), { version: 1, id: "a", archivedAt: 13, status, summary });
    assert.deepEqual(await store.list(), { ...empty, goals: [active, second], invalid: 0 });
    await store.remove(active);
    assert.deepEqual([...map], [["goal:b", second]]);

    const fresh = memory(entries);
    await fresh.store.remove((await fresh.store.list()).goals[0]);
    assert.deepEqual(fresh.writes, ["goal:a"]);
    assert.deepEqual([...fresh.map], [["goal:b", second]]);
  }
});

test("legacy snapshot backup survives a lost reply; never overwrite a conflicting backup or a concurrent edit", async () => {
  const legacy = { ...first, archivedAt: 13, updatedAt: 13, summary: { at: 13, current: 2, total: 2 } };
  const entries = [["goal:a", legacy], ["link:t", action]];
  const { store, map, writes, storage } = memory(entries);
  const loaded = await store.get("a");
  assert.equal(loaded.status, "paused");
  const next = editGoal(loaded, { ...fields, name: "新名称" }, 14);
  const { set } = storage;
  storage.set = async (...args) => { await set(...args); throw new Error("lost reply"); };
  await assert.rejects(store.save(next, loaded), /lost reply/);
  assert.deepEqual(map.get("goal:a"), legacy);
  storage.set = set;
  await goalStore(storage).save(next, loaded);
  assert.deepEqual(writes, ["legacy:a:13", "goal:a"]);
  assert.deepEqual(map.get("link:t"), action);
  assert.equal(progressOf(await store.get("a"), inputs("ready")).percent, 0);

  const changed = memory(entries);
  const write = changed.storage.set;
  changed.storage.set = async (...args) => {
    await write(...args);
    changed.map.set("goal:a", { ...legacy, summary: { ...legacy.summary, current: 1 } });
  };
  await assert.rejects(changed.store.save(next, loaded), conflict);
  await assert.rejects(changed.store.save(next, loaded), conflict);
  assert.deepEqual(changed.writes, ["legacy:a:13"]);
  assert.equal(changed.map.get("legacy:a:13").summary.current, 2);
  assert.equal(changed.map.get("goal:a").summary.current, 1);
  const backup = changed.map.get("legacy:a:13");
  for (const patch of [{ version: 2 }, { extra: true }, { id: "b" }, { archivedAt: 15 }, { summary: null }]) {
    changed.map.set("legacy:a:13", { ...backup, ...patch });
    await assert.rejects(changed.store.remove(loaded), conflict);
  }
  assert.deepEqual(changed.writes, ["legacy:a:13"]);
});

test("retired goal icons are tolerated on read and removed by the next explicit save", async () => {
  const withIcon = { ...first, icon: "book" };
  const entries = [["goal:a", withIcon]];
  const { store, map, writes } = memory(entries);
  assert.equal(isGoal(withIcon, "a"), false);
  const loaded = await store.get("a");
  assert.deepEqual(loaded, first);
  assert.equal(Object.hasOwn(loaded, "icon"), false);
  assert.equal(isGoal(loaded, "a"), true);
  assert.deepEqual(await store.list(), { ...empty, goals: [first], invalid: 0 });
  assert.deepEqual(writes, []);
  assert.deepEqual(map.get("goal:a"), withIcon);
  const next = editGoal(loaded, { ...fields, name: "新名称", color: loaded.color }, 11);
  await store.save(next, loaded);
  assert.deepEqual(map.get("goal:a"), next);
  assert.equal(Object.hasOwn(map.get("goal:a"), "icon"), false);
  await store.remove(next);
  assert.deepEqual([...map], []);
});

test("bad records and unknown versions are counted but never modified", async () => {
  const legacy = { archivedAt: 12, updatedAt: 13, summary: { at: 12, current: 1, total: 2 } };
  const bad = [false, [], {}, { id: "different" }, { version: 0 }, { version: 9 }, { name: " " }, { status: "unknown" },
    { color: "#fff" }, { icon: 4 }, { description: 4 }, { extra: true }, { due: "2027-02-29" }, { updatedAt: 5 },
    { archivedAt: "yesterday" }, { status: "completed" }, { summary: { at: 10, current: 1, total: 1 } },
    { ...legacy, status: "unknown" }, { ...legacy, status: "completed" }, { ...legacy, version: 4 },
    { ...legacy, archivedAt: 9 }, { ...legacy, archivedAt: 14 }, { ...legacy, summary: null },
    { ...legacy, status: "paused", summary: { ...legacy.summary, at: 11 } },
    { ...legacy, status: "completed", summary: { at: 13, current: 2, total: 2 } },
    ...[{ extra: true }, { current: null }, { total: null }, { current: 3 }, { current: -1 }, { current: 0.5 },
      { total: 1.5 }, { current: Infinity }, { total: NaN }, { current: 0, total: 0 },
      { current: 0, total: Number.MAX_SAFE_INTEGER + 1 }].map(patch => ({ ...legacy, summary: { ...legacy.summary, ...patch } })),
    { evenPace: "yes" }, { deleting: true }, { createdAt: -1 }, { updatedAt: Infinity }];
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

test("persist only the frozen counts on completion; reopening and pausing keep progress live", async () => {
  const { store, storage, map } = memory([["goal:a", first], ["link:t", action], ["focus:card", focus]]);
  const done = completeGoal(first, 11, achieved);
  await store.save(done, first);
  const loaded = await goalStore(storage).get("a");
  assert.deepEqual(loaded.summary, { at: 11, current: 1, total: 1 });
  assert.equal(progressOf(loaded, inputs("ready")).percent, 100);
  const active = reopenGoal(loaded, 12);
  await store.save(active, loaded);
  assert.equal(progressOf(await store.get("a")).state, "unset");
  const paused = transition(active, "pause", 13);
  await store.save(paused, active);
  assert.equal(progressOf(await store.get("a"), achieved).percent, 100);
  assert.deepEqual([...map], [["goal:a", { ...first, status: "paused", updatedAt: 13 }], ["link:t", action], ["focus:card", focus]]);
});

test("reject malformed writes and stale edits when the stored goal has changed or disappeared", async () => {
  for (const current of [undefined, { ...first, name: "已改名" }, { ...first, version: 9 },
    { id: "a", version: 3, deleting: true }, { id: "a", version: 3 }]) {
    const { store, map, writes } = memory([["goal:a", first]]);
    const active = await store.get("a");
    await assert.rejects(store.save({ ...active, extra: true }, active), invalid);
    if (current) map.set("goal:a", current); else map.delete("goal:a");
    const error = current ? conflict : { code: "not_found" };
    await assert.rejects(store.save(editGoal(active, fields, 12), active), error);
    await assert.rejects(store.remove(active), error);
    assert.deepEqual(writes, []);
  }
});

test("UX01 guard confirmation against interrupted task creation and malformed or stale references", async () => {
  for (const step of ["link", "verify"]) {
    const { store, map, writes } = memory([["goal:a", first]]);
    map.set("create:op", { ...journal, step });
    await assert.rejects(store.save(completeGoal(first, 11, achieved), first), { code: "unfinished" });
    await assert.rejects(store.remove(first), { code: "unfinished" });
    assert.deepEqual(writes, []);
    assert.deepEqual(map.get("goal:a"), first);
    assert.deepEqual(map.get("create:op"), { ...journal, step });
  }
  for (const patch of [{ version: 9 }, { taskId: "other" }, { taskId: "" }, { role: "unknown" }, { linkedAt: -1 }]) {
    const { store, writes } = memory([["goal:a", first], ["link:t", { ...action, ...patch }]]);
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

test("UX01 read errors fail closed, throttled edits retry and lost replies never duplicate a write", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const { store, storage, map, writes } = memory([["goal:a", first]]);
  const loaded = await store.get("a");
  const next = editGoal(loaded, { ...fields, name: "edited" }, 12);
  const { get, set } = storage;
  storage.get = async () => { throw new Error("read failed"); };
  await assert.rejects(store.save(next, loaded), /read failed/);
  storage.get = get;
  storage.set = async () => { throw new Error("full"); };
  await assert.rejects(store.save(next, loaded), /full/);
  assert.deepEqual(map.get("goal:a"), first);
  storage.set = async () => { throw Object.assign(new Error("limit"), { code: "too_fast" }); };
  await assert.rejects(store.save(next, loaded), { code: "too_fast" });
  storage.set = async (...args) => { await set(...args); throw new Error("lost reply"); };
  await assert.rejects(store.save(next, loaded), { code: "too_fast" });
  assert.deepEqual(writes, []);
  t.mock.timers.tick(2000);
  await assert.rejects(store.save(next, loaded), /lost reply/);
  storage.set = set;
  await goalStore(storage).save(next, loaded);
  assert.deepEqual(next, map.get("goal:a"));
  map.set("goal:a", { ...next, name: "edited elsewhere" });
  await assert.rejects(store.save(next, loaded), conflict);
  assert.deepEqual(writes, ["goal:a"]);
});

test("validate frozen counts, confirmation state and snapshot dates", () => {
  const done = completeGoal(first, 12, achieved);
  assert.equal(isGoal(done, "a"), true);
  for (const patch of [{ at: 0 }, { at: 13 }, { extra: true }, { current: null }, { total: null },
    { current: Infinity }, { total: NaN }, { current: 2 }, { current: -1 }, { current: 0.5 }, { total: 1.5 },
    { current: 0 }, { current: 0, total: 0 }, { current: null, total: null },
    { current: Number.MAX_SAFE_INTEGER + 1, total: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.equal(isGoal({ ...done, summary: { ...done.summary, ...patch } }, "a"), false);
  }
  for (const status of ["active", "paused"]) assert.equal(isGoal({ ...done, status }, "a"), false);
  assert.equal(isGoal({ ...done, summary: null }, "a"), false);
});

test("listing and deleting a goal neither read nor remove unrelated records", async () => {
  const unrelated = ["other:a:x", { goalId: "a", version: 9 }];
  const { store, storage, map, writes } = memory([["goal:a", first], unrelated]);
  const reads = [];
  const { get } = storage;
  storage.get = async key => { reads.push(key); return get(key); };
  assert.deepEqual(await store.list(), { ...empty, goals: [first], invalid: 0 });
  assert.deepEqual(reads, ["goal:a"]);
  await store.remove(first);
  assert.equal(reads.includes(unrelated[0]), false);
  assert.deepEqual(writes, ["goal:a"]);
  assert.deepEqual([...map], [unrelated]);
});

test("interrupted multi-key deletion can be continued after reload, with no writes during refresh", async () => {
  const { store, map, storage, writes } = memory([["goal:a", first], ["goal:b", second], ["link:t", action],
    ["link:x", { ...action, taskId: "x" }], ["focus:card", focus]]);
  const { remove } = storage;
  storage.remove = async key => { if (key === "link:x") throw new Error("offline"); await remove(key); };
  await assert.rejects(store.remove(first), /offline/);
  assert.deepEqual(map.get("goal:a"), { version: 3, id: "a", deleting: true });
  storage.remove = remove;
  const fresh = goalStore(storage);
  const view = await fresh.list();
  assert.deepEqual(view.cleanup, ["a"]);
  assert.deepEqual(view.goals, [second]);
  await assert.rejects(fresh.save(first), conflict);
  await assert.rejects(fresh.retryRemoval("b"), conflict);
  assert.deepEqual(writes, ["goal:a", "link:t"]);
  const moved = { ...action, taskId: "x", goalId: "b" };
  map.set("link:x", moved);
  await fresh.retryRemoval("a");
  assert.deepEqual([...map], [["goal:b", second], ["link:x", moved], ["focus:card", focus]]);
  assert.deepEqual(writes, ["goal:a", "link:t", "goal:a"]);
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
