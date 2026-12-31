import type { Nt } from "@nexttodo/plugin";
import { createGoal, formerDefinition, goalStore, same, validDay, type Goal, type GoalFields } from "./goals.ts";
import { validId } from "./links.ts";
import { validMode } from "./progress.ts";

export type Structure = { fields: GoalFields & { progress: Goal["progress"] } };
export type Plan = Structure & { version: 1; id: string; createdAt: number };

function fail(code: "invalid" | "conflict" | "not_found"): never {
  throw Object.assign(new Error(code), { code });
}

// A copy starts with no task links. Never copy a snapshot or private runtime fields.
export function structureOf(goal: Goal): Structure {
  const { name, description, start, due, color, icon, evenPace } = goal;
  return { fields: { name, description, start, due, color, icon, progress: { kind: "tasks" },
    ...(evenPace === undefined ? {} : { evenPace }) } };
}

export function dateAnchor({ fields }: Structure) {
  return fields.start ?? fields.due;
}

// Shift calendar dates, not local instants: a DST change must not alter the gap.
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
  return { fields: { ...source.fields, start: move(source.fields.start), due: move(source.fields.due) } };
}

// Allocate once, after confirmation. Retries use the same ID and timestamp.
export function makePlan(source: Structure, name: string, newId: () => string, now: number): Plan {
  const id = newId();
  const goal = createGoal(id, { ...source.fields, name }, now);
  return { version: 1, id, createdAt: now, ...structureOf(goal) };
}

// Older templates have extra opaque data. Validate and project only the shared
// goal fields; opening the library must never rewrite the original record.
function readPlan(value: unknown, id: string): Plan | undefined {
  if (!value || typeof value !== "object" || !validId(id)) return;
  const plan = value as Plan;
  if (plan.version !== 1 || plan.id !== id || !plan.fields) return;
  const legacy = "results" in value && Array.isArray(value.results);
  const progress = plan.fields.progress;
  if (!validMode(progress) && !(legacy && formerDefinition(progress))) return;
  try {
    const goal = createGoal(id, { ...plan.fields, progress: { kind: "tasks" } }, plan.createdAt);
    const clean: Plan = { version: 1, id, createdAt: plan.createdAt, ...structureOf(goal) };
    const expected = legacy ? { ...clean, fields: { ...clean.fields, progress }, results: value.results } : clean;
    if (same(value, expected)) return clean;
  } catch { return; }
}

const templateKey = (id: string) => `template:${id}`;

// The editor only needs to know whether to offer the library.
export async function hasUsableTemplate(storage: Pick<Nt["storage"], "keys" | "get">) {
  for (const key of await storage.keys()) {
    if (key.startsWith("template:") && readPlan(await storage.get(key), key.slice("template:".length))) return true;
  }
  return false;
}

export function templateStore(storage: Nt["storage"]) {
  const goals = goalStore(storage);
  const originals = new WeakMap<Plan, unknown>();

  async function source(id: string) {
    if (!validId(id)) fail("invalid");
    const goal = await goals.get(id);
    if (!goal) fail("not_found");
    return structureOf(goal);
  }

  async function list() {
    const keys = (await storage.keys()).filter(key => key.startsWith("template:"));
    const rows = await Promise.all(keys.map(key => storage.get(key)));
    const templates: Plan[] = [];
    let invalid = 0;
    rows.forEach((row, i) => {
      if (row === undefined) return;
      const plan = readPlan(row, keys[i].slice("template:".length));
      if (!plan) { invalid++; return; }
      originals.set(plan, row);
      templates.push(plan);
    });
    templates.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    return { templates, invalid };
  }

  async function checkTemplate(plan: Plan) {
    // A remote edit to data not shown in the preview must still block deletion.
    const original = originals.get(plan) ?? plan;
    if (!same(readPlan(original, plan.id), plan) || !same(await storage.get(templateKey(plan.id)), original)) fail("conflict");
  }

  async function removeTemplate(plan: Plan) {
    await checkTemplate(plan);
    await storage.remove(templateKey(plan.id));
  }

  // Both a template and a copy now fit in one atomic storage write. A lost
  // acknowledgement can be retried without creating a second copy.
  async function put(plan: Plan, key: string, value: Plan | Goal) {
    if (!same(readPlan(plan, plan.id), plan)) fail("invalid");
    const current = await storage.get(key);
    if (same(current, value)) return;
    if (current !== undefined) fail("conflict");
    try { await storage.set(key, value); }
    catch (error) { if (!same(await storage.get(key), value)) throw error; }
  }

  async function saveTemplate(plan: Plan) {
    await put(plan, templateKey(plan.id), plan);
  }

  async function create(plan: Plan) {
    const goal = createGoal(plan.id, plan.fields, plan.createdAt);
    // Don't reuse an ID belonging to a partial copy from an older client.
    if ((await storage.keys()).some(k => k.startsWith(`result:${plan.id}:`) || k.startsWith(`entry:${plan.id}:`))) fail("conflict");
    await put(plan, `goal:${plan.id}`, goal);
  }

  return { source, list, checkTemplate, saveTemplate, removeTemplate, create };
}
