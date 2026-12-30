import assert from "node:assert/strict";
import test from "node:test";
import { createGoal, editGoal, goalStore, progressOf, transition } from "../src/goals.ts";
import { dateAnchor, hasUsableTemplate, makePlan, previewDates, structureOf, templateStore } from "../src/templates.ts";

const sum = { kind: "sum", start: 10, target: 300, unit: "页", wholeUnits: true, period: { unit: "week", target: 20 } };
const fields = { name: "读书", start: "2024-02-28", due: "2024-03-04", description: "每晚阅读", icon: "book", color: "green",
  evenPace: true, progress: { kind: "results", weights: { read: 70, send: 30 } } };
const original = createGoal("source", fields, 10);
const results = [
  { version: 1, id: "read", goalId: original.id, title: "阅读", order: -1, due: "2024-02-29", progress: sum },
  { version: 1, id: "send", goalId: original.id, title: "交稿", order: 2, due: null, progress: { kind: "milestone", doneAt: 20 } },
];
const source = structureOf(original, results);
function plan(structure = source, prefix = "new") {
  let n = 0;
  return makePlan(structure, " 副本 ", () => prefix + n++, 100);
}
function fixture() {
  const db = new Map([["goal:source", original], ...results.map(r => [`result:source:${r.id}`, r])]);
  const writes = [], fail = new Map();
  function change(key, value) {
    const site = fail.get(writes.push(key));
    if (site === "before") throw Object.assign(new Error(), { code: "forbidden" });
    if (value) db.set(key, structuredClone(value)); else db.delete(key);
    if (site === "after") throw new Error("lost reply");
  }
  const storage = { keys: async () => [...db.keys()], get: async k => structuredClone(db.get(k)),
    set: async (key, v) => change(key, v), remove: async key => change(key) };
  return { db, writes, fail, goals: goalStore(storage), repo: templateStore(storage), reload: () => templateStore(storage) };
}

test("UX06 new goal offers only usable templates and stops reading at the first valid definition", async () => {
  const { db } = fixture();
  const reads = [];
  const storage = { keys: async () => [...db.keys()], get: async key => { reads.push(key); return structuredClone(db.get(key)); } };
  assert.equal(await hasUsableTemplate(storage), false);
  assert.deepEqual(reads, []);
  db.set("template:old", { version: 999 });
  db.set("template:other", plan()); // mismatched id
  assert.equal(await hasUsableTemplate(storage), false);
  reads.length = 0;
  db.set("template:new0", plan());
  db.set("template:later0", plan(source, "later"));
  assert.equal(await hasUsableTemplate(storage), true);
  assert.deepEqual(reads, ["template:old", "template:other", "template:new0"]);
  assert.deepEqual(db.get("template:old"), { version: 999 });
});

test("S13 copies only the displayed definition, resetting milestones, notes, entries and archived status", async () => {
  const { db, repo, goals } = fixture();
  const archive = transition(original, "archive", 30, results);
  archive.review = "private review";
  archive.summary.results[0].progress.period.memo = "private note";
  db.set("goal:source", archive);
  db.delete("result:source:send"); // frozen structure, not today's children
  const template = plan(await repo.source("source"), "template");
  await repo.saveTemplate(template);
  const copy = plan((await repo.list()).templates[0]);
  await repo.create(copy);
  const fresh = await goals.get(copy.id);
  assert.deepEqual([fresh.status, fresh.archivedAt, fresh.summary, fresh.createdAt, fresh.updatedAt], ["active", null, null, 100, 100]);
  assert.deepEqual(fresh.progress.weights, { new1: 70, new2: 30 });
  assert.deepEqual(template.fields.progress.weights, { template1: 70, template2: 30 });
  assert.deepEqual(copy.results.map(r => [r.id, r.goalId, r.order]), [["new1", "new0", -1], ["new2", "new0", 2]]);
  assert.equal(copy.results[1].progress.doneAt, null);
  assert.equal(progressOf(fresh, copy.results).evaluation.score.percent, 0);
  assert.doesNotMatch(JSON.stringify([template, copy]), /private|source|summary|archivedAt|completedAt|review/);
  assert.deepEqual(await repo.pending("new0").catch(e => e.code), "conflict");
  assert.equal(db.get("goal:source"), archive);
});

test("S13 shift and clear all dates, preserve missing dates, cross leap day, year and DST; reject overflows", () => {
  const shifted = previewDates(source, "2026-12-30");
  assert.deepEqual([shifted.fields.start, shifted.fields.due, ...shifted.results.map(r => r.due)],
    ["2026-12-30", "2027-01-04", "2026-12-31", null]);
  assert.equal(previewDates(source, "2025-03-08").fields.due, "2025-03-13");
  const blank = previewDates(source, null);
  assert.deepEqual([blank.fields.start, blank.fields.due, ...blank.results.map(r => r.due)], [null, null, null, null]);
  assert.equal(dateAnchor(blank), null);
  assert.equal(source.results[0].due, "2024-02-29");
  const sparse = structuredClone(source);
  sparse.fields.start = null;
  assert.equal(dateAnchor(sparse), "2024-03-04");
  assert.equal(previewDates(sparse, "2024-01-01").results[0].due, "2023-12-28");
  assert.throws(() => previewDates(sparse, "0001-01-01"));
  sparse.fields.due = null;
  assert.equal(dateAnchor(sparse), "2024-02-29");
  for (const bad of ["", "2025-02-29", "9999-12-31"]) assert.throws(() => previewDates(source, bad));
});

test("S13 legacy simple and equal modes require no optional settings; preserve units, pace, period and frequency", async () => {
  for (const progress of [null, { kind: "tasks" }, sum, { kind: "latest", start: 80, target: 70, unit: "kg" },
    { kind: "frequency", by: "days", target: 12, period: { unit: "week", target: 3 } }, { kind: "results" }]) {
    const { repo, goals, db } = fixture();
    const goal = createGoal("g", { ...fields, progress }, 8);
    if (!progress) goal.version = 1;
    db.set("goal:g", goal);
    const next = plan(await repo.source("g"));
    await repo.create(next);
    const live = await goals.get(next.id);
    assert.deepEqual(live.progress, progress);
    assert.equal(live.evenPace, true);
    assert.ok([null, 0].includes(progressOf(live, []).evaluation.score.percent));
    assert.deepEqual(db.get("goal:g"), goal);
  }
  const copy = plan();
  copy.results[0].progress.period.target = 500;
  assert.equal(sum.period.target, 20);
  assert.throws(() => structureOf(original, results.slice(1)), { code: "conflict" });
});

test("S13 one template can make multiple independent goals; editing and deleting any one leaves the others intact", async () => {
  const { repo, goals, db } = fixture();
  const template = plan(source, "tpl");
  await repo.saveTemplate(template);
  const one = plan(template, "first"), two = plan(template, "second");
  await repo.create(one);
  await repo.create(two);
  const before = await goals.get(one.id);
  const changed = editGoal(before, { ...before, name: "修改副本" }, 120);
  await goals.save(changed, before);
  await goals.saveResult({ ...one.results[1], progress: { kind: "milestone", doneAt: 130 } }, one.results[1]);
  await goals.remove(changed);
  assert.equal(await goals.get(one.id), undefined);
  assert.deepEqual(await goals.getResults(one.id), []);
  assert.deepEqual((await repo.list()).templates, [template]);
  await repo.removeTemplate(template);
  assert.deepEqual(await goals.getResults(two.id), two.results);
  assert.equal((await goals.get(two.id)).name, "副本");
  assert.deepEqual(db.get("goal:source"), original);
  assert.deepEqual(await goals.getResults(original.id), results);
});

test("S13 interruption before each write, reload and retry publish exactly one complete copy, never a partial goal", async () => {
  for (const step of [1, 2, 3, 4]) {
    const { repo, goals, fail, writes, reload } = fixture();
    const p = plan();
    fail.set(step, "before");
    await assert.rejects(repo.create(p), { code: "forbidden" });
    const board = await goals.list();
    assert.deepEqual(board.goals, [original]);
    assert.equal(board.invalid, 0);
    assert.equal(board.results.has(p.id), false);
    assert.equal(board.copies.has(p.id), step > 1);
    const recovered = step > 1 ? await reload().pending(p.id) : p;
    assert.equal(writes.length, step);
    await reload().create(recovered, step > 1);
    await repo.create(p);
    assert.equal(writes.length, 5);
    assert.equal((await goals.list()).goals.length, 2);
    assert.deepEqual(await goals.getResults(p.id), p.results);
  }
});

test("S13 lost replies and identical saves do not duplicate any template, result or goal", async () => {
  const { repo, fail, writes } = fixture();
  const tpl = plan(source, "t"), p = plan(tpl);
  for (let i = 1; i <= 5; i++) fail.set(i, "after");
  await repo.saveTemplate(tpl);
  await repo.saveTemplate(tpl);
  await repo.create(p);
  await repo.create(p);
  assert.deepEqual(writes, ["template:t0", "goal:new0", "result:new0:new1", "result:new0:new2", "goal:new0"]);
});

test("S13 a large plan stops below the write limit; continuing writes only missing children", async () => {
  const { repo, goals, writes, reload } = fixture();
  const large = { fields: { ...fields, progress: { kind: "results" } },
    results: Array.from({ length: 65 }, (_, order) => ({ ...results[1], id: `m${order}`, order })) };
  const copy = plan(large, "batch");
  await assert.rejects(repo.create(copy), { code: "too_fast" });
  assert.equal(writes.length, 55);
  assert.deepEqual((await goals.list()).goals, [original]);
  await reload().create(await repo.pending(copy.id), true);
  assert.equal(writes.length, 67);
  assert.deepEqual(await goals.getResults(copy.id), copy.results);
});

test("S13 interrupted discard can resume cleanup only, without recreating a deleted result", async () => {
  const { repo, goals, fail, db } = fixture();
  const p = plan();
  fail.set(4, "before");
  await assert.rejects(repo.create(p));
  fail.set(7, "before");
  await assert.rejects(repo.discard(p));
  const list = await goals.list();
  assert.deepEqual(list.cleanup, [p.id]);
  assert.equal(list.copies.size, 0);
  await assert.rejects(repo.create(p, true), { code: "conflict" });
  await goals.retryRemoval(p.id);
  assert.deepEqual([...db.keys()], ["goal:source", "result:source:read", "result:source:send"]);
});

test("S13 malformed, changed or colliding data is not overwritten; discard removes only staged entities", async () => {
  const { db, repo, fail, writes } = fixture();
  const p = plan();
  db.set("template:new0", { ...p, version: 2 });
  db.set("template:tampered", { ...p, id: "tampered", links: ["secret"] });
  assert.deepEqual(await repo.list(), { templates: [], invalid: 2 });
  await assert.rejects(repo.saveTemplate(p), { code: "conflict" });
  await assert.rejects(repo.removeTemplate(p), { code: "conflict" });
  assert.equal(writes.length, 0);
  const next = plan(source, "other");
  fail.set(3, "before");
  await assert.rejects(repo.create(next));
  const k = "result:other0:other1";
  db.set(k, { ...next.results[0], title: "changed elsewhere" });
  await assert.rejects(repo.create(next, true), { code: "conflict" });
  await assert.rejects(repo.discard(next), { code: "conflict" });
  db.set(k, next.results[0]);
  await repo.discard(next);
  assert.equal(db.has(k) || db.has("goal:other0"), false);
  await assert.rejects(repo.create(next, true), { code: "conflict" });
  assert.deepEqual(db.get("goal:source"), original);
});
