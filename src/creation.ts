import type { Data, Nt } from "@nexttodo/plugin";
import { same, validDay, type Goal, type goalStore } from "./goals.ts";
import type { Result } from "./progress.ts";
import { canCount, createPrefix, isLink, isPending, samePosition, validId, type Link, type PendingCreate } from "./links.ts";

type Store = ReturnType<typeof goalStore>;
type Draft = Pick<Link, "goalId" | "resultId" | "role"> & { title: string; folderId: string; due: string | null;
  expected?: { parent: Goal; result?: Result } };
type Host = Pick<Nt, "context" | "data" | "id" | "apply" | "storage">;
type ContinueSetup = (link: Link, finishLink: () => Promise<void>) => Promise<void>;

function fail(code: string): never {
  throw Object.assign(new Error(code), { code });
}

export function codeOf(value: unknown) {
  return typeof value === "object" && value && "code" in value ? String(value.code) : "";
}

// The host may trim ancestors at the scope boundary. Check every visible level;
// the host enforces the full ancestry and write grant inside apply itself.
export function writableFolder(data: Pick<Data, "folders" | "shares">, user: string, id: string) {
  const folders = new Map(data.folders.map(f => [f.id, f]));
  const shares = new Map(data.shares.map(s => [s.folder_id, s]));
  const seen = new Set<string>();
  if (!validId(id)) fail("folder_missing");
  for (let at: string | null = id; at != null;) {
    const folder = folders.get(at);
    if (!folder || seen.has(at)) fail("folder_missing");
    seen.add(at);
    if (folder.archived_at != null) fail("folder_archived");
    const share = shares.get(at);
    if ((folder.plugin && folder.plugin.access !== "edit") || (share && share.owner !== user &&
        (!share.members.includes(user) || share.viewers.includes(user)))) fail("folder_readonly");
    at = folder.parent_id;
  }
  return folders.get(id)!.name;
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

  async function destination(goalId: string, resultId: string | null) {
    if (!validId(goalId) || (resultId !== null && !validId(resultId))) fail("destination");
    await store.checkNoCreate(goalId);
    const { parent, result } = await store.linkTarget(goalId, resultId);
    return { parent, result, countable: canCount(parent, result, { repeating: false }) };
  }

  async function folder(id: string) {
    return writableFolder(await host.data(), host.context.user, id);
  }

  async function create({ goalId, resultId, role, folderId, title, due, expected }: Draft, continueSetup?: ContinueSetup) {
    if (!title.trim() || !validDay(due) || !validId(folderId)) fail("invalid");
    const target = await destination(goalId, resultId);
    function check({ parent, result }: { parent: Goal; result?: Result }) {
      if (!same(parent, (expected ?? target).parent) || !same(result, (expected ?? target).result)) fail("conflict");
    }
    check(target);
    if (role === "count" && !target.countable) fail("destination");
    await folder(folderId);
    const operationId = host.id(), taskId = host.id();
    const link: Link = { version: 1, taskId, goalId, resultId, role, linkedAt: Date.now() };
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
      check(await store.linkTarget(goalId, resultId));
      await folder(folderId);
    } catch (error) { return rejected(error); }
    try {
      await host.apply([{ op: "task.create", id: taskId, title: title.trim(), folder_id: folderId,
        ...(due ? { due: { date: due } } : {}) }]);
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
    let cleanupOnly = false;
    async function finishLink() {
      const current = await storage.get(key);
      if (same(current, item)) await storage.set(key, confirmed);
      else if (!same(current, confirmed)) {
        if (current === undefined && same(await storage.get("link:" + taskId), link)) return;
        fail("conflict");
      }
      check(await store.linkTarget(goalId, resultId));
      try { await resolveCreate(storage, store, confirmed, cleanupOnly ? "cleanup" : "link"); }
      catch (e) { if (codeOf(e) === "cleanup") cleanupOnly = true; throw e; }
    }
    if (continueSetup) return continueSetup(link, finishLink);
    try {
      await finishLink();
    } catch (error) {
      // Even if the step update failed, the original record still has the ID.
      if (codeOf(error) === "cleanup") throw error;
      fail("binding");
    }
  }

  async function submit(draft: Draft, continueSetup?: ContinueSetup) {
    if (submitting || Date.now() < retryAt) fail("too_fast");
    submitting = true;
    try { await create(draft, continueSetup); }
    catch (error) {
      if (codeOf(error) === "too_fast") retryAt = Date.now() + 2000;
      throw error;
    } finally { submitting = false; }
  }
  return { destination, folder, submit };
}
