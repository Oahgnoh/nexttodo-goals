import assert from "node:assert/strict";
import test from "node:test";
import { createGoal, editGoal, goalStore, progressOf, transition } from "../src/goals.ts";
import { dateAnchor, hasUsableTemplate, makePlan, previewDates, structureOf, templateStore } from "../src/templates.ts";

const fields = { name: "读书", start: "2024-02-28", due: "2024-03-04", description: "每晚阅读", icon: "book", color: "green",
  evenPace: true, progress: { kind: "tasks" } };
const original = createGoal("source", fields, 10);
const source = structureOf(original);
function plan(structure = source, prefix = "new") {
  let n = 0;
  return makePlan(structure, " 副本 ", () => prefix + n++, 100);
}
function fixture() {
  const db = new Map([["goal:source", original]]);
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

test("S13 copy only goal fields, excluding links, private notes, snapshots and archived status", async () => {
  const { db, repo, goals, writes } = fixture();
  const archive = transition(original, "archive", 30);
  archive.review = "private review";
  db.set("goal:source", archive);
  db.set("link:private", { taskId: "private", goalId: "source" });
  const template = plan(await repo.source("source"), "template");
  await repo.saveTemplate(template);
  const copy = plan((await repo.list()).templates[0]);
  await repo.create(copy);
  const fresh = await goals.get(copy.id);
  assert.deepEqual(fresh, createGoal("new0", { ...fields, name: "副本" }, 100));
  assert.deepEqual(template, { version: 1, id: "template0", createdAt: 100, fields: { ...fields, name: "副本" } });
  assert.deepEqual(copy, { ...template, id: "new0" });
  assert.equal(progressOf(fresh).evaluation.score.percent, null);
  assert.doesNotMatch(JSON.stringify([template, copy]), /private|source|summary|archivedAt|completedAt|review/);
  assert.deepEqual(writes, ["template:template0", "goal:new0"]);
  assert.equal(db.get("goal:source"), archive);
});

test("S13 shift and clear all dates, preserve missing dates, cross leap day, year and DST; reject overflows", () => {
  const shifted = previewDates(source, "2026-12-30");
  assert.deepEqual([shifted.fields.start, shifted.fields.due], ["2026-12-30", "2027-01-04"]);
  assert.equal(previewDates(source, "2025-03-08").fields.due, "2025-03-13");
  const blank = previewDates(source, null);
  assert.deepEqual([blank.fields.start, blank.fields.due], [null, null]);
  assert.equal(dateAnchor(blank), null);
  assert.throws(() => previewDates(blank, "2024-01-01"), { code: "invalid" });
  assert.deepEqual(source.fields, fields);
  const sparse = structuredClone(source);
  sparse.fields.start = null;
  assert.equal(dateAnchor(sparse), "2024-03-04");
  assert.deepEqual(previewDates(sparse, "0001-01-01").fields, { ...fields, start: null, due: "0001-01-01" });
  sparse.fields.start = fields.start;
  sparse.fields.due = null;
  assert.equal(dateAnchor(sparse), fields.start);
  assert.deepEqual(previewDates(sparse, "2024-02-29").fields, { ...fields, start: "2024-02-29", due: null });
  for (const bad of ["", "2025-02-29", "9999-12-31"]) assert.throws(() => previewDates(source, bad));
});

test("S13 historical templates yield only task goals while retaining original settings in storage", async () => {
  for (const progress of [null, { kind: "tasks" }, { kind: "sum", start: 0, target: 300, unit: "页" },
    { kind: "latest", start: 80, target: 70, unit: "kg" }, { kind: "frequency", by: "days", target: 12, period: { unit: "week", target: 3 } },
    { kind: "results" }]) {
    const { repo, goals, db, writes } = fixture();
    const old = { ...plan(source, "tpl"), fields: { ...fields, progress }, results: [] };
    db.set("template:tpl0", structuredClone(old));
    const { templates, invalid } = await repo.list();
    assert.equal(invalid, 0);
    assert.deepEqual(templates, [{ version: 1, id: "tpl0", createdAt: 100, fields }]);
    await repo.checkTemplate(templates[0]);
    assert.deepEqual(writes, []);
    const next = plan(templates[0]);
    await repo.create(next);
    const live = await goals.get(next.id);
    assert.deepEqual(live.progress, { kind: "tasks" });
    assert.equal(live.evenPace, true);
    assert.equal(progressOf(live).evaluation.score.percent, null);
    assert.deepEqual(writes, ["goal:new0"]);
    assert.deepEqual(db.get("template:tpl0"), old);
    assert.notEqual(next.fields.progress, templates[0].fields.progress);
  }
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
  assert.deepEqual(await goals.get(one.id), changed);
  await goals.remove(changed);
  assert.equal(await goals.get(one.id), undefined);
  assert.deepEqual((await repo.list()).templates, [template]);
  await repo.removeTemplate(template);
  assert.deepEqual(await repo.list(), { templates: [], invalid: 0 });
  assert.deepEqual(await goals.get(two.id), createGoal(two.id, two.fields, two.createdAt));
  assert.deepEqual(db.get("goal:source"), original);
  assert.deepEqual([...db.keys()], ["goal:source", "goal:second0"]);
});

test("S13 denied copy and template writes can retry after reload, with no partially created records", async () => {
  for (const method of ["create", "saveTemplate"]) {
    const { repo, goals, fail, writes, db, reload } = fixture();
    const p = plan();
    fail.set(1, "before");
    await assert.rejects(repo[method](p), { code: "forbidden" });
    const board = await goals.list();
    assert.deepEqual(board.goals, [original]);
    assert.equal(board.invalid, 0);
    assert.deepEqual([...db.keys()], ["goal:source"]);
    assert.equal(writes.length, 1);
    await reload()[method](p);
    await repo[method](p);
    assert.equal(writes.length, 2);
    assert.deepEqual((await goals.list()).goals, method === "create" ? [original, createGoal(p.id, p.fields, p.createdAt)] : [original]);
    assert.deepEqual((await repo.list()).templates, method === "create" ? [] : [p]);
  }
});

test("S13 lost replies and identical saves do not duplicate any template or goal", async () => {
  const { repo, fail, writes } = fixture();
  const tpl = plan(source, "t"), p = plan(tpl);
  fail.set(1, "after");
  fail.set(2, "after");
  await repo.saveTemplate(tpl);
  await repo.saveTemplate(tpl);
  await repo.create(p);
  await repo.create(p);
  assert.deepEqual(writes, ["template:t0", "goal:new0"]);
});

test("S13 copying a large old template is a single write that never duplicates historical details", async () => {
  const { repo, goals, db, writes } = fixture();
  const old = { version: 1, id: "batch", createdAt: 90, fields: { ...fields, progress: { kind: "results" } },
    results: Array.from({ length: 65 }, (_, order) => ({ id: `m${order}`, order, title: "private" })) };
  db.set("template:batch", structuredClone(old));
  const { templates } = await repo.list();
  assert.deepEqual(templates[0].fields, fields);
  assert.doesNotMatch(JSON.stringify(templates), /private|results/);
  const copy = plan(templates[0], "batch");
  await repo.create(copy);
  assert.deepEqual(writes, ["goal:batch0"]);
  assert.deepEqual(db.get("template:batch"), old);
  assert.deepEqual(await goals.get(copy.id), createGoal(copy.id, copy.fields, 100));
});

test("S13 deleting an old template checks invisible remote changes; interrupted deletion leaves other data intact", async () => {
  const { repo, fail, db, writes, reload } = fixture();
  const old = { ...plan(), fields: { ...fields, progress: { kind: "results" } }, results: [{ title: "first" }] };
  db.set("template:new0", old);
  const { templates: [selected] } = await repo.list();
  old.results[0].title = "remote";
  await assert.rejects(repo.checkTemplate(selected), { code: "conflict" });
  await assert.rejects(repo.removeTemplate(selected), { code: "conflict" });
  assert.equal(writes.length, 0);
  fail.set(1, "before");
  const { templates: [updated] } = await repo.list();
  await assert.rejects(repo.removeTemplate(updated), { code: "forbidden" });
  assert.deepEqual(db.get("template:new0"), old);
  const fresh = reload();
  await fresh.removeTemplate((await fresh.list()).templates[0]);
  assert.deepEqual(writes, ["template:new0", "template:new0"]);
  assert.deepEqual([...db], [["goal:source", original]]);
});

test("S13 malformed, changed or colliding data is never overwritten, including old interrupted copies", async () => {
  const { db, repo, writes } = fixture();
  const p = plan();
  db.set("template:new0", { ...p, version: 2 });
  db.set("template:tampered", { ...p, id: "tampered", links: ["secret"] });
  db.set("template:bad", { ...p, id: "bad", fields: { ...fields, due: "2024-01-01" }, results: [] });
  db.set("template:unknown", { ...p, id: "unknown", fields: { ...fields, progress: { kind: "unknown" } }, results: [] });
  assert.deepEqual(await repo.list(), { templates: [], invalid: 4 });
  await assert.rejects(repo.saveTemplate(p), { code: "conflict" });
  await assert.rejects(repo.removeTemplate(p), { code: "conflict" });
  await assert.rejects(repo.create({ ...p, results: [] }), { code: "invalid" });
  await assert.rejects(repo.saveTemplate({ ...p, fields: { ...fields, progress: null } }), { code: "invalid" });
  for (const key of ["result:new0:child", "entry:new0:detail", "goal:new0"]) {
    db.set(key, { copying: true });
    await assert.rejects(repo.create(p), { code: "conflict" });
    assert.deepEqual(db.get(key), { copying: true });
    db.delete(key);
  }
  assert.equal(writes.length, 0);
  assert.deepEqual(db.get("goal:source"), original);
});
