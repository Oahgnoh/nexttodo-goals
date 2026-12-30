import type { FolderColor, FolderIcon, Nt } from "@nexttodo/plugin";
import { canCount, createPrefix, isLink, isPending, linkState, samePosition, validId, type Link, type PendingCreate, type TaskView } from "./links.ts";
import { evaluate, measure, validMode, validResultMode, type Evaluation, type Inputs, type Mode, type Result, type ResultMode, type Score } from "./progress.ts";
import { groupEntries, isNumeric, newestFirst, type Entry } from "./entries.ts";
import { validDay } from "./periods.ts";
import { matchesWeights, type ResultsMode } from "./weights.ts";
export { validDay } from "./periods.ts";

export type GoalFields = {
  name: string;
  description: string;
  start: string | null;
  due: string | null;
  icon: FolderIcon | null;
  color: FolderColor | null;
  evenPace?: boolean;
  progress?: Mode | null;
};

type Summary = {
  at: number;
  results: Result[];
  evaluation: Evaluation;
  legacy?: { result: string; basis: string };
};
export type Goal = GoalFields & {
  id: string;
  version: 2;
  status: "active" | "paused" | "completed";
  archivedAt: number | null;
  progress: Mode | null;
  createdAt: number;
  updatedAt: number;
  summary: Summary | null;
};
export type Transition = "pause" | "resume" | "archive" | "restore";
// A single, opt-in choice, not a flag on every goal. The language travels
// with the choice so devices in different locales don't fight over the card.
export const focusKey = "focus:card";
export type Focus = { version: 1; goalId: string; language: "zh" | "en" };
export function isFocus(value: unknown): value is Focus {
  const f = value as Focus;
  return !!f && f.version === 1 && validId(f.goalId) && (f.language === "zh" || f.language === "en") && Object.keys(f).length === 3;
}

export type RosterEdit = { add: Result } | { remove: Result; entries: Entry[] };

// nt.storage has no multi-key transaction. During a roster edit a single goal
// temporarily holds both allocations. The result key (or deletion marker) is
// the commit point, so either side of an interruption has a usable allocation.
type StagedGoal = Goal & { allocationChange?: {
  id: string; adding: boolean; mode: ResultsMode; at: number;
} };

function fail(code: "invalid" | "conflict" | "not_found" | "too_fast" | "linked" | "unavailable" | "unfinished"): never {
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

export function isResult(value: unknown, owner: string, id: string): value is Result {
  if (!value || typeof value !== "object") return false;
  const r = value as Result;
  return validId(owner) && validId(id) && r.version === 1 && r.goalId === owner && r.id === id &&
    typeof r.title === "string" && !!r.title.trim() && Number.isFinite(r.order) && validDay(r.due) && validResultMode(r.progress);
}

function validScore(score: Score) {
  if (!score || typeof score.achieved !== "boolean") return false;
  if (score.period !== undefined) {
    const p = score.period;
    if (!p || score.state !== "ready" || !p.from || !p.to || !validDay(p.from) || !validDay(p.to) || p.from > p.to ||
        !Number.isFinite(p.current) || p.current < 0 || !Number.isFinite(p.total) || p.total <= 0 || typeof p.achieved !== "boolean") return false;
  }
  if (score.state === "unset" || score.state === "incomplete") {
    return score.ratio === null && score.percent === null && score.current === null && score.total === null && !score.achieved;
  }
  const { ratio, percent } = score;
  return score.state === "ready" && ratio !== null && ratio >= 0 && ratio <= 1 && Number.isFinite(ratio) &&
    percent !== null && Number.isInteger(percent) && percent >= 0 && percent <= 100 && (percent === 100) === score.achieved &&
    (ratio === 1) === score.achieved && Number.isFinite(score.current) && Number.isFinite(score.total);
}

function validSummary(goal: Goal) {
  const { summary, status, archivedAt, progress } = goal;
  if (status !== "completed" && archivedAt === null) return summary === null;
  if (!summary || !timestamp(summary.at) || summary.at < goal.createdAt || summary.at > (archivedAt ?? goal.updatedAt)) return false;
  const { evaluation, results, legacy } = summary;
  if (!evaluation || !Array.isArray(results) || !Array.isArray(evaluation.parts) || results.length !== evaluation.parts.length ||
      !validScore(evaluation.score) || !evaluation.parts.every(validScore)) return false;
  if (results.length && progress?.kind !== "results") return false;
  if (!results.every(r => isResult(r, goal.id, r?.id)) || new Set(results.map(r => r.id)).size !== results.length) return false;
  if (legacy) return progress === null && status === "completed" && typeof legacy.result === "string" && !!legacy.result.trim() &&
    typeof legacy.basis === "string" && !!legacy.basis.trim();
  if (progress?.kind === "results") {
    if (!matchesWeights(progress, results)) return false;
    if (!results.length) return status !== "completed" && summary.at === archivedAt && evaluation.score.state === "unset";
    if (evaluation.score.total !== results.length || evaluation.score.current !== evaluation.parts.filter(p => p.achieved).length ||
        evaluation.score.achieved !== evaluation.parts.every(p => p.achieved)) return false;
  }
  return status === "completed" ? progress !== null && evaluation.score.achieved : summary.at === archivedAt;
}

function isGoal(value: unknown, id: string): value is Goal {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const goal = value as Goal;
  const { version, description, color, icon, createdAt, updatedAt, archivedAt, status } = goal;
  if (version !== 2 || (goal.progress !== null && !validMode(goal.progress)) || !validId(id) || goal.id !== id || validate(goal)) return false;
  if (goal.evenPace !== undefined && typeof goal.evenPace !== "boolean") return false;
  if (typeof description !== "string" || (icon !== null && !icons.has(icon))) return false;
  if (color !== null && !colors.has(color) && !(typeof color === "string" && /^#[a-f\d]{6}$/i.test(color))) return false;
  if (!timestamp(createdAt) || !timestamp(updatedAt) || updatedAt < createdAt) return false;
  if (archivedAt !== null && (!timestamp(archivedAt) || archivedAt < createdAt || archivedAt > updatedAt)) return false;
  return (status === "active" || status === "paused" || status === "completed") && validSummary(goal);
}

// Convert S02 only in memory. A successful explicit edit is the first v2 write.
export function decodeGoal(value: unknown, id: string): Goal | undefined {
  if (isGoal(value, id)) return value;
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1) return;
  const old = value as Omit<Goal, "version" | "summary"> & {
    version: 1; summary: { completedAt: number; result: string; basis: string } | null;
  };
  if (old.progress !== null || (old.status === "completed" ? !old.summary : old.summary !== null)) return;
  const snapshot = { results: [], evaluation: evaluate(null) };
  const summary = old.summary ? { ...snapshot, at: old.summary.completedAt,
    legacy: { result: old.summary.result, basis: old.summary.basis } } :
    old.archivedAt === null ? null : { ...snapshot, at: old.archivedAt };
  const converted = { ...old, version: 2, summary };
  return isGoal(converted, id) ? converted : undefined;
}

function checked(goal: Goal): Goal {
  if (!isGoal(goal, goal.id)) fail("invalid");
  return goal;
}

// A form may have been populated from a complete Goal. Never spread its lifecycle fields.
function editable({ name, description, start, due, icon, color, evenPace }: GoalFields): GoalFields {
  return { name: name.trim(), description, start, due, icon, color, ...(evenPace === undefined ? {} : { evenPace }) };
}

export function createGoal(id: string, fields: GoalFields, now: number): Goal {
  return checked({ ...editable(fields), id, version: 2, status: "active", archivedAt: null,
    createdAt: now, updatedAt: now, progress: fields.progress ?? null, summary: null });
}

function compatible(before: Mode | ResultMode | null, after: Mode | ResultMode | null) {
  if (!before) return true;
  if (before.kind !== after?.kind) return false;
  if (before.kind === "frequency") return after.kind === "frequency" && before.by === after.by;
  return !("unit" in before) || ("unit" in after && before.start === after.start && before.unit === after.unit);
}

export function editGoal(goal: Goal, fields: GoalFields, now: number): Goal {
  if (goal.archivedAt !== null || goal.status === "completed") fail("conflict");
  const progress = fields.progress === undefined ? goal.progress : fields.progress;
  if (!compatible(goal.progress, progress)) fail("conflict");
  return checked({ ...goal, ...editable(fields), progress, updatedAt: Math.max(now, goal.updatedAt) });
}

export function progressOf(goal: Goal, results: Result[], inputs: Inputs = {}): Summary {
  if (goal.summary) return goal.summary;
  if (results.some(r => goal.progress?.kind !== "results" || r.goalId !== goal.id)) fail("conflict");
  const evaluation = evaluate(goal.progress, results, inputs);
  return { results, evaluation, at: goal.updatedAt };
}

function snapshot(goal: Goal, results: Result[], inputs: Inputs, at: number): Summary {
  const view = progressOf(goal, results, inputs);
  if (view.evaluation.score.state === "incomplete") fail("conflict");
  // Keep only configuration and measured outcomes, never source tasks or entries.
  return structuredClone({ ...view, at });
}

export function transition(goal: Goal, action: Transition, now: number, results: Result[] = [], inputs: Inputs = {}): Goal {
  const updatedAt = Math.max(now, goal.updatedAt);
  if (goal.archivedAt !== null) {
    if (action !== "restore") fail("conflict");
    return checked({ ...goal, archivedAt: null, updatedAt, summary: goal.status === "completed" ? goal.summary : null });
  }
  if (action === "archive") {
    const summary = goal.summary ?? snapshot(goal, results, inputs, updatedAt);
    return checked({ ...goal, archivedAt: updatedAt, updatedAt, summary });
  }
  if (action === "pause" && goal.status === "active") return checked({ ...goal, status: "paused", updatedAt });
  if (action === "resume" && goal.status === "paused") return checked({ ...goal, status: "active", updatedAt });
  fail("conflict");
}

export function completeGoal(goal: Goal, results: Result[], now: number, inputs: Inputs = {}): Goal {
  if (goal.status !== "active" || goal.archivedAt !== null) fail("conflict");
  const updatedAt = Math.max(now, goal.updatedAt);
  const summary = snapshot(goal, results, inputs, updatedAt);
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

function compareResults(a: Result, b: Result) {
  return a.order - b.order || a.id.localeCompare(b.id);
}

// Change only the moved result. Use the gap on the far side of its neighbour.
export function reposition(results: Result[], index: number, step: -1 | 1): Result {
  const moving = results[index], target = results[index + step], beyond = results[index + 2 * step];
  if (!moving || !target || moving.goalId !== target.goalId) fail("conflict");
  const order = beyond ? (target.order + beyond.order) / 2 : target.order + step;
  if (order === target.order || order === beyond?.order) fail("conflict");
  return { ...moving, order };
}

const resultPrefix = (id: string) => `result:${id}:`;
const entryPrefix = (id: string) => `entry:${id}:`;
const entryKey = (entry: Entry) => entryPrefix(entry.goalId) + entry.id;

function isEntry(value: unknown, key: string): value is Entry {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 13) return false;
  const e = value as Entry;
  return e.version === 1 && validId(e.id) && validId(e.goalId) && entryKey(e) === key && key.length <= 200 &&
    (e.resultId === null || validId(e.resultId)) && Number.isFinite(e.value) &&
    (e.kind === "latest" || (e.kind === "sum" && e.value > 0)) && typeof e.day === "string" && validDay(e.day) &&
    typeof e.time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(e.time) && timestamp(e.at) &&
    typeof e.note === "string" && e.note.length <= 120 && typeof e.revoked === "boolean" &&
    timestamp(e.createdAt) && timestamp(e.updatedAt) && e.updatedAt >= e.createdAt;
}

function deletingResult(value: unknown, goalId: string, id: string) {
  return validId(goalId) && validId(id) && same(value, { version: 1, goalId, id, deleting: true });
}

function deleting(value: unknown, id: string) {
  return validId(id) && same(value, { id, version: 2, deleting: true });
}

function resolveAllocation(goal: StagedGoal, child: unknown): Goal | undefined {
  const { allocationChange: change, ...before } = goal;
  if (!change || goal.summary || goal.progress?.kind !== "results" || !goal.progress.weights ||
      !validId(change.id) || typeof change.adding !== "boolean" || !timestamp(change.at) || change.at < goal.updatedAt ||
      !validMode(change.mode) || change.mode.kind !== "results") return;
  const exists = isResult(child, goal.id, change.id);
  if (!exists && child !== undefined && !deletingResult(child, goal.id, change.id)) return;
  return exists === change.adding ? { ...before, progress: change.mode, updatedAt: change.at } : before;
}

export function goalStore(storage: Nt["storage"], readTask?: (id: string) => Promise<TaskView | undefined>) {
  const prefix = "goal:";
  const linkPrefix = "link:";
  async function list(actionsOnly = false, detailTask?: string, includeFocus = false, entryGoal?: string) {
    // An unlinked detail costs one lookup. Entry dialogs and linked panels need
    // the full goal, but no other goal's history. Journal keys lack the owner ID.
    const position = detailTask && await storage.get(linkPrefix + detailTask);
    const only = entryGoal ?? (detailTask && isLink(position, detailTask) ? position.goalId : undefined);
    const allKeys = detailTask !== undefined && !only ? [] : await storage.keys();
    const choice = includeFocus && allKeys.includes(focusKey) ? await storage.get(focusKey) : undefined;
    const focus = isFocus(choice) ? choice : undefined;
    const focusedEntries = actionsOnly && focus && entryPrefix(focus.goalId);
    const hasTemplates = allKeys.some(key => key.startsWith("template:"));
    const copies = new Map<string, string>();
    const keys = allKeys.filter(key => only
      ? key === prefix + only || key.startsWith(resultPrefix(only)) || key.startsWith(entryPrefix(only)) || key.startsWith(linkPrefix) ||
        key.startsWith(createPrefix)
      : key.startsWith(prefix) || key.startsWith("result:") || key.startsWith(linkPrefix) ||
        (focusedEntries && key.startsWith(focusedEntries)) ||
        (!actionsOnly && (key.startsWith(createPrefix) || key.startsWith("entry:"))));
    const records = await Promise.all(keys.map((key) => storage.get(key)));
    const goals: Goal[] = [];
    const results = new Map<string, Result[]>();
    const links = new Map<string, Link>();
    const creates: PendingCreate[] = [];
    const entries = new Map<string, Entry[]>();
    const resultCleanup: { goalId: string; id: string }[] = [];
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
        return;
      }
      if (key.startsWith(linkPrefix)) {
        const id = key.slice(linkPrefix.length);
        if (isLink(record, id)) {
          if (!only || only === record.goalId) links.set(id, record);
        } else {
          invalidLinks.add(id);
          if (typeof record === "object" && "goalId" in record && validId(record.goalId)) incomplete.add(record.goalId);
          invalid++;
        }
        return;
      }
      if (key.startsWith(prefix)) {
        const id = key.slice(prefix.length);
        // A new structure isn't a usable goal until the final parent write.
        // Only the explicit recovery dialog reads and validates the full plan.
        if (typeof record === "object" && "copying" in record && record.copying === true && record.version === 1 &&
            validId(id) && record.id === id && record.fields && typeof record.fields === "object" &&
            "name" in record.fields && typeof record.fields.name === "string") {
          copies.set(id, record.fields.name);
          return;
        }
        let goal: StagedGoal | undefined = decodeGoal(record, id);
        if (goal?.allocationChange !== undefined) {
          const index = keys.indexOf(resultPrefix(id) + goal.allocationChange?.id);
          goal = resolveAllocation(goal, records[index]);
        }
        if (goal) goals.push(goal);
        else if (deleting(record, id)) cleanup.push(id);
        else invalid++;
        return;
      }
      const owner = key.split(":")[1];
      if (key.startsWith("entry:")) {
        if (!isEntry(record, key)) {
          incomplete.add(owner);
          invalid++;
          return;
        }
        const rows = entries.get(owner) ?? [];
        rows.push(record);
        entries.set(owner, rows);
        return;
      }
      const id = key.slice(resultPrefix(owner).length);
      if (deletingResult(record, owner, id)) {
        resultCleanup.push({ goalId: owner, id });
        incomplete.add(owner);
        return;
      }
      if (!isResult(record, owner, id)) {
        incomplete.add(owner);
        invalid++;
        return;
      }
      const group = results.get(owner) ?? [];
      group.push(record);
      results.set(owner, group);
    });
    const parents = new Set(goals.filter(g => g.progress?.kind === "results").map(g => g.id));
    for (const [owner, group] of results) {
      if (parents.has(owner)) group.sort(compareResults);
      else {
        if (!cleanup.includes(owner) && !copies.has(owner)) invalid += group.length;
        results.delete(owner);
      }
    }
    const owners = new Map(goals.map(g => [g.id, g]));
    for (const [goalId, rows] of entries) {
      const visible: Entry[] = [];
      for (const [resultId, group] of groupEntries(rows)) {
        if (cleanup.includes(goalId) || resultCleanup.some(r => r.goalId === goalId && r.id === resultId)) continue;
        const mode = resultId === null ? owners.get(goalId)?.progress : results.get(goalId)?.find(r => r.id === resultId)?.progress;
        if (!isNumeric(mode) || group.some(entry => entry.kind !== mode.kind)) {
          incomplete.add(goalId);
          invalid += group.length;
          continue;
        }
        // Individually finite increments can overflow when merged across devices.
        try { measure(mode, { entries: group }); }
        catch { incomplete.add(goalId); invalid++; }
        visible.push(...group);
      }
      entries.set(goalId, visible.sort(newestFirst));
    }
    for (const { goalId, resultId, role } of links.values()) {
      if (cleanup.includes(goalId)) continue;
      const owner = owners.get(goalId);
      const child = resultId === null ? undefined : results.get(goalId)?.find(r => r.id === resultId);
      const mode = resultId === null ? owner?.progress : child?.progress;
      if (!owner || (resultId !== null && !child) || (role === "count" && mode?.kind !== "tasks" && mode?.kind !== "frequency")) {
        incomplete.add(goalId);
        invalid++;
      }
    }
    return { goals, invalid, results, incomplete, cleanup, links, invalidLinks, creates, entries, resultCleanup, copies, hasTemplates,
      ...(includeFocus && { focus }) };
  }

  async function get(id: string): Promise<Goal | undefined> {
    const record = await storage.get(prefix + id);
    if (record === undefined) return undefined;
    const goal: StagedGoal = decodeGoal(record, id) ?? fail("conflict");
    if (goal.allocationChange === undefined) return goal;
    const child = await storage.get(resultPrefix(id) + goal.allocationChange?.id);
    return resolveAllocation(goal, child) ?? fail("conflict");
  }

  async function getResults(goalId: string) {
    if (!validId(goalId)) fail("invalid");
    const start = resultPrefix(goalId);
    const keys = (await storage.keys()).filter(key => key.startsWith(start));
    const rows = await Promise.all(keys.map(async key => {
      const row = await storage.get(key);
      if (!isResult(row, goalId, key.slice(start.length))) fail("conflict");
      return row;
    }));
    return rows.sort(compareResults);
  }

  async function checkNoCreate(goalId: string, resultId?: string) {
    const keys = (await storage.keys()).filter(key => key.startsWith(createPrefix));
    for (const key of keys) {
      const item = await storage.get(key);
      if (isPending(item, key.slice(createPrefix.length)) && item.link.goalId === goalId &&
          (resultId === undefined || item.link.resultId === resultId)) fail("unfinished");
    }
  }

  async function getEntries(goalId: string, resultId?: string | null) {
    if (!validId(goalId)) fail("invalid");
    const keys = (await storage.keys()).filter(key => key.startsWith(entryPrefix(goalId)));
    const rows = await Promise.all(keys.map(async key => {
      const row = await storage.get(key);
      if (!isEntry(row, key)) fail("conflict");
      return row;
    }));
    return rows.filter(row => resultId === undefined || row.resultId === resultId).sort(newestFirst);
  }

  async function entryTarget(goalId: string, resultId: string | null) {
    if (!validId(goalId) || (resultId !== null && !validId(resultId))) fail("invalid");
    const entries = await getEntries(goalId, resultId);
    const { parent, result } = await linkTarget(goalId, resultId);
    const mode = result ? result.progress : parent.progress;
    if (!isNumeric(mode) || entries.some(e => e.kind !== mode.kind)) fail("conflict");
    return { name: parent.name, resultTitle: result?.title, mode, entries, paused: parent.status === "paused" };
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

  function saveEntry(next: Entry, previous?: Entry, fromTask?: string) {
    return write(async () => {
      const key = entryKey(next);
      if (!isEntry(next, key) || (previous && !isEntry(previous, key))) fail("invalid");
      if (previous) {
        if (previous.resultId !== next.resultId || previous.createdAt !== next.createdAt ||
            previous.kind !== next.kind || next.updatedAt < previous.updatedAt) fail("conflict");
        // Undo and restore only flip the flag. Correct a revoked value after restoring it.
        if ((previous.revoked || next.revoked) && !same(next, { ...previous, revoked: !previous.revoked,
          updatedAt: next.updatedAt })) fail("conflict");
      } else if (next.revoked) fail("invalid");
      const { entries, mode, paused } = await entryTarget(next.goalId, next.resultId);
      const current = await storage.get(key);
      if (same(current, next)) return;
      if (!same(current, previous) || mode.kind !== next.kind || (paused && !previous)) fail("conflict");
      // Validate the proposed aggregate with the same decimal calculation as the board.
      measure(mode, { entries: [...entries.filter(e => e.id !== next.id), next] });
      if (fromTask !== undefined) {
        if (!await readTask?.(fromTask)) fail("unavailable");
        const link = await storage.get(linkPrefix + fromTask);
        if (!isLink(link, fromTask) || link.goalId !== next.goalId || link.resultId !== next.resultId) fail("conflict");
      }
      await storage.set(key, next);
    });
  }

  function save(next: Goal, previous?: Goal, preview?: Entry[]) {
    return write(async () => {
      checked(next);
      if (previous && (previous.id !== next.id || previous.createdAt !== next.createdAt)) fail("conflict");
      const current = await get(next.id);
      if (current && same(current, next)) return; // Retry after a lost acknowledgement.
      if (!current && previous) fail("not_found");
      if (current && (!previous || !same(current, previous))) fail("conflict");
      if (current && !compatible(current.progress, next.progress)) fail("conflict");
      if (next.progress?.kind === "results" && !same(next.progress.weights,
        current?.progress?.kind === "results" ? current.progress.weights : undefined)) fail("conflict");
      if (preview && !same(preview, await getEntries(next.id, null))) fail("conflict");
      if (next.summary && !current?.summary) await checkNoCreate(next.id);
      // A confirmation dialog may have stayed open while another frame edited a child.
      if (next.summary && !current?.summary && next.progress?.kind === "results" &&
          !same(next.summary.results, await getResults(next.id))) fail("conflict");
      await storage.set(prefix + next.id, next);
    });
  }

  // The board omits orphaned children and resolves staged allocations. For a
  // mode change even a revoked entry, tombstone or unreadable owner must block.
  async function emptyModeSource(previous: Goal): Promise<Goal | undefined> {
    const { id, progress } = previous;
    if (!isGoal(previous, id) || previous.status !== "active" || previous.archivedAt !== null || previous.summary ||
        !progress || "weights" in progress || "allocationChange" in previous || "deleting" in previous || "copying" in previous) return;
    const key = prefix + id;
    const child = (k: string) => (k.startsWith("result:") || k.startsWith("entry:")) && k.split(":", 2)[1] === id;
    const reference = (k: string) => k.startsWith(linkPrefix) || k.startsWith(createPrefix);
    const keys = await storage.keys();
    if (!keys.includes(key) || keys.some(child)) return;
    // Link and create keys identify tasks/operations, not goals. Never infer
    // that a missing or malformed record belongs to some other goal.
    const refs = new Set(keys.filter(reference));
    const clear = await Promise.all([...refs].map(async k => {
      const row = await storage.get(k);
      return k.startsWith(linkPrefix)
        ? isLink(row, k.slice(linkPrefix.length)) && row.goalId !== id
        : isPending(row, k.slice(createPrefix.length)) && row.link.goalId !== id;
    }));
    if (!clear.every(Boolean)) return;
    // Catch children and journals added while the references were being read.
    // Compare the raw parent (including any staging fields) at the write boundary.
    const [latest, current] = await Promise.all([storage.keys(), storage.get(key)]);
    if (!latest.includes(key) || latest.some(k => child(k) || (reference(k) && !refs.has(k)))) return;
    return isGoal(current, id) ? current : undefined;
  }

  async function canChangeMode(goal: Goal): Promise<boolean> {
    try { return same(await emptyModeSource(goal), goal); }
    catch { return false; } // A failed eligibility probe must not unlock the editor.
  }

  function changeMode(previous: Goal, progress: Mode | null): Promise<Goal> {
    return write(async () => {
      if (progress !== null && (!validMode(progress) || "weights" in progress)) fail("invalid");
      const current = await emptyModeSource(previous) ?? fail("conflict");
      // Repeating the same request after a lost reply must not write a second
      // time or accept any unrelated changes to the original goal.
      if (current.updatedAt >= previous.updatedAt && same(current, { ...previous, progress, updatedAt: current.updatedAt })) return current;
      if (!same(current, previous) || previous.progress?.kind === progress?.kind) fail("conflict");
      const next = checked({ ...current, progress, updatedAt: Math.max(current.updatedAt, Date.now()) });
      await storage.set(prefix + current.id, next);
      return next;
    });
  }

  async function resultParent(goalId: string) {
    const goal = await get(goalId);
    if (!goal) fail("not_found");
    if (goal.progress?.kind !== "results" || goal.status === "completed" || goal.archivedAt !== null) fail("conflict");
    return goal;
  }

  function saveResult(next: Result, previous?: Result, preview?: Entry[]) {
    return write(async () => {
      const { id, goalId, progress } = next;
      if (!isResult(next, goalId, id)) fail("invalid");
      const key = resultPrefix(goalId) + id;
      const current = await storage.get(key);
      const parent = await resultParent(goalId);
      if (same(current, next)) return;
      if (!previous && parent.progress?.kind === "results" && parent.progress.weights) fail("conflict");
      if (!same(current, previous) || !compatible(previous?.progress ?? null, progress)) fail("conflict");
      if (preview && !same(preview, await getEntries(goalId, id))) fail("conflict");
      if (progress.kind === "milestone") {
        const prior = previous?.progress.kind === "milestone" ? previous.progress.doneAt : null;
        if (progress.doneAt !== prior && (!previous || parent.status !== "active")) fail("conflict");
      }
      await storage.set(key, next);
    });
  }

  async function clearEntries(entries: Entry[]) {
    for (const row of entries) {
      const key = entryKey(row);
      if (!same(await storage.get(key), row)) fail("conflict");
      await storage.remove(key);
    }
  }

  async function finishResultRemoval(goalId: string, id: string, confirmed?: Entry[]) {
    const key = resultPrefix(goalId) + id;
    if (!deletingResult(await storage.get(key), goalId, id)) fail("conflict");
    const entries = await getEntries(goalId, id);
    if (confirmed && !same(entries, confirmed)) fail("conflict");
    await clearEntries(entries);
    if (!deletingResult(await storage.get(key), goalId, id)) fail("conflict");
    await storage.remove(key);
  }

  function removeResult(previous: Result, confirmed: Entry[] = []) {
    return write(async () => {
      if (!isResult(previous, previous.goalId, previous.id)) fail("invalid");
      const key = resultPrefix(previous.goalId) + previous.id;
      if (!same(await storage.get(key), previous)) fail("conflict");
      const parent = await resultParent(previous.goalId);
      if (parent.progress?.kind === "results" && parent.progress.weights) fail("conflict");
      await checkNoCreate(previous.goalId, previous.id);
      if ((await linksFor(previous.goalId)).some(link => link.resultId === previous.id)) fail("linked");
      const entries = await getEntries(previous.goalId, previous.id);
      if (!same(entries, confirmed)) fail("conflict");
      if (!entries.length) return storage.remove(key);
      await storage.set(key, { version: 1, goalId: previous.goalId, id: previous.id, deleting: true });
      await finishResultRemoval(previous.goalId, previous.id);
    });
  }

  async function linksFor(goalId: string) {
    const keys = (await storage.keys()).filter(key => key.startsWith(linkPrefix));
    const rows = await Promise.all(keys.map(key => storage.get(key)));
    const links: Link[] = [];
    rows.forEach((row, i) => {
      if (!row || typeof row !== "object" || !("goalId" in row) || row.goalId !== goalId) return;
      if (!isLink(row, keys[i].slice(linkPrefix.length))) fail("conflict");
      links.push(row);
    });
    return links;
  }

  async function checkWeightedRemoval(goalId: string, id: string, confirmed: Entry[]) {
    await checkNoCreate(goalId, id);
    if ((await linksFor(goalId)).some(link => link.resultId === id)) fail("linked");
    if (!same(await getEntries(goalId, id), confirmed)) fail("conflict");
  }

  function saveWeights(previous: Goal, before: Result[], mode: ResultsMode, now: number, edit?: RosterEdit) {
    return write(async () => {
      const { id: goalId } = previous;
      if (previous.progress?.kind !== "results" || previous.summary || !validMode(mode) || mode.kind !== "results") fail("invalid");
      const parent = await resultParent(goalId);
      if (!same(previous, parent) || !same(before, await getResults(goalId))) fail("conflict");
      const next = checked({ ...parent, progress: mode, updatedAt: Math.max(parent.updatedAt, now) });
      const key = prefix + goalId;
      if (!edit) {
        if (!matchesWeights(mode, before)) fail("invalid");
        if (!same(mode, parent.progress)) {
          if (!same(await get(goalId), parent)) fail("conflict");
          try { await storage.set(key, next); }
          catch (error) { if (!same(await get(goalId), next)) throw error; }
        }
        return;
      }
      const adding = "add" in edit;
      const item = adding ? edit.add : edit.remove;
      const { id } = item;
      if (!previous.progress.weights || !isResult(item, goalId, id)) fail("invalid");
      const existing = before.find(r => r.id === id);
      if (adding ? !!existing : !same(existing, item)) fail("conflict");
      const after = adding ? [...before, item] : before.filter(r => r.id !== id);
      if (!matchesWeights(mode, after)) fail("invalid");
      if (adding) {
        if (item.progress.kind === "milestone" && item.progress.doneAt !== null) fail("invalid");
      } else await checkWeightedRemoval(goalId, id, edit.entries);
      const childKey = resultPrefix(goalId) + id;
      const staged: StagedGoal = { ...parent, allocationChange: { id, adding, mode, at: next.updatedAt } };
      if (!same(await get(goalId), parent)) fail("conflict");
      await storage.set(key, staged);
      // The stage itself can trigger another frame's refresh. Don't delete a
      // result if a link or entry arrived since the destructive confirmation.
      if (!adding) await checkWeightedRemoval(goalId, id, edit.entries);
      if (!same(await getResults(goalId), before) || !same(await storage.get(key), staged)) fail("conflict");
      const marker = { version: 1, goalId, id, deleting: true };
      const change = adding ? item : edit.entries.length ? marker : undefined;
      try {
        if (change) await storage.set(childKey, change);
        else await storage.remove(childKey);
      } catch (error) {
        // A lost reply is not a failed mutation. Never replay a successful add.
        if (!same(await storage.get(childKey), change)) throw error;
      }
      if (!adding && edit.entries.length) await finishResultRemoval(goalId, id, edit.entries);
      // Compaction is optional: after interruption reads resolve the same goal,
      // and the next explicit goal edit also removes the temporary allocation.
      if (!same(await storage.get(key), staged)) {
        if (!same(await get(goalId), next)) fail("conflict");
        return;
      }
      try { await storage.set(key, next); }
      catch (error) { if (!same(await get(goalId), next)) throw error; }
    });
  }

  async function linkTarget(goalId: string, resultId: string | null) {
    const parent = await get(goalId);
    if (!parent || parent.summary) fail("conflict");
    const result = resultId === null ? undefined : (await getResults(goalId)).find(r => r.id === resultId);
    if (resultId !== null && !result) fail("conflict");
    return { parent, result };
  }

  function saveLink(next: Link, previous?: Link, expected?: { parent: Goal; result?: Result; task: TaskView }) {
    return write(async () => {
      if (!isLink(next, next.taskId) || (previous && !isLink(previous, next.taskId))) fail("invalid");
      const { taskId, goalId, resultId } = next;
      const task = await readTask?.(taskId);
      if (!task || task.id !== taskId) fail("unavailable");
      const { parent, result } = await linkTarget(goalId, resultId);
      if (expected && (!same(parent, expected.parent) || !same(result, expected.result) ||
          !same(linkState(task), linkState(expected.task)))) fail("conflict");
      if (next.role === "count" && !canCount(parent, result, task)) fail("conflict");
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

  // Keep the tombstone until all children have gone. Never write on a data event;
  // a user can explicitly continue even after leaving and reloading the page.
  async function finishRemoval(id: string) {
    if (!deleting(await storage.get(prefix + id), id)) fail("conflict");
    await clearEntries(await getEntries(id));
    for (const link of await linksFor(id)) {
      const key = linkPrefix + link.taskId;
      if (!same(await storage.get(key), link)) fail("conflict");
      await storage.remove(key);
    }
    for (const result of await getResults(id)) await storage.remove(resultPrefix(id) + result.id);
    const focus = await storage.get(focusKey);
    if (isFocus(focus) && focus.goalId === id) await storage.remove(focusKey);
    await storage.remove(prefix + id);
  }

  function remove(previous: Goal, confirmed: Entry[] = []) {
    return write(async () => {
      const current = await get(previous.id);
      if (!current) fail("not_found");
      if (!same(current, previous)) fail("conflict");
      await checkNoCreate(previous.id);
      const [results, links, entries] = await Promise.all([getResults(previous.id), linksFor(previous.id), getEntries(previous.id)]);
      if (!same(entries, confirmed)) fail("conflict");
      const focus = await storage.get(focusKey);
      if (!results.length && !links.length && !entries.length && !(isFocus(focus) && focus.goalId === previous.id)) {
        return storage.remove(prefix + previous.id);
      }
      await storage.set(prefix + previous.id, { version: 2, id: previous.id, deleting: true });
      await finishRemoval(previous.id);
    });
  }

  return { list, get, save, canChangeMode, changeMode, remove, setFocus, getResults, saveResult, removeResult, saveWeights,
    saveLink, unlink, linkTarget, checkNoCreate, getEntries, entryTarget, saveEntry,
    retryResultRemoval: (goalId: string, id: string) => write(() => finishResultRemoval(goalId, id)),
    retryRemoval: (id: string) => write(() => finishRemoval(id)) };
}
