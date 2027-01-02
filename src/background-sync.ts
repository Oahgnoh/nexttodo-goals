import type { Badge, Nt } from "@nexttodo/plugin";
import { reconcileAutoLinks } from "./auto-link.ts";
import { goalStore, type Goal } from "./goals.ts";
import type { Link } from "./links.ts";
import { deadlines, markChanges } from "./marks.ts";

export function shortGoalName(name: string) {
  // NextTodo counts Unicode code points (not UTF-16 code units) and trims.
  const chars = Array.from(name.replace(/\s+/gu, " ").trim());
  return chars.length > 8 ? `${chars.slice(0, 7).join("").trimEnd()}…` : chars.join("");
}

export function taskBadge(name: string): Badge {
  return { text: shortGoalName(name), color: "primary" };
}

// User actions can publish the affected row without waiting for the background
// reconciliation pass. Callers deliberately treat failures as best effort;
// the background pass remains the repair path for throttles and stale access.
export async function writeTaskBadge(nt: Pick<Nt, "badges">, taskId: string, name: string | null) {
  await nt.badges.set({ [taskId]: name === null ? null : taskBadge(name) });
}

function targets(goals: Goal[], links: Iterable<Link>) {
  const names = new Map<string, string>();
  for (const goal of goals) names.set(goal.id, shortGoalName(goal.name));
  const wanted = new Map<string, string>();
  for (const link of links) {
    const name = names.get(link.goalId);
    if (name) wanted.set(link.taskId, name);
  }
  return wanted;
}

function matches(badge: Badge | undefined, name: string) {
  return badge?.text === name && badge.color === "primary" && badge.place === undefined &&
    badge.html === undefined && badge.rank === undefined;
}

// One background writer and retry window for all surfaces. Reserve 55 of
// the host's 60 writes/minute for user actions.
export function createBackgroundSync(nt: Pick<Nt, "data" | "storage" | "badges" | "marks">, active = () => true) {
  const store = goalStore(nt.storage);
  const writes: number[] = [];
  let running: Promise<void> | undefined;
  let requested = false, recheckAccess = false;
  let retryAt = 0;
  const hidden = new Set<string>();

  async function publish<T>(changes: [string, T | null][], send: (batch: Record<string, T | null>) => Promise<void>) {
    for (let i = 0; i < changes.length; i += 1000) {
      if (!active() || requested) return;
      const now = Date.now();
      while (writes.length && writes[0] <= now - 60_000) writes.shift();
      if (writes.length >= 5) {
        retryAt = writes[0] + 60_000;
        return;
      }
      writes.push(now);
      await send(Object.fromEntries(changes.slice(i, i + 1000)));
    }
  }

  async function reconcileBadges(wanted: Map<string, string>, checkAccess: boolean, read: Nt["data"]) {
    const current = new Map((await nt.badges.list()).map(({ task, badge }) => [task, badge]));
    if (!checkAccess && ![...wanted].some(([id, name]) => !hidden.has(id) && !matches(current.get(id), name)) &&
        ![...current.keys()].some(id => !wanted.has(id) || hidden.has(id))) return;

    if (wanted.size) {
      // A failed read is not an empty scope. Abort without clearing anything.
      const visible = new Set((await read()).tasks.map(task => task.id));
      hidden.clear();
      for (const id of wanted.keys()) if (!visible.has(id)) {
        hidden.add(id);
        wanted.delete(id);
      }
    } else hidden.clear();

    const changes: [string, Badge | null][] = [];
    for (const id of current.keys()) if (!wanted.has(id)) changes.push([id, null]);
    for (const [id, text] of wanted) {
      if (!matches(current.get(id), text)) changes.push([id, taskBadge(text)]);
    }
    await publish(changes, batch => nt.badges.set(batch));
  }

  function throttled(error: unknown) {
    return error && typeof error === "object" && "code" in error && error.code === "too_fast";
  }

  async function reconcile(checkAccess: boolean) {
    // A single authorized read per pass, shared by deadlines, badges and auto links.
    const { goals, links, rules, skips } = await store.list({ actionsOnly: true });
    let data: ReturnType<Nt["data"]> | undefined;
    const read = () => data ??= nt.data();
    try {
      const changes = await markChanges(nt.marks, deadlines(goals));
      await publish(changes, batch => nt.marks.set(batch));
    } catch (error) {
      if (throttled(error)) throw error;
      // Missing or unreadable marks must not disable task badges. Re-list
      // next time rather than guessing or replaying a successful prefix.
    }
    if (Date.now() >= retryAt && active() && !requested) await reconcileBadges(targets(goals, links.values()), checkAccess, read);
    else recheckAccess ||= checkAccess;
    if (rules.size && Date.now() >= retryAt && active() && !requested) {
      const auto = await reconcileAutoLinks(store, read, { rules, skips, links, goals });
      if (auto.added.length && !requested) {
        await reconcileBadges(targets(goals, [...links.values(), ...auto.added]), checkAccess, read);
      }
    }
  }

  async function drain() {
    while (requested && active() && Date.now() >= retryAt) {
      const check = recheckAccess;
      requested = recheckAccess = false;
      try { await reconcile(check); }
      catch (error) {
        if (throttled(error)) retryAt = Date.now() + 60_000;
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
