import test from "node:test";
import assert from "node:assert/strict";
import { createGoal, goalStore, progressOf, transition, completeGoal, reopenGoal } from "../src/goals.ts";
import { groupLinks, inputsFor } from "../src/links.ts";
import { canAddEntry, entryAction, increments, parseNumber, previewEntry } from "../src/entries.ts";
import { strings } from "../src/strings.ts";

const now = Date.parse("2026-12-20T08:00:00Z");
const pages = { kind: "sum", start: 0, target: 300, unit: "页" };
const weight = { kind: "latest", start: 80, target: 70, unit: "kg" };
const goal = (id, progress) => createGoal(id, { name: id, description: "", start: null, due: null, icon: null, color: null, progress }, now);
const book = goal("book", pages), group = goal("group", { kind: "results" });
const result = (id, progress) => ({ version: 1, id, goalId: group.id, title: id, order: 0, due: null, progress });
const read = result("read", pages), weigh = result("weigh", weight);
const row = (id, value, target = book, hour = 8) => ({ version: 1, id, goalId: target.goalId ?? target.id,
  resultId: target.goalId ? target.id : null, kind: target.progress.kind, day: "2026-12-20", time: `${String(hour).padStart(2, "0")}:00`,
  at: now + (hour - 8) * 3600000, value, note: "private note", revoked: false, createdAt: now, updatedAt: now });
const conflict = { code: "conflict" };

test("UX06 first entry is scoped to the position, not the total, other subgoals or revoked amounts", () => {
  const history = [row("a", 75, weigh)];
  assert.equal(entryAction(pages, history, read.id), "firstEntry");
  assert.equal(entryAction(weight), "updateValue");
  assert.equal(entryAction(weight, history, weigh.id), "updateValue");
  history.push({ ...row("b", 20, read), revoked: true });
  assert.equal(entryAction(pages, history, read.id), "recordProgress");
  for (const t of Object.values(strings)) {
    assert.equal(t[entryAction(pages, [row("x", 20)])], t.logEntry);
    assert.notEqual(t[entryAction(pages)], t.logEntry);
    assert.equal(t[entryAction(weight)], t.latest);
  }
});

test("UX05 increments are for known accumulation units only, independent of the name or language", () => {
  for (const unit of ["页", "Page", " pages "]) assert.deepEqual(increments({ ...pages, unit }), [10, 20, 50]);
  assert.deepEqual(increments({ ...pages, unit: "分钟" }), [5, 15, 30]);
  assert.deepEqual(increments({ ...pages, unit: "KM" }), [1, 3, 5]);
  for (const mode of [weight, { ...weight, unit: "页" }, { ...pages, unit: "barrels" }]) assert.deepEqual(increments(mode), []);
});

test("UX05 only an active, complete numeric position accepts new entries; never infer a result", () => {
  const ready = { state: "ready", achieved: true };
  const allowed = (g, mode = g.progress) => canAddEntry(g, mode, ready, []);
  assert.ok(allowed(book));
  assert.ok(allowed(group, weight));
  for (const g of [group, goal("tasks", { kind: "tasks" }), { ...book, progress: null }, transition(book, "pause", now),
    transition(book, "archive", now), { ...book, status: "completed" }]) assert.equal(allowed(g), false);
  assert.equal(canAddEntry(book, pages, { state: "incomplete" }, []), false);
  assert.equal(canAddEntry(book, pages, ready, [{ link: { goalId: book.id } }]), false);
  const link = { goalId: group.id, resultId: null, taskId: "lost", role: "action" };
  const board = { byGoal: groupLinks([link]), tasks: new Map(), entries: new Map(), incomplete: new Set(), deleted: new Set() };
  const allowedPart = () => {
    const { score, parts } = progressOf(group, [weigh], inputsFor(group.id, board)).evaluation;
    assert.equal(parts[0].state, "ready");
    return canAddEntry(group, weight, score, []);
  };
  assert.equal(allowedPart(), false);
  board.deleted.add("lost");
  assert.equal(allowedPart(), true);
  board.incomplete.add(group.id);
  assert.equal(allowedPart(), false);
});

test("UX05 preview replaces an edited ID once, uses exact decimals and keeps the position's period separate", () => {
  const calendar = { today: "2026-12-20", weekStart: "monday" };
  const entries = [row("a", 120), { ...row("b", 30), revoked: true }];
  const { score } = previewEntry(pages, entries, row("c", 20), calendar);
  assert.deepEqual([score.current, score.percent, entries.length], [140, 47, 2]);
  assert.equal(previewEntry(pages, entries, row("a", 90), calendar).score.current, 90);
  const mode = { ...pages, target: 0.3, period: { unit: "day", target: 0.2 } };
  const updated = previewEntry(mode, [{ ...row("a", 0.1), day: "2026-12-19" }], row("c", 0.2), calendar).score;
  assert.deepEqual([updated.current, updated.percent, updated.period.current, updated.period.achieved], [0.3, 100, 0.2, true]);
  assert.throws(() => previewEntry(pages, [row("a", Number.MAX_VALUE)], row("b", Number.MAX_VALUE), calendar));
});

test("UX05 preview of descending readings respects backdating, corrections, revocation and stable ID ties", () => {
  const entries = [row("m", 75, weigh, 10), { ...row("r", 71, weigh, 12), revoked: true }];
  for (const [id, hour, expected, superseded] of [["z", 9, 75, true], ["a", 10, 75, true], ["z", 10, 78, false], ["m", 8, 78, false]]) {
    const proposal = previewEntry(weight, entries, row(id, 78, weigh, hour), { today: "2026-12-20", weekStart: "monday" });
    assert.deepEqual([proposal.score.current, proposal.score.percent, proposal.superseded], [expected, expected === 75 ? 50 : 20, superseded]);
  }
  assert.equal(entries[0].value, 75);
});

function setup() {
  const data = new Map([["goal:book", book], ["goal:group", group], ["result:group:read", read], ["result:group:weigh", weigh]]);
  const writes = [];
  const storage = {
    async keys() { return [...data.keys()]; },
    async get(key) { return structuredClone(data.get(key)); },
    async set(key, value) { writes.push(key); data.set(key, structuredClone(value)); },
    async remove(key) { writes.push(key); data.delete(key); },
  };
  const store = goalStore(storage);
  async function view(id = book.id) {
    const snapshot = await goalStore(storage).list();
    const target = snapshot.goals.find(g => g.id === id);
    const inputs = inputsFor(id, { ...snapshot, tasks: new Map(), deleted: new Set(), byGoal: groupLinks(snapshot.links.values()) });
    const { evaluation } = progressOf(target, snapshot.results.get(id) ?? [], inputs);
    return { ...evaluation, inputs, snapshot };
  }
  return { data, writes, store, storage, view };
}

test("S06 same-day sum, edit, undo and restore use two stable keys after reload", async () => {
  const { store, view, writes } = setup();
  const a = row("a", 60), b = row("b", 90, book, 9);
  await Promise.all([store.saveEntry(a), store.saveEntry(a), store.saveEntry(b)]);
  assert.deepEqual(writes, ["entry:book:a", "entry:book:b"]);
  assert.equal((await view()).score.percent, 50);
  const undone = { ...b, revoked: true, updatedAt: now + 1 };
  await store.saveEntry(undone, b);
  assert.equal((await view()).score.percent, 20);
  await assert.rejects(store.saveEntry({ ...undone, value: 100 }, undone), conflict);
  const restored = { ...b, updatedAt: now + 2 };
  await store.saveEntry(restored, undone);
  assert.equal((await view()).score.percent, 50);
  await store.saveEntry({ ...restored, value: 120, note: "edited" }, restored);
  assert.equal((await view()).score.current, 180);
  assert.equal((await store.getEntries("book")).length, 2);
  await assert.rejects(store.saveEntry(undone, b), conflict);
});

test("S06 descending latest, earlier backfill, exact tie by ID, equal contributions and independent goals", async () => {
  const { store, view } = setup();
  const last = row("z", 75, weigh, 10), old = row("old", 78, weigh, 8);
  await store.saveEntry(last);
  await store.saveEntry(old);
  const check = async (value, percent, aggregate) => {
    const { score, parts } = await view("group");
    assert.deepEqual([parts[1].current, parts[1].percent, score.percent], [value, percent, aggregate]);
  };
  await check(75, 50, 25);
  const undo = { ...last, revoked: true };
  await store.saveEntry(undo, last);
  await check(78, 20, 10);
  await store.saveEntry(last, undo);
  await store.saveEntry(row("a", 71, weigh, 10));
  assert.equal((await store.getEntries("group", "weigh"))[0].id, "z");
  await check(75, 50, 25);
  await store.saveEntry(row("read1", 150, read));
  await check(75, 50, 50);
  await store.saveEntry({ ...old, time: "11:00", at: now + 3 * 3600000, value: 82 }, old);
  await check(82, 0, 25);
  assert.equal((await view()).score.current, 0);
});

test("S06 remote devices merge distinct keys, guard changed targets and reject owner moves", async () => {
  const { store, storage, view } = setup();
  const other = goalStore(storage);
  const a = row("phone", 60, read), b = row("desktop", 90, read);
  await Promise.all([store.saveEntry(a), other.saveEntry(b)]);
  assert.equal((await view("group")).parts[0].current, 150);
  const before = await store.getEntries("group", read.id);
  await other.saveEntry({ ...a, value: 70 }, a);
  await assert.rejects(store.saveEntry({ ...a, value: 71 }, a), conflict);
  await assert.rejects(store.saveEntry({ ...a, resultId: weigh.id }, a), conflict);
  await assert.rejects(store.saveEntry({ ...a, goalId: "book", resultId: null }, a));
  await assert.rejects(store.saveResult({ ...read, progress: { ...pages, target: 400 } }, read, before), conflict);
  await assert.rejects(store.removeResult(read, before), conflict);
  assert.equal((await view("group")).parts[0].current, 160);
});

test("S06 decimal logs, input limits and unsafe aggregates cannot write a bad number", async () => {
  for (const text of ["", " ", "1 2", "0x10", "1,2", "--1", "Infinity", "1e999", "2e-900", "NaN", "2kg"]) {
    assert.ok(Number.isNaN(parseNumber(text)), text);
  }
  assert.deepEqual([" .1 ", "-1.2", "1e-3", "0.00"].map(parseNumber), [0.1, -1.2, 0.001, 0]);
  const { store, view, data } = setup();
  for (const patch of [{ value: 0 }, { value: -1 }, { value: Infinity }, { value: NaN }, { day: "2025-02-29" },
    { time: "24:01" }, { note: "x".repeat(121) }, { version: 2 }, { at: -1 }, { resultId: "other" }, { kind: "latest" }]) {
    await assert.rejects(store.saveEntry({ ...row("bad", 1), ...patch }));
  }
  await store.saveEntry(row("a", 0.1));
  await store.saveEntry(row("b", 0.2));
  assert.equal((await view()).score.current, 0.3);
  await store.saveEntry(row("c", Number.MAX_VALUE));
  await assert.rejects(store.saveEntry(row("d", Number.MAX_VALUE)), { code: "invalid" });
  data.set("entry:book:d", row("d", Number.MAX_VALUE));
  assert.equal((await view()).score.state, "incomplete");
  data.set("entry:book:d", { ...row("d", 1), version: 9 });
  assert.equal((await view()).snapshot.invalid, 1);
  await assert.rejects(store.remove(book), conflict);
  assert.equal(data.get("entry:book:d").version, 9);
  assert.equal((await view("group")).score.percent, 0);
});

test("S06 failed save, throttle and lost acknowledgement retry the original ID only", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const { store, storage, view, writes } = setup();
  const a = row("a", 60);
  const { set } = storage;
  storage.set = async () => { throw Object.assign(new Error(), { code: "too_fast" }); };
  await assert.rejects(store.saveEntry(a), { code: "too_fast" });
  storage.set = async (...args) => { await set(...args); throw new Error("lost"); };
  await assert.rejects(store.saveEntry(a), { code: "too_fast" });
  assert.deepEqual(writes, []);
  t.mock.timers.tick(2100);
  await assert.rejects(store.saveEntry(a), /lost/);
  storage.set = set;
  await goalStore(storage).saveEntry(a);
  assert.deepEqual(writes, ["entry:book:a"]);
  assert.equal((await view()).score.percent, 20);
});

test("S06 pause allows corrections only, completion and archive freeze the score without copying entries", async () => {
  const { store, view, data } = setup();
  const a = row("a", 100);
  await store.saveEntry(a);
  const paused = transition(book, "pause", now + 1);
  await store.save(paused, book);
  await assert.rejects(store.saveEntry(row("b", 12)), conflict);
  const next = { ...a, value: 310 };
  await store.saveEntry(next, a);
  const active = transition(paused, "resume", now + 2);
  await store.save(active, paused);
  const completed = completeGoal(active, [], now + 3, (await view()).inputs);
  await store.save(completed, active);
  assert.doesNotMatch(JSON.stringify(completed.summary), /private note|revoked|entry:/);
  await assert.rejects(store.saveEntry({ ...next, revoked: true }, next), conflict);
  data.set("entry:book:a", a);
  assert.equal((await view()).score.current, 310);
  const reopened = reopenGoal(completed, now + 4);
  await store.save(reopened, completed);
  assert.equal((await view()).score.current, 100);
  const archived = transition(reopened, "archive", now + 5, [], (await view()).inputs);
  await store.save(archived, reopened);
  await assert.rejects(store.saveEntry(next, a), conflict);
});

test("S06 confirmed result and goal deletion resume after interruption and never remove other logs", async () => {
  const { store, data, storage, view } = setup();
  for (const entry of [row("own", 1), row("a", 60, read), row("b", 90, read), row("c", 75, weigh)]) await store.saveEntry(entry);
  await assert.rejects(store.removeResult(read), conflict);
  const { remove } = storage;
  storage.remove = async key => { if (key === "entry:group:a") throw new Error("offline"); await remove(key); };
  await assert.rejects(store.removeResult(read, await store.getEntries("group", "read")), /offline/);
  const reboot = goalStore(storage);
  assert.deepEqual((await reboot.list()).resultCleanup, [{ goalId: "group", id: "read" }]);
  assert.equal((await view("group")).score.state, "incomplete");
  await assert.rejects(reboot.saveEntry(row("new", 1, read)), conflict);
  storage.remove = remove;
  await reboot.retryResultRemoval("group", "read");
  assert.equal((await view("group")).score.percent, 50);
  assert.equal(data.has("entry:group:a"), false);
  storage.remove = async () => { throw new Error("interrupted"); };
  await assert.rejects(reboot.remove(group, await reboot.getEntries("group")), /interrupted/);
  storage.remove = remove;
  await goalStore(storage).retryRemoval("group");
  assert.deepEqual([...data.keys()], ["goal:book", "entry:book:own"]);
});
