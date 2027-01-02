import type { FolderColor, FolderIcon, Json, Nt } from "@nexttodo/plugin";
import { isAutoRule, type AutoRule } from "./auto-link.ts";
import { createPrefix, inputsFor, isLink, isLinkOrder, isPending, linkState, samePosition, validId,
  type Link, type LinkOrder, type PendingCreate, type References, type TaskView } from "./links.ts";
import { measure, scoreFromCounts, type Input, type Score } from "./progress.ts";
import { validDay } from "./periods.ts";
export { validDay } from "./periods.ts";

export type GoalFields = {
  name: string;
  description: string;
  start: string | null;
  due: string | null;
  icon: FolderIcon | null;
  color: FolderColor | null;
  evenPace?: boolean;
};

type Summary = Pick<Score, "current" | "total"> & { at: number };
export type Goal = GoalFields & {
  id: string;
  version: 3;
  status: "active" | "paused" | "completed";
  archivedAt: null; // Reserved by the v3 storage format.
  createdAt: number;
  updatedAt: number;
  summary: Summary | null;
};
type StoredGoal = Omit<Goal, "archivedAt"> & { archivedAt: number | null };
type LegacySnapshot = Pick<Goal, "id" | "status" | "summary"> & { version: 1; archivedAt: number };
export type Transition = "pause" | "resume";
function fail(code: "invalid" | "conflict" | "not_found" | "too_fast" | "unavailable" | "unfinished"): never {
  throw Object.assign(new Error(code), { code });
}

export function validate({ name, start, due }: GoalFields): "name" | "start" | "due" | "range" | null {
  if (typeof name !== "string" || !name.trim()) return "name";
  if (!validDay(start)) return "start";
  if (!validDay(due)) return "due";
  return start && due && start > due ? "range" : null;
}

// SDK presets are types only. Validate persisted input before passing it to host components.
const icons = new Set<FolderIcon>([
  "briefcase", "graduation-cap", "book", "pen", "file", "laptop", "code", "flask", "calculator", "lightbulb",
  "target", "house", "cart", "utensils", "coffee", "shirt", "baby", "paw", "heart", "gift", "dumbbell", "bike",
  "heart-pulse", "pill", "wallet", "piggy-bank", "plane", "car", "map-pin", "music", "camera", "palette",
  "gamepad", "star", "flag", "rocket", "trophy", "wrench", "leaf", "users",
]);
const colors = new Set<FolderColor>([
  "red", "orange", "amber", "yellow", "lime", "green", "teal", "cyan", "blue", "indigo", "purple", "pink", "brown", "gray",
]);

function timestamp(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
}

function validSummary(goal: Pick<StoredGoal, "summary" | "status" | "archivedAt" | "createdAt" | "updatedAt">) {
  const { summary, status, archivedAt } = goal;
  if (status !== "active" && status !== "paused" && status !== "completed") return false;
  if (status !== "completed" && archivedAt === null) return summary === null;
  if (!summary || Object.keys(summary).length !== 3) return false;
  const { at, current, total } = summary;
  if (!timestamp(at) || at < goal.createdAt || at > (archivedAt ?? goal.updatedAt)) return false;
  if (status !== "completed" && at !== archivedAt) return false;
  if (current === null || total === null) return status !== "completed" && current === null && total === null;
  return Number.isSafeInteger(current) && Number.isSafeInteger(total) && total > 0 && current >= 0 &&
    (status === "completed" ? current === total : current <= total);
}

function isStoredGoal(value: unknown, id: string): value is StoredGoal {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const goal = value as StoredGoal;
  const { version, description, color, icon, createdAt, updatedAt, archivedAt } = goal;
  if (version !== 3 || !validId(id) || goal.id !== id || validate(goal)) return false;
  const hasPace = Object.hasOwn(goal, "evenPace");
  if (Object.keys(goal).length !== (hasPace ? 14 : 13) || (hasPace && typeof goal.evenPace !== "boolean")) return false;
  if (typeof description !== "string" || (icon !== null && !icons.has(icon))) return false;
  if (color !== null && !colors.has(color) && !(typeof color === "string" && /^#[a-f\d]{6}$/i.test(color))) return false;
  if (!timestamp(createdAt) || !timestamp(updatedAt) || updatedAt < createdAt) return false;
  if (archivedAt !== null && (!timestamp(archivedAt) || archivedAt < createdAt || archivedAt > updatedAt)) return false;
  return validSummary(goal);
}

function validBackup(value: unknown, id: string, key: string) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 5) return false;
  const backup = value as LegacySnapshot;
  return backup.version === 1 && backup.id === id && timestamp(backup.archivedAt) &&
    key === `legacy:${id}:${backup.archivedAt}` && validSummary({ ...backup, createdAt: 0, updatedAt: backup.archivedAt });
}

export function isGoal(value: unknown, id: string): value is Goal {
  return isStoredGoal(value, id) && value.archivedAt === null;
}

// Read older v3 records without rewriting storage during a refresh or sync.
// An old archive must never start work again or turn a 100% score into a confirmation.
function liveGoal(value: StoredGoal): Goal {
  if (value.archivedAt === null) return value as Goal;
  return value.status === "completed" ? { ...value, archivedAt: null } :
    { ...value, archivedAt: null, status: "paused", summary: null };
}

function checked(goal: Goal): Goal {
  if (!isGoal(goal, goal.id)) fail("invalid");
  return goal;
}

// A form may have been populated from a complete Goal. Never spread its lifecycle fields.
function editable({ name, description, start, due, icon, color, evenPace }: GoalFields) {
  return { name: name.trim(), description, start, due, icon: icon ?? null, color: color ?? null,
    ...(evenPace === undefined ? {} : { evenPace }) };
}

export function createGoal(id: string, fields: GoalFields, now: number): Goal {
  return checked({ ...editable(fields), id, version: 3, status: "active", archivedAt: null,
    createdAt: now, updatedAt: now, summary: null });
}

export function editGoal(goal: Goal, fields: GoalFields, now: number): Goal {
  if (goal.status === "completed") fail("conflict");
  return checked({ ...goal, ...editable(fields), updatedAt: Math.max(now, goal.updatedAt) });
}

export function progressOf(goal: Goal, input: Input = {}): Score {
  return goal.summary ? scoreFromCounts(goal.summary.current, goal.summary.total) : measure(input);
}

export function viewOf(goal: Goal, source: References): Score {
  return progressOf(goal, goal.summary ? undefined : inputsFor(goal.id, source));
}

export function transition(goal: Goal, action: Transition, now: number): Goal {
  const updatedAt = Math.max(now, goal.updatedAt);
  if (action === "pause" && goal.status === "active") return checked({ ...goal, status: "paused", updatedAt });
  if (action === "resume" && goal.status === "paused") return checked({ ...goal, status: "active", updatedAt });
  fail("conflict");
}

export function completeGoal(goal: Goal, now: number, inputs: Input = {}): Goal {
  if (goal.status !== "active") fail("conflict");
  const { achieved, current, total } = measure(inputs);
  if (!achieved) fail("conflict");
  const updatedAt = Math.max(now, goal.updatedAt);
  const summary = { at: updatedAt, current, total };
  return checked({ ...goal, status: "completed", updatedAt, summary });
}

export function reopenGoal(goal: Goal, now: number): Goal {
  if (goal.status !== "completed") fail("conflict");
  return checked({ ...goal, status: "active", summary: null, updatedAt: Math.max(now, goal.updatedAt) });
}

// A host may reorder object keys. Compare values, not serialized JSON or timestamps alone.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key =>
    Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)));
}

function deleting(value: unknown, id: string) {
  return validId(id) && same(value, { id, version: 3, deleting: true });
}

export function goalStore(storage: Nt["storage"], readTask?: (id: string, withAccess?: boolean) => Promise<TaskView | undefined>) {
  const prefix = "goal:";
  const linkPrefix = "link:";
  const orderPrefix = "order:";
  const autoPrefix = "auto:";
  const skipPrefix = "skip:";
  async function list({ detailTask, actionsOnly = false, includeOrders = false }: {
    detailTask?: string; actionsOnly?: boolean; includeOrders?: boolean;
  } = {}) {
    // An unlinked detail costs one lookup. A linked one only needs the owner
    // and its task references. Link and journal keys do not encode the owner.
    const position = detailTask && await storage.get(linkPrefix + detailTask);
    const only = detailTask && isLink(position, detailTask) ? position.goalId : undefined;
    const allKeys = detailTask !== undefined && !only ? [] : await storage.keys();
    const keys = allKeys.filter(key => (only ? key === prefix + only : key.startsWith(prefix)) || key.startsWith(linkPrefix) ||
      key.startsWith(autoPrefix) || key.startsWith(skipPrefix) ||
      (!actionsOnly && key.startsWith(createPrefix)) || (includeOrders && key.startsWith(orderPrefix)));
    const records = await Promise.all(keys.map(key => storage.get(key)));
    const goals: Goal[] = [];
    const links = new Map<string, Link>();
    const orders = new Map<string, LinkOrder>();
    const rules = new Map<string, AutoRule>();
    const skips = new Set<string>();
    const creates: PendingCreate[] = [];
    const invalidLinks = new Set<string>();
    const incomplete = new Set<string>();
    const cleanup: string[] = [];
    let invalid = 0;
    records.forEach((record, i) => {
      if (record === undefined) return; // Deleted between keys() and get().
      const key = keys[i];
      if (key.startsWith(orderPrefix)) {
        if (isLinkOrder(record)) orders.set(key.slice(orderPrefix.length), record);
        else invalid++;
      } else if (key.startsWith(createPrefix)) {
        if (!isPending(record, key.slice(createPrefix.length))) invalid++;
        else if (!only || record.link.goalId === only) creates.push(record);
      } else if (key.startsWith(autoPrefix)) {
        const id = key.slice(autoPrefix.length);
        if (isAutoRule(record, id)) rules.set(id, record);
        else invalid++;
      } else if (key.startsWith(skipPrefix)) {
        const id = key.slice(skipPrefix.length);
        if (validId(id) && record === true) skips.add(id);
        else invalid++;
      } else if (key.startsWith(linkPrefix)) {
        const id = key.slice(linkPrefix.length);
        if (isLink(record, id)) {
          if (!only || only === record.goalId) links.set(id, record);
        } else {
          invalidLinks.add(id);
          if (record && typeof record === "object" && "goalId" in record && validId(record.goalId)) incomplete.add(record.goalId);
          invalid++;
        }
      } else {
        const id = key.slice(prefix.length);
        if (isStoredGoal(record, id)) goals.push(liveGoal(record));
        else if (deleting(record, id)) cleanup.push(id);
        else invalid++;
      }
    });
    const owners = new Set([...goals.map(g => g.id), ...cleanup]);
    for (const { goalId } of links.values()) {
      if (!owners.has(goalId)) {
        incomplete.add(goalId);
        invalid++;
      }
    }
    for (const [id, rule] of rules) {
      if (!owners.has(rule.goalId)) { rules.delete(id); invalid++; }
    }
    return { goals, invalid, incomplete, cleanup, links, orders, rules, skips, invalidLinks, creates };
  }

  async function stored(id: string): Promise<StoredGoal | undefined> {
    const record = await storage.get(prefix + id);
    if (record === undefined) return undefined;
    return isStoredGoal(record, id) ? record : fail("conflict");
  }

  async function get(id: string): Promise<Goal | undefined> {
    const record = await stored(id);
    return record && liveGoal(record);
  }

  async function checkNoCreate(goalId: string) {
    const keys = (await storage.keys()).filter(key => key.startsWith(createPrefix));
    for (const key of keys) {
      const item = await storage.get(key);
      if (isPending(item, key.slice(createPrefix.length)) && item.link.goalId === goalId) fail("unfinished");
    }
  }

  // Serialize this page's writes. The SDK offers no cross-device compare-and-swap.
  let pending = Promise.resolve();
  let retryAt = 0;
  function write<T>(operation: () => Promise<T>) {
    const result = pending.then(async () => {
      if (Date.now() < retryAt) fail("too_fast");
      try {
        return await operation();
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "too_fast") {
          retryAt = Date.now() + 2000;
        }
        throw error;
      }
    });
    pending = result.then(() => {}, () => {});
    return result;
  }

  function save(next: Goal, previous?: Goal) {
    return write(async () => {
      checked(next);
      if (previous && (previous.id !== next.id || previous.createdAt !== next.createdAt)) fail("conflict");
      const raw = await stored(next.id);
      const current = raw && liveGoal(raw);
      if (current && same(current, next)) return; // Retry after a lost acknowledgement.
      if (!current && previous) fail("not_found");
      if (current && (!previous || !same(current, previous))) fail("conflict");
      if (next.summary && !current?.summary) {
        await checkNoCreate(next.id);
        if (!same(await stored(next.id), raw)) fail("conflict");
      }
      // Only a first explicit change to an old archive needs a backup. Keep the
      // original counts out of live progress, and never duplicate notes or tasks.
      if (raw && raw.archivedAt !== null) {
        const { id, archivedAt, status, summary } = raw;
        const key = `legacy:${id}:${archivedAt}`;
        const backup: LegacySnapshot = { version: 1, id, archivedAt, status, summary };
        const prior = await storage.get(key);
        if (prior === undefined) await storage.set(key, backup);
        else if (!same(prior, backup)) fail("conflict");
        if (!same(await stored(id), raw)) fail("conflict");
      }
      await storage.set(prefix + next.id, next);
    });
  }

  async function linkTarget(goalId: string) {
    const parent = await get(goalId);
    if (!parent || parent.summary) fail("conflict");
    return parent;
  }

  function saveLink(next: Link, previous?: Link, expected?: { parent: Goal; task: TaskView }) {
    return write(async () => {
      if (!isLink(next, next.taskId) || (previous && !isLink(previous, next.taskId))) fail("invalid");
      const { taskId, goalId } = next;
      const task = await readTask?.(taskId);
      if (!task || task.id !== taskId) fail("unavailable");
      const parent = await linkTarget(goalId);
      if (expected && (!same(parent, expected.parent) || !same(linkState(task), linkState(expected.task)))) fail("conflict");
      const key = linkPrefix + taskId;
      const current = await storage.get(key);
      if (isLink(current, taskId) && samePosition(current, next) && (!expected || same(current, next))) return;
      if (!same(current, previous)) fail("conflict");
      // Changing goals replaces a single position, never an unlink followed by a link.
      await storage.set(key, next);
    });
  }

  function unlink(previous: Link, deletion?: { task: TaskView; apply: Nt["apply"] }) {
    return write(async () => {
      const { taskId } = previous;
      if (!isLink(previous, taskId)) fail("invalid");
      const key = linkPrefix + taskId;
      if (deletion) {
        // Native tasks and plugin storage cannot share a transaction. Delete
        // first so a refused native write never silently drops the link.
        const task = await readTask?.(taskId, true);
        if (!task || task.restricted) fail("unavailable");
        if (task.id !== taskId || !same(task, deletion.task) || !same(await storage.get(key), previous)) fail("conflict");
        await deletion.apply([{ op: "task.delete", id: taskId }]);
      }
      // Recheck after the host call: another device may have moved the link.
      const current = await storage.get(key);
      if (current === undefined) return;
      if (!same(current, previous)) fail("conflict");
      await storage.remove(key);
    });
  }

  // One write per drop. Never renumber links, change their ownership or touch native task order.
  function saveOrder(goalId: string, links: Link[], previous?: LinkOrder) {
    return write(async () => {
      const next: LinkOrder = links.map(link => [link.taskId, link.linkedAt]);
      if (!isLinkOrder(next) || links.some(link => link.goalId !== goalId)) fail("invalid");
      const current = await Promise.all(links.map(link => storage.get(linkPrefix + link.taskId)));
      if (!same(current, links)) fail("conflict");
      await linkTarget(goalId);
      const key = orderPrefix + goalId;
      const saved = await storage.get(key);
      if (same(saved, next)) return;
      if (!same(saved, previous)) fail("conflict");
      await storage.set(key, next);
    });
  }

  function saveRule(rule: AutoRule, previous?: AutoRule) {
    return write(async () => {
      if (!isAutoRule(rule, rule.goalId)) fail("invalid");
      await linkTarget(rule.goalId);
      const key = autoPrefix + rule.goalId;
      const current = await storage.get(key);
      if (isAutoRule(current, rule.goalId) && same(current, rule)) return;
      if (!same(current, previous)) fail("conflict");
      await storage.set(key, rule);
    });
  }

  function removeRule(goalId: string, previous?: AutoRule) {
    return write(async () => {
      if (!validId(goalId)) fail("invalid");
      const key = autoPrefix + goalId;
      const current = await storage.get(key);
      if (current === undefined) return;
      if (!isAutoRule(current, goalId) || (previous && !same(current, previous))) fail("conflict");
      await storage.remove(key);
    });
  }

  // Written before unlinking so an interrupted unlink can never cause the
  // background pass to add the task straight back.
  function setSkip(taskId: string) {
    return write(async () => {
      if (!validId(taskId)) fail("invalid");
      const key = skipPrefix + taskId;
      if (same(await storage.get(key), true)) return;
      await storage.set(key, true);
    });
  }

  function clearSkip(taskId: string) {
    return write(async () => {
      if (!validId(taskId)) fail("invalid");
      const key = skipPrefix + taskId;
      if (await storage.get(key) === undefined) return;
      await storage.remove(key);
    });
  }

  // Check ownership before marking a goal for deletion.
  async function ownedRecords(id: string) {
    const orderKey = orderPrefix + id;
    const autoKey = autoPrefix + id;
    const legacyPrefix = `legacy:${id}:`;
    const keys = (await storage.keys()).filter(key =>
      key.startsWith(linkPrefix) || key === orderKey || key === autoKey || key.startsWith(legacyPrefix));
    const rows = await Promise.all(keys.map(key => storage.get(key)));
    const records = new Map<string, Json>();
    rows.forEach((row, i) => {
      const key = keys[i];
      if (key.startsWith(legacyPrefix)) {
        if (row === undefined) return;
        if (!validBackup(row, id, key)) fail("conflict");
        records.set(key, row);
        return;
      }
      if (key === orderKey) {
        if (row === undefined) return;
        if (!isLinkOrder(row)) fail("conflict");
        records.set(key, row);
        return;
      }
      if (key === autoKey) {
        if (row === undefined) return;
        if (!isAutoRule(row, id)) fail("conflict");
        records.set(key, row);
        return;
      }
      if (!row || typeof row !== "object" || !("goalId" in row) || row.goalId !== id) return;
      if (!isLink(row, key.slice(linkPrefix.length))) fail("conflict");
      records.set(key, row);
    });
    return records;
  }

  // Keep the tombstone until all owned keys have gone. Never write on a data event;
  // a user can explicitly continue even after leaving and reloading the page.
  async function finishRemoval(id: string) {
    if (!deleting(await storage.get(prefix + id), id)) fail("conflict");
    for (const [key, row] of await ownedRecords(id)) {
      if (!same(await storage.get(key), row)) fail("conflict");
      await storage.remove(key);
    }
    if (!deleting(await storage.get(prefix + id), id)) fail("conflict");
    await storage.remove(prefix + id);
  }

  function remove(previous: Goal) {
    return write(async () => {
      const raw = await stored(previous.id);
      if (!raw) fail("not_found");
      if (!same(liveGoal(raw), previous)) fail("conflict");
      await checkNoCreate(previous.id);
      const owned = await ownedRecords(previous.id);
      if (!same(await stored(previous.id), raw)) fail("conflict");
      if (!owned.size) return storage.remove(prefix + previous.id);
      await storage.set(prefix + previous.id, { version: 3, id: previous.id, deleting: true });
      await finishRemoval(previous.id);
    });
  }

  return { list, get, save, remove, saveLink, saveOrder, unlink, linkTarget, checkNoCreate,
    saveRule, removeRule, setSkip, clearSkip,
    retryRemoval: (id: string) => write(() => finishRemoval(id)) };
}
