import type { Data, Nt, PluginOp } from "@nexttodo/plugin";
import { same, validDay, type Goal, type goalStore } from "./goals.ts";
import { createPrefix, isLink, isPending, samePosition, validId, type Link, type PendingCreate } from "./links.ts";

type Store = ReturnType<typeof goalStore>;
type Draft = Pick<Link, "goalId"> & { title: string; folderId: string | null; start: string; due: string; expected?: Goal };
type Host = Pick<Nt, "context" | "data" | "id" | "apply" | "storage">;

function fail(code: string): never {
  throw Object.assign(new Error(code), { code });
}

export function codeOf(value: unknown) {
  return typeof value === "object" && value && "code" in value ? String(value.code) : "";
}

type FolderSource = Pick<Data, "folders" | "shares">;

// The host may trim ancestors at the scope boundary. Check every visible level;
// the host enforces the full ancestry and write grant inside apply itself.
function folderProblem(folders: Map<string, Data["folders"][number]>, shares: Map<string, Data["shares"][number]>,
  user: string, id: string) {
  const seen = new Set<string>();
  if (!validId(id)) return "folder_missing";
  for (let at: string | null = id; at != null;) {
    const folder = folders.get(at);
    if (!folder || seen.has(at)) return "folder_missing";
    seen.add(at);
    if (folder.archived_at != null) return "folder_archived";
    const share = shares.get(at);
    if ((folder.plugin && folder.plugin.access !== "edit") || (share && share.owner !== user &&
        (!share.members.includes(user) || share.viewers.includes(user)))) return "folder_readonly";
    at = folder.parent_id;
  }
  return null;
}

export function writableFolder(data: FolderSource, user: string, id: string) {
  const folders = new Map(data.folders.map(f => [f.id, f]));
  const shares = new Map(data.shares.map(s => [s.folder_id, s]));
  const problem = folderProblem(folders, shares, user, id);
  if (problem) fail(problem);
  return folders.get(id)!.name;
}

export type FolderOption = { id: string; name: string; path: string; depth: number };

// Every folder the user may write to, in tree order, with a readable path.
// The root itself is offered by the picker separately.
export function selectableFolders(data: FolderSource, user: string): FolderOption[] {
  const folders = new Map(data.folders.map(f => [f.id, f]));
  const shares = new Map(data.shares.map(s => [s.folder_id, s]));
  const children = new Map<string | null, Data["folders"]>();
  for (const folder of data.folders) {
    const parent = folder.parent_id && folders.has(folder.parent_id) ? folder.parent_id : null;
    const list = children.get(parent) ?? [];
    list.push(folder);
    children.set(parent, list);
  }
  const result: FolderOption[] = [];
  const seen = new Set<string>();
  function walk(parent: string | null, depth: number, prefix: string) {
    const list = (children.get(parent) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const folder of list) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id);
      if (folderProblem(folders, shares, user, folder.id)) continue;
      const path = prefix ? `${prefix} / ${folder.name}` : folder.name;
      result.push({ id: folder.id, name: folder.name, path, depth });
      walk(folder.id, depth + 1, path);
    }
  }
  walk(null, 0, "");
  return result;
}

async function checkRecord(storage: Nt["storage"], item: PendingCreate) {
  const key = createPrefix + item.operationId;
  if (!isPending(item, item.operationId) || !same(await storage.get(key), item)) fail("conflict");
  return key;
}

// Recovery deliberately has no host write capability. A cleanup retry cannot
// recreate a link the user has since removed, nor replace a different link.
export async function resolveCreate(storage: Nt["storage"], store: Store, item: PendingCreate,
  action: "link" | "cleanup" | "dismiss") {
  await checkRecord(storage, item);
  if (action !== "dismiss") {
    const { link } = item;
    const current = await storage.get("link:" + link.taskId);
    if (current === undefined && action === "link") await store.saveLink(link);
    else if (!isLink(current, link.taskId) || !samePosition(current, link)) fail("conflict");
  }
  const key = await checkRecord(storage, item);
  try {
    await storage.remove(key);
  } catch (error) {
    if (action === "dismiss" || codeOf(error) === "too_fast") throw error;
    fail("cleanup");
  }
}

export function taskCreation(host: Host, store: Store) {
  const { storage } = host;
  let submitting = false, retryAt = 0;

  async function destination(goalId: string) {
    if (!validId(goalId)) fail("destination");
    await store.checkNoCreate(goalId);
    return store.linkTarget(goalId);
  }

  async function folder(id: string) {
    return writableFolder(await host.data(), host.context.user, id);
  }

  async function folders() {
    const data = await host.data();
    return selectableFolders(data, host.context.user);
  }

  async function create({ goalId, folderId, title, start, due, expected }: Draft) {
    if (!title.trim() || !validDay(start) || !start || !validDay(due) || !due || start > due ||
        (folderId !== null && !validId(folderId))) fail("invalid");
    const target = await destination(goalId);
    function check(parent: Goal) {
      if (!same(parent, expected ?? target)) fail("conflict");
    }
    check(target);
    if (folderId !== null) await folder(folderId);
    const operationId = host.id(), taskId = host.id();
    // role is a legacy persisted field; every new link counts toward progress.
    const link: Link = { version: 2, taskId, goalId, role: "count", linkedAt: Date.now() };
    const item: PendingCreate = { version: 1, operationId, folderId, link, step: "verify" };
    const key = createPrefix + operationId;
    if (!isPending(item, operationId) || await storage.get(key) !== undefined ||
        await storage.get("link:" + taskId) !== undefined) fail("conflict");

    // Until an acknowledged journal exists, no native operation is allowed.
    try {
      await storage.set(key, item);
    } catch (error) {
      // A lost storage reply can leave a real record, but apply hasn't run.
      if (same(await storage.get(key), item)) await storage.remove(key);
      throw error;
    }
    async function rejected(error: unknown): Promise<never> {
      try { await storage.remove(await checkRecord(storage, item)); }
      catch { fail("pending"); }
      if (codeOf(error) === "invalid") fail("rejected");
      throw error;
    }

    try {
      await checkRecord(storage, item);
      check(await store.linkTarget(goalId));
      if (folderId !== null) await folder(folderId);
    } catch (error) { return rejected(error); }
    try {
      const op: PluginOp = { op: "task.create", id: taskId, title: title.trim(), start,
        ...(folderId !== null ? { folder_id: folderId } : {}), due: { date: due } };
      await host.apply([op]);
    } catch (error) {
      // Explicit validation/authorization refusals happen before native commit.
      // A transport error is NOT a refusal. Absence is not proof of failure.
      if (["forbidden", "invalid", "not_found", "conflict", "unsupported", "too_fast"].includes(codeOf(error))) {
        return rejected(error);
      }
      const data = await host.data().catch(() => undefined);
      if (!data?.tasks.some(task => task.id === taskId)) fail("pending");
    }

    // Only after a confirmed native commit can a retry continue on this ID.
    // Keep both journal steps recoverable, including lost checkpoint replies.
    const confirmed: PendingCreate = { ...item, step: "link" };
    try {
      const current = await storage.get(key);
      if (same(current, item)) await storage.set(key, confirmed);
      else if (!same(current, confirmed)) {
        if (current === undefined && same(await storage.get("link:" + taskId), link)) return;
        fail("conflict");
      }
      check(await store.linkTarget(goalId));
      await resolveCreate(storage, store, confirmed, "link");
    } catch (error) {
      // Even if the step update failed, the original record still has the ID.
      if (codeOf(error) === "cleanup") throw error;
      fail("binding");
    }
  }

  async function submit(draft: Draft) {
    if (submitting || Date.now() < retryAt) fail("too_fast");
    submitting = true;
    try { await create(draft); }
    catch (error) {
      if (codeOf(error) === "too_fast") retryAt = Date.now() + 2000;
      throw error;
    } finally { submitting = false; }
  }
  return { destination, folder, folders, submit };
}
