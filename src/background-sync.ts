import type { Badge, Card, Nt } from "@nexttodo/plugin";
import { focusKey, goalStore, isFocus, same, type Goal } from "./goals.ts";
import { cardName, focusCard, focusPlan } from "./focus-card.ts";
import type { Link } from "./links.ts";
import { deadlines, markChanges } from "./marks.ts";

export function shortGoalName(name: string) {
  // NextTodo counts Unicode code points (not UTF-16 code units) and trims.
  const chars = Array.from(name.replace(/\s+/gu, " ").trim());
  return chars.length > 8 ? `${chars.slice(0, 7).join("").trimEnd()}…` : chars.join("");
}

function targets(goals: Goal[], links: Iterable<Link>) {
  const names = new Map<string, string>();
  for (const goal of goals) if (goal.archivedAt === null) names.set(goal.id, shortGoalName(goal.name));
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
// the host's 60 writes/minute for user actions (including resumable copies).
export function createBackgroundSync(nt: Pick<Nt, "data" | "storage" | "badges" | "marks" | "cards">,
  active = () => true, nativeRevision = () => 0) {
  const store = goalStore(nt.storage);
  type Snapshot = Awaited<ReturnType<typeof store.list>>;
  let last: { plan: ReturnType<typeof focusPlan>; card: Card | null; revision: number } | undefined;
  let textOnly = false;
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

  async function reconcileCard(snapshot: Snapshot, checkAccess: boolean, read: Nt["data"]) {
    if (!nt.cards?.list || !nt.cards.set) return;
    const current = (await nt.cards.list()).find(row => row.name === cardName)?.card ?? null;
    const plan = focusPlan(snapshot);
    const revision = nativeRevision();
    // On a quiet minute compare the selected definitions and host card only.
    // Never poll nt.data() for the board, or re-publish a cached task title.
    if (!checkAccess && last?.revision === revision && same(last.plan, plan) && same(last.card, current)) return;
    let card: Card | null = null;
    if (plan) {
      const data = plan.links.length ? await read().catch(error => {
        if (throttled(error)) throw error;
        return undefined; // fail closed for this public summary, not for task badges
      }) : undefined;
      card = focusCard(plan, data);
    }
    async function send(value: Card | null) {
      last = { plan, card: value, revision };
      if (same(current, value)) return;
      // Recheck the choice after native reads. A malformed preference is not
      // consent to display a stale title; leave the record itself untouched.
      if (plan && !same(await store.get(plan.goal.id), plan.goal)) return;
      const choice = await nt.storage.get(focusKey);
      if (!same(isFocus(choice) ? choice : undefined, snapshot.focus) || revision !== nativeRevision()) return;
      await publish<Card>([[cardName, value]], batch => nt.cards.set(cardName, batch[cardName]));
    }
    if (!card || same(card, current)) return send(card);
    // Normally the renderer simply ignores unsupported HTML. If a client
    // explicitly rejects it, keep the accessible fields and remember this
    // device's fallback. Never retry a rate limit or ambiguous failure here.
    if (!textOnly) {
      try { return await send(card); }
      catch (error) {
        if (!error || typeof error !== "object" || !("code" in error) ||
            (error.code !== "unsupported" && error.code !== "invalid" && error.code !== "not_found")) throw error;
        textOnly = true;
      }
    }
    const { html, ...plain } = card;
    await send(plain);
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
      if (!matches(current.get(id), text)) changes.push([id, { text, color: "primary" }]);
    }
    await publish(changes, batch => nt.badges.set(batch));
  }

  function throttled(error: unknown) {
    return error && typeof error === "object" && "code" in error && error.code === "too_fast";
  }

  async function reconcile(checkAccess: boolean) {
    // A single authorized read per pass, shared by the card and badges. Only
    // the chosen goal's entries are read; no templates or creation journals.
    const snapshot = await store.list(true, undefined, true);
    const { goals, results, links } = snapshot;
    let data: ReturnType<Nt["data"]> | undefined;
    const read = () => data ??= nt.data();
    try { await reconcileCard(snapshot, checkAccess, read); }
    catch (error) {
      last = undefined;
      if (throttled(error)) throw error;
      // A host without cards can still render marks and badges.
    }
    try {
      const changes = await markChanges(nt.marks, deadlines(goals, results));
      await publish(changes, batch => nt.marks.set(batch));
    } catch (error) {
      if (throttled(error)) throw error;
      // Missing or unreadable marks must not disable task badges. Re-list
      // next time rather than guessing or replaying a successful prefix.
    }
    if (Date.now() >= retryAt && active() && !requested) await reconcileBadges(targets(goals, links.values()), checkAccess, read);
    else recheckAccess ||= checkAccess;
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
