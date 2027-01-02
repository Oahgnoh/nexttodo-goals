import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, reopenGoal } from "../src/goals.ts";
import { createBackgroundSync, shortGoalName, taskBadge, writeTaskBadge } from "../src/background-sync.ts";

const goal = (id, name) => createGoal(id, { name, description: "", icon: null, color: null, start: null, due: null }, 1);
const link = (taskId, goalId = "g") => ({ version: 2, taskId, goalId, role: "action", linkedAt: 1 });
const badge = text => ({ text, color: "primary" });

function fixture(size = 1) {
  const tasks = Array.from({ length: size }, (_, i) => ({ id: `t${i}` }));
  const records = new Map(tasks.map(({ id }) => [`link:${id}`, link(id)]));
  records.set("goal:g", goal("g", "阅读"));
  records.set("goal:unrelated", goal("unrelated", "无关联也检查截止"));
  records.set("other:g", {});
  records.set("create:pending", {});
  const own = new Map();
  const reads = [], batches = [];
  const nt = {
    storage: {
      keys: async () => [...records.keys()],
      get: async key => { reads.push(key); return records.get(key); },
    },
    data: async () => { reads.push("data"); return { tasks }; },
    marks: { list: async () => [] },
    badges: {
      list: async () => [...own].map(([task, badge]) => ({ task, badge })),
      set: async batch => {
        batches.push(batch);
        for (const [task, value] of Object.entries(batch)) value === null ? own.delete(task) : own.set(task, value);
      },
    },
  };
  return { nt, records, tasks, own, reads, batches, sync: createBackgroundSync(nt) };
}

test("S08 short labels fit the host's one-line, eight-code-point limit", () => {
  assert.equal(shortGoalName("  读完三百页并提交书评  "), "读完三百页并提…");
  assert.equal(shortGoalName("  A\r\n\tB  "), "A B");
  assert.equal(shortGoalName("任务🎯12345"), "任务🎯12345");
  assert.equal(shortGoalName("🎯".repeat(12)), "🎯".repeat(7) + "…");
  assert.equal(shortGoalName("abcdef gh"), "abcdef…");
});

test("S08 user link writes and removes its own badge immediately", async () => {
  const { nt, batches } = fixture();
  await writeTaskBadge(nt, "t0", "读完三百页并提交书评");
  await writeTaskBadge(nt, "t0", null);
  assert.deepEqual(batches.slice(-2), [
    { t0: taskBadge("读完三百页并提交书评") },
    { t0: null },
  ]);
});

test("S08 2,501 links: one read per owner, linear delta, no full native polling, isolated cleanup", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const { records, reads, batches, own, sync } = fixture(2501);
  own.set("old", badge("stale"));
  own.set("t1", badge("阅读"));
  await sync();
  assert.deepEqual(batches.map(batch => Object.keys(batch).length), [1000, 1000, 501]);
  assert.equal(batches[0].old, null);
  assert.equal(batches.flatMap(Object.keys).includes("t1"), false);
  assert.equal(reads.filter(key => !key.startsWith("link:")).join(), "goal:g,goal:unrelated,data");
  await Promise.all(Array.from({ length: 100 }, () => sync(false)));
  assert.equal(reads.filter(key => key === "data").length, 1);
  assert.equal(reads.filter(key => key === "goal:g").length, 2);
  assert.equal(batches.length, 3);
  records.set("goal:b", goal("b", "新目标"));
  records.set("link:t0", link("t0", "b"));
  records.delete("link:t1");
  await sync(false);
  assert.deepEqual(batches.at(-1), { t0: badge("新目标"), t1: null });
  records.set("goal:b", goal("b", "改名目标"));
  await sync(false);
  assert.deepEqual(batches.at(-1), { t0: badge("改名目标") });
  t.mock.timers.tick(60_000); // Five background writes in the first minute.
  const completed = completeGoal(records.get("goal:b"), 2, { tasks: [{ id: "t0", status: "done" }] });
  records.set("goal:b", completed);
  await sync(false);
  assert.equal(batches.length, 5);
  assert.deepEqual(own.get("t0"), badge("改名目标"));
  records.set("goal:b", reopenGoal(completed, 3));
  await sync(false);
  assert.equal(batches.length, 5);
  records.delete("link:t0");
  await sync(false);
  assert.deepEqual(batches.at(-1), { t0: null });
  records.set("link:t0", link("t0", "b"));
  await sync(false);
  assert.deepEqual(batches.at(-1), { t0: badge("改名目标") });
  records.set("goal:b", { version: 3, id: "b", deleting: true });
  await sync(false);
  assert.deepEqual(batches.at(-1), { t0: null });
  records.delete("goal:g");
  await sync(false);
  assert.equal(own.size, 499); // Two cleanup batches fit the remaining budget.
  t.mock.timers.tick(60_000);
  await sync(false);
  assert.equal(Object.keys(batches.at(-1)).length, 499);
  assert.equal(own.size, 0);
  assert.equal(records.has("link:t0"), true);
});

test("S08 same task, two plugins: use only the caller-scoped SDK and leave the other row intact", async () => {
  const { nt, records, sync } = fixture();
  // Mirror the host's shared table keyed by (plugin, task). Plugin identity
  // comes from the frame, never a field supplied in the batch.
  const rows = [{ plugin: "other", task: "t0", badge: badge("日程") },
    { plugin: "other", task: "unrelated", badge: badge("提醒") }];
  const original = structuredClone(rows);
  nt.badges = {
    list: async () => rows.filter(r => r.plugin === "self").map(({ task, badge }) => ({ task, badge })),
    set: async batch => {
      assert.deepEqual(Object.keys(batch), ["t0"]);
      for (const [task, value] of Object.entries(batch)) {
        const index = rows.findIndex(r => r.plugin === "self" && r.task === task);
        if (index >= 0) rows.splice(index, 1);
        if (value) rows.push({ plugin: "self", task, badge: value });
      }
    },
  };
  await sync();
  assert.deepEqual(rows.at(-1), { plugin: "self", task: "t0", badge: badge("阅读") });
  records.set("goal:g", goal("g", "旅行"));
  await sync(false);
  assert.deepEqual(rows.at(-1).badge, badge("旅行"));
  records.delete("link:t0");
  await sync(false);
  assert.deepEqual(rows, original);
});

test("S08 failed reads are not empty scopes; narrowing and recovery never unlink", async () => {
  const { records, batches, tasks, nt, sync } = fixture(2);
  await sync();
  const data = nt.data;
  nt.data = async () => { throw { code: "forbidden" }; };
  await sync();
  assert.equal(batches.length, 1);
  nt.data = data;
  const t = tasks.pop();
  await sync();
  assert.deepEqual(batches.at(-1), { t1: null });
  await sync(false);
  assert.equal(batches.length, 2);
  tasks.push(t);
  await sync();
  assert.deepEqual(batches.at(-1), { t1: badge("阅读") });
  assert.deepEqual(records.get("link:t1"), link("t1"));
});

test("S08 stale in-flight reads coalesce into one fresh pass", async () => {
  const { nt, records, batches, sync } = fixture();
  const { promise, resolve } = Promise.withResolvers();
  const list = nt.badges.list;
  nt.badges.list = async () => { resolve(); return list(); };
  const first = sync();
  await promise;
  records.set("goal:g", goal("g", "新名称"));
  await Promise.all([first, sync(), sync(), sync()]);
  assert.deepEqual(batches, [{ t0: badge("新名称") }]);
});

test("S08 partial batch rejection waits a minute and resumes with just the remainder", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const { nt, own, batches, sync } = fixture(1001);
  const set = nt.badges.set;
  let attempts = 0;
  nt.badges.set = async batch => {
    if (++attempts === 2) throw { code: "too_fast" };
    await set(batch);
  };
  await sync();
  assert.equal(own.size, 1000);
  t.mock.timers.tick(59999);
  await sync();
  assert.equal(attempts, 2);
  t.mock.timers.tick(1);
  await sync(false);
  assert.equal(own.size, 1001);
  assert.deepEqual(batches.map(batch => Object.keys(batch).length), [1000, 1]);
});
