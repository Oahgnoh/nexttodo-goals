import type { Mark, Nt } from "@nexttodo/plugin";
import type { Goal } from "./goals.ts";

// Marks sync across devices. Use the same symbols in every locale so two
// devices never rewrite each other's translations. NextTodo counts code points.
function label(count: number): Mark {
  const suffix = count === 1 ? "" : count > 99 ? "99+" : String(count);
  return { text: "🎯" + suffix, color: "primary" };
}

export function deadlines(goals: Goal[]) {
  const days = new Map<string, number>();
  for (const goal of goals) {
    if (goal.archivedAt !== null || goal.status === "completed" || !goal.due) continue;
    days.set(goal.due, (days.get(goal.due) ?? 0) + 1);
  }
  // Stable selection at the host's per-plugin limit, independent of key order.
  const wanted = new Map<string, Mark>();
  for (const day of [...days.keys()].sort().slice(0, 2000)) {
    wanted.set(day, label(days.get(day)!));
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
