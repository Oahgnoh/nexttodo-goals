export type Mode = { kind: "tasks" };
export type Score = {
  state: "ready" | "unset" | "incomplete";
  ratio: number | null;
  percent: number | null;
  achieved: boolean;
  current: number | null;
  total: number | null;
};
export type Evaluation = { score: Score };

// Only the current authorized task snapshot contributes, never completion events.
type Task = {
  id: string;
  role: "count" | "action";
  status: "ready" | "waiting" | "paused" | "done" | "dropped" | "deleted" | "invisible";
  repeating?: boolean;
};
export type Input = { tasks?: readonly Task[]; incomplete?: boolean };
export type Inputs = { root?: Input; incomplete?: boolean };

function invalid(): never {
  throw Object.assign(new Error("invalid"), { code: "invalid" });
}

export function validMode(value: unknown): value is Mode {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === 1 && Object.hasOwn(value, "kind") && (value as Mode).kind === "tasks";
}

function empty(state: "unset" | "incomplete"): Score {
  return { state, ratio: null, percent: null, achieved: false, current: null, total: null };
}

export function measure(mode: Mode, input: Input = {}): Score {
  if (!validMode(mode) || !input || typeof input !== "object" || Array.isArray(input)) invalid();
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
  if (!total) return empty("unset");
  const achieved = current === total;
  // Multiply before dividing so exact half-percent ties round up. Only a fully
  // completed set can display 100%, even when there are hundreds of tasks.
  const percent = achieved ? 100 : Math.min(99, Math.round(current * 100 / total));
  return { state: "ready", current, total, ratio: current / total, percent, achieved };
}

export function evaluate(mode: Mode, inputs: Inputs = {}): Evaluation {
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) invalid();
  return { score: measure(mode, inputs.incomplete ? { incomplete: true } : inputs.root) };
}
