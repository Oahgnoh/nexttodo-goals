import type { Context, Nt } from "@nexttodo/plugin";
import { goalStore } from "./goals";
import { resolveCreate, taskCreation } from "./creation";
import { groupLinks, taskView, validId, type PendingCreate, type TaskView } from "./links";
import { actionClock, annotateTasks, nextAction, type Action } from "./next";
import type { Calendar } from "./periods";

// Only the appearance fields supported by API 1.2.
export type Appearance = Pick<Context, "language" | "layout"> & {
  theme: Pick<Context["theme"], "base" | "dark">;
};

// Only the creation dialog needs the native writer. Board recovery uses storage only.
export const ui: Pick<Nt["ui"], "dialog" | "close" | "onBack" | "confirm" | "pickLook" | "pickDate" | "pickTask" | "pickFolder" | "open"> = nt.ui;
export const store = goalStore(nt.storage, readTask);
export const showReview = (title: string) => ui.dialog("review", { title });
export const createDialog = () => taskCreation(nt, store);
export const recoverCreate = (item: PendingCreate, action: "link" | "cleanup" | "dismiss") =>
  resolveCreate(nt.storage, store, item, action);
export const { saveLink, unlink } = store;
export const newId = () => nt.id();
export const dialogArgs = () => nt.context.args;
export const formatDate = (value: string) => nt.format.date(value).catch(() => value);

export function linkRequest(): { taskId: string; goalId?: string } | undefined {
  const { place, task, args } = nt.context;
  if (place === "menu") return validId(task) ? { taskId: task } : undefined;
  if (place !== "dialog" || !args || typeof args !== "object" || Array.isArray(args)) return;
  const { taskId, goalId } = args;
  if (!validId(taskId)) return;
  if (goalId === undefined) return { taskId };
  if (validId(goalId)) return { taskId, goalId };
}

export async function readTask(id: string) {
  const task = (await nt.data()).tasks.find(t => t.id === id);
  return task && taskView(task);
}

// task.deleted is local and only available without a scope. It is positive evidence
// in this frame, not a ledger. A visible task always wins (undo / restored access).
let watched = new Set<string>();
const observedDeletes = new Map<string, number>();
let sequence = 0;
export type Board = Awaited<ReturnType<typeof loadBoard>>;
export async function loadBoard(taskId?: string, actionsOnly = false) {
  const detailTask = nt.context.place === "panel" && nt.context.id === "task-goal" ? nt.context.task ?? "" : undefined;
  const snapshot = await store.list(actionsOnly, detailTask, nt.context.place === "page");
  const tasks = new Map<string, TaskView>();
  const deleted = new Set<string>();
  watched = new Set(snapshot.links.keys());
  if (taskId) watched.add(taskId);
  if (!taskId) for (const item of snapshot.creates) watched.add(item.link.taskId);
  for (const id of observedDeletes.keys()) if (!watched.has(id)) observedDeletes.delete(id);
  let readError = false;
  let fixed: string | undefined;
  let weekStart: Calendar["weekStart"] = "monday";
  const review = nt.context.place === "dialog" && nt.context.id === "review";
  // Even an empty review needs the user's week start, time zone and next midnight.
  const daily = review || (nt.context.place === "page" && snapshot.goals.length > 0);
  if (watched.size || daily) {
    const started = ++sequence;
    try {
      const data = await nt.data();
      fixed = data.prefs?.fixed_time_zone;
      if (data.prefs?.week_start === "sunday") weekStart = "sunday";
      for (const task of watched.size ? data.tasks : []) {
        if (!watched.has(task.id)) continue;
        // A read started before a deletion must not cancel that newer signal.
        if ((observedDeletes.get(task.id) ?? 0) > started) continue;
        observedDeletes.delete(task.id);
        tasks.set(task.id, taskView(task));
      }
      for (const id of observedDeletes.keys()) deleted.add(id);
      if (!taskId && tasks.size) annotateTasks(data, tasks);
    } catch {
      tasks.clear();
      observedDeletes.clear();
      readError = review || watched.size > 0;
    }
  }
  const timing = actionClock(tasks.values(), fixed, Date.now(), daily);
  const calendar: Calendar = { today: timing.clock.day, weekStart };
  return { ...snapshot, byGoal: groupLinks(snapshot.links.values()), tasks, deleted, readError, ...timing, calendar };
}

// Coalesce data bursts for both surfaces. A late reply from a hidden frame
// must not bring back titles from an earlier permission scope or restart timers.
export function boardReader(paint: (board?: Board, error?: unknown) => void, actionsOnly = false) {
  let timer: number | undefined;
  let revision = 0;
  let pending: Promise<void> | undefined;
  let mounted = true;
  window.addEventListener("pagehide", () => {
    mounted = false;
    revision++;
    window.clearTimeout(timer);
  });
  window.addEventListener("pageshow", () => { mounted = true; });
  function refresh(): Promise<void> {
    if (!mounted) return Promise.resolve();
    revision++;
    window.clearTimeout(timer);
    return pending ??= read();
  }
  async function read() {
    while (mounted) {
      const current = revision;
      let value: Board | undefined, error: unknown;
      try { value = await loadBoard(undefined, actionsOnly); }
      catch (e) { error = e; }
      if (current !== revision) continue;
      if (value?.wake) timer = window.setTimeout(() => {
        if (!document.hidden) void refresh();
      }, Math.max(0, value.wake - Date.now()) + 50);
      pending = undefined;
      paint(value, error);
      return;
    }
    pending = undefined;
  }
  return refresh;
}

// Revalidate the exact suggestion after a fresh read. Never redirect a stale
// click to a different task, even if a new one has just become ready.
export async function openAction(action: Action, source?: Board) {
  const goal = source?.goals.find(g => g.id === action.goal.id);
  if (!source || !goal || nextAction(goal, source)?.task.id !== action.task.id) {
    throw Object.assign(new Error(), { code: "unavailable" });
  }
  try { await ui.open(action.task.id); }
  catch (e) {
    if (["missing", "forbidden"].includes(errorKey(e))) throw Object.assign(new Error(), { code: "unavailable" });
    throw e;
  }
}

export function connect(main: HTMLElement, render: (view: Appearance) => void, refresh?: () => void) {
  function update({ language, layout, theme }: Appearance) {
    document.documentElement.lang = language;
    main.dataset.layout = layout;
    main.dataset.theme = theme.base;
    main.style.colorScheme = theme.dark ? "dark" : "light";
    render({ language, layout, theme: { base: theme.base, dark: theme.dark } });
  }
  function mount() {
    update(nt.context);
    const offContext = nt.on("context", update);
    const offData = refresh && nt.on("data", refresh);
    const offDelete = refresh && nt.on("task.deleted", ({ id }) => {
      if (!watched.has(id)) return;
      observedDeletes.set(id, ++sequence);
      refresh();
    });
    const resume = () => { if (!document.hidden) refresh?.(); };
    if (refresh) document.addEventListener("visibilitychange", resume);
    refresh?.();
    window.addEventListener("pagehide", () => {
      offContext();
      offData?.();
      offDelete?.();
      watched.clear();
      observedDeletes.clear();
      document.removeEventListener("visibilitychange", resume);
    }, { once: true });
  }
  mount();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) mount();
  });
}

export function errorKey(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? error.code : null;
  switch (code) {
    case "conflict": return "conflict";
    case "not_found": return "missing";
    case "unavailable": return "unavailable";
    case "unfinished": return "unfinished";
    case "forbidden": return "forbidden";
    case "too_fast": return "slowDown";
    case "unsupported": return "unsupported";
    case "quota":
    case "invalid": return "capacity";
    default: return "failed";
  };
}
