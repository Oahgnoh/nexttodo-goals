import type { Context, Nt } from "@nexttodo/plugin";
import { goalStore } from "./goals";
import { calendarZone } from "./entry-time";
import { resolveCreate, taskCreation } from "./creation";
import { groupLinks, taskView, validId, type PendingCreate, type TaskView } from "./links";
import { actionClock, annotateTasks, nextAction, type Action } from "./next";
import { completionRecords, type Calendar } from "./periods";
import type { Mode, ResultMode } from "./progress";

// Only the appearance fields supported by API 1.2.
export type Appearance = Pick<Context, "language" | "layout"> & {
  theme: Pick<Context["theme"], "base" | "dark">;
};

// Only the creation dialog needs the native writer. Board recovery uses storage only.
export const ui: Pick<Nt["ui"], "dialog" | "close" | "onBack" | "confirm" | "pickLook" | "pickDate" | "pickTime" | "pickTask" | "pickFolder" | "open"> = nt.ui;
export const store = goalStore(nt.storage, readTask);
export function showEntry(title: string, goalId: string, resultId: string | null, entryId?: string) {
  const args: Record<string, string | null> = { goalId, resultId };
  if (entryId) args.entryId = entryId;
  return ui.dialog("entry", { title, args });
}
export const createDialog = () => taskCreation(nt, store);
export const recoverCreate = (item: PendingCreate, action: "link" | "cleanup" | "dismiss") =>
  resolveCreate(nt.storage, store, item, action);
export const { saveLink, unlink } = store;
export const newId = () => nt.id();
export const dialogArgs = () => nt.context.args;
export const formatDate = (value: string) => nt.format.date(value).catch(() => value);

// prefs.time_zone is the last device's zone for server notifications, not a user override.
export async function entryZone() {
  const fixed = await nt.data().then(data => data.prefs?.fixed_time_zone, () => undefined);
  return calendarZone(fixed);
}

export function linkRequest(): { taskId: string; goalId?: string; resultId?: string | null } | undefined {
  const { place, task, args } = nt.context;
  if (place === "menu") return validId(task) ? { taskId: task } : undefined;
  if (place !== "dialog" || !args || typeof args !== "object" || Array.isArray(args)) return;
  const { taskId, goalId, resultId } = args;
  if (!validId(taskId)) return;
  if (goalId === undefined) return { taskId };
  if (validId(goalId) && (resultId === null || validId(resultId))) return { taskId, goalId, resultId };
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
const periodic = (mode: Mode | ResultMode | null) => mode && "period" in mode && !!mode.period;
export async function loadBoard(taskId?: string, actionsOnly = false) {
  const detailTask = nt.context.place === "panel" && nt.context.id === "task-goal" ? nt.context.task ?? "" : undefined;
  const snapshot = await store.list(actionsOnly, detailTask, nt.context.place === "page");
  const tasks = new Map<string, TaskView>();
  const deleted = new Set<string>();
  // A link dialog also previews the other direct links of an unconfigured goal.
  watched = new Set(snapshot.links.keys());
  if (taskId) watched.add(taskId);
  if (!taskId) for (const item of snapshot.creates) watched.add(item.link.taskId);
  for (const id of observedDeletes.keys()) if (!watched.has(id)) observedDeletes.delete(id);
  let readError = false;
  let fixed: string | undefined;
  let weekStart: Calendar["weekStart"] = "monday";
  const periods = !actionsOnly && !taskId && snapshot.goals.some(g => !g.summary &&
    (periodic(g.progress) || snapshot.results.get(g.id)?.some(r => periodic(r.progress))));
  // Paused and frozen goals also have a rolling history window, separate from their score.
  const review = nt.context.place === "dialog" && nt.context.id === "review";
  const history = nt.context.place === "page" || review;
  // Even an empty review needs the user's week start, time zone and next midnight.
  const daily = periods || review || history && snapshot.goals.some(g => g.progress && (g.start || g.due ||
    snapshot.entries.has(g.id) || snapshot.results.has(g.id) || g.progress.kind === "tasks"));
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
      if ((periods || history) && tasks.size && Array.isArray(data.completions)) {
        const counted = new Set<string>();
        const owners = new Map(snapshot.goals.map(g => [g.id, g]));
        for (const link of snapshot.links.values()) {
          if (link.role !== "count" || !tasks.has(link.taskId)) continue;
          const owner = owners.get(link.goalId);
          const mode = link.resultId === null ? owner?.progress : snapshot.results.get(link.goalId)?.find(r => r.id === link.resultId)?.progress;
          if (owner && (history || !owner.summary) && mode?.kind === "frequency") counted.add(link.taskId);
        }
        if (counted.size) for (const [id, rows] of completionRecords(data.completions, counted)) {
          const task = tasks.get(id)!;
          task.completionDays = rows.map(row => row.done);
          if (history) task.occurrences = rows;
        }
      }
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
    case "linked": return "linked";
    case "unfinished": return "unfinished";
    case "forbidden": return "forbidden";
    case "too_fast": return "slowDown";
    case "unsupported": return "unsupported";
    case "quota":
    case "invalid": return "capacity";
    default: return "failed";
  };
}
