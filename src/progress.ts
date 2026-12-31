export type Score = {
  state: "ready" | "unset" | "incomplete";
  ratio: number | null;
  percent: number | null;
  achieved: boolean;
  current: number | null;
  total: number | null;
};

// Only the current authorized task snapshot contributes, never completion events.
type Task = {
  id: string;
  role: "count" | "action";
  status: "ready" | "waiting" | "paused" | "done" | "dropped" | "deleted" | "invisible";
  repeating?: boolean;
};
export type Input = { tasks?: readonly Task[]; incomplete?: boolean };

function invalid(): never {
  throw Object.assign(new Error("invalid"), { code: "invalid" });
}

function empty(state: "unset" | "incomplete"): Score {
  return { state, ratio: null, percent: null, achieved: false, current: null, total: null };
}

// Live counts and saved snapshots use exactly the same rounding rules.
export function scoreFromCounts(current: number | null, total: number | null): Score {
  if (current === null || !total) return empty("unset");
  const achieved = current === total;
  // Multiply first for half-percent ties. Reserve 100% for exact completion.
  const percent = achieved ? 100 : Math.min(99, Math.round(current * 100 / total));
  return { state: "ready", current, total, ratio: current / total, percent, achieved };
}

export function measure(input: Input = {}): Score {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid();
  if (input.incomplete) return empty("incomplete");
  const { tasks = [] } = input;
  if (!Array.isArray(tasks)) invalid();
  const seen = new Map<string, Task>();
  let current = 0, total = 0;
  for (const task of tasks) {
    if (typeof task?.id !== "string" || !task.id.trim() || (task.role !== "count" && task.role !== "action") ||
        (task.repeating !== undefined && typeof task.repeating !== "boolean")) invalid();
    const previous = seen.get(task.id);
    if (previous) {
      if (previous.status !== task.status || previous.role !== task.role || !!previous.repeating !== !!task.repeating) invalid();
      continue;
    }
    seen.set(task.id, task);
    if (task.role === "action" || task.repeating || task.status === "deleted" || task.status === "dropped") continue;
    if (task.status === "invisible") return empty("incomplete");
    if (task.status === "done") current++;
    else if (task.status !== "ready" && task.status !== "waiting" && task.status !== "paused") invalid();
    total++;
  }
  return scoreFromCounts(current, total);
}
