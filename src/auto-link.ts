import type { Data, Nt } from "@nexttodo/plugin";
import type { Goal } from "./goals.ts";
import { taskView, validId, type Link, type TaskView } from "./links.ts";
import { annotateTasks } from "./task-state.ts";

// One rule per goal: every task created later in this folder (or any of its
// descendants) is linked to the goal automatically. The baseline holds the ids
// that already existed when the rule was enabled, so existing work is untouched.
export type AutoRule = {
  version: 1;
  goalId: string;
  folderId: string;
  baseline: string[];
  createdAt: number;
};

export function isAutoRule(value: unknown, goalId: string): value is AutoRule {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 5) return false;
  const rule = value as AutoRule;
  if (rule.version !== 1 || !validId(goalId) || rule.goalId !== goalId || !validId(rule.folderId)) return false;
  if (!Number.isSafeInteger(rule.createdAt) || rule.createdAt < 0) return false;
  if (!Array.isArray(rule.baseline)) return false;
  let previous = "";
  for (const id of rule.baseline) {
    if (!validId(id) || (previous && id <= previous)) return false;
    previous = id;
  }
  return true;
}

export function baselineOf(ids: Iterable<string>) {
  return [...new Set(ids)].filter(validId).sort();
}

export function createAutoRule(goalId: string, folderId: string, existing: Iterable<string>, now: number): AutoRule {
  if (!validId(goalId) || !validId(folderId)) throw Object.assign(new Error("invalid"), { code: "invalid" });
  return { version: 1, goalId, folderId, baseline: baselineOf(existing), createdAt: now };
}

export function parentMap(folders: readonly { id: string; parent_id: string | null }[]) {
  return new Map(folders.map(folder => [folder.id, folder.parent_id]));
}

// Walk up the parent chain so a rule on an ancestor covers newly created
// subfolders without registering each one. Cycle-safe for malformed data.
export function inFolderTree(folderId: string | null, rootId: string, parents: Map<string, string | null>) {
  if (folderId === null) return false;
  const seen = new Set<string>();
  let current: string | null = folderId;
  while (current !== null) {
    if (current === rootId) return true;
    if (seen.has(current)) return false;
    seen.add(current);
    current = parents.get(current) ?? null;
  }
  return false;
}

export function folderTreeIds(folders: readonly { id: string; parent_id: string | null }[], rootId: string) {
  const children = new Map<string, string[]>();
  for (const folder of folders) {
    if (folder.parent_id === null) continue;
    const list = children.get(folder.parent_id) ?? [];
    list.push(folder.id);
    children.set(folder.parent_id, list);
  }
  const ids = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    const id = queue.shift()!;
    if (ids.has(id)) continue;
    ids.add(id);
    for (const child of children.get(id) ?? []) queue.push(child);
  }
  return ids;
}

export function rulesOverlap(a: string, b: string, parents: Map<string, string | null>) {
  return inFolderTree(a, b, parents) || inFolderTree(b, a, parents);
}

export type AutoSnapshot = {
  rules: Map<string, AutoRule>;
  skips: Set<string>;
  links: Map<string, Link>;
  goals: Goal[];
};

export type AutoReconcileResult = { added: Link[]; throttled: boolean; skipped: number };

type Store = {
  saveLink: (next: Link, previous?: Link, expected?: { parent: Goal; task: TaskView }) => Promise<void>;
  linkTarget: (goalId: string) => Promise<Goal>;
};

// Diff the authorized snapshot against the rules and fill only new, unlinked,
// non-excluded tasks. Writes are serialized by the caller (background or page)
// and stop at the write budget so they cannot starve badge/mark sync.
export async function reconcileAutoLinks(
  store: Store,
  read: () => Promise<Data>,
  snapshot: AutoSnapshot,
  limit = 40,
): Promise<AutoReconcileResult> {
  const added: Link[] = [];
  let throttled = false;
  let skipped = 0;
  if (!snapshot.rules.size) return { added, throttled, skipped };
  const data = await read();
  const goals = new Map(snapshot.goals.map(goal => [goal.id, goal]));
  const rules = [...snapshot.rules.values()].sort((a, b) =>
    a.createdAt - b.createdAt || a.goalId.localeCompare(b.goalId));
  const active = new Map<string, Goal>();
  for (const rule of rules) {
    if (!goals.has(rule.goalId) || !data.folders.some(folder => folder.id === rule.folderId)) continue;
    try { active.set(rule.goalId, await store.linkTarget(rule.goalId)); }
    catch { /* Completed or unavailable goals are skipped for this pass. */ }
  }
  if (!active.size) return { added, throttled, skipped };

  type Candidate = { rule: AutoRule; taskId: string; view: TaskView; at: number };
  const candidates: Candidate[] = [];
  for (const rule of rules) {
    if (!active.has(rule.goalId)) continue;
    const tree = folderTreeIds(data.folders, rule.folderId);
    const baseline = new Set(rule.baseline);
    for (const task of data.tasks) {
      const folderId = task.folder_id;
      if (folderId === null || !tree.has(folderId)) continue;
      if (snapshot.links.has(task.id) || snapshot.skips.has(task.id) || baseline.has(task.id)) continue;
      candidates.push({ rule, taskId: task.id, view: taskView(task), at: task.created_at });
    }
  }
  if (!candidates.length) return { added, throttled, skipped };
  const views = new Map(candidates.map(item => [item.taskId, item.view]));
  annotateTasks(data, views);
  candidates.sort((a, b) => a.at - b.at || a.taskId.localeCompare(b.taskId) ||
    a.rule.goalId.localeCompare(b.rule.goalId));

  for (const { rule, taskId, view } of candidates) {
    if (added.length >= limit) break;
    // Repeating tasks never count toward progress and restricted ones cannot
    // be acted on, so automatic linking leaves them to the user's discretion.
    if (view.repeating || view.restricted) { skipped++; continue; }
    const parent = active.get(rule.goalId);
    if (!parent || parent.summary) { skipped++; continue; }
    try {
      // A saved summary or a concurrent device's link is rejected by saveLink.
      const link: Link = { version: 2, taskId, goalId: rule.goalId, role: "count", linkedAt: Date.now() };
      await store.saveLink(link, undefined, { parent, task: view });
      added.push(link);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      if (code === "too_fast") { throttled = true; break; }
      skipped++;
    }
  }
  return { added, throttled, skipped };
}

// Debounced page-side reconciliation. The background 60-second pass is the
// authoritative fallback for hidden pages and other devices.
export function autoLinkScheduler(nt: Pick<Nt, "data">, store: Store) {
  let timer: number | undefined;
  let running: Promise<void> | undefined;
  let queued = false;
  return (snapshot: AutoSnapshot) => {
    if (!snapshot.rules.size || document.hidden) return;
    queued = true;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (running) return;
      running = (async () => {
        while (queued && !document.hidden) {
          queued = false;
          try { await reconcileAutoLinks(store, () => nt.data(), snapshot); }
          catch { /* Background reconciliation retries after throttles or access changes. */ }
        }
      })().finally(() => { running = undefined; });
    }, 2000);
  };
}
