import type { Data } from "@nexttodo/plugin";
import { calendarZone, effectiveTime, localMinute } from "./entry-time.ts";
import { isNumeric } from "./entries.ts";
import type { Goal } from "./goals.ts";
import type { References, TaskView } from "./links.ts";
import type { Evaluation, Result } from "./progress.ts";

type Clock = ReturnType<typeof localMinute>;
type Source = Pick<References, "byGoal" | "tasks" | "deleted"> & { results: Map<string, Result[]>; clock: Clock };
type Band = "overdue" | "today" | "upcoming" | "noDue";
export type Action = { goal: Goal; task: TaskView; band: Band };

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

// The API exposes the task's own due, not the host's private graph-derived
// deadline. A date without a time expires at the end of that local day.
function band(task: TaskView, now: Clock): Band {
  if (!task.due) return "noDue";
  if (task.due < now.day || (task.due === now.day && task.dueTime && task.dueTime <= now.time)) return "overdue";
  return task.due === now.day ? "today" : "upcoming";
}

const rank: Record<Band, number> = { overdue: 0, today: 1, upcoming: 2, noDue: 3 };
const compare = (a: string, b: string) => a === b ? 0 : a < b ? -1 : 1;
function byDeadline(a: Action, b: Action) {
  return rank[a.band] - rank[b.band] || compare(a.task.due ?? "", b.task.due ?? "") ||
    compare(a.task.dueTime ?? "24:00", b.task.dueTime ?? "24:00") || compare(a.task.id, b.task.id);
}

export function nextAction(goal: Goal, source: Source): Action | undefined {
  if (goal.status !== "active" || goal.archivedAt !== null) return;
  let best: Action | undefined;
  for (const link of source.byGoal.get(goal.id) ?? []) {
    const task = source.tasks.get(link.taskId);
    if (task?.status !== "ready" || task.restricted) continue;
    const mode = link.resultId === null ? goal.progress : source.results.get(goal.id)?.find(r => r.id === link.resultId)?.progress;
    if ((link.resultId !== null && !mode) || (link.role === "count" && mode?.kind !== "tasks")) continue;
    const action = { goal, task, band: band(task, source.clock) };
    if (!best || byDeadline(action, best) < 0) best = action;
  }
  return best;
}

export function topActions(source: Source & { goals: Goal[] }) {
  const actions: Action[] = [];
  for (const goal of source.goals) {
    const action = nextAction(goal, source);
    if (action) actions.push(action);
  }
  return actions.sort(byDeadline).slice(0, 3);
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

export function blocked(goal: Goal, source: Source, evaluation: Evaluation) {
  const links = source.byGoal.get(goal.id) ?? [];
  if (links.some(l => !source.tasks.has(l.taskId) && !source.deleted.has(l.taskId))) return { key: "hiddenTask" as const };
  if (evaluation.score.state === "incomplete") return { key: "incomplete" as const };
  if (evaluation.score.achieved) return { key: "ready" as const };
  let fallback: ReturnType<typeof waitingFor>;
  for (const link of links) {
    const task = source.tasks.get(link.taskId);
    if (!task || task.status === "done" || task.status === "dropped") continue;
    const reason = waitingFor(task, source.clock);
    if (reason?.key === "prerequisites" || reason?.key === "notStarted") return reason;
    fallback ??= reason;
  }
  if (fallback) return fallback;
  if (isNumeric(goal.progress) || source.results.get(goal.id)?.some((r, i) =>
    isNumeric(r.progress) && !evaluation.parts[i]?.achieved)) return { key: "needsValue" as const };
  return { key: links.length ? "noneReady" as const : "notLinked" as const };
}

// One wake-up at the next relevant wall-clock boundary, never a status guess
// or a polling loop. Re-read nt.data() then, including on a return to foreground.
export function actionClock(tasks: Iterable<TaskView>, fixed?: string, at = Date.now(), daily = false) {
  const zone = calendarZone(fixed);
  const clock = localMinute(at, zone);
  let wake: number | undefined;
  let change = "24:00";
  let dated = daily;
  for (const task of tasks) {
    if (task.restricted) continue;
    const start = task.status === "waiting";
    if (!start && task.status !== "ready") continue;
    const day = start ? task.start : task.due;
    const time = start ? task.startTime : task.dueTime;
    if (!day || day < clock.day) continue;
    dated = true;
    if (day === clock.day && time && time > clock.time && time < change) change = time;
  }
  if (dated) {
    const midnight = change === "24:00";
    const day = midnight ? new Date(Date.parse(clock.day + "T00:00Z") + 86_400_000).toISOString().slice(0, 10) : clock.day;
    const target = effectiveTime(day, midnight ? "00:00" : change, zone);
    wake = target && target > at ? target : at + 3_600_000; // DST gap or overlap
  }
  return { clock, zone, at, wake };
}
