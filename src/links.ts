import type { Data, Status } from "@nexttodo/plugin";
import type { Input } from "./progress.ts";

// TaskView is a projection of the current authorized snapshot, never persisted.
export type Link = {
  version: 2;
  taskId: string;
  goalId: string;
  // Legacy field kept so existing records stay readable. Every link now counts;
  // new writes use "count" and no logic filters on this value.
  role: "count" | "action";
  linkedAt: number;
};
// This is a journal, not a task draft. Even an interrupted operation contains no task text.
export type PendingCreate = {
  version: 1;
  operationId: string;
  /** Root has no folder record, so it is stored as null. */
  folderId: string | null;
  step: "verify" | "link";
  link: Link;
};
export const createPrefix = "create:";

export function isPending(value: unknown, operationId: string): value is PendingCreate {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 5) return false;
  const item = value as PendingCreate;
  return item.version === 1 && validId(operationId) && item.operationId === operationId &&
    (item.folderId === null || validId(item.folderId)) &&
    (item.step === "verify" || item.step === "link") && isLink(item.link, item.link?.taskId);
}

export type TaskView = {
  id: string;
  folderId: string | null;
  title: string;
  status: Status;
  doneAt?: number;
  repeating: boolean;
  completions?: number;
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
  if (!value || typeof value !== "object" || Object.keys(value).length !== 5) return false;
  const link = value as Link;
  return link.version === 2 && validId(id) && link.taskId === id && validId(link.goalId) &&
    (link.role === "count" || link.role === "action") &&
    Number.isSafeInteger(link.linkedAt) && link.linkedAt >= 0;
}

export function samePosition(a: Link, b: Link) {
  return a.taskId === b.taskId && a.goalId === b.goalId;
}

// Compare only what the user approved. Never persist the native projection.
export function linkState(task?: TaskView) {
  if (!task) return;
  const { id, title, folderId, status, repeating } = task;
  return { id, title, folderId, status, repeating };
}

export function taskView(task: Data["tasks"][number]): TaskView {
  return { id: task.id, folderId: task.folder_id, title: task.title, status: task.status, repeating: !!task.due?.repeat,
    ...(task.due?.repeat ? { completions: task.completions?.count ?? 0 } : {}),
    ...(task.status === "done" && task.done_at != null ? { doneAt: task.done_at } : {}),
    due: task.due?.date ?? null, dueTime: task.due?.time, start: task.start ?? null, startTime: task.start_time };
}

export type References = {
  byGoal: Map<string, Link[]>;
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

// A position belongs to this particular link, not to a task unlinked and added again.
export type LinkOrder = [taskId: string, linkedAt: number][];

export function isLinkOrder(value: unknown): value is LinkOrder {
  return Array.isArray(value) && value.every(entry => Array.isArray(entry) && entry.length === 2 &&
    validId(entry[0]) && Number.isSafeInteger(entry[1]) && entry[1] >= 0) &&
    new Set(value.map(entry => entry[0])).size === value.length;
}

// Only details use manual order. New links follow the saved ones in the usual chronological order.
export function orderedLinks(links: Link[], order?: LinkOrder) {
  if (!order) return links;
  const rest = new Map(links.map(link => [link.taskId, link]));
  const result: Link[] = [];
  for (const [id, at] of order) {
    const link = rest.get(id);
    if (link?.linkedAt !== at) continue;
    result.push(link);
    rest.delete(id);
  }
  return result.concat([...rest.values()]);
}

// A filter is a window into a single order. Only refill the visible slots.
export function moveLink(links: Link[], shown: Link[], from: number, to: number) {
  const visible = new Set(shown);
  const moved = shown.slice();
  moved.splice(to, 0, ...moved.splice(from, 1));
  let index = 0;
  return links.map(link => visible.has(link) ? moved[index++] : link);
}

// Never infer deletion from absence in a scoped snapshot. Do not use completion
// counters or deltas: the host's current status is authoritative, even on undo.
export function inputsFor(goalId: string, board: References): Input {
  type Row = NonNullable<Input["tasks"]>[number];
  const tasks: Row[] = [];
  let incomplete = board.incomplete.has(goalId);
  for (const link of board.byGoal.get(goalId) ?? []) {
    const task = board.tasks.get(link.taskId);
    const status = task?.status ?? (board.deleted.has(link.taskId) ? "deleted" : "invisible");
    if (status === "invisible") incomplete = true;
    tasks.push({ id: link.taskId, status, repeating: task?.repeating });
  }
  return { incomplete, tasks };
}
