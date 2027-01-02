import type { WindowSize } from "./history.ts";
import { validId } from "./links.ts";
import type { ListTools } from "./overview.ts";
import type { TaskFilter } from "./task-list.ts";

type Order = ListTools["order"];
type GoalPreferences = { taskFilter?: TaskFilter; summaryExpanded?: boolean };
type Preferences = {
  order?: Order;
  range?: WindowSize;
  weekly?: boolean;
  info?: boolean;
  goals: Record<string, GoalPreferences>;
};
type Change = (prefs: Preferences) => void;
type Session = {
  user: string;
  key: string;
  prefs: Preferences;
  pending: Change[];
  loading?: Promise<void>;
  saving?: Promise<void>;
};

export const historyRanges = [7, 30, 90, "all"] as const;
// Keep the persisted vocabulary exhaustive without loading the task list's DOM dependencies.
const filters: Record<TaskFilter, boolean> = {
  allTasks: true, doable: true, ended: true, waiting: true, paused: true, unscheduled: true,
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function decode(value: unknown): Preferences {
  const prefs: Preferences = { goals: Object.create(null) };
  if (!record(value)) return prefs;
  if (value.order === "name" || value.order === "due" || value.order === "default") prefs.order = value.order;
  const range = historyRanges.find(n => n === value.range);
  if (range !== undefined) prefs.range = range;
  if (typeof value.weekly === "boolean") prefs.weekly = value.weekly;
  if (typeof value.info === "boolean") prefs.info = value.info;
  if (record(value.goals)) for (const [id, entry] of Object.entries(value.goals)) {
    if (!validId(id) || !record(entry)) continue;
    const goal: GoalPreferences = {};
    if (typeof entry.taskFilter === "string" && Object.hasOwn(filters, entry.taskFilter)) {
      goal.taskFilter = entry.taskFilter as TaskFilter;
    }
    if (typeof entry.summaryExpanded === "boolean") goal.summaryExpanded = entry.summaryExpanded;
    if (Object.keys(goal).length) prefs.goals[id] = goal;
  }
  return prefs;
}

let active: Session | undefined;
function session() {
  const user = nt.context.user;
  if (!active || active.user !== user) {
    active = { user, key: `preferences:v1:${user}`, prefs: decode(undefined), pending: [] };
  }
  return active;
}

async function load(s: Session) {
  if (!s.user) return;
  try {
    const prefs = decode(await nt.device.storage.get(s.key));
    // An interaction while the first read is in flight always wins.
    for (const apply of s.pending) apply(prefs);
    s.prefs = prefs;
  } catch { /* Preferences are optional. Never fall back to synced goal storage. */ }
}

export function loadPreferences() {
  const s = session();
  return s.loading ??= load(s);
}

// Leave room within the device's 20 KB quota. Newly changed goals go at the end.
function fit(prefs: Preferences) {
  const encoder = new TextEncoder();
  const bytes = (value: object) => encoder.encode(JSON.stringify(value)).byteLength;
  let excess = bytes(prefs) - 19 * 1024;
  if (excess <= 0) return;
  for (const [id, goal] of Object.entries(prefs.goals)) {
    delete prefs.goals[id];
    excess -= bytes({ [id]: goal }) - 2;
    if (excess <= 0) break;
  }
}

async function flush(s: Session) {
  await loadPreferences();
  while (s.pending.length) {
    const changes = s.pending.splice(0);
    try {
      // Serialize rapid changes and merge just the edited fields, not an old page's snapshot.
      if (s !== session()) break;
      const prefs = decode(await nt.device.storage.get(s.key));
      if (s !== session()) break;
      const before = JSON.stringify(prefs);
      for (const apply of changes) apply(prefs);
      fit(prefs);
      if (before !== JSON.stringify(prefs)) await nt.device.storage.set(s.key, prefs);
    } catch { /* Keep session choices usable even if device storage is inaccessible or full. */ }
  }
  s.saving = undefined;
}

function update(change: Change) {
  const s = session();
  change(s.prefs);
  if (!s.user) return Promise.resolve();
  s.pending.push(change);
  return s.saving ??= flush(s);
}

function updateGoal(id: string, change: GoalPreferences) {
  if (!validId(id)) return Promise.resolve();
  return update(prefs => {
    const goal = { ...prefs.goals[id], ...change };
    delete prefs.goals[id];
    prefs.goals[id] = goal;
  });
}

export const getTaskFilter = (id: string): TaskFilter => session().prefs.goals[id]?.taskFilter ?? "doable";
export const getSummaryExpanded = (id: string) => session().prefs.goals[id]?.summaryExpanded ?? false;
export const getOrder = (): Order => session().prefs.order ?? "default";
export function getHistoryPreferences() {
  const { range = 30, weekly = false, info = false } = session().prefs;
  return { range, weekly, info };
}

export const setTaskFilter = (id: string, taskFilter: TaskFilter) => updateGoal(id, { taskFilter });
export const setSummaryExpanded = (id: string, summaryExpanded: boolean) => updateGoal(id, { summaryExpanded });
export const forgetGoalPreferences = (id: string) => update(prefs => { delete prefs.goals[id]; });
export const setOrder = (order: Order) => update(prefs => { prefs.order = order; });
export const setHistoryRange = (range: WindowSize) => update(prefs => { prefs.range = range; });
export const setHistoryWeekly = (weekly: boolean) => update(prefs => { prefs.weekly = weekly; });
export const setHistoryInfo = (info: boolean) => update(prefs => { prefs.info = info; });
