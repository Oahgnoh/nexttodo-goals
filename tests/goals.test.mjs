import assert from "node:assert/strict";
import test from "node:test";
import { measurementDrafts, methodsFor, symbols } from "../src/editor-methods.ts";
import {
  completeGoal, createGoal, editGoal, goalStore, progressOf, reopenGoal, reposition, transition, validate,
} from "../src/goals.ts";

const fields = { name: "  读书  ", description: "", icon: null, color: null, start: null, due: null };
const first = Object.freeze(createGoal("a", fields, 10));
const second = createGoal("b", { ...fields, name: "写作", color: "purple", icon: "pen" }, 20);
const snapshot = { result: "300 页", basis: "累计阅读" };
const group = createGoal("g", { ...fields, progress: { kind: "results" } }, 10);
const milestone = { version: 1, goalId: "g", id: "one", title: "通过验收", due: null, order: 0,
  progress: { kind: "milestone", doneAt: null } };
const marked = { ...milestone, progress: { kind: "milestone", doneAt: 11 } };
const metric = { ...milestone, id: "two", title: "阅读", order: 1, progress: { kind: "sum", start: 0, target: 300, unit: "页" } };
const empty = { results: new Map(), incomplete: new Set(), cleanup: [], creates: [], links: new Map(), invalidLinks: new Set(),
  entries: new Map(), resultCleanup: [], copies: new Map(), hasTemplates: false };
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

test("UI04 card sets are flat, distinct and use only existing goal or subgoal kinds", () => {
  const root = methodsFor(false), child = methodsFor(true);
  assert.deepEqual(root, ["tasks", "sum", "latest", "frequency", "results", ""]);
  assert.deepEqual(child, ["milestone", "tasks", "sum", "latest", "frequency"]);
  for (const list of [root, child]) {
    assert.ok(list.every(kind => !!symbols[kind]));
    assert.equal(new Set(list.map(kind => symbols[kind])).size, list.length);
  }
});

test("UI04 numeric and check-in controls start from independent drafts and restore only their own settings", () => {
  const blank = measurementDrafts(null);
  assert.equal(blank.sum.baseline, "0");
  assert.equal(blank.latest.baseline, "");
  assert.equal(blank.frequency.period, "week");
  const sum = measurementDrafts({ ...metric.progress, wholeUnits: true, period: { unit: "month", target: 20 } });
  assert.deepEqual(sum.sum, { baseline: "0", target: "300", unit: "页", period: "month", quota: "20", whole: true, countBy: "times" });
  assert.deepEqual(sum.latest, blank.latest);
  assert.deepEqual(sum.frequency, blank.frequency);
  const count = measurementDrafts({ kind: "frequency", by: "days", period: { unit: "week", target: 3 }, target: 100 });
  assert.deepEqual(count.frequency, { ...blank.frequency, countBy: "days", target: "100", quota: "3" });
  assert.deepEqual(count.sum, blank.sum);
  assert.deepEqual(measurementDrafts(milestone.progress), blank);
});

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
    assert.deepEqual(archived, { ...goal, archivedAt: 13, updatedAt: 13, summary: { ...progressOf(goal, []), at: 13 } });
    for (const action of ["archive", "pause", "resume"]) assert.throws(() => transition(archived, action, 14), conflict);
    assert.throws(() => editGoal(archived, fields, 14), conflict);
    assert.throws(() => completeGoal(archived, [], 14), conflict);
    assert.deepEqual(transition(archived, "restore", 14), { ...goal, updatedAt: 14 });
  }
  assert.equal(transition(edited, "resume", 15).status, "active");
});

test("only a fully achieved active goal can complete; preserve the snapshot until explicit reopen", () => {
  assert.throws(() => completeGoal(transition(group, "pause", 11), [marked], 12), conflict);
  assert.throws(() => completeGoal(first, [], 12), conflict);
  assert.throws(() => completeGoal(group, [], 12), conflict);
  assert.throws(() => completeGoal(group, [marked, metric], 12), conflict);
  assert.throws(() => completeGoal(group, [{ ...marked, goalId: "other" }], 12), conflict);
  const items = structuredClone([marked]);
  const done = completeGoal(group, items, 12);
  items[0].progress.doneAt = null;
  assert.equal(done.summary.at, 12);
  assert.deepEqual(done.summary.results, [marked]);
  assert.equal(progressOf(done, items).evaluation.score.percent, 100);
  assert.throws(() => editGoal(done, fields, 13), conflict);
  assert.throws(() => transition(done, "pause", 13), conflict);
  assert.throws(() => completeGoal(done, [marked], 13), conflict);
  assert.throws(() => reopenGoal(first, 13), conflict);
  const archived = transition(done, "archive", 13);
  assert.throws(() => reopenGoal(archived, 14), conflict);
  const restored = transition(archived, "restore", 14);
  assert.deepEqual(restored, { ...done, updatedAt: 14 });
  const reopened = reopenGoal(restored, 15);
  assert.deepEqual(reopened, { ...group, updatedAt: 15 });
  assert.equal(progressOf(reopened, items).evaluation.score.percent, 0);
  const paused = transition(group, "pause", 16);
  const saved = transition(paused, "archive", 17, [marked, metric]);
  assert.equal(progressOf(saved, []).evaluation.score.percent, 50);
  assert.equal(saved.summary.at, 17);
  const live = transition(saved, "restore", 18);
  assert.equal(live.status, "paused");
  assert.equal(progressOf(live, [milestone, metric]).evaluation.score.percent, 0);
});

test("fixture-only scored data follows live, paused, confirmed, archived and reopened views", () => {
  const items = [metric, { ...milestone, title: "提交书评", progress: { kind: "tasks" } }];
  const entries = [60, 90].map((value, i) => ({ id: `entry-${i}`, value, at: 10 + i }));
  const task = { id: "private-task", title: "private text", role: "count", status: "waiting" };
  const inputs = { byResult: new Map([[metric.id, { entries }], [milestone.id, { tasks: [task] }]]) };
  const score = goal => progressOf(goal, items, inputs).evaluation.score;
  const finish = () => completeGoal(group, items, 18, inputs);
  assert.equal(score(group).percent, 25);
  const paused = transition(group, "pause", 12);
  task.status = "done";
  assert.equal(score(paused).percent, 75);
  entries.push({ id: "entry-2", value: 150, at: 13 });
  assert.equal(score(group).achieved, true);
  assert.throws(() => completeGoal(paused, items, 14, inputs), conflict);
  task.status = "ready";
  assert.equal(score(group).percent, 50);
  assert.throws(finish, conflict);
  task.status = "invisible";
  assert.equal(score(group).percent, null);
  assert.throws(finish, conflict);
  assert.throws(() => transition(group, "archive", 16, items, inputs), conflict);
  task.status = "done";
  const done = finish();
  assert.doesNotMatch(JSON.stringify(done), /private|entry-/);
  assert.deepEqual(done.summary.evaluation.parts.map(p => [p.current, p.total]), [[300, 300], [1, 1]]);
  task.status = "waiting";
  const archived = transition(done, "archive", 19, items, inputs);
  assert.equal(archived.summary.at, 18);
  assert.equal(score(archived).percent, 100);
  const reopened = reopenGoal(transition(archived, "restore", 20), 21);
  assert.equal(score(reopened).percent, 50);
  entries[2].revoked = true;
  assert.equal(score(reopened).percent, 25);
});

test("simple goals freeze actual excess readings and reject rounded or incomplete success", () => {
  const goal = createGoal("n", { ...fields, progress: { kind: "latest", start: 80, target: 70, unit: "kg" } }, 10);
  const reading = { id: "private", value: 70.001, at: 11 };
  const inputs = { root: { entries: [reading] } };
  assert.equal(progressOf(goal, [], inputs).evaluation.score.percent, 99);
  assert.throws(() => completeGoal(goal, [], 12, inputs), conflict);
  reading.value = 69;
  assert.throws(() => completeGoal(goal, [], 12, { ...inputs, incomplete: true }), conflict);
  const done = completeGoal(goal, [], 12, inputs);
  reading.value = 78;
  assert.equal(progressOf(done, [], inputs).evaluation.score.current, 69);
  assert.equal(progressOf(reopenGoal(done, 13), [], inputs).evaluation.score.percent, 20);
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
    { archivedAt: "yesterday" }, { status: "completed" }, { summary: snapshot }];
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
  assert.deepEqual(map.get("goal:a"), edit);
  map.set("goal:a", Object.fromEntries(Object.entries(edit).reverse()));
  await store.save(transition(edit, "pause", 11), edit);
  assert.equal(map.get("goal:a").status, "paused");
});

test("S02 records upgrade on explicit save only, including archives and old completed snapshots", async () => {
  const old = { ...first, version: 1 };
  const frozen = { ...old, id: "f", archivedAt: 11, updatedAt: 11 };
  const done = { ...old, id: "d", status: "completed", summary: { ...snapshot, completedAt: 10 } };
  const { map, store, storage, writes } = memory([["goal:a", old], ["goal:f", frozen], ["goal:d", done]]);
  const rows = await store.list();
  assert.equal(rows.invalid, 0);
  assert.deepEqual(await store.get("a"), first);
  assert.equal((await store.get("f")).summary.at, 11);
  assert.deepEqual((await store.get("d")).summary.legacy, snapshot);
  assert.deepEqual(writes, []);
  const next = editGoal(first, { ...fields, progress: metric.progress }, 12);
  const { set } = storage;
  storage.set = async () => { throw new Error("disk full"); };
  await assert.rejects(store.save(next, first));
  assert.deepEqual(map.get("goal:a"), old);
  storage.set = set;
  await store.save(next, first);
  await store.save(next, first);
  assert.deepEqual(writes, ["goal:a"]);
  assert.equal(map.get("goal:a").version, 2);
  for (const change of [{ unit: "本" }, { start: 2 }, { kind: "tasks" }]) {
    assert.throws(() => editGoal(next, { ...fields, progress: { ...metric.progress, ...change } }, 13), conflict);
  }
  assert.equal(editGoal(next, { ...fields, progress: { ...metric.progress, target: 400 } }, 13).progress.target, 400);
});

const tracking = createGoal("a", { ...fields, description: "保留说明", icon: "book", color: "blue", start: "2026-01-01",
  due: "2027-01-01", evenPace: true, progress: metric.progress }, 10);
const action = { version: 1, taskId: "t", goalId: "a", resultId: null, role: "action", linkedAt: 10 };
const journal = { version: 1, operationId: "op", folderId: "f", step: "verify", link: action };
const entry = { version: 1, id: "x", goalId: "a", resultId: null, kind: "sum", value: 10, day: "2026-12-20",
  time: "09:00", at: 12, createdAt: 12, updatedAt: 12, note: "", revoked: false };

test("UX01 only an empty configured goal can switch modes; unrelated data and all other fields survive", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const other = { ...action, goalId: "g" };
  const untouched = [["goal:g", group], ["result:g:one", marked], ["link:t", other],
    ["create:op", { ...journal, link: { ...other, taskId: "new" } }], ["entry:ab:x", { ...entry, goalId: "ab" }],
    ["focus:card", { version: 1, goalId: "a", language: "zh" }]];
  const { store, writes, map } = memory([...untouched, ["goal:a", tracking]]);
  assert.equal(await store.canChangeMode(tracking), true);
  assert.deepEqual(writes, []);
  let previous = tracking;
  for (const progress of [{ kind: "tasks" }, { kind: "results" }, { kind: "latest", unit: "kg", start: 80, target: 70 },
    { kind: "frequency", by: "times", target: 100, period: { unit: "week", target: 3 } }, null]) {
    const saved = await store.changeMode(previous, progress);
    assert.deepEqual(saved, { ...tracking, progress, updatedAt: Date.now() });
    assert.deepEqual(await store.get("a"), saved);
    assert.deepEqual(await store.changeMode(previous, progress), saved);
    previous = saved;
    t.mock.timers.tick(1);
  }
  assert.equal(await store.canChangeMode(previous), false);
  assert.deepEqual([...map], [...untouched, ["goal:a", previous]]);
  assert.deepEqual(writes, Array(5).fill("goal:a"));
});

test("UX01 switching cannot bypass ordinary edits, weights or the original initial setup path", async () => {
  const { store, map, writes } = memory([["goal:a", first], ["link:t", action]]);
  assert.equal(await store.canChangeMode(first), false);
  await assert.rejects(store.changeMode(first, metric.progress), conflict);
  const saved = editGoal(first, { ...fields, progress: metric.progress }, 12);
  await store.save(saved, first);
  assert.deepEqual(map.get("link:t"), action);
  map.delete("link:t");
  const tasks = { kind: "tasks" };
  assert.throws(() => editGoal(saved, { ...fields, progress: tasks }, 13), conflict);
  await assert.rejects(store.save({ ...saved, progress: tasks }, saved), conflict);
  await assert.rejects(store.changeMode(saved, { ...metric.progress, target: 400 }), conflict);
  for (const progress of [{ kind: "results", weights: { x: 100 } }, { ...tasks, weights: { x: 100 } },
    { kind: "milestone", doneAt: null }, { kind: "latest", start: 80, target: 80, unit: "kg" }]) {
    await assert.rejects(store.changeMode(saved, progress), { code: "invalid" });
  }
  assert.deepEqual(writes, ["goal:a"]);
  assert.deepEqual(await store.get("a"), saved);
});

test("UX01 block inactive, frozen, weighted, staged, missing and stale parents, even at the same timestamp", async () => {
  const weighted = { ...group, progress: { kind: "results", weights: { one: 100 } } };
  const staged = { ...weighted, allocationChange: { id: "one", adding: false, mode: group.progress, at: 10 } };
  const cases = [transition(group, "pause", 11), transition(group, "archive", 12), completeGoal(group, [marked], 12),
    { ...group, summary: snapshot }, weighted, staged, { ...group, copying: true }, { ...group, deleting: true }];
  for (const goal of cases) {
    const { store, writes } = memory([["goal:g", goal]]);
    assert.equal(await store.canChangeMode(goal), false);
    await assert.rejects(store.changeMode(goal, metric.progress), conflict);
    assert.deepEqual(writes, []);
  }
  for (const current of [undefined, { ...group, name: "已改名" }, { ...group, version: 9 }, staged,
    { id: "g", version: 2, deleting: true }, { id: "g", version: 1, copying: true }]) {
    const { store, map, writes } = memory([["goal:g", group]]);
    assert.equal(await store.canChangeMode(group), true);
    if (current) map.set("goal:g", current); else map.delete("goal:g");
    if (current === staged) assert.deepEqual(await store.get("g"), group); // resolved view alone isn't sufficient
    await assert.rejects(store.changeMode(group, metric.progress), conflict);
    assert.equal(await store.canChangeMode(group), false);
    assert.deepEqual(writes, []);
  }
});

test("UX01 recheck children, revoked records, links, creation journals and uncertain data after confirmation", async () => {
  for (const [key, row] of [["entry:a:x", entry], ["entry:a:x", { ...entry, revoked: true }], ["entry:a:bad", false],
    ["result:g:one", milestone], ["result:g:one", { id: "one", version: 1, goalId: "g", deleting: true }],
    ["result:a:orphan", { ...milestone, goalId: "a", id: "orphan" }], ["result:a:bad", {}], ["result:a", {}], ["entry:a", {}],
    ["link:t", action], ["link:t", { ...action, role: "count" }], ["link:t", { ...action, resultId: "missing" }],
    ["link:t", { ...action, version: 9 }], ["link:t", {}], ["link:t", undefined], ["create:op", journal],
    ["create:op", { ...journal, step: "link" }], ["create:op", { ...journal, version: 9 }], ["create:op", {}]]) {
    const goal = key.startsWith("result:g:") ? group : tracking;
    const { store, map, writes } = memory([[`goal:${goal.id}`, goal]]);
    assert.equal(await store.canChangeMode(goal), true);
    map.set(key, row);
    await assert.rejects(store.changeMode(goal, { kind: "tasks" }), conflict, key);
    assert.equal(await store.canChangeMode(goal), false, key);
    assert.deepEqual(writes, []);
  }
});

test("UX01 serialized local writes and new data during reference checks do not slip past the guard", async () => {
  const local = memory([["goal:a", tracking]]);
  const save = local.store.saveEntry(entry);
  const switchMode = local.store.changeMode(tracking, { kind: "tasks" });
  await save;
  await assert.rejects(switchMode, conflict);
  assert.deepEqual(local.writes, ["entry:a:x"]);
  for (const [key, row] of [["entry:a:x", entry], ["create:op", journal], ["link:t", action], ["goal:a", { ...tracking, name: "并发" }]]) {
    const { store, storage, map, writes } = memory([["goal:a", tracking], ["link:b", { ...action, taskId: "b", goalId: "b" }]]);
    const { get } = storage;
    storage.get = async k => {
      if (k === "link:b") map.set(key, row);
      return get(k);
    };
    await assert.rejects(store.changeMode(tracking, { kind: "tasks" }), conflict, key);
    assert.deepEqual(writes, []);
  }
});

test("UX01 read errors fail closed, failed saves retry and lost replies never duplicate a write", async () => {
  const { store, storage, map, writes } = memory([["goal:a", tracking]]);
  const { keys, set } = storage;
  const mode = { kind: "tasks" };
  storage.keys = async () => { throw new Error("read failed"); };
  assert.equal(await store.canChangeMode(tracking), false);
  await assert.rejects(store.changeMode(tracking, mode), /read failed/);
  storage.keys = keys;
  storage.set = async () => { throw new Error("full"); };
  await assert.rejects(store.changeMode(tracking, mode), /full/);
  assert.deepEqual(map.get("goal:a"), tracking);
  storage.set = async (...args) => { await set(...args); throw new Error("lost reply"); };
  await assert.rejects(store.changeMode(tracking, mode), /lost reply/);
  storage.set = set;
  const committed = await goalStore(storage).changeMode(tracking, mode);
  assert.deepEqual(committed, map.get("goal:a"));
  map.set("goal:a", { ...committed, name: "edited elsewhere" });
  await assert.rejects(store.changeMode(tracking, mode), conflict);
  assert.deepEqual(writes, ["goal:a"]);
});

test("results require a mutable composite parent, keep their order and never change another goal", async () => {
  const { map, store, writes } = memory([["goal:a", first]]);
  await assert.rejects(store.saveResult(milestone), { code: "not_found" });
  await assert.rejects(store.saveResult({ ...milestone, goalId: "a" }), conflict);
  await store.save(group);
  const other = { ...group, id: "h" };
  await store.save(other);
  const separate = { ...milestone, goalId: "h", id: "separate" };
  await store.saveResult(separate);
  for (const patch of [{ title: "  " }, { progress: { kind: "results" } }, { due: "2027-02-29" }, { order: NaN }]) {
    await assert.rejects(store.saveResult({ ...milestone, ...patch }), { code: "invalid" });
  }
  await store.saveResult(milestone);
  await store.saveResult(metric);
  await store.saveResult(marked, milestone);
  await store.saveResult(marked, milestone);
  await assert.rejects(store.removeResult(milestone), conflict);
  await assert.rejects(store.saveResult({ ...metric, progress: marked.progress }, metric), conflict);
  await store.saveResult(reposition([marked, metric], 1, -1), metric);
  const sorted = await store.getResults("g");
  assert.deepEqual(sorted.map(r => r.id), ["two", "one"]);
  assert.equal(progressOf(group, sorted).evaluation.score.percent, 50);
  assert.deepEqual((await store.list()).results.get("h"), [separate]);
  assert.equal(writes.filter(key => key === "result:g:one").length, 2);
  const paused = transition(group, "pause", 20);
  await store.save(paused, group);
  await assert.rejects(store.saveResult(milestone, marked), conflict);
  await store.save(transition(paused, "resume", 21), paused);
  const active = await store.get("g");
  const stale = completeGoal(active, [marked], 22);
  await assert.rejects(store.save(stale, active), conflict);
  await store.removeResult(sorted[0]);
  await store.save(stale, active);
  await assert.rejects(store.saveResult(metric), conflict);
  await assert.rejects(store.removeResult(marked), conflict);
  assert.deepEqual(map.get("result:h:separate"), separate);
  assert.deepEqual(map.get("goal:a"), first);
});

test("unreadable children suppress the total and never get overwritten or removed", async () => {
  const { store, writes } = memory([["goal:g", group], ["result:g:one", marked], ["result:g:two", { ...metric, version: 9 }]]);
  const { results, incomplete, invalid } = await store.list();
  assert.equal(invalid, 1);
  const { score } = progressOf(group, results.get("g"), { incomplete: incomplete.has("g") }).evaluation;
  assert.equal(score.percent, null);
  assert.equal(score.achieved, false);
  await assert.rejects(store.save(completeGoal(group, [marked], 20), group), conflict);
  await assert.rejects(store.remove(group), conflict);
  assert.deepEqual(writes, []);
});

test("interrupted multi-key deletion can be continued after reload, with no writes during refresh", async () => {
  const { store, map, storage, writes } = memory([["goal:g", group], ["goal:a", first], ["result:g:one", marked], ["result:g:two", metric]]);
  const { remove } = storage;
  storage.remove = async key => { if (key === "result:g:two") throw new Error("offline"); await remove(key); };
  await assert.rejects(store.remove(group), /offline/);
  storage.remove = remove;
  const fresh = goalStore(storage);
  const view = await fresh.list();
  assert.deepEqual(view.cleanup, ["g"]);
  assert.deepEqual(view.goals, [first]);
  await assert.rejects(fresh.saveResult(milestone), conflict);
  await assert.rejects(fresh.retryRemoval("a"), conflict);
  assert.deepEqual(writes, ["goal:g", "result:g:one"]);
  await fresh.retryRemoval("g");
  assert.deepEqual([...map], [["goal:a", first]]);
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
