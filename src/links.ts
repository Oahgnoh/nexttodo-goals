import type { Data, Status } from "@nexttodo/plugin";
import type { Goal } from "./goals.ts";
import type { Input, Inputs, Result } from "./progress.ts";
import { groupEntries, type Entry } from "./entries.ts";
import type { Calendar, Occurrence } from "./periods.ts";

// Only Link is persisted. TaskView is a projection of the current authorized snapshot.
export type Link = {
  version: 1;
  taskId: string;
  goalId: string;
  resultId: string | null;
  role: "count" | "action";
  linkedAt: number;
};
// This is a journal, not a task draft. Even an interrupted operation contains no task text.
export type PendingCreate = {
  version: 1;
  operationId: string;
  folderId: string;
  step: "verify" | "link";
  link: Link;
};
export const createPrefix = "create:";

export function isPending(value: unknown, operationId: string): value is PendingCreate {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 5) return false;
  const item = value as PendingCreate;
  return item.version === 1 && validId(operationId) && item.operationId === operationId && validId(item.folderId) &&
    (item.step === "verify" || item.step === "link") && isLink(item.link, item.link?.taskId);
}

export type TaskView = {
  id: string;
  folderId: string | null;
  title: string;
  status: Status;
  doneAt?: number;
  completionDays?: string[];
  occurrences?: Occurrence[];
  repeating: boolean;
  due: string | null;
  dueTime?: string;
  start: string | null;
  startTime?: string;
  restricted?: "assignedAway" | "readOnly" | "folderArchived" | "notListed";
  before?: string[];
};

export function validId(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !value.includes(":");
}

export function isLink(value: unknown, id: string): value is Link {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 6) return false;
  const link = value as Link;
  return link.version === 1 && validId(id) && link.taskId === id && validId(link.goalId) &&
    (link.resultId === null || validId(link.resultId)) && (link.role === "count" || link.role === "action") &&
    Number.isSafeInteger(link.linkedAt) && link.linkedAt >= 0;
}

export function samePosition(a: Link, b: Link) {
  return a.taskId === b.taskId && a.goalId === b.goalId && a.resultId === b.resultId && a.role === b.role;
}

export function canCount(goal: Goal, result: Result | undefined, task: Pick<TaskView, "repeating">) {
  if (result && (goal.progress?.kind !== "results" || result.goalId !== goal.id)) return false;
  const mode = result ? result.progress : goal.progress;
  return task.repeating ? mode?.kind === "frequency" : mode?.kind === "tasks";
}

export function eligible(task?: TaskView): task is TaskView {
  return !!task && !task.repeating && task.status !== "dropped";
}

// Compare only what the user approved. Never persist the native projection.
export function linkState(task?: TaskView) {
  if (!task) return;
  const { id, title, folderId, status, repeating } = task;
  return { id, title, folderId, status, repeating };
}

export function taskView(task: Data["tasks"][number]): TaskView {
  return { id: task.id, folderId: task.folder_id, title: task.title, status: task.status, repeating: !!task.due?.repeat,
    ...(task.status === "done" && task.done_at != null ? { doneAt: task.done_at } : {}),
    due: task.due?.date ?? null, dueTime: task.due?.time, start: task.start ?? null, startTime: task.start_time };
}

export type References = {
  calendar?: Calendar;
  byGoal: Map<string, Link[]>;
  entries: Map<string, Entry[]>;
  tasks: Map<string, TaskView>;
  deleted: Set<string>;
  incomplete: Set<string>;
};

export function groupLinks(links: Iterable<Link>) {
  const byGoal = new Map<string, Link[]>();
  for (const link of links) {
    const group = byGoal.get(link.goalId) ?? [];
    group.push(link);
    byGoal.set(link.goalId, group);
  }
  for (const group of byGoal.values()) group.sort((a, b) => a.linkedAt - b.linkedAt || a.taskId.localeCompare(b.taskId));
  return byGoal;
}

// Never infer deletion from absence in a scoped snapshot. Do not use completion
// counters or deltas: the host's current status is authoritative, even on undo.
export function inputsFor(goalId: string, board: References): Inputs {
  type Row = NonNullable<Input["tasks"]>[number];
  const buckets = new Map<string | null, Row[]>();
  let incomplete = board.incomplete.has(goalId);
  for (const link of board.byGoal.get(goalId) ?? []) {
    const task = board.tasks.get(link.taskId);
    const status = task?.status ?? (board.deleted.has(link.taskId) ? "deleted" : "invisible");
    if (status === "invisible") incomplete = true;
    const rows = buckets.get(link.resultId) ?? [];
    rows.push({ id: link.taskId, role: link.role, status, repeating: task?.repeating, completionDays: task?.completionDays });
    buckets.set(link.resultId, rows);
  }
  const byResult = new Map<string, Input>();
  for (const [id, tasks] of buckets) if (id !== null) byResult.set(id, { tasks });
  const groups = groupEntries(board.entries.get(goalId) ?? []);
  const invalidData = board.incomplete.has(goalId);
  for (const [id, entries] of groups) {
    if (id !== null) byResult.set(id, { ...byResult.get(id), entries, incomplete: invalidData });
  }
  return { incomplete, root: { tasks: buckets.get(null), entries: groups.get(null) }, byResult, calendar: board.calendar };
}
