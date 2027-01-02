import assert from "node:assert/strict";
import test from "node:test";
import { createGoal, completeGoal, goalStore, reopenGoal, transition } from "../src/goals.ts";
import { groupLinks, taskView } from "../src/links.ts";
import { folderGoals } from "../src/folder.ts";
import { deadlines } from "../src/marks.ts";
import { createBackgroundSync } from "../src/background-sync.ts";

const day = "2028-02-29", later = "2028-03-01";
const goal = (id, due = day) => createGoal(id, {
  name: `私人目标 ${id}`, description: "", start: null, due, color: null, icon: null,
}, 1);
const link = (taskId, role = "count") => ({ version: 2, taskId, goalId: "g", role, linkedAt: 1 });
const mark = text => ({ text, color: "primary" });

function fixture() {
  const db = new Map(), own = new Map(), calls = [], reads = [], badges = new Map();
  const nt = {
    storage: { keys: async () => [...db.keys()], get: async key => { reads.push(key); return db.get(key); } },
    marks: {
      list: async (from, to) => [...own].filter(([date]) => date >= from && date <= to).map(([day, mark]) => ({ day, mark })),
      set: async batch => {
        calls.push(["marks", batch]);
        for (const [date, value] of Object.entries(batch)) {
          if (value === null) own.delete(date);
          else own.set(date, value);
        }
      },
    },
    badges: {
      list: async () => [...badges].map(([task, badge]) => ({ task, badge })),
      set: async batch => {
        calls.push(["badges", batch]);
        for (const [task, value] of Object.entries(batch)) value ? badges.set(task, value) : badges.delete(task);
      },
    },
    data: async () => { reads.push("data"); return { tasks: [{ id: "a" }] }; },
  };
  return { db, own, calls, reads, nt, sync: createBackgroundSync(nt) };
}

test("S14 each folder counts direct visible links once; overall respects hidden references and ignores legacy roles", async () => {
  const { db, nt } = fixture();
  db.set("goal:g", goal("g"));
  db.set("link:a", link("a"));
  db.set("link:b", link("b"));
  db.set("link:c", link("c", "action"));
  const before = structuredClone(db);
  const saved = await goalStore(nt.storage).list();
  const tasks = new Map(["a", "b", "c"].map(id => [id, taskView({ id, folder_id: id === "b" ? "child" : "parent",
    title: "private", status: id === "a" ? "done" : "ready" })]));
  const board = { ...saved, byGoal: groupLinks(saved.links.values()), tasks, deleted: new Set() };
  const check = folder => folderGoals(folder, board).map(({ count, score }) => [count, score.percent, score.state]);
  assert.deepEqual(check("parent"), [[2, 33, "ready"]]);
  assert.deepEqual(check("child"), [[1, 33, "ready"]]);
  assert.deepEqual(check("empty"), []);
  assert.deepEqual(check(undefined), []);
  const b = tasks.get("b");
  tasks.delete("b");
  assert.deepEqual(check("child"), []);
  assert.deepEqual(check("parent"), [[2, null, "incomplete"]]);
  board.deleted.add("b");
  assert.deepEqual(check("parent"), [[2, 50, "ready"]]);
  tasks.set("b", { ...b, folderId: "parent" });
  assert.deepEqual(check("parent"), [[3, 33, "ready"]]);
  assert.deepEqual(db, before);
});

test("S14 paused deadlines remain; reopening restores the deadline and live folder score", () => {
  const g = goal("g");
  const completed = completeGoal(g, 3, { tasks: [{ id: "a", role: "count", status: "done" }] });
  assert.deepEqual(completed.summary, { at: 3, current: 1, total: 1 });
  const board = { goals: [completed], byGoal: groupLinks([link("a")]),
    tasks: new Map([["a", { folderId: "work", status: "ready" }]]), incomplete: new Set(), deleted: new Set() };
  assert.equal(folderGoals("work", board)[0].score.percent, 100);
  assert.equal(deadlines(board.goals).size, 0);
  board.goals = [reopenGoal(completed, 4)];
  assert.equal(folderGoals("work", board)[0].score.percent, 0);
  assert.deepEqual([...deadlines(board.goals)], [[day, mark("🎯")]]);
  const paused = transition(g, "pause", 2);
  assert.deepEqual([...deadlines([paused, goal("other", later)])], [[day, mark("🎯")], [later, mark("🎯")]]);
  assert.equal(folderGoals("work", { ...board, goals: [paused] })[0].score.percent, 0);
});

test("S14 one mark per day; active and paused goal counts fit four host characters even at overflow", () => {
  for (const n of [1, 2, 9, 10, 99, 100, 2001]) {
    const goals = Array.from({ length: n }, (_, i) => goal(String(i)));
    const paused = goals.map(g => transition(g, "pause", 2));
    const mixed = goals.map((g, i) => i % 2 ? g : paused[i]);
    const suffix = n === 1 ? "" : n > 99 ? "99+" : String(n);
    for (const group of [goals, paused, mixed]) {
      const actual = deadlines([...group, goal("undated", null)]);
      assert.deepEqual([...actual], [[day, mark(`🎯${suffix}`)]]);
      assert.ok([...actual.get(day).text].length <= 4);
    }
  }
});

test("S14 stale marks are cleared without reading journals or unrelated data or changing storage", async () => {
  const { db, calls, own, reads, sync } = fixture();
  db.set("goal:g", goal("g", null));
  own.set(later, mark("🎯"));
  db.set("goal:invalid", { ...goal("invalid"), due: "2026-02-29" });
  for (const key of ["other:t", "create:x"]) db.set(key, goal("t"));
  const before = structuredClone(db);
  await sync();
  assert.deepEqual([...own], []);
  assert.deepEqual(reads, ["goal:g", "goal:invalid"]);
  await sync(false);
  assert.deepEqual(calls, [["marks", { [later]: null }]]);
  assert.deepEqual(db, before);
  assert.equal(own.size, 0);
});

test("S14 shared calendar table: reschedule, complete, reopen and delete only change this plugin's rows", async () => {
  const { db, nt, own, sync } = fixture();
  const foreign = new Map([[day, mark("other")], [later, mark("tag")]]);
  const original = structuredClone(foreign);
  const table = new Map([["other", foreign], ["self", own]]);
  const batches = [];
  nt.marks = {
    list: async (from, to) => [...table.get("self")].filter(([d]) => d >= from && d <= to).map(([day, mark]) => ({ day, mark })),
    set: async batch => {
      batches.push(batch);
      for (const [d, value] of Object.entries(batch)) value ? table.get("self").set(d, value) : table.get("self").delete(d);
    },
  };
  const g = goal("g");
  db.set("goal:g", g);
  db.set("goal:b", goal("b"));
  await sync();
  assert.deepEqual(batches.at(-1), { [day]: mark("🎯2") });
  db.set("goal:g", { ...g, due: later });
  await sync(false);
  assert.deepEqual(batches.at(-1), { [day]: mark("🎯"), [later]: mark("🎯") });
  const completed = completeGoal(db.get("goal:g"), 2, { tasks: [{ id: "a", status: "done" }] });
  db.set("goal:g", completed);
  await sync(false);
  assert.deepEqual(batches.at(-1), { [later]: null });
  db.set("goal:g", { ...reopenGoal(completed, 3), due: day });
  await sync(false);
  assert.deepEqual(batches.at(-1), { [day]: mark("🎯2") });
  assert.equal(own.has(later), false);
  db.set("goal:g", { id: "g", version: 3, deleting: true });
  db.delete("goal:b");
  await sync(false);
  assert.deepEqual(batches.at(-1), { [day]: null });
  assert.equal(own.size, 0);
  assert.deepEqual(table.get("other"), original);
});

test("S14 replace a full calendar without exceeding 2,000 days; no duplicate writes after restart", async () => {
  const { db, own, calls, nt, sync } = fixture();
  const dates = Array.from({ length: 2002 }, (_, i) => `${3000 + i}-01-01`);
  for (let i = 0; i < 2000; i++) own.set(`${1000 + i}-01-01`, mark("old"));
  for (const date of dates.toReversed()) db.set(`goal:${date}`, goal(date, date));
  const set = nt.marks.set;
  const sizes = [];
  nt.marks.set = async batch => { await set(batch); sizes.push(own.size); };
  await sync();
  assert.deepEqual(sizes, [1000, 0, 1000, 2000]);
  assert.deepEqual(calls.map(([, batch]) => Object.keys(batch).length), [1000, 1000, 1000, 1000]);
  assert.deepEqual([...own.keys()], dates.slice(0, 2000));
  await createBackgroundSync(nt)();
  assert.equal(calls.length, 4);
});

test("S14 failed reads never clear marks, unsupported marks do not block badges, concurrent changes supersede stale reads", async () => {
  const { db, nt, sync, calls, own } = fixture();
  db.set("goal:g", goal("g"));
  db.set("link:a", link("a", "action"));
  own.set(later, mark("old"));
  const get = nt.storage.get, list = nt.marks.list;
  nt.storage.get = async () => { throw { code: "failed" }; };
  await sync();
  assert.deepEqual(calls, []);
  nt.storage.get = get;
  nt.marks.list = async () => { throw { code: "unsupported" }; };
  await sync();
  assert.deepEqual(calls.map(([kind]) => kind), ["badges"]);
  assert.equal(own.get(later).text, "old");
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  nt.marks.list = async (...args) => { started.resolve(); await release.promise; return list(...args); };
  const pending = sync(false);
  await started.promise;
  db.set("goal:g", goal("g", later));
  const again = Array.from({ length: 100 }, () => sync(false));
  release.resolve();
  await Promise.all([pending, ...again]);
  assert.deepEqual(calls.slice(1), [["marks", { [later]: mark("🎯") }]]);
});

test("S14 host too_fast on batch two stops both writers for a minute, then only the missing delta is sent", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1 });
  const { db, own, calls, nt, sync } = fixture();
  for (let i = 0; i < 1001; i++) db.set(`goal:${i}`, goal(String(i), `${3000 + i}-01-01`));
  db.set("link:a", { ...link("a", "action"), goalId: "0" });
  const set = nt.marks.set;
  let attempts = 0;
  nt.marks.set = async batch => {
    if (++attempts === 2) throw { code: "too_fast" };
    await set(batch);
  };
  await sync();
  t.mock.timers.tick(59_999);
  await sync();
  assert.deepEqual([attempts, calls.length, own.size], [2, 1, 1000]);
  t.mock.timers.tick(1);
  await sync(false);
  assert.deepEqual(calls.map(([k, batch]) => [k, Object.keys(batch).length]), [["marks", 1000], ["marks", 1], ["badges", 1]]);
});

test("S14 background shares five rolling writes between marks and badges, even on a storm of resume events", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const { db, calls, sync, own } = fixture();
  db.set("link:a", link("a", "action"));
  for (let i = 0; i < 100; i++) {
    db.set("goal:g", { ...goal("g", i % 2 ? later : day), name: `n${i}` });
    await sync();
  }
  assert.deepEqual(calls.map(([k]) => k), ["marks", "badges", "marks", "badges", "marks"]);
  t.mock.timers.tick(59_999);
  await sync();
  assert.equal(calls.length, 5);
  t.mock.timers.tick(1);
  await sync(false);
  assert.deepEqual(calls.slice(5), [["marks", { [day]: null, [later]: mark("🎯") }], ["badges", { a: mark("n99") }]]);
  assert.deepEqual([...own.keys()], [later]);
  await sync(false);
  assert.equal(calls.length, 7);
});
