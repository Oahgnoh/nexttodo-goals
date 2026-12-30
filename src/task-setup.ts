import { same, type Goal, type goalStore } from "./goals.ts";
import { eligible, linkState, type Link, type References, type TaskView } from "./links.ts";
import { measure } from "./progress.ts";

type Board = Pick<References, "tasks" | "incomplete" | "deleted" | "byGoal"> & {
  goals: Goal[]; links: Map<string, Link>; invalidLinks: Set<string>; readError: boolean;
};
export type Candidate = { link: Link; task?: TaskView; deleted: boolean };
export type Incoming = { task: TaskView; previous?: Link };

export function candidates(board: Board, id: string, except?: string): Candidate[] {
  return (board.byGoal.get(id) ?? []).filter(l => l.taskId !== except && l.resultId === null)
    .map(link => ({ link, task: board.tasks.get(link.taskId), deleted: board.deleted.has(link.taskId) }));
}

export function estimate(rows: Candidate[], picks: Set<string>, incoming?: TaskView | "new") {
  const tasks = rows.flatMap(({ task }) => eligible(task) && picks.has(task.id) ?
    [{ id: task.id, status: task.status, role: "count" as const }] : []);
  if (incoming) tasks.push(incoming === "new" ? { id: ":new", status: "ready", role: "count" }
    : { id: incoming.id, status: incoming.status, role: "count" });
  return measure({ kind: "tasks" }, { tasks, incomplete: rows.some(row => !row.task && !row.deleted) });
}

function conflict(): never { throw Object.assign(new Error("conflict"), { code: "conflict" }); }

// One confirmed, immutable request. A new task is linked safely as an action by
// the existing create journal before joining the batch. No retry here can apply
// a native operation. A lost reply is accepted only for the exact attempted row.
export function taskSetup(store: ReturnType<typeof goalStore>, read: () => Promise<Board>,
    previous: Goal, next: Goal, rows: Candidate[], picks: Set<string>, incoming?: Incoming) {
  if (previous.progress || previous.id !== next.id || next.progress?.kind !== "tasks" || previous.summary) conflict();
  const changes: { before?: Link; after: Link; task: TaskView }[] = [];
  const expected = new Map(rows.map(row => [row.link.taskId, row]));
  if (incoming) {
    const { task, previous: before } = incoming;
    if (!eligible(task) || expected.has(task.id) || (before && before.taskId !== task.id)) conflict();
    changes.push({ before, task, after: { version: 1, taskId: task.id, goalId: next.id, resultId: null,
      role: "count", linkedAt: before?.goalId === next.id ? before.linkedAt : next.updatedAt } });
  }
  for (const { link, task } of rows) {
    if (link.goalId !== next.id || link.resultId !== null || link.role !== "action") conflict();
    if (!picks.has(link.taskId)) continue;
    if (!eligible(task) || task.id !== link.taskId) conflict();
    changes.push({ before: link, task, after: { ...link, role: "count" } });
  }
  if (changes.length !== picks.size + Number(!!incoming)) conflict();
  let parentSaved = false, done = 0, running = false, uncertain = false;

  async function verify() {
    const board = await read();
    const owner = board.goals.find(g => g.id === next.id);
    if (board.incomplete.has(next.id)) conflict();
    if (uncertain) {
      if (!parentSaved && same(owner, next)) parentSaved = true;
      else if (parentSaved && done < changes.length && same(board.links.get(changes[done].after.taskId), changes[done].after)) done++;
      uncertain = false;
    }
    if (!same(owner, parentSaved ? next : previous)) conflict();
    const current = new Map([...expected].map(([id, row]) => [id, row.link]));
    if (incoming?.previous?.goalId === next.id) current.set(incoming.task.id, incoming.previous);
    for (const { after } of changes.slice(0, done)) current.set(after.taskId, after);
    const links = board.byGoal.get(next.id) ?? [];
    if (links.length !== current.size || links.some(l => !same(l, current.get(l.taskId)))) conflict();
    if (board.readError && (rows.length || incoming)) throw Object.assign(new Error(), { code: "unavailable" });
    for (const { link, task } of rows) {
      if (!same(linkState(task), linkState(board.tasks.get(link.taskId)))) conflict();
    }
    if (incoming) {
      const { id } = incoming.task;
      if (board.invalidLinks.has(id) || !same(board.links.get(id), done ? changes[0].after : incoming.previous) ||
          !same(linkState(board.tasks.get(id)), linkState(incoming.task))) conflict();
    }
    await store.checkNoCreate(next.id);
  }

  async function run() {
    if (running) conflict();
    running = true;
    try {
      await verify();
      // Leave space under the shared 60 writes/minute limit for the goal,
      // the creation journal and the background. Continue on explicit retry.
      const start = done;
      if (!parentSaved) {
        uncertain = true;
        await store.save(next, previous);
        parentSaved = true;
        uncertain = false;
      }
      while (done < changes.length) {
        if (done - start >= 50) throw Object.assign(new Error(), { code: "too_fast" });
        const { after, before, task } = changes[done];
        uncertain = true;
        await store.saveLink(after, before, { parent: next, task });
        done++;
        uncertain = false;
      }
      if (changes.length) await verify();
    } catch (error) {
      if (uncertain) {
        try { await verify(); } catch { throw error; }
        if (parentSaved && done === changes.length) return;
      }
      throw error;
    } finally { running = false; }
  }
  return { run, verify, get state() { return { parentSaved, done, total: changes.length, uncertain }; } };
}
