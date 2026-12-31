import type { FolderColor, FolderIcon, Json, Nt } from "@nexttodo/plugin";
import { canCount, createPrefix, isLink, isPending, linkState, samePosition, validId, type Link, type PendingCreate, type TaskView } from "./links.ts";
import { evaluate, validMode, type Evaluation, type Inputs, type Mode, type Score } from "./progress.ts";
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
  progress?: Mode;
};

type Summary = {
  at: number;
  evaluation: Evaluation;
  legacy?: { result: string; basis: string };
  historical?: true;
};
export type Goal = GoalFields & {
  id: string;
  version: 2;
  status: "active" | "paused" | "completed";
  archivedAt: number | null;
  progress: Mode;
  createdAt: number;
  updatedAt: number;
  summary: Summary | null;
  // An opaque backup from older versions, never a source of live progress.
  previousTracking?: { progress: Json; summary: Json; allocationChange?: Json };
};
export type Transition = "pause" | "resume" | "archive" | "restore";
// The language travels with the choice so devices in different locales don't fight over the card.
export const focusKey = "focus:card";
export type Focus = { version: 1; goalId: string; language: "zh" | "en" };
export function isFocus(value: unknown): value is Focus {
  const f = value as Focus;
  return !!f && f.version === 1 && validId(f.goalId) && (f.language === "zh" || f.language === "en") && Object.keys(f).length === 3;
}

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

function validScore(score: Score) {
  if (!score || typeof score.achieved !== "boolean") return false;
  if (score.state === "unset" || score.state === "incomplete") {
    return score.ratio === null && score.percent === null && score.current === null && score.total === null && !score.achieved;
  }
  const { ratio, percent } = score;
  return score.state === "ready" && ratio !== null && ratio >= 0 && ratio <= 1 && Number.isFinite(ratio) &&
    percent !== null && Number.isInteger(percent) && percent >= 0 && percent <= 100 && (percent === 100) === score.achieved &&
    (ratio === 1) === score.achieved && Number.isFinite(score.current) && Number.isFinite(score.total);
}

function validSummary(goal: Goal) {
  const { summary, status, archivedAt } = goal;
  if (status !== "completed" && archivedAt === null) return summary === null;
  if (!summary || !timestamp(summary.at) || summary.at < goal.createdAt || summary.at > (archivedAt ?? goal.updatedAt)) return false;
  const { evaluation, legacy, historical } = summary;
  if (!evaluation || !validScore(evaluation.score) || "results" in summary || "parts" in evaluation || "period" in evaluation.score) return false;
  if (legacy !== undefined) return !!legacy && status === "completed" && typeof legacy.result === "string" && !!legacy.result.trim() &&
    typeof legacy.basis === "string" && !!legacy.basis.trim() && historical === undefined;
  if (historical !== undefined && (historical !== true || !goal.previousTracking?.summary)) return false;
  return status === "completed" ? evaluation.score.achieved : summary.at === archivedAt;
}

function isGoal(value: unknown, id: string): value is Goal {
  if (!value || typeof value !== "object" || Array.isArray(value) || "copying" in value || "deleting" in value || "allocationChange" in value) return false;
  const goal = value as Goal;
  const { version, description, color, icon, createdAt, updatedAt, archivedAt, status } = goal;
  if (version !== 2 || !validMode(goal.progress) || !validId(id) || goal.id !== id || validate(goal)) return false;
  if (goal.evenPace !== undefined && typeof goal.evenPace !== "boolean") return false;
  if (typeof description !== "string" || (icon !== null && !icons.has(icon))) return false;
  if (color !== null && !colors.has(color) && !(typeof color === "string" && /^#[a-f\d]{6}$/i.test(color))) return false;
  if (!timestamp(createdAt) || !timestamp(updatedAt) || updatedAt < createdAt) return false;
  if (archivedAt !== null && (!timestamp(archivedAt) || archivedAt < createdAt || archivedAt > updatedAt)) return false;
  return (status === "active" || status === "paused" || status === "completed") && validSummary(goal);
}

// Recognize retired storage envelopes only at this boundary. Never load their
// records, execute their rules or write anything merely because a page opened.
export function formerDefinition(value: Json) {
  if (value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  switch (value.kind) {
    case "results": return value.weights === undefined || !!value.weights && typeof value.weights === "object" && !Array.isArray(value.weights);
    case "frequency": return Number.isSafeInteger(value.target) && (value.by === "times" || value.by === "days") &&
      !!value.period && typeof value.period === "object" && !Array.isArray(value.period);
    case "sum": case "latest": return Number.isFinite(value.start) && Number.isFinite(value.target) &&
      typeof value.unit === "string" && !!value.unit.trim();
    default: return false;
  }
}

export function decodeGoal(value: unknown, id: string): Goal | undefined {
  if (isGoal(value, id)) return value;
  if (!value || typeof value !== "object" || Array.isArray(value) || "previousTracking" in value) return;
  const { progress, summary, allocationChange, ...old } = value as Record<string, Json>;
  const converted = { ...old, version: 2, progress: { kind: "tasks" }, summary: null } as Goal;
  if (old.version === 1) {
    if (progress !== null || (old.status === "completed" ? !summary : summary !== null)) return;
    const snapshot = { evaluation: evaluate(converted.progress) };
    if (summary) {
      const legacy = summary as { completedAt: number; result: string; basis: string };
      converted.summary = { ...snapshot, at: legacy.completedAt, legacy: { result: legacy.result, basis: legacy.basis } };
    } else if (converted.archivedAt !== null) converted.summary = { ...snapshot, at: converted.archivedAt };
  } else if (old.version === 2) {
    const tasks = validMode(progress);
    if (!tasks && !formerDefinition(progress)) return;
    if (summary !== null) {
      const frozen = summary as Summary & { results: unknown[]; evaluation: Evaluation & { parts: Score[] } };
      if (!Array.isArray(frozen?.results) || !Array.isArray(frozen.evaluation?.parts) ||
          frozen.results.length !== frozen.evaluation.parts.length || !frozen.evaluation.parts.every(validScore) ||
          !validScore(frozen.evaluation.score) || (tasks && frozen.results.length)) return;
      const { state, current, total, achieved, ratio, percent } = frozen.evaluation.score;
      converted.summary = { at: frozen.at, evaluation: { score: { state, current, total, achieved, ratio, percent } } };
      if (frozen.legacy !== undefined) {
        if (progress !== null) return;
        converted.summary.legacy = frozen.legacy;
      } else if (!tasks) {
        if (progress === null && old.status === "completed") return;
        converted.summary.historical = true;
      }
    }
  } else return;
  if (allocationChange !== undefined && (!progress || typeof progress !== "object" || !("kind" in progress) || progress.kind !== "results")) return;
  if (!validMode(progress) && (progress !== null || summary !== null)) {
    converted.previousTracking = { progress, summary, ...(allocationChange === undefined ? {} : { allocationChange }) };
  }
  return isGoal(converted, id) ? converted : undefined;
}

function checked(goal: Goal): Goal {
  if (!isGoal(goal, goal.id)) fail("invalid");
  return goal;
}

// A form may have been populated from a complete Goal. Never spread its lifecycle fields.
function editable({ name, description, start, due, icon, color, evenPace, progress }: GoalFields) {
  if (progress !== undefined && !validMode(progress)) fail("invalid");
  return { name: name.trim(), description, start, due, icon, color, ...(evenPace === undefined ? {} : { evenPace }) };
}

export function createGoal(id: string, fields: GoalFields, now: number): Goal {
  return checked({ ...editable(fields), id, version: 2, status: "active", archivedAt: null,
    createdAt: now, updatedAt: now, progress: { kind: "tasks" }, summary: null });
}

export function editGoal(goal: Goal, fields: GoalFields, now: number): Goal {
  if (goal.archivedAt !== null || goal.status === "completed") fail("conflict");
  return checked({ ...goal, ...editable(fields), updatedAt: Math.max(now, goal.updatedAt) });
}

export function progressOf(goal: Goal, inputs: Inputs = {}): Summary {
  return goal.summary ?? { evaluation: evaluate(goal.progress, inputs), at: goal.updatedAt };
}

function snapshot(goal: Goal, inputs: Inputs, at: number): Summary {
  const { evaluation } = progressOf(goal, inputs);
  if (evaluation.score.state === "incomplete") fail("conflict");
  // Keep only the aggregate, never the source tasks.
  return { evaluation, at };
}

export function transition(goal: Goal, action: Transition, now: number, inputs: Inputs = {}): Goal {
  const updatedAt = Math.max(now, goal.updatedAt);
  if (goal.archivedAt !== null) {
    if (action !== "restore") fail("conflict");
    return checked({ ...goal, archivedAt: null, updatedAt, summary: goal.status === "completed" ? goal.summary : null });
  }
  if (action === "archive") {
    const summary = goal.summary ?? snapshot(goal, inputs, updatedAt);
    return checked({ ...goal, archivedAt: updatedAt, updatedAt, summary });
  }
  if (action === "pause" && goal.status === "active") return checked({ ...goal, status: "paused", updatedAt });
  if (action === "resume" && goal.status === "paused") return checked({ ...goal, status: "active", updatedAt });
  fail("conflict");
}

export function completeGoal(goal: Goal, now: number, inputs: Inputs = {}): Goal {
  if (goal.status !== "active" || goal.archivedAt !== null) fail("conflict");
  const updatedAt = Math.max(now, goal.updatedAt);
  const summary = snapshot(goal, inputs, updatedAt);
  if (!summary.evaluation.score.achieved) fail("conflict");
  return checked({ ...goal, status: "completed", updatedAt, summary });
}

export function reopenGoal(goal: Goal, now: number): Goal {
  if (goal.status !== "completed" || goal.archivedAt !== null) fail("conflict");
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
  return validId(id) && same(value, { id, version: 2, deleting: true });
}

export function goalStore(storage: Nt["storage"], readTask?: (id: string) => Promise<TaskView | undefined>) {
  const prefix = "goal:";
  const linkPrefix = "link:";
  async function list(actionsOnly = false, detailTask?: string, includeFocus = false) {
    // An unlinked detail costs one lookup. A linked one only needs the owner
    // and its task references. Link and journal keys do not encode the owner.
    const position = detailTask && await storage.get(linkPrefix + detailTask);
    const only = detailTask && isLink(position, detailTask) ? position.goalId : undefined;
    const allKeys = detailTask !== undefined && !only ? [] : await storage.keys();
    const choice = includeFocus && allKeys.includes(focusKey) ? await storage.get(focusKey) : undefined;
    const focus = isFocus(choice) ? choice : undefined;
    const hasTemplates = allKeys.some(key => key.startsWith("template:"));
    const keys = allKeys.filter(key => (only ? key === prefix + only : key.startsWith(prefix)) || key.startsWith(linkPrefix) ||
      (!actionsOnly && key.startsWith(createPrefix)));
    const records = await Promise.all(keys.map(key => storage.get(key)));
    const goals: Goal[] = [];
    const links = new Map<string, Link>();
    const creates: PendingCreate[] = [];
    const invalidLinks = new Set<string>();
    const incomplete = new Set<string>();
    const cleanup: string[] = [];
    let invalid = choice !== undefined && !focus ? 1 : 0;
    records.forEach((record, i) => {
      if (record === undefined) return; // Deleted between keys() and get().
      const key = keys[i];
      if (key.startsWith(createPrefix)) {
        if (!isPending(record, key.slice(createPrefix.length))) invalid++;
        else if (!only || record.link.goalId === only) creates.push(record);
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
        const goal = decodeGoal(record, id);
        if (goal) goals.push(goal);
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
    return { goals, invalid, incomplete, cleanup, links, invalidLinks, creates, hasTemplates, ...(includeFocus && { focus }) };
  }

  async function get(id: string): Promise<Goal | undefined> {
    const record = await storage.get(prefix + id);
    if (record === undefined) return undefined;
    return decodeGoal(record, id) ?? fail("conflict");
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
      const current = await get(next.id);
      if (current && same(current, next)) return; // Retry after a lost acknowledgement.
      if (!current && previous) fail("not_found");
      if (current && (!previous || !same(current, previous))) fail("conflict");
      if (!same(current?.previousTracking, next.previousTracking)) fail("conflict");
      if (next.summary && !current?.summary) {
        await checkNoCreate(next.id);
        if (!same(await get(next.id), current)) fail("conflict");
      }
      await storage.set(prefix + next.id, next);
    });
  }

  async function linkTarget(goalId: string) {
    const parent = await get(goalId);
    if (!parent || parent.summary) fail("conflict");
    return { parent };
  }

  function saveLink(next: Link, previous?: Link, expected?: { parent: Goal; task: TaskView }) {
    return write(async () => {
      if (!isLink(next, next.taskId) || (previous && !isLink(previous, next.taskId))) fail("invalid");
      if (next.resultId !== null) fail("conflict");
      const { taskId, goalId } = next;
      const task = await readTask?.(taskId);
      if (!task || task.id !== taskId) fail("unavailable");
      const { parent } = await linkTarget(goalId);
      if (expected && (!same(parent, expected.parent) || !same(linkState(task), linkState(expected.task)))) fail("conflict");
      if (next.role === "count" && !canCount(parent, task)) fail("conflict");
      const key = linkPrefix + taskId;
      const current = await storage.get(key);
      if (isLink(current, taskId) && samePosition(current, next) && (!expected || same(current, next))) return;
      if (!same(current, previous)) fail("conflict");
      // Changing goals replaces a single position, never an unlink followed by a link.
      await storage.set(key, next);
    });
  }

  function unlink(previous: Link) {
    return write(async () => {
      if (!isLink(previous, previous.taskId)) fail("invalid");
      const key = linkPrefix + previous.taskId;
      const current = await storage.get(key);
      if (current === undefined) return;
      if (!same(current, previous)) fail("conflict");
      await storage.remove(key);
    });
  }

  function setFocus(goal: Goal, previous: Focus | undefined, language: Focus["language"] | null) {
    return write(async () => {
      const next: Focus | undefined = language ? { version: 1, goalId: goal.id, language } : undefined;
      if (next && (!isFocus(next) || goal.summary || goal.status !== "active" || !same(await get(goal.id), goal))) fail("conflict");
      if (!next && previous?.goalId !== goal.id) fail("conflict");
      const actual = await storage.get(focusKey);
      if (same(actual, next)) return;
      if (!same(actual, previous)) fail("conflict");
      try {
        if (next) await storage.set(focusKey, next);
        else await storage.remove(focusKey);
      } catch (error) {
        if (!same(await storage.get(focusKey), next)) throw error;
      }
    });
  }

  // Only an explicit whole-goal deletion touches old, otherwise opaque records.
  // Check ownership and schema version before writing the deletion marker.
  async function ownedRecords(id: string) {
    const keys = (await storage.keys()).filter(key => key.startsWith(linkPrefix) ||
      key.startsWith(`result:${id}:`) || key.startsWith(`entry:${id}:`) || key === focusKey);
    const rows = await Promise.all(keys.map(key => storage.get(key)));
    const records = new Map<string, Json>();
    rows.forEach((row, i) => {
      const key = keys[i];
      if (key === focusKey) {
        if (!isFocus(row) || row.goalId !== id) return;
      } else if (key.startsWith(linkPrefix)) {
        if (!row || typeof row !== "object" || !("goalId" in row) || row.goalId !== id) return;
        if (!isLink(row, key.slice(linkPrefix.length))) fail("conflict");
      } else if (!row || typeof row !== "object" || !("goalId" in row) || row.goalId !== id || row.version !== 1 ||
          !validId(row.id) || row.id !== key.split(":").slice(2).join(":")) fail("conflict");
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
      const current = await get(previous.id);
      if (!current) fail("not_found");
      if (!same(current, previous)) fail("conflict");
      await checkNoCreate(previous.id);
      const owned = await ownedRecords(previous.id);
      if (!same(await get(previous.id), previous)) fail("conflict");
      if (!owned.size) return storage.remove(prefix + previous.id);
      await storage.set(prefix + previous.id, { version: 2, id: previous.id, deleting: true });
      await finishRemoval(previous.id);
    });
  }

  return { list, get, save, remove, setFocus, saveLink, unlink, linkTarget, checkNoCreate,
    retryRemoval: (id: string) => write(() => finishRemoval(id)) };
}
