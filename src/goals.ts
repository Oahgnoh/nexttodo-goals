import type { FolderColor, FolderIcon, Nt } from "@nexttodo/plugin";

export type GoalFields = {
  name: string;
  description: string;
  start: string | null;
  due: string | null;
  icon: FolderIcon | null;
  color: FolderColor | null;
};

type Summary = { completedAt: number; result: string; basis: string };
export type Goal = GoalFields & {
  id: string;
  version: 1;
  status: "active" | "paused" | "completed";
  archivedAt: number | null;
  progress: null; // No measurement has been configured. This is not a zero score.
  createdAt: number;
  updatedAt: number;
  summary: Summary | null;
};
export type Transition = "pause" | "resume" | "archive" | "restore";

function fail(code: "invalid" | "conflict" | "not_found" | "too_fast"): never {
  throw Object.assign(new Error(code), { code });
}

function validDay(value: string | null) {
  if (value === null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && day > 0 && day <= days[month - 1];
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
  return Number.isSafeInteger(value) && value >= 0;
}

function isGoal(value: unknown, id: string): value is Goal {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const goal = value as Goal;
  const { version, description, color, icon, createdAt, updatedAt, archivedAt, status, summary } = goal;
  if (version !== 1 || goal.progress !== null || typeof id !== "string" || !id.trim() || goal.id !== id || validate(goal)) return false;
  if (typeof description !== "string" || (icon !== null && !icons.has(icon))) return false;
  if (color !== null && !colors.has(color) && !(typeof color === "string" && /^#[a-f\d]{6}$/i.test(color))) return false;
  if (!timestamp(createdAt) || !timestamp(updatedAt) || updatedAt < createdAt) return false;
  if (archivedAt !== null && (!timestamp(archivedAt) || archivedAt < createdAt || archivedAt > updatedAt)) return false;
  if (status !== "completed") return (status === "active" || status === "paused") && summary === null;
  return !!summary && timestamp(summary.completedAt) && summary.completedAt >= createdAt &&
    summary.completedAt <= (archivedAt ?? updatedAt) && typeof summary.result === "string" && !!summary.result.trim() &&
    typeof summary.basis === "string" && !!summary.basis.trim();
}

function checked(goal: Goal): Goal {
  if (!isGoal(goal, goal.id)) fail("invalid");
  return goal;
}

// A form may have been populated from a complete Goal. Never spread its lifecycle fields.
function editable({ name, description, start, due, icon, color }: GoalFields): GoalFields {
  return { name: name.trim(), description, start, due, icon, color };
}

export function createGoal(id: string, fields: GoalFields, now: number): Goal {
  return checked({ ...editable(fields), id, version: 1, status: "active", archivedAt: null,
    createdAt: now, updatedAt: now, progress: null, summary: null });
}

export function editGoal(goal: Goal, fields: GoalFields, now: number): Goal {
  if (goal.archivedAt !== null || goal.status === "completed") fail("conflict");
  return checked({ ...goal, ...editable(fields), updatedAt: Math.max(now, goal.updatedAt) });
}

export function transition(goal: Goal, action: Transition, now: number): Goal {
  const updatedAt = Math.max(now, goal.updatedAt);
  if (goal.archivedAt !== null) {
    if (action !== "restore") fail("conflict");
    return checked({ ...goal, archivedAt: null, updatedAt });
  }
  if (action === "archive") return checked({ ...goal, archivedAt: updatedAt, updatedAt });
  if (action === "pause" && goal.status === "active") return checked({ ...goal, status: "paused", updatedAt });
  if (action === "resume" && goal.status === "paused") return checked({ ...goal, status: "active", updatedAt });
  fail("conflict");
}

export function completeGoal(goal: Goal, { result, basis }: Omit<Summary, "completedAt">, now: number): Goal {
  if (goal.status !== "active" || goal.archivedAt !== null) fail("conflict");
  const updatedAt = Math.max(now, goal.updatedAt);
  return checked({ ...goal, status: "completed", updatedAt, summary: { completedAt: updatedAt, result, basis } });
}

export function reopenGoal(goal: Goal, now: number): Goal {
  if (goal.status !== "completed" || goal.archivedAt !== null) fail("conflict");
  return checked({ ...goal, status: "active", summary: null, updatedAt: Math.max(now, goal.updatedAt) });
}

// A host may reorder object keys. Compare values, not serialized JSON or timestamps alone.
function same(a: Goal, b: Goal): boolean {
  return Object.keys(a).length === Object.keys(b).length && (Object.keys(a) as (keyof Goal)[]).every((key) =>
    key === "summary" ? a.summary?.completedAt === b.summary?.completedAt &&
      a.summary?.result === b.summary?.result && a.summary?.basis === b.summary?.basis : a[key] === b[key]);
}

export function goalStore(storage: Nt["storage"]) {
  const prefix = "goal:";
  async function list() {
    const keys = (await storage.keys()).filter((key) => key.startsWith(prefix));
    const records = await Promise.all(keys.map((key) => storage.get(key)));
    const goals: Goal[] = [];
    let invalid = 0;
    records.forEach((record, i) => {
      if (record === undefined) return; // Deleted between keys() and get().
      if (isGoal(record, keys[i].slice(prefix.length))) goals.push(record);
      else invalid++;
    });
    return { goals, invalid };
  }

  async function get(id: string): Promise<Goal | undefined> {
    const record = await storage.get(prefix + id);
    if (record === undefined) return undefined;
    if (!isGoal(record, id)) fail("conflict");
    return record;
  }

  // Serialize this page's writes. The SDK offers no cross-device compare-and-swap.
  let pending = Promise.resolve();
  let retryAt = 0;
  function write(operation: () => Promise<void>) {
    const result = pending.then(async () => {
      if (Date.now() < retryAt) fail("too_fast");
      try {
        await operation();
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "too_fast") {
          retryAt = Date.now() + 2000;
        }
        throw error;
      }
    });
    pending = result.catch(() => {});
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
      await storage.set(prefix + next.id, next);
    });
  }

  function remove(previous: Goal) {
    return write(async () => {
      const current = await get(previous.id);
      if (!current) fail("not_found");
      if (!same(current, previous)) fail("conflict");
      await storage.remove(prefix + previous.id);
    });
  }

  return { list, get, save, remove };
}
