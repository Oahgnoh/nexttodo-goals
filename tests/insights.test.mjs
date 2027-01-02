import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, isGoal, reopenGoal, transition } from "../src/goals.ts";
import { dailyHistory } from "../src/history.ts";
import { completionActivity } from "../src/insights.ts";
import { groupLinks, inputsFor, taskView } from "../src/links.ts";

const fields = { name: "测试", description: "", start: null, due: null, color: null, icon: null };
const now = Date.parse("2028-03-01T12:00:00+08:00");
const today = "2028-03-01";
const goal = createGoal("g", fields, now);
const done = (id, day = today, time = "09:00") => taskView({
  id, title: id, status: "done", done_at: Date.parse(`${day}T${time}:00+08:00`),
});
const link = taskId => ({ version: 2, taskId, role: "count", goalId: "g", linkedAt: now });
function board(visible = [], links = visible.map(task => link(task.id)), archived) {
  return {
    clock: { day: today }, zone: "Asia/Shanghai", at: now, deleted: new Set(), incomplete: new Set(),
    byGoal: groupLinks(links), tasks: new Map(visible.map(task => [task.id, task])), ...archived,
  };
}

test("completion activity freezes distinct local days of attributable one-off completions", () => {
  const rows = [done("a", "2028-02-23"), done("b", "2028-02-24"),
    done("c", today, "01:00"), done("d", today, "10:00")];
  const source = board(rows);
  assert.deepEqual(completionActivity(goal, source), { activeDays: 3 });
  const repeated = { ...done("repeat", "2028-02-25"), repeating: true, completions: 4 };
  assert.deepEqual(completionActivity(goal, board([...rows, repeated])), { activeDays: 3 });
  assert.equal(completionActivity(goal, board([repeated])), undefined);
});

test("completion activity is omitted when evidence is missing, inaccessible or later than the snapshot", () => {
  const rows = [done("a"), done("b", "2028-02-29")];
  const orphan = board(rows, [...rows.map(task => link(task.id)), link("missing")]);
  assert.equal(dailyHistory(goal, orphan).incomplete, true);
  assert.equal(completionActivity(goal, orphan), undefined);
  const unreadable = board(rows, undefined, { incomplete: new Set(["g"]) });
  assert.equal(completionActivity(goal, unreadable), undefined);
  const malformed = board([rows[0], { ...rows[1], doneAt: NaN }]);
  assert.equal(dailyHistory(goal, malformed).incomplete, true);
  assert.equal(completionActivity(goal, malformed), undefined);
  const future = board([rows[0], done("future", today, "13:00")]);
  assert.equal(dailyHistory(goal, future).points.length, 1);
  assert.equal(completionActivity(goal, future), undefined);
});

test("completion snapshots accept bounded active days and plain-text reflection while old summaries remain valid", () => {
  const rows = [done("a", "2028-02-23"), done("b", "2028-02-24"),
    done("c", today, "01:00"), done("d", today, "10:00")];
  const source = board(rows);
  const activity = completionActivity(goal, source);
  const achieved = completeGoal(goal, now, inputsFor(goal.id, source), activity);
  assert.deepEqual(achieved.summary, { at: now, current: 4, total: 4, activeDays: 3 });
  const reflected = {
    ...achieved,
    summary: { ...achieved.summary, reflection: "一步一步，终于完成。\n<em>仅作文本</em>" },
  };
  assert.equal(isGoal(reflected, "g"), true);
  assert.equal(isGoal({ ...achieved, summary: { at: now, current: 4, total: 4 } }, "g"), true);
  const reopened = reopenGoal(reflected, now + 1);
  assert.equal(reopened.summary, null);
  assert.equal(isGoal(reopened, "g"), true);
});

test("invalid activity or reflection values are rejected before they enter a summary", () => {
  const rows = [done("a", "2028-02-23"), done("b", "2028-02-24"),
    done("c", today, "01:00"), done("d", today, "10:00")];
  const source = board(rows), inputs = inputsFor(goal.id, source);
  const achieved = completeGoal(goal, now, inputs, { activeDays: 3 });
  for (const activeDays of [0, 5, 1.5, "3"]) {
    assert.throws(() => completeGoal(goal, now, inputs, { activeDays }), { code: "invalid" });
    assert.equal(isGoal({ ...achieved, summary: { ...achieved.summary, activeDays } }, "g"), false);
  }
  assert.throws(() => completeGoal(goal, now, inputs, { activeDays: 3, extra: true }), { code: "invalid" });
  for (const reflection of ["", " \n ", "长".repeat(281), 42]) {
    assert.equal(isGoal({ ...achieved, summary: { ...achieved.summary, reflection } }, "g"), false);
  }
  assert.equal(isGoal({ ...achieved, summary: { ...achieved.summary, extra: true } }, "g"), false);
  const archived = transition(goal, "archive", now, inputs);
  assert.equal(isGoal({ ...archived, summary: { ...archived.summary, activeDays: 3 } }, "g"), false);
  assert.equal(isGoal({ ...archived, summary: { ...archived.summary, reflection: "归档" } }, "g"), false);
});
