import type { Nt } from "@nexttodo/plugin";
import { createGoal, goalStore, isResult, same, validDay, type Goal, type GoalFields } from "./goals.ts";
import { validId } from "./links.ts";
import type { Mode, Result, ResultMode, Simple } from "./progress.ts";
import { matchesWeights } from "./weights.ts";

// Templates and unfinished copies contain definitions only, not a source ID
// or a snapshot. A template's result IDs are local to that template.
type Fields = GoalFields & { progress: Mode | null };
export type Structure = { fields: Fields; results: Result[] };
export type Plan = Structure & { version: 1; id: string; createdAt: number };

function fail(code: "invalid" | "conflict" | "not_found" | "too_fast"): never {
  throw Object.assign(new Error(code), { code });
}

// Do not spread stored objects: old records may carry additional runtime data.
function simple(mode: Simple): Simple {
  if (mode.kind === "tasks") return { kind: "tasks" };
  const period = mode.period && { unit: mode.period.unit, target: mode.period.target };
  if (mode.kind === "frequency") return { kind: mode.kind, by: mode.by, target: mode.target, period: period! };
  return { kind: mode.kind, start: mode.start, target: mode.target, unit: mode.unit,
    ...(mode.wholeUnits === undefined ? {} : { wholeUnits: mode.wholeUnits }), ...(period ? { period } : {}) };
}

function cleanResult(mode: ResultMode): ResultMode {
  return mode.kind === "milestone" ? { kind: "milestone", doneAt: null } : simple(mode);
}

export function structureOf(goal: Goal, current: Result[]): Structure {
  const { name, description, start, due, color, icon, evenPace, progress } = goal;
  const rows = goal.summary?.results ?? current;
  if (progress?.kind === "results" ? !matchesWeights(progress, rows) : rows.length) fail("conflict");
  const ids = new Set<string>();
  const results = rows.map(row => {
    if (!isResult(row, goal.id, row?.id) || ids.has(row.id)) fail("conflict");
    ids.add(row.id);
    const { id, title, order, due } = row;
    return { version: 1 as const, goalId: goal.id, id, title, order, due, progress: cleanResult(row.progress) };
  });
  const mode: Mode | null = progress?.kind === "results"
    ? { kind: "results", ...(progress.weights ? { weights: { ...progress.weights } } : {}) }
    : progress && simple(progress);
  return { fields: { name, description, start, due, color, icon, progress: mode,
    ...(evenPace === undefined ? {} : { evenPace }) }, results };
}

export function dateAnchor({ fields, results }: Structure) {
  return fields.start ?? fields.due ?? results.reduce<string | null>((first, { due }) =>
    due && (!first || due < first) ? due : first, null);
}

// Calendar date keys, not local instants: crossing a DST change must not
// change the distance between the new start and any result's deadline.
export function previewDates(source: Structure, anchor: string | null): Structure {
  const prior = dateAnchor(source);
  if (!validDay(anchor) || (anchor && !prior)) fail("invalid");
  const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / 86400000;
  const offset = prior && anchor ? dayNumber(anchor) - dayNumber(prior) : 0;
  function move(day: string | null) {
    if (!day || !anchor) return null;
    const date = new Date(day + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + offset);
    if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) fail("invalid");
    return date.toISOString().slice(0, 10);
  }
  return { fields: { ...source.fields, start: move(source.fields.start), due: move(source.fields.due) },
    results: source.results.map(row => ({ ...row, due: move(row.due) })) };
}

// Allocate once, after confirmation. Retries use the same plan and timestamp.
export function makePlan(source: Structure, name: string, newId: () => string, now: number): Plan {
  const id = newId();
  const fields = structuredClone(source.fields);
  fields.name = name.trim();
  const results = source.results.map(row => ({ ...row, id: newId(), goalId: id, progress: cleanResult(row.progress) }));
  if (fields.progress?.kind === "results" && fields.progress.weights) {
    const weights = fields.progress.weights;
    fields.progress.weights = Object.fromEntries(results.map((row, i) => [row.id, weights[source.results[i].id]]));
  }
  const plan: Plan = { version: 1, id, createdAt: now, fields, results };
  if (!validPlan(plan, id)) fail("invalid");
  return plan;
}

function validPlan(value: unknown, id: string): value is Plan {
  if (!value || typeof value !== "object" || !validId(id)) return false;
  const plan = value as Plan;
  if (plan.version !== 1 || plan.id !== id || !Array.isArray(plan.results)) return false;
  try {
    const goal = createGoal(id, plan.fields, plan.createdAt);
    const definition = structureOf(goal, plan.results);
    return definition.results.every(r => r.id !== id && `result:${id}:${r.id}`.length <= 200) &&
      same(value, { version: 1, id, createdAt: plan.createdAt, ...definition });
  } catch { return false; }
}

const templateKey = (id: string) => `template:${id}`;
const goalKey = (id: string) => `goal:${id}`;
const resultKey = (row: Result) => `result:${row.goalId}:${row.id}`;
const staged = (plan: Plan) => ({ ...plan, copying: true });

// The normal editor only needs to know whether to offer the library. Leave
// loading, sorting and previewing the entire collection to the template form.
export async function hasUsableTemplate(storage: Pick<Nt["storage"], "keys" | "get">) {
  for (const key of await storage.keys()) {
    if (key.startsWith("template:") && validPlan(await storage.get(key), key.slice("template:".length))) return true;
  }
  return false;
}

export function templateStore(storage: Nt["storage"]) {
  const goals = goalStore(storage);

  async function source(id: string) {
    if (!validId(id)) fail("invalid");
    const goal = await goals.get(id);
    if (!goal) fail("not_found");
    return structureOf(goal, goal.summary ? [] : await goals.getResults(id));
  }

  async function list() {
    const keys = (await storage.keys()).filter(key => key.startsWith("template:"));
    const rows = await Promise.all(keys.map(key => storage.get(key)));
    const templates: Plan[] = [];
    let invalid = 0;
    rows.forEach((row, i) => {
      if (row === undefined) return;
      if (validPlan(row, keys[i].slice("template:".length))) templates.push(row);
      else invalid++;
    });
    templates.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    return { templates, invalid };
  }

  async function pending(id: string): Promise<Plan> {
    if (!validId(id)) fail("invalid");
    const value = await storage.get(goalKey(id));
    if (!value || typeof value !== "object" || !("copying" in value) || value.copying !== true) fail("conflict");
    const { copying: _, ...plan } = value;
    if (!validPlan(plan, id)) fail("conflict");
    return plan;
  }

  async function checkTemplate(plan: Plan) {
    if (!validPlan(plan, plan.id) || !same(await storage.get(templateKey(plan.id)), plan)) fail("conflict");
  }

  async function removeTemplate(plan: Plan) {
    await checkTemplate(plan);
    await storage.remove(templateKey(plan.id));
  }

  // A rejected acknowledgement need not mean the host rejected the write.
  async function put(key: string, value: Plan | Goal | Result) {
    try { await storage.set(key, value); }
    catch (error) { if (!same(await storage.get(key), value)) throw error; }
  }

  async function saveTemplate(plan: Plan) {
    if (!validPlan(plan, plan.id)) fail("invalid");
    const key = templateKey(plan.id);
    const current = await storage.get(key);
    if (same(current, plan)) return;
    if (current !== undefined) fail("conflict");
    await put(key, plan);
  }

  // The pending parent contains only the reviewed structure and preallocated
  // IDs. No separate journal to lose after publishing the final goal key.
  async function create(plan: Plan, resume = false) {
    if (!validPlan(plan, plan.id)) fail("invalid");
    const key = goalKey(plan.id), marker = staged(plan);
    const goal = createGoal(plan.id, plan.fields, plan.createdAt);
    const current = await storage.get(key);
    if (same(current, goal)) return;
    let writes = 0;
    if (current === undefined) {
      if (resume || (await storage.keys()).some(k => k.startsWith(`result:${plan.id}:`) || k.startsWith(`entry:${plan.id}:`))) fail("conflict");
      if (!plan.results.length) return put(key, goal);
      await put(key, marker);
      writes++;
    } else if (!same(current, marker)) fail("conflict");
    for (const row of plan.results) {
      const child = resultKey(row);
      const existing = await storage.get(child);
      if (same(existing, row)) continue;
      if (existing !== undefined || !same(await storage.get(key), marker)) fail("conflict");
      // Leave room under the host's shared limit. A large plan can continue
      // later without writing its existing children again.
      if (writes >= 55) fail("too_fast");
      await put(child, row);
      writes++;
    }
    const rows = await goals.getResults(plan.id);
    const expected = new Map(plan.results.map(row => [row.id, row]));
    if (rows.length !== expected.size || rows.some(row => !same(expected.get(row.id), row)) ||
        !same(await storage.get(key), marker)) fail("conflict");
    await put(key, goal);
  }

  async function discard(plan: Plan) {
    if (!same(await pending(plan.id), plan)) fail("conflict");
    const expected = new Map(plan.results.map(row => [row.id, row]));
    const rows = await goals.getResults(plan.id);
    if (rows.some(row => !same(expected.get(row.id), row))) fail("conflict");
    // From here onward only cleanup may resume, never creation with removed IDs.
    if (!same(await pending(plan.id), plan)) fail("conflict");
    await storage.set(goalKey(plan.id), { version: 2, id: plan.id, deleting: true });
    await goals.retryRemoval(plan.id);
  }

  return { source, list, pending, checkTemplate, saveTemplate, removeTemplate, create, discard };
}
