import type { Badge, Nt } from "@nexttodo/plugin";
import { decodeGoal } from "./goals.ts";
import { isLink } from "./links.ts";

export function shortGoalName(name: string) {
  // NextTodo counts Unicode code points (not UTF-16 code units) and trims.
  const chars = Array.from(name.replace(/\s+/gu, " ").trim());
  return chars.length > 8 ? `${chars.slice(0, 7).join("").trimEnd()}…` : chars.join("");
}

// Read only the placement projection, not the board, entries or task history.
async function targets(storage: Nt["storage"]) {
  const keys = (await storage.keys()).filter(key => key.startsWith("link:"));
  const links = await Promise.all(keys.map(async key => {
    const value = await storage.get(key);
    if (isLink(value, key.slice(5))) return value;
  }));
  const names = new Map<string, string>();
  const ids = new Set(links.flatMap(link => link ? [link.goalId] : []));
  await Promise.all([...ids].map(async id => {
    const goal = decodeGoal(await storage.get(`goal:${id}`), id);
    if (goal?.archivedAt === null) names.set(id, shortGoalName(goal.name));
  }));
  const wanted = new Map<string, string>();
  for (const link of links) {
    const name = link && names.get(link.goalId);
    if (link && name) wanted.set(link.taskId, name);
  }
  return wanted;
}

function matches(badge: Badge | undefined, name: string) {
  return badge?.text === name && badge.color === "primary" && badge.place === undefined &&
    badge.html === undefined && badge.rank === undefined;
}

// The background owns every badge write. A minute tick only compares this
// plugin's presentation. A real delta or resume warrants a fresh scope check.
export function createBadgeSync(nt: Pick<Nt, "data" | "storage" | "badges">, active = () => true) {
  let running: Promise<void> | undefined;
  let requested = false, recheckAccess = false;
  let retryAt = 0;
  const hidden = new Set<string>();

  async function reconcile(checkAccess: boolean) {
    const wanted = await targets(nt.storage);
    const current = new Map((await nt.badges.list()).map(({ task, badge }) => [task, badge]));
    if (!checkAccess && ![...wanted].some(([id, name]) => !hidden.has(id) && !matches(current.get(id), name)) &&
        ![...current.keys()].some(id => !wanted.has(id) || hidden.has(id))) return;

    if (wanted.size) {
      // A failed read is not an empty scope. Abort without clearing anything.
      const visible = new Set((await nt.data()).tasks.map(task => task.id));
      hidden.clear();
      for (const id of wanted.keys()) if (!visible.has(id)) {
        hidden.add(id);
        wanted.delete(id);
      }
    } else hidden.clear();

    const changes: [string, Badge | null][] = [];
    for (const id of current.keys()) if (!wanted.has(id)) changes.push([id, null]);
    for (const [id, text] of wanted) {
      if (!matches(current.get(id), text)) changes.push([id, { text, color: "primary" }]);
    }
    // MAX_OPS in the host. Never send an empty batch or replay a successful
    // prefix after failure: the next run compares against badges.list again.
    for (let i = 0; i < changes.length; i += 1000) {
      if (!active() || requested) return;
      await nt.badges.set(Object.fromEntries(changes.slice(i, i + 1000)));
    }
  }

  async function drain() {
    while (requested && active() && Date.now() >= retryAt) {
      const check = recheckAccess;
      requested = recheckAccess = false;
      try { await reconcile(check); }
      catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "too_fast") {
          retryAt = Date.now() + 60_000;
        }
        // Never guess after a partial read or spin on an unavailable host.
        recheckAccess = true;
        break;
      }
    }
    running = undefined;
  }

  return (checkAccess = true) => {
    requested = true;
    recheckAccess ||= checkAccess;
    return running ??= Promise.resolve().then(drain);
  };
}
