import { el, icon } from "./dom";
import { waitingFor } from "./next";
import { reasonText } from "./next-view";
import type { Link, References, TaskView } from "./links";
import type { Mode, Result } from "./progress";
import type { strings } from "./strings";

const filters = ["allTasks", "doable", "waiting", "paused", "unscheduled", "ended"] as const;
export type TaskFilter = typeof filters[number];
type Actions = { filter: (key: TaskFilter) => void; open: (id: string) => void; manage: (id: string) => void };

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
  tabs.setAttribute("aria-label", t.taskList);
  for (const key of filters) {
    const tab = el("button", "tab", t[key]);
    tab.id = `tasks-${key}`;
    tab.setAttribute("aria-pressed", String(key === selection));
    tab.onclick = () => actions.filter(key);
    tabs.append(tab);
  }
  list.append(tabs);
  if (links.some(l => !refs.tasks.has(l.taskId) && !refs.deleted.has(l.taskId))) {
    list.append(el("p", "basis", t.hiddenHelp));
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
    const open = el(task ? "button" : "div", "task-open", copy);
    if (task) {
      open.id = `open-${taskId}`;
      open.title = t.openTask;
      open.append(icon("chevron-right"));
      open.onclick = () => actions.open(taskId);
    }
    const manage = el("button", "row-action", t.manageLink);
    manage.id = `manage-link-${taskId}`;
    manage.setAttribute("aria-label", `${t.manageLink} · ${title}`);
    manage.onclick = () => actions.manage(taskId);
    groups.get(resultId)!.append(el("div", "task-row", open, manage));
  }
  for (const group of groups.values()) if (group.childElementCount > 1) list.append(group);
  if (!visible) list.append(el("p", "basis", t.noMatch));
  return list;
}
