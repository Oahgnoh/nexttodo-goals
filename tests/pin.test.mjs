import assert from "node:assert/strict";
import test from "node:test";
import { completeGoal, createGoal, editGoal, isGoal, reopenGoal, transition } from "../src/goals.ts";
import { isPinned, matchingCards, togglePin } from "../src/overview.ts";

const basic = { description: "", start: null, due: null, color: null, icon: null };
const goal = (id, name, due = null) => createGoal(id, { ...basic, name, due }, 10);

test("pin is optional, reversible and independent of progress, editing and lifecycle", () => {
  const original = goal("first", "A");
  const pinned = togglePin(original);
  assert.equal(isGoal(pinned, "first"), true);
  assert.equal(isGoal({ ...pinned, pinned: "yes" }, "first"), false);
  assert.equal(isGoal({ ...pinned, pinned: false }, "first"), false);
  assert.deepEqual(pinned, { ...original, pinned: true });
  assert.deepEqual(togglePin(pinned), original);
  const edited = editGoal(pinned, { ...original, name: "B", evenPace: true }, 11);
  assert.equal(isPinned(edited), true);
  const paused = transition(edited, "pause", 12);
  const archived = transition(edited, "archive", 12);
  const completed = completeGoal(edited, 12, { tasks: [{ id: "task", status: "done" }] });
  for (const item of [paused, archived, completed]) {
    assert.equal(isPinned(item), false);
    assert.throws(() => togglePin(item), { code: "conflict" });
  }
  for (const item of [transition(paused, "resume", 13), transition(archived, "restore", 13), reopenGoal(completed, 13)]) {
    assert.equal(isPinned(item), true);
  }
});

test("pins come first within search results, sorting each group without moving the source", () => {
  const cards = [goal("a", "Plan 1", "2027-02-01"), togglePin(goal("b", "Plan 12", "2027-04-01")),
    goal("c", "Alt 2", "2027-01-01"), togglePin(goal("d", "Plan 3"))].map(goal => ({ goal }));
  const ids = (order, query = "") => matchingCards(cards, { order, query }, "en").map(card => card.goal.id);
  assert.deepEqual(ids("default"), ["b", "d", "a", "c"]);
  assert.deepEqual(ids("name"), ["d", "b", "c", "a"]);
  assert.deepEqual(ids("due"), ["b", "d", "c", "a"]);
  assert.deepEqual(ids("name", " PLAN "), ["d", "b", "a"]);
  assert.deepEqual(ids("default", "Alt"), ["c"]);
  assert.deepEqual(cards.map(card => card.goal.id), ["a", "b", "c", "d"]);
});
