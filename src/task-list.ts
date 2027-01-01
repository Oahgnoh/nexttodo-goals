import { el, icon } from "./dom";
import { errorKey, ui } from "./host";
import { reasonText, waitingFor } from "./task-state";
import type { Link, References, TaskView } from "./links";
import { strings } from "./strings";

const quick = ["allTasks", "doable", "ended"] as const;
const extra = ["waiting", "paused", "unscheduled"] as const;
export const taskFilters = [...quick, ...extra] as const;
export type TaskFilter = typeof taskFilters[number];
type Text = typeof strings.zh;
type Clock = { day: string; time: string };
type Actions = {
  create?: () => void;
  link?: () => void;
  filter: (key: TaskFilter, focusId: string) => void;
  open: (id: string) => void;
  manage: (id: string) => void;
};

function ended(task: TaskView) {
  return task.status === "done" || task.status === "dropped";
}

function matches(filter: TaskFilter, task?: TaskView) {
  if (filter === "allTasks") return true;
  if (!task) return false;
  if (filter === "ended") return ended(task);
  if (filter === "unscheduled") return !ended(task) && !task.start && !task.due;
  return filter === "doable" ? task.status === "ready" && !task.restricted : task.status === filter;
}

function tool(id: string, label: string, short: string, symbol: string, click: () => void) {
  const glyph = icon(symbol);
  glyph.setAttribute("size", "16");
  const button = el("button", "task-tool", glyph, el("span", "tool-short", short), el("span", "tool-full", label));
  button.id = id;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.onclick = click;
  return button;
}

function filterBar(t: Text, tasks: (TaskView | undefined)[], selection: TaskFilter, select: Actions["filter"]) {
  const bar = el("div", "task-filters");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", t.filterTasks);
  // Unscheduled overlaps the status filters. Count each against the full snapshot.
  const count = (key: TaskFilter) => tasks.reduce((n, task) => n + Number(matches(key, task)), 0);
  for (const key of quick) {
    const button = el("button", "task-filter", t[key], el("span", "filter-count", String(count(key))));
    button.id = `tasks-${key}`;
    button.setAttribute("aria-pressed", String(key === selection));
    button.onclick = () => select(key, button.id);
    bar.append(button);
  }
  const current = extra.find(key => key === selection);
  const arrow = icon("chevron-down");
  arrow.setAttribute("size", "14");
  const label = current === "unscheduled" ? t.noDates : current ? t[current] : t.more;
  const more = el("button", "task-filter", label, arrow);
  more.id = "tasks-more";
  more.title = t.moreFilters;
  more.setAttribute("aria-label", current ? `${t.moreFilters} · ${t[current]} ${count(current)}` : t.moreFilters);
  more.setAttribute("aria-pressed", String(!!current));
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  const error = el("p", "alert");
  error.setAttribute("role", "alert");
  error.hidden = true;
  more.onclick = async () => {
    if (more.getAttribute("aria-expanded") === "true") return;
    more.setAttribute("aria-expanded", "true");
    error.hidden = true;
    try {
      const choices = extra.map(key => ({ value: key, label: `${t[key]} · ${count(key)}` }));
      const picked = await ui.choose(choices, { at: more, value: current });
      const next = extra.find(key => key === picked);
      if (more.isConnected && next) select(next, more.id);
    } catch (e) {
      error.textContent = t[errorKey(e)];
      error.hidden = false;
    } finally {
      more.setAttribute("aria-expanded", "false");
    }
  };
  bar.append(more);
  return [bar, error];
}

function deadline(t: Text, task: TaskView, clock: Clock, format: (day: string) => string) {
  if (!task.due) return;
  const today = !ended(task) && task.due === clock.day;
  const late = !ended(task) && (task.due < clock.day || (today && task.dueTime && task.dueTime <= clock.time));
  const date = today ? t.today : format(task.due);
  const at = task.dueTime ? `${date} ${task.dueTime}` : date;
  const label = late ? `${t.overdue} · ${at}` : today && !task.dueTime ? t.todayDue : t.taskDue(at);
  const glyph = icon("calendar");
  glyph.setAttribute("size", "14");
  const time = el("time", "task-due", glyph, label);
  time.setAttribute("datetime", task.dueTime ? `${task.due}T${task.dueTime}` : task.due);
  time.title = task.due;
  if (late) time.dataset.tone = "error";
  else if (today) time.dataset.tone = "warn";
  return time;
}

function taskInfo(t: Text, task: TaskView, clock: Clock, format: (day: string) => string) {
  const labels = { ready: t.doable, waiting: t.waiting, paused: t.paused, done: t.completed, dropped: t.dropped };
  const reason = !ended(task) && waitingFor(task, clock);
  const status = reason && task.restricted ? reasonText(t, reason) : labels[task.status];
  const meta = el("span", "task-meta", el("span", "task-state", status));
  const due = deadline(t, task, clock, format);
  if (due) meta.append(due);
  else if (!task.start && !ended(task)) meta.append(el("span", "", t.unscheduled));
  if (task.repeating || task.status === "dropped") {
    meta.append(el("span", "task-excluded", task.repeating ? `${t.repeat} · ${t.excluded}` : t.excluded));
  }
  if (reason && "detail" in reason) meta.append(el("span", "task-reason", reasonText(t, reason)));
  return meta;
}

export function taskList(language: keyof typeof strings, refs: References & { clock: Clock }, links: Link[],
  selection: TaskFilter, actions: Actions) {
  const t = strings[language];
  const heading = el("h2", "card-title", icon("list"), t.taskList);
  heading.id = "linked-tasks-title";
  const head = el("div", "card-head", heading);
  const card = el("section", "detail-card linked-tasks", head);
  card.id = "linked-tasks";
  card.tabIndex = -1;
  card.setAttribute("aria-labelledby", heading.id);
  if (actions.link) {
    const tools = el("div", "task-tools");
    if (actions.create) tools.append(tool("linked-create", t.createTask, t.newShort, "plus", actions.create));
    tools.append(tool("linked-link", t.linkTask, t.linkShort, "link", actions.link));
    if (links.length) head.append(tools);
    else card.append(el("div", "task-empty", el("strong", "", t.notLinked), el("p", "", t.emptyLinks), tools));
  } else card.append(el("p", "task-note", t.liveLinks));
  if (!links.length) return card;

  const list = el("div", "task-list");
  const tasks = links.map(link => refs.tasks.get(link.taskId));
  list.append(...filterBar(t, tasks, selection, actions.filter));
  if (links.some((link, i) => !tasks[i] && !refs.deleted.has(link.taskId))) {
    list.append(el("p", "task-note", icon("triangle-alert"), t.hiddenHelp));
  }
  const group = el("ul", "task-group");
  const short = new Intl.DateTimeFormat(language, { month: "short", day: "numeric", timeZone: "UTC" });
  const full = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" });
  const format = (day: string) => {
    const date = new Date(day);
    if (!Number.isFinite(date.getTime())) return day;
    return (day.slice(0, 4) === refs.clock.day.slice(0, 4) ? short : full).format(date);
  };
  const symbols = { ready: "zap", waiting: "clock", paused: "pause", done: "check", dropped: "x" };
  for (const { taskId } of links) {
    const task = refs.tasks.get(taskId);
    if (!matches(selection, task)) continue;
    const deleted = refs.deleted.has(taskId);
    const title = task ? task.title.trim() || t.untitledTask : deleted ? t.deletedTask : t.hiddenTask;
    const restricted = task && !ended(task) && task.restricted;
    const mark = el("span", "task-mark", icon(!task ? "triangle-alert" : restricted ? "lock" : symbols[task.status]));
    const copy = el("span", "task-copy", el("span", "task-title", title));
    const open = el(task ? "button" : "div", "task-open", mark, copy);
    if (task) {
      copy.append(taskInfo(t, task, refs.clock, format));
      open.id = `open-${taskId}`;
      open.title = `${t.openTask} · ${title}`;
      open.prepend(el("span", "sr-only", t.openTask));
      open.append(icon("chevron-right"));
      open.onclick = () => actions.open(taskId);
    } else if (deleted) copy.append(el("span", "task-meta", t.excluded));
    const manage = tool(`manage-link-${taskId}`, t.manageLink, t.manageShort, "link", () => actions.manage(taskId));
    manage.setAttribute("aria-label", `${t.manageLink} · ${title}`);
    const row = el("li", "task-row", open, manage);
    row.dataset.tone = !task ? "warn" : restricted ? "muted" : task.status === "ready" ? "normal" :
      task.status === "done" ? "success" : task.status === "waiting" ? "warn" : "muted";
    group.append(row);
  }
  if (group.childElementCount) list.append(group);
  else {
    const reset = el("button", "row-action", t.showAllTasks);
    reset.id = "tasks-reset";
    reset.onclick = () => actions.filter("allTasks", "tasks-allTasks");
    list.append(el("div", "task-empty", el("p", "", t.noMatch), reset));
  }
  card.append(list);
  return card;
}
