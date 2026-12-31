import { el } from "./dom";
import { waitingFor } from "./next";
import { reasonText } from "./next-view";
import type { Link, References, TaskView } from "./links";
import type { Mode, Result } from "./progress";
import type { strings } from "./strings";
import "./task-list.css";

const filters = ["allTasks", "doable", "waiting", "paused", "unscheduled", "ended"] as const;
export type TaskFilter = typeof filters[number];
type Actions = { filter: (key: TaskFilter) => void; open: (id: string) => void; manage: (id: string) => void };
type NativeSegmented = HTMLElement & { value: string };

function matches(filter: TaskFilter, task?: TaskView) {
  if (filter === "allTasks") return true;
  if (!task) return false;
  const ended = task.status === "done" || task.status === "dropped";
  if (filter === "ended") return ended;
  if (filter === "unscheduled") return !ended && !task.start && !task.due;
  return filter === "doable" ? task.status === "ready" && !task.restricted : task.status === filter;
}

export function taskList(t: typeof strings.zh, refs: References & { clock: { day: string; time: string } }, links: Link[], items: Result[],
  mode: Mode | null, selection: TaskFilter, actions: Actions) {
  const list = el("div", "task-list");
  const labels = { ready: t.doable, waiting: t.waiting, paused: t.paused, done: t.completed, dropped: t.dropped };
  const tabs = el("nav", "tabs");
  const segmented = document.createElement("nt-segmented") as NativeSegmented;
  segmented.setAttribute("aria-label", t.taskList);
  segmented.setAttribute("value", selection);
  for (const key of filters) {
    const option = new Option(t[key], key, key === selection, key === selection);
    option.id = `tasks-${key}`;
    segmented.append(option);
  }
  segmented.value = selection;
  segmented.onchange = () => actions.filter(segmented.value as TaskFilter);
  tabs.append(segmented);
  list.append(tabs);
  if (links.some(l => !refs.tasks.has(l.taskId) && !refs.deleted.has(l.taskId))) {
    const hint = el("p", "basis", t.hiddenHelp);
    hint.setAttribute("role", "note");
    list.append(hint);
  }
  const groups = new Map<string | null, HTMLElement>([[null, el("section", "task-group", el("h3", "", t.direct))]]);
  const frequencies = new Set(items.filter(r => r.progress.kind === "frequency").map(r => r.id));
  for (const result of items) groups.set(result.id, el("section", "task-group", el("h3", "", result.title)));
  let visible = 0;
  for (const { taskId, resultId, role } of links) {
    const task = refs.tasks.get(taskId);
    if (!matches(selection, task)) continue;
    visible++;
    if (!groups.has(resultId)) groups.set(resultId, el("section", "task-group", el("h3", "", t.lostResult)));
    const deleted = refs.deleted.has(taskId);
    const title = task?.title ?? (deleted ? t.deletedTask : t.hiddenTask);
    const reason = task && task.status !== "done" && task.status !== "dropped" && waitingFor(task, refs.clock);
    const frequency = role === "count" && (resultId === null ? mode?.kind === "frequency" : frequencies.has(resultId));
    const info = [reason ? reasonText(t, reason) : task ? labels[task.status] : "", task?.repeating ? t.repeat : "",
      frequency ? t.frequencyRole : role === "action" || task?.repeating ? t.actionRole : t.countRole,
      deleted || (!frequency && task?.status === "dropped") ? t.excluded : "", task?.due ?? ""];
    const copy = el("span", "task-copy", el("span", "task-title", title), el("span", "basis", info.filter(Boolean).join(" · ")));
    const row = el("nt-row", "task-row task-open", copy);
    if (task) {
      row.id = `open-${taskId}`;
      row.title = t.openTask;
      row.tabIndex = -1;
      row.setAttribute("clickable", "");
      row.setAttribute("chevron", "");
      row.onclick = () => actions.open(taskId);
    }
    const manage = document.createElement("nt-button");
    manage.className = "row-action";
    manage.setAttribute("variant", "text");
    manage.setAttribute("slot", "end");
    manage.textContent = t.manageLink;
    manage.id = `manage-link-${taskId}`;
    manage.setAttribute("aria-label", `${t.manageLink} · ${title}`);
    manage.onclick = event => { event.stopPropagation(); actions.manage(taskId); };
    row.append(manage);
    groups.get(resultId)!.append(row);
  }
  for (const group of groups.values()) if (group.childElementCount > 1) list.append(group);
  if (!visible) {
    const empty = el("nt-empty", "task-empty", t.noMatch);
    empty.setAttribute("role", "status");
    list.append(empty);
  }
  return list;
}
