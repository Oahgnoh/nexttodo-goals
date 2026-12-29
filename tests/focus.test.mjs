import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundSync } from "../src/background-sync.ts";
import { focusCard, focusPlan } from "../src/focus-card.ts";
import { completeGoal, createGoal, focusKey, goalStore, transition } from "../src/goals.ts";

const now = Date.parse("2028-02-29T08:30:00+08:00");
const goal = (progress = null, id = "g") => createGoal(id, { name: "读完一本书", description: "private description",
  start: null, due: null, icon: null, color: null, progress }, now);
const choice = { version: 1, goalId: "g", language: "zh" };
const link = (taskId, role = "count", resultId = null) => ({ version: 1, taskId, goalId: "g", resultId, role, linkedAt: now });
const task = (id, status = "ready") => ({ id, title: `任务 ${id}`, description: "private body", status });
const native = (...tasks) => ({ user: { id: "me" }, tasks, folders: [], shares: [], dependencies: [], completions: [],
  prefs: { fixed_time_zone: "Asia/Shanghai" } });
const sum = { kind: "sum", start: 0, target: 300, unit: "页" };
const entry = { version: 1, goalId: "g", resultId: null, id: "e", kind: "sum", value: 150, note: "private note",
  day: "2028-02-29", time: "08:30", at: now, createdAt: now, updatedAt: now, revoked: false };
const plan = (progress, links = []) => ({ goal: goal(progress), results: [], entries: [], links, language: "zh" });

function fixture(g = goal()) {
  const db = new Map([["goal:g", g]]), cards = new Map(), reads = [], writes = [], shown = [];
  const state = { revision: 0, data: native(task("a"), task("b", "waiting")) };
  const nt = {
    storage: {
      keys: async () => [...db.keys()], get: async key => { reads.push(key); return structuredClone(db.get(key)); },
      set: async (key, value) => { writes.push(key); db.set(key, value); },
      remove: async key => { writes.push(key); db.delete(key); },
    },
    data: async () => { reads.push("native"); return structuredClone(state.data); },
    cards: {
      list: async () => [...cards].map(([name, card]) => ({ name, card })),
      set: async (name, card) => {
        assert.equal(name, "focus");
        shown.push(card);
        if (card) cards.set(name, card); else cards.delete(name);
      },
    },
  };
  for (const [key, field] of [["badges", "task"], ["marks", "day"]]) {
    const rows = new Map();
    nt[key] = {
      list: async () => [...rows].map(([id, value]) => ({ [field]: id, [key.slice(0, -1)]: value })),
      set: async batch => {
        writes.push(key);
        for (const [id, value] of Object.entries(batch)) value ? rows.set(id, value) : rows.delete(id);
      },
    };
  }
  return { nt, db, cards, reads, writes, shown, state, store: goalStore(nt.storage),
    sync: createBackgroundSync(nt, undefined, () => state.revision) };
}

test("S15 a single explicit choice survives lost receipts, stale switches cannot overwrite or clear it", async () => {
  const { nt, db, store, writes } = fixture();
  const other = goal(null, "h");
  db.set("goal:h", other);
  const save = nt.storage.set;
  nt.storage.set = async (...args) => { await save(...args); throw { code: "failed" }; };
  await Promise.all([store.setFocus(goal(), undefined, "zh"), store.setFocus(goal(), undefined, "zh")]);
  assert.deepEqual(db.get(focusKey), choice);
  await assert.rejects(store.setFocus(other, undefined, "en"), { code: "conflict" });
  await store.setFocus(other, choice, "en");
  await assert.rejects(store.setFocus(goal(), choice, null), { code: "conflict" });
  await store.remove(goal());
  assert.deepEqual(db.get(focusKey), { version: 1, goalId: "h", language: "en" });
  assert.deepEqual(writes, [focusKey, focusKey, "goal:g"]);
  db.set("goal:h", transition(other, "pause", now));
  await assert.rejects(store.setFocus(other, db.get(focusKey), "zh"), { code: "conflict" });
  await store.setFocus(db.get("goal:h"), db.get(focusKey), null);
  assert.ok(!db.has(focusKey));
});

test("S15 unselected, malformed, missing, paused, completed or archived goals never surface; no automatic replacement", async () => {
  const { db, cards, store, sync, shown, writes } = fixture();
  db.set("goal:h", goal(null, "h"));
  cards.set("other", { title: "keep", text: "other card" });
  await sync();
  assert.deepEqual(shown, []);
  const malformed = { ...choice, version: 2 };
  db.set(focusKey, malformed);
  cards.set("focus", { title: "old", text: "private" });
  await sync(false);
  assert.deepEqual(shown, [null]);
  assert.deepEqual(db.get(focusKey), malformed);
  assert.deepEqual(writes, []);
  db.set(focusKey, choice);
  for (const disabled of [transition(goal(), "archive", now), transition(goal(), "pause", now),
    completeGoal(goal(sum), [], now, { root: { entries: [{ ...entry, value: 300 }] } }), undefined]) {
    if (disabled) db.set("goal:g", disabled); else db.delete("goal:g");
    assert.equal(focusPlan(await store.list(true, undefined, true)), undefined);
    await sync(false);
  }
  assert.deepEqual([...cards.keys()], ["other"]);
  assert.deepEqual(shown, [null]);
});

test("S15 interrupted deletion hides immediately, resumes cleanup without removing a newer choice", async () => {
  const { db, store, nt, sync, shown } = fixture();
  db.set(focusKey, choice);
  await sync();
  const remove = nt.storage.remove;
  nt.storage.remove = async key => { if (key === focusKey) throw { code: "failed" }; await remove(key); };
  await assert.rejects(store.remove(goal()), { code: "failed" });
  assert.equal(db.get("goal:g").deleting, true);
  await sync(false);
  assert.equal(shown.at(-1), null);
  db.set("goal:h", goal(null, "h"));
  await store.setFocus(db.get("goal:h"), choice, "en");
  await store.retryRemoval("g");
  assert.equal(db.has("goal:g"), false);
  assert.equal(db.get(focusKey).goalId, "h");
});

test("S15 title, text and progress stand alone, even for long multilingual input and unsafe identifiers", () => {
  const raw = '<img src="x">&\n📚'.repeat(100);
  const p = plan({ kind: "tasks" }, [link("a"), link("b")]);
  p.goal.name = raw;
  const data = native(task("a", "done"), { ...task("b"), title: raw });
  const card = focusCard(p, data, now);
  assert.equal(card.value, "50%");
  assert.equal(card.progress, .5);
  assert.equal([...card.title].length, 20);
  assert.ok([...card.text].length <= 200 && Buffer.byteLength(card.html) < 4096);
  assert.match(card.text, /^下一步 · <img src="x">& 📚/);
  assert.doesNotMatch(card.title + card.text, /[\r\n\uFFFD]/);
  assert.match(card.html, /&lt;img src="x"&gt;&amp;/);
  assert.match(card.html, /data-open="goals" data-item="g"/);
  assert.doesNotMatch(JSON.stringify(card), /<img src=\\?"x\\?">&\\n|private/);
  assert.doesNotMatch(card.html, /<img|data-action|data-shortcut/);
  for (const id of ['x" data-open="bad', "x".repeat(65)]) {
    assert.doesNotMatch(focusCard({ ...plan(null), goal: goal(null, id) }, undefined, now).html, /data-open|data-item/);
  }
});

test("S15 distinguish setup from zero, hide missing data and never export prerequisite names", () => {
  const unset = focusCard({ ...plan(null), language: "en" }, undefined, now);
  assert.equal(unset.text, "Progress not set · No actions linked");
  assert.ok(!("value" in unset) && !("progress" in unset));
  const p = { ...plan({ kind: "tasks" }, [link("b")]), language: "en" };
  assert.equal(focusCard(p, native(), now), null);
  const data = native(task("b", "waiting"), { ...task("x"), title: "private predecessor" });
  data.dependencies.push({ before: "x", after: "b" });
  const waiting = focusCard(p, data, now);
  assert.deepEqual([waiting.value, waiting.progress, waiting.text], ["0%", 0, "Waiting for a prerequisite"]);
  assert.doesNotMatch(JSON.stringify(waiting), /private/);
  const done = focusCard(p, native(task("b", "done")), now);
  assert.equal(done.text, "Target reached. Confirm to finish.");
  assert.equal(done.progress, 1);
});

test("S15 weighted and frequency progress use lifetime values, not the current period or task counter", () => {
  const p = plan({ kind: "results", weights: { pages: 60, runs: 40 } }, [link("r", "count", "runs")]);
  p.results = [{ goalId: "g", id: "pages", progress: sum }, { goalId: "g", id: "runs",
    progress: { kind: "frequency", by: "days", target: 4, period: { unit: "week", target: 2 } } }];
  p.entries = [{ ...entry, resultId: "pages" }];
  const data = native({ ...task("r"), completions: 99, due: { date: entry.day, repeat: {} } });
  data.completions = [0, 1, 2].map(again => ({ task_id: "r", due: "2028-01-05", done: "2028-01-05", again, deleted: again === 2 }));
  const card = focusCard(p, data, now);
  assert.equal(card.value, "40%"); // 50% × 60% + 25% × 40%
  assert.equal(card.progress, .4);
  assert.doesNotMatch(JSON.stringify(card), /private/);
  assert.equal(focusCard(p, { ...data, completions: undefined }, now), null);
});

test("S15 read only the chosen goal's entries; changes, undo, malformed rows and remote cancellation converge", async () => {
  const { db, reads, sync, shown, writes } = fixture(goal(sum));
  db.set(focusKey, choice);
  db.set("entry:g:e", entry);
  db.set("entry:h:e", { ...entry, goalId: "h" });
  await sync();
  db.set("entry:g:e", { ...entry, note: "private change" });
  await sync(false);
  db.set("entry:g:e", { ...entry, revoked: true });
  await sync(false);
  db.set("entry:g:e", { ...entry, value: -1 });
  await sync(false);
  db.set("entry:g:e", entry);
  await sync(false);
  db.delete(focusKey);
  await sync(false);
  assert.deepEqual(shown.map(c => c?.value ?? null), ["50%", "0%", null, "50%", null]);
  assert.ok(!reads.includes("entry:h:e") && !reads.includes("native"));
  assert.deepEqual(writes, []);
});

test("S15 200 invalidations, one shared snapshot, no quiet polling or replay on restart", async () => {
  const { db, state, nt, sync, reads, shown } = fixture(goal({ kind: "tasks" }));
  db.set(focusKey, choice);
  for (const id of ["a", "b"]) db.set(`link:${id}`, link(id));
  await sync();
  await sync(false);
  assert.equal(reads.filter(k => k === "native").length, 1);
  state.data = native(task("a", "done"), task("b"));
  await Promise.all(Array.from({ length: 200 }, () => { state.revision++; return sync(false); }));
  await sync(false);
  assert.equal(reads.filter(k => k === "native").length, 2);
  await createBackgroundSync(nt)();
  assert.deepEqual(shown.map(c => [c.value, c.text]), [["0%", "下一步 · 任务 a"], ["50%", "下一步 · 任务 b"]]);
});

test("S15 stale native reads cannot republish a deselected goal or overwrite a newer task state", async () => {
  const { db, nt, state, sync, shown } = fixture(goal({ kind: "tasks" }));
  db.set(focusKey, choice);
  db.set("link:a", link("a"));
  const read = nt.data;
  nt.data = async () => { db.delete(focusKey); return read(); };
  await sync();
  assert.deepEqual(shown, []);
  db.set(focusKey, choice);
  nt.data = async () => { state.revision++; return read(); };
  await sync();
  assert.deepEqual(shown, []);
  nt.data = read;
  state.data = native(task("a", "done"));
  await sync(false);
  assert.deepEqual(shown.map(c => c.value), ["100%"]);
});

test("S15 read denial and scoped absence remove private titles, recovery recomputes without changing links", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const { db, nt, state, sync, shown } = fixture();
  db.set(focusKey, choice);
  db.set("link:a", link("a", "action"));
  const read = nt.data;
  await sync();
  nt.data = async () => { throw { code: "forbidden" }; };
  await sync();
  nt.data = read;
  state.data = native();
  await sync();
  t.mock.timers.tick(60_000);
  state.data = native({ ...task("a"), title: "重新开始" });
  await sync();
  assert.deepEqual(shown.map(c => c?.text ?? null), ["未设置进度 · 下一步 · 任务 a", null, "未设置进度 · 下一步 · 重新开始"]);
  assert.deepEqual(db.get("link:a"), link("a", "action"));
});

test("S15 a host rejecting rich cards gets plain fields once; no card support never blocks marks", async () => {
  const { db, nt, sync, shown, writes } = fixture(goal(sum));
  db.set(focusKey, choice);
  db.set("entry:g:e", entry);
  const set = nt.cards.set;
  let tries = 0;
  nt.cards.set = async (name, card) => {
    if (card?.html) { tries++; throw { code: "unsupported" }; }
    await set(name, card);
  };
  await sync();
  await sync();
  db.set("entry:g:e", { ...entry, value: 75 });
  await sync(false);
  assert.equal(tries, 1);
  assert.deepEqual(shown, [50, 25].map(n => ({ title: "读完一本书", text: "待记录数值", value: `${n}%`, progress: n / 100 })));
  nt.cards = undefined;
  db.set("goal:g", { ...goal(sum), due: entry.day });
  await sync();
  assert.deepEqual(writes, ["marks"]);
});

test("S15 list failure, lost receipt and too_fast: do not clear blindly, double publish or spin", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const { db, nt, sync, cards, shown } = fixture();
  db.set(focusKey, choice);
  const { list, set } = nt.cards;
  cards.set("focus", { title: "old", text: "old" });
  nt.cards.list = async () => { throw { code: "failed" }; };
  await sync();
  assert.deepEqual(shown, []);
  nt.cards.list = list;
  nt.cards.set = async (...args) => { await set(...args); throw { code: "failed" }; };
  await sync();
  await sync(false);
  assert.equal(shown.length, 1);
  db.delete(focusKey);
  let attempts = 0;
  nt.cards.set = async (...args) => { if (!attempts++) throw { code: "too_fast" }; await set(...args); };
  await sync();
  t.mock.timers.tick(59_999);
  await sync();
  assert.equal(attempts, 1);
  t.mock.timers.tick(1);
  await sync(false);
  assert.equal(shown.at(-1), null);
  assert.equal(attempts, 2);
});
