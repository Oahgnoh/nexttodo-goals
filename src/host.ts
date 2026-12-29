import type { Context, Nt } from "@nexttodo/plugin";
import { goalStore } from "./goals";
import { calendarZone } from "./entry-time";
import { resolveCreate, taskCreation } from "./creation";
import { groupLinks, taskView, validId, type PendingCreate, type TaskView } from "./links";

// Only the appearance fields supported by API 1.2.
export type Appearance = Pick<Context, "language" | "layout"> & {
  theme: Pick<Context["theme"], "base" | "dark">;
};

// Only the creation dialog needs the native writer. Board recovery uses storage only.
export const ui: Pick<Nt["ui"], "dialog" | "close" | "onBack" | "confirm" | "pickLook" | "pickDate" | "pickTime" | "pickTask" | "pickFolder" | "open"> = nt.ui;
export const store = goalStore(nt.storage, readTask);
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
export async function loadBoard(taskId?: string) {
  const snapshot = await store.list();
  const tasks = new Map<string, TaskView>();
  const deleted = new Set<string>();
  watched = taskId ? new Set([taskId]) : new Set(snapshot.links.keys());
  if (!taskId) for (const item of snapshot.creates) watched.add(item.link.taskId);
  for (const id of observedDeletes.keys()) if (!watched.has(id)) observedDeletes.delete(id);
  let readError = false;
  if (watched.size) {
    const started = ++sequence;
    try {
      const data = await nt.data();
      for (const task of data.tasks) {
        if (!watched.has(task.id)) continue;
        // A read started before a deletion must not cancel that newer signal.
        if ((observedDeletes.get(task.id) ?? 0) > started) continue;
        observedDeletes.delete(task.id);
        tasks.set(task.id, taskView(task));
      }
      for (const id of observedDeletes.keys()) deleted.add(id);
    } catch {
      tasks.clear();
      observedDeletes.clear();
      readError = true;
    }
  }
  return { ...snapshot, byGoal: groupLinks(snapshot.links.values()), tasks, deleted, readError };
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
