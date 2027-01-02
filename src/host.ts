import type { Context, Data, Nt } from "@nexttodo/plugin";
import { goalStore } from "./goals";
import { resolveCreate, taskCreation } from "./creation";
import { groupLinks, taskView, validId, type PendingCreate, type TaskView } from "./links";
import { actionClock, annotateTasks } from "./task-state";
import { writeTaskBadge } from "./background-sync";

// Only the appearance fields supported by API 1.2.
export type Appearance = Pick<Context, "language" | "layout"> & {
  theme: Pick<Context["theme"], "base" | "dark">;
};

// Native writes are explicit actions in creation and linked tasks, never board recovery.
export const ui: Pick<Nt["ui"], "dialog" | "close" | "onBack" | "confirm" | "pickLook" | "pickDate" | "pickTask" | "pickFolder" | "choose" | "open" | "sound" | "toast"> = nt.ui;
export const store = goalStore(nt.storage, readTask);
export const createDialog = () => taskCreation(nt, store);
export async function recoverCreate(item: PendingCreate, action: "link" | "cleanup" | "dismiss") {
  await resolveCreate(nt.storage, store, item, action);
  if (action !== "dismiss") {
    try {
      const goal = await store.get(item.link.goalId);
      if (goal) await writeTaskBadge(nt, item.link.taskId, goal.name);
    } catch { /* Background reconciliation repairs a failed immediate publish. */ }
  }
}
export const { saveLink, unlink } = store;
export const setSkip = (taskId: string) => store.setSkip(taskId);
export const clearSkip = (taskId: string) => store.clearSkip(taskId);
export const newId = () => nt.id();
export const dialogArgs = () => nt.context.args;

export function linkRequest(): { taskId: string; goalId?: string } | undefined {
  const { place, task, args } = nt.context;
  if (place === "menu") return validId(task) ? { taskId: task } : undefined;
  if (place !== "dialog" || !args || typeof args !== "object" || Array.isArray(args)) return;
  const { taskId, goalId } = args;
  if (!validId(taskId)) return;
  if (goalId === undefined) return { taskId };
  if (validId(goalId)) return { taskId, goalId };
}

export async function readTask(id: string, withAccess = false) {
  const data = await nt.data();
  const task = data.tasks.find(t => t.id === id);
  if (!task) return;
  const view = taskView(task);
  if (withAccess) annotateTasks(data, new Map([[id, view]]));
  return view;
}

// task.deleted is local and only available without a scope. It is positive evidence
// in this frame, not a ledger. A visible task always wins (undo / restored access).
let watched = new Set<string>();
const observedDeletes = new Map<string, number>();
let sequence = 0;
export type Board = Awaited<ReturnType<typeof loadBoard>>;
export async function loadBoard(taskId?: string) {
  const detailTask = nt.context.place === "panel" && nt.context.id === "task-goal" ? nt.context.task ?? "" : undefined;
  const snapshot = await store.list({ detailTask, includeOrders: nt.context.place === "page" });
  const tasks = new Map<string, TaskView>();
  const deleted = new Set<string>();
  watched = new Set(snapshot.links.keys());
  if (taskId) watched.add(taskId);
  if (!taskId) for (const item of snapshot.creates) watched.add(item.link.taskId);
  for (const id of observedDeletes.keys()) if (!watched.has(id)) observedDeletes.delete(id);
  let readError = false;
  let fixed: string | undefined;
  let folders: Data["folders"] = [];
  let taskColors = true;
  const daily = nt.context.place === "page" && snapshot.goals.length > 0;
  if (watched.size || daily) {
    const started = ++sequence;
    try {
      const data = await nt.data();
      fixed = data.prefs?.fixed_time_zone;
      folders = data.folders;
      taskColors = data.prefs?.task_colors !== false;
      for (const task of watched.size ? data.tasks : []) {
        if (!watched.has(task.id)) continue;
        // A read started before a deletion must not cancel that newer signal.
        if ((observedDeletes.get(task.id) ?? 0) > started) continue;
        observedDeletes.delete(task.id);
        tasks.set(task.id, taskView(task));
      }
      for (const id of observedDeletes.keys()) deleted.add(id);
      if (taskId) {
        const task = tasks.get(taskId);
        if (task) annotateTasks(data, new Map([[taskId, task]]));
      } else if (tasks.size) annotateTasks(data, tasks);
    } catch {
      tasks.clear();
      folders = [];
      observedDeletes.clear();
      readError = watched.size > 0;
    }
  }
  const timing = actionClock(tasks.values(), fixed, Date.now(), daily);
  return { ...snapshot, byGoal: groupLinks(snapshot.links.values()), tasks, deleted, readError, folders, taskColors, ...timing };
}

// Coalesce data bursts for both surfaces. A late reply from a hidden frame
// must not bring back titles from an earlier permission scope or restart timers.
export function boardReader(paint: (board?: Board, error?: unknown) => void) {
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
      try { value = await loadBoard(); }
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
