import { el, icon } from "./dom";
import { errorKey, ui } from "./host";
import { reasonText, waitingFor } from "./task-state";
import { canCheck } from "./task-check";
import { checkColor, cssHex, COLOR_KEYS, type CheckColor } from "./task-color";
import { moveLink, type Link, type References, type TaskView } from "./links";
import { enableTaskDrag } from "./task-drag";
import type { Status } from "@nexttodo/plugin";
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
  auto?: { name: string; clear: () => void };
  checking?: string;
  check?: (link: Link, task: TaskView, button: HTMLElement, keyboard: boolean) => void;
  reorder?: (next: Link[]) => void;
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

function faceMark(status: Status) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "task-box-mark");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const paths = status === "done" ? ["M20 6 9 17l-5-5"]
    : status === "dropped" ? ["M18 6 6 18", "M6 6l12 12"]
    : status === "paused" ? ["M9 5v14", "M15 5v14"] : [];
  for (const d of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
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

function checkControl(t: Text, link: Link, task: TaskView, title: string, actions: Actions, color: CheckColor | null) {
  let face: HTMLElement;
  if (color) {
    face = el("span", `task-box ${task.status}`);
    face.append(faceMark(task.status));
  } else {
    // With no folder colour, nt-task paints the host's actual themed check.
    // The row itself opens a task, so it is decorative here: only our separate,
    // labelled button handles input.
    const native = el("nt-task");
    native.setAttribute("task", task.id);
    native.inert = true;
    native.setAttribute("aria-hidden", "true");
    face = native;
  }
  const button = el("button", "task-check", face) as HTMLButtonElement;
  button.type = "button";
  button.id = `check-${task.id}`;
  button.setAttribute("role", "checkbox");
  button.setAttribute("aria-checked", String(task.status === "done"));
  button.disabled = !actions.check || !canCheck(task);
  if (color) {
    button.classList.add("has-color");
    button.style.setProperty("--task-accent", color.accent);
    button.style.setProperty("--task-on", color.on);
    button.dataset.folderColor = color.source;
  }
  const label = task.status === "done" ? t.uncheckTask : task.repeating ? t.checkOnce : t.checkTask;
  button.title = button.disabled ? title : `${label} · ${title}`;
  button.setAttribute("aria-label", button.title);
  button.onclick = event => {
    if (button.isConnected && !button.disabled && !button.hasAttribute("aria-busy")) actions.check?.(link, task, button, event.detail === 0);
  };
  return button;
}

// The plugin API exposes the controls family, not a theme's separate `done`
// override. Match NextTodo's family defaults; never replay on unrelated redraws.
export function taskFeedback(button: HTMLElement, completed: boolean, nextOccurrence: boolean, redraw: () => void) {
  const row = button.closest<HTMLElement>(".task-row")!;
  const theme = nt.context.theme;
  const controls = theme.controls ?? theme.base;
  const leaving = row.hasAttribute("data-leaving");
  const motion = completed && controls !== "plain" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!motion) {
    if (leaving) redraw();
    return;
  }
  row.dataset.effect = controls === "paper" ? "ink" : "pop";
  let overlay: HTMLElement | undefined;
  if (nextOccurrence) {
    // NextTodo has already advanced the native face to the next occurrence.
    overlay = icon("check");
    button.append(overlay);
    button.setAttribute("aria-checked", "true");
  }
  button.setAttribute("aria-busy", "true");
  window.setTimeout(() => {
    if (!button.isConnected) return;
    if (leaving) return redraw();
    delete row.dataset.effect;
    button.removeAttribute("aria-busy");
    if (nextOccurrence) {
      overlay?.remove();
      button.setAttribute("aria-checked", "false");
    }
  }, 450);
}

export function taskList(language: keyof typeof strings, refs: References & {
  clock: Clock; folders?: readonly { id: string; parent_id: string | null; color: string | null }[]; taskColors?: boolean;
}, links: Link[],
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
  if (actions.auto) {
    const banner = el("div", "auto-banner", icon("folder"));
    banner.append(el("span", "auto-banner-text", t.autoLinked(actions.auto.name)));
    const stop = el("button", "auto-stop", t.clearAuto);
    stop.id = "linked-auto-clear";
    stop.onclick = actions.auto.clear;
    banner.append(stop);
    card.append(banner);
  }
  if (!links.length) return card;

  const list = el("div", "task-list");
  const tasks = links.map(link => refs.tasks.get(link.taskId));
  list.append(...filterBar(t, tasks, selection, actions.filter));
  if (links.some((link, i) => !tasks[i] && !refs.deleted.has(link.taskId))) {
    list.append(el("p", "task-note", icon("triangle-alert"), t.hiddenHelp));
  }
  // Partition only the view. A drag refills this group's slots in the original
  // order, so checking and undoing never require a write to the saved order.
  const bucket = () => ({ group: el("ul", "task-group"), shown: [] as Link[] });
  const regular = bucket(), done = bucket();
  const short = new Intl.DateTimeFormat(language, { month: "short", day: "numeric", timeZone: "UTC" });
  const full = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" });
  const format = (day: string) => {
    const date = new Date(day);
    if (!Number.isFinite(date.getTime())) return day;
    return (day.slice(0, 4) === refs.clock.day.slice(0, 4) ? short : full).format(date);
  };
  card.dataset.controls = nt.context.theme.controls ?? nt.context.theme.base;
  const palette = new Map<string, string>();
  if (refs.taskColors !== false) {
    const style = getComputedStyle(document.documentElement);
    for (const key of COLOR_KEYS) {
      const value = cssHex(style.getPropertyValue(`--nt-color-${key}`));
      if (value) palette.set(key, value);
    }
  }
  for (const link of links) {
    const { taskId } = link;
    const task = refs.tasks.get(taskId);
    const checking = task && actions.checking === taskId;
    const matchesFilter = matches(selection, task);
    if (!matchesFilter && !checking) continue;
    const sink = selection === "allTasks" && task?.status === "done";
    // Let the check finish where it was tapped, before moving to the lower list.
    const leaving = !matchesFilter || (sink && checking);
    const { group, shown } = sink && !checking ? done : regular;
    shown.push(link);
    const deleted = refs.deleted.has(taskId);
    const title = task ? task.title.trim() || t.untitledTask : deleted ? t.deletedTask : t.hiddenTask;
    const restricted = task && !ended(task) && task.restricted;
    const copy = el("span", "task-copy", el("span", "task-title", el("span", "", title)));
    const open = el(task ? "button" : "div", "task-open", copy);
    if (task) {
      copy.append(taskInfo(t, task, refs.clock, format));
      open.id = `open-${taskId}`;
      open.title = `${t.openTask} · ${title}`;
      open.prepend(el("span", "sr-only", t.openTask));
      open.append(icon("chevron-right"));
      open.onclick = () => actions.open(taskId);
    } else if (deleted) copy.append(el("span", "task-meta", t.excluded));
    const more = icon("ellipsis");
    more.setAttribute("size", "20");
    const manage = el("button", "task-tool task-manage", more);
    manage.id = `manage-link-${taskId}`;
    manage.title = `${t.manageLink} · ${title}`;
    manage.setAttribute("aria-haspopup", "dialog");
    manage.setAttribute("aria-label", `${t.manageLink} · ${title}`);
    manage.onclick = () => actions.manage(taskId);
    const row = el("li", "task-row", open, manage);
    if (task) {
      row.dataset.status = task.status;
      const color = refs.taskColors === false ? null : checkColor(task.folderId, refs.folders ?? [], {
        dark: nt.context.theme.dark, presetColors: palette,
      });
      row.prepend(checkControl(t, link, task, title, actions, color));
    }
    if (leaving) row.dataset.leaving = "";
    row.dataset.tone = !task ? "warn" : restricted ? "muted" : task.status === "ready" ? "normal" :
      task.status === "done" ? "success" : task.status === "waiting" ? "warn" : "muted";
    group.append(row);
  }
  const { reorder } = actions;
  const split = regular.shown.length > 0 && done.shown.length > 0;
  for (const { group, shown } of [regular, done]) {
    if (!shown.length) continue;
    if (split && group === done.group) {
      const divider = el("h3", "task-divider", `${t.completed} · ${shown.length}`);
      divider.id = "tasks-done-heading";
      group.setAttribute("aria-labelledby", divider.id);
      if (reorder) divider.append(el("span", "", t.groupOrder));
      list.append(divider);
    }
    if (reorder && shown.length > 1) {
      for (const button of group.querySelectorAll<HTMLElement>("button.task-open")) {
        button.title += ` · ${t.reorderTasks}${split ? ` · ${t.groupOrder}` : ""}`;
        button.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
      }
      enableTaskDrag(group, (from, to) => reorder(moveLink(links, shown, from, to)));
    }
    list.append(group);
  }
  if (!regular.shown.length && !done.shown.length) {
    const reset = el("button", "row-action", t.showAllTasks);
    reset.id = "tasks-reset";
    reset.onclick = () => actions.filter("allTasks", "tasks-allTasks");
    list.append(el("div", "task-empty", el("p", "", t.noMatch), reset));
  }
  card.append(list);
  return card;
}
