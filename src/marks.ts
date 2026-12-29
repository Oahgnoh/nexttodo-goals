import type { Mark, Nt } from "@nexttodo/plugin";
import type { Goal } from "./goals.ts";
import type { Result } from "./progress.ts";

// Marks sync across devices. Use the same symbols in every locale so two
// devices never rewrite each other's translations. NextTodo counts code points.
function label(goals: number, milestones: number): Mark {
  const kind = (goals ? "🎯" : "") + (milestones ? "🚩" : "");
  const count = goals + milestones, limit = goals && milestones ? 9 : 99;
  const suffix = count === 1 ? "" : count > limit ? `${limit}+` : String(count);
  return { text: kind + suffix, color: goals ? "primary" : "warn" };
}

export function deadlines(goals: Goal[], results: Map<string, Result[]>) {
  const days = new Map<string, { goals: number; milestones: number }>();
  function add(day: string | null, kind: "goals" | "milestones") {
    if (!day) return;
    const counts = days.get(day) ?? { goals: 0, milestones: 0 };
    counts[kind]++;
    days.set(day, counts);
  }
  for (const goal of goals) {
    if (goal.archivedAt !== null || goal.status === "completed") continue;
    add(goal.due, "goals");
    if (goal.progress?.kind !== "results") continue;
    for (const result of results.get(goal.id) ?? []) {
      if (result.progress.kind === "milestone" && result.progress.doneAt === null) add(result.due, "milestones");
    }
  }
  // Stable selection at the host's per-plugin limit, independent of key order.
  const wanted = new Map<string, Mark>();
  for (const day of [...days.keys()].sort().slice(0, 2000)) {
    const { goals, milestones } = days.get(day)!;
    wanted.set(day, label(goals, milestones));
  }
  return wanted;
}

export async function markChanges(marks: Nt["marks"], wanted: Map<string, Mark>) {
  // list is scoped to this plugin, not to whatever the calendar happens to show.
  // Read the whole supported date range, including days no goal references now.
  const current = await marks.list("0001-01-01", "9999-12-31");
  const changes: [string, Mark | null][] = [];
  for (const { day, mark } of current) {
    const next = wanted.get(day);
    if (!next) changes.push([day, null]); // free slots before adding new dates
    else if (next.text === mark.text && next.color === mark.color) wanted.delete(day);
  }
  changes.push(...wanted);
  return changes;
}
