import type { Data } from "@nexttodo/plugin";
import { calendarZone, effectiveTime, localMinute, nextDayStart } from "./entry-time.ts";
import type { Goal } from "./goals.ts";
import type { References, TaskView } from "./links.ts";
import type { Score } from "./progress.ts";

type Clock = ReturnType<typeof localMinute>;
export type TaskSource = Pick<References, "byGoal" | "tasks" | "deleted"> & { clock: Clock };
type Wording = {
  hiddenTask: string; incomplete: string; ready: string; notLinked: string; noneReady: string;
  taskPaused: string; prerequisites: string; notStarted: string; waiting: string;
  assignedAway: string; readOnly: string; folderArchived: string; notListed: string;
};

// Attach only information from this authorized snapshot. Direct predecessors
// explain an existing wait; they never determine or override a task's status.
export function annotateTasks(data: Data, tasks: Map<string, TaskView>) {
  const folders = new Map(data.folders.map(f => [f.id, f]));
  const shares = new Map(data.shares.map(s => [s.folder_id, s]));
  const me = data.user.id;
  const visible = new Map(data.tasks.map(t => [t.id, t]));
  for (const task of tasks.values()) {
    const row = visible.get(task.id)!;
    if (row.assignees?.length && !row.assignees.includes(me)) task.restricted = "assignedAway";
    const seen = new Set<string>();
    for (let id = row.folder_id; id != null && !task.restricted;) {
      const folder = folders.get(id);
      if (!folder) break; // A scoped snapshot can omit ancestors.
      const share = shares.get(id);
      const plugin = folder.plugin;
      if (folder.archived_at != null) task.restricted = "folderArchived";
      else if (seen.has(id) || plugin?.access === "hidden" || (plugin?.show && !plugin.show.includes("next"))) task.restricted = "notListed";
      else if (plugin?.access === "view" || (share && share.owner !== me &&
        (!share.members.includes(me) || share.viewers.includes(me)))) task.restricted = "readOnly";
      seen.add(id);
      id = folder.parent_id;
    }
  }
  for (const edge of data.dependencies) {
    const task = tasks.get(edge.after);
    if (task?.status !== "waiting" || task.restricted) continue;
    const before = visible.get(edge.before);
    // An unfinished repeat might already have satisfied this occurrence.
    if (before && !before.due?.repeat && before.status !== "done" && before.status !== "dropped") {
      (task.before ??= []).push(before.title);
    }
  }
}

export function waitingFor(task: TaskView, clock: Clock) {
  if (task.restricted) return { key: task.restricted };
  if (task.status === "paused") return { key: "taskPaused" as const };
  if (task.status !== "waiting") return;
  if (task.before?.length) return { key: "prerequisites" as const, detail: task.before.join(" / ") };
  if (task.start && (task.start > clock.day || (task.start === clock.day && (task.startTime ?? "00:00") > clock.time))) {
    return { key: "notStarted" as const, detail: [task.start, task.startTime].filter(Boolean).join(" ") };
  }
  return { key: "waiting" as const };
}

export function blocked(goal: Goal, source: TaskSource, score: Score) {
  const links = source.byGoal.get(goal.id) ?? [];
  if (links.some(l => !source.tasks.has(l.taskId) && !source.deleted.has(l.taskId))) return { key: "hiddenTask" as const };
  if (score.state === "incomplete") return { key: "incomplete" as const };
  if (score.achieved) return { key: "ready" as const };
  let fallback: ReturnType<typeof waitingFor>;
  for (const link of links) {
    const task = source.tasks.get(link.taskId);
    if (!task || task.status === "done" || task.status === "dropped") continue;
    const reason = waitingFor(task, source.clock);
    if (reason?.key === "prerequisites" || reason?.key === "notStarted") return reason;
    fallback ??= reason;
  }
  if (fallback) return fallback;
  return { key: links.length ? "noneReady" as const : "notLinked" as const };
}

// A visible ready task in an active goal means work can be done right now.
export function hasReadyTask(goal: Goal, source: TaskSource) {
  if (goal.status !== "active" || goal.archivedAt !== null) return false;
  for (const link of source.byGoal.get(goal.id) ?? []) {
    const task = source.tasks.get(link.taskId);
    if (task?.status === "ready" && !task.restricted) return true;
  }
  return false;
}

export function reasonText(t: Wording, reason: ReturnType<typeof blocked>) {
  return "detail" in reason && reason.detail ? `${t[reason.key]} · ${reason.detail}` : t[reason.key];
}

// One wake-up at the next relevant wall-clock boundary, never a status guess
// or a polling loop. Re-read nt.data() then, including on a return to foreground.
export function actionClock(tasks: Iterable<TaskView>, fixed?: string, at = Date.now(), daily = false) {
  const zone = calendarZone(fixed);
  const clock = localMinute(at, zone);
  let wake: number | undefined;
  let change = "24:00";
  let dated = daily;
  function consider(day: string | null, time?: string) {
    if (!day || day < clock.day) return;
    dated = true;
    if (day === clock.day && time && time > clock.time && time < change) change = time;
  }
  for (const task of tasks) {
    if (task.status === "done" || task.status === "dropped") continue;
    if (!task.restricted && task.status === "waiting") consider(task.start, task.startTime);
    // The goal page also labels deadlines on paused, waiting and read-only tasks.
    if (daily || (!task.restricted && task.status === "ready")) consider(task.due, task.dueTime);
  }
  if (dated) {
    const target = change === "24:00" ? nextDayStart(clock.day, at, zone) : effectiveTime(clock.day, change, zone);
    wake = target && target > at ? target : Math.min(at + 3_600_000, nextDayStart(clock.day, at, zone));
  }
  return { clock, zone, at, wake };
}
