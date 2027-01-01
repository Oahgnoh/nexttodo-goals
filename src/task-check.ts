import type { PluginOp } from "@nexttodo/plugin";
import type { TaskView } from "./links.ts";

export function canCheck(task: TaskView) {
  if (task.restricted) return false;
  if (task.status === "done") return !task.repeating;
  // NextTodo lets any task that is neither paused nor dropped be ticked,
  // including waiting and not-yet-due ones. Paused tasks have their own control.
  return (task.status === "ready" || task.status === "waiting") && (!task.repeating || !!task.due);
}

// The occurrence pair prevents a late write from completing the next instance,
// even when its deadline is the same day. NextTodo owns dates and recurrence.
export function taskUpdate(task: TaskView, today: string): PluginOp {
  if (!canCheck(task)) throw Object.assign(new Error(), { code: "unavailable" });
  const { id } = task;
  if (task.status === "done") return { op: "task.update", id, done: false };
  return { op: "task.update", id, done: true, today,
    ...(task.repeating && task.due ? { occurrence: { due: task.due, completions: task.completions ?? 0 } } : {}) };
}
