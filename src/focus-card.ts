import type { Card, Data } from "@nexttodo/plugin";
import { calendarZone, localMinute } from "./entry-time.ts";
import { progressOf, type goalStore } from "./goals.ts";
import { groupLinks, inputsFor, taskView, type TaskView } from "./links.ts";
import { annotateTasks, blocked, nextAction } from "./next.ts";
import { completionDays } from "./periods.ts";
import { strings } from "./strings.ts";

export const cardName = "focus";
type Snapshot = Awaited<ReturnType<ReturnType<typeof goalStore>["list"]>>;

// The publisher compares just this goal's inputs, never the entire board.
export function focusPlan(snapshot: Snapshot) {
  const { focus } = snapshot;
  if (!focus || snapshot.incomplete.has(focus.goalId)) return;
  const goal = snapshot.goals.find(g => g.id === focus.goalId);
  if (!goal || goal.archivedAt !== null || goal.summary || goal.status !== "active") return;
  const links = [...snapshot.links.values()].filter(link => link.goalId === goal.id);
  return { goal, language: focus.language, links, results: snapshot.results.get(goal.id) ?? [],
    entries: snapshot.entries.get(goal.id) ?? [] };
}

function line(value: string, limit: number) {
  const chars = Array.from(value.replace(/[\s\p{Cc}]+/gu, " ").trim());
  return chars.length > limit ? `${chars.slice(0, limit - 1).join("").trimEnd()}…` : chars.join("");
}

// Only used for text nodes. No user content in CSS, markup or arbitrary attributes.
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

type Plan = NonNullable<ReturnType<typeof focusPlan>>;
export function focusCard(plan: Plan, data?: Data, now = Date.now()): Card | null {
  const { goal, links, entries, results, language } = plan;
  const t = strings[language];
  const tasks = new Map<string, TaskView>();
  if (links.length) {
    if (!data) return null;
    const ids = new Set(links.map(link => link.taskId));
    for (const task of data.tasks) if (ids.has(task.id)) tasks.set(task.id, taskView(task));
    // Never leave a task title on a synced surface after losing its scope.
    if (tasks.size !== ids.size) return null;
    annotateTasks(data, tasks);
    if (goal.progress?.kind === "frequency" || results.some(r => r.progress.kind === "frequency")) {
      if (!Array.isArray(data.completions)) return null;
      const counted = new Set(links.filter(l => l.role === "count").map(l => l.taskId));
      for (const [id, days] of completionDays(data.completions, counted)) tasks.get(id)!.completionDays = days;
    }
  }
  const source = { tasks, byGoal: groupLinks(links), entries: new Map([[goal.id, entries]]), results: new Map([[goal.id, results]]),
    deleted: new Set<string>(), incomplete: new Set<string>(), clock: localMinute(now, calendarZone(data?.prefs?.fixed_time_zone)) };
  // Only lifetime progress goes on the card. No countdown, period rollover or
  // task status inferred from wall time; the host owns the next ready action.
  const { evaluation } = progressOf(goal, results, inputsFor(goal.id, source));
  const { score } = evaluation;
  if (score.state === "incomplete") return null;
  const next = nextAction(goal, source);
  // The prompt covers the next task only, not unrelated predecessor titles.
  const reason = next ? null : blocked(goal, source, evaluation).key;
  const step = next ? `${t.nextStep} · ${next.task.title}` : reason === "prerequisites" ? t.focusPrerequisite :
    reason === "notStarted" ? t.focusScheduled : t[reason!];
  const name = line(goal.name, 80) || t.focused;
  const title = line(name, 20);
  const value = score.percent === null ? undefined : `${score.percent}%`;
  const state = value ?? (goal.progress ? t.unset : t.unconfigured);
  const text = line([!value && state, line(step, 110), name !== title && name].filter(Boolean).join(" · "), 200);
  // Plugin API 1.9+ uses these inert attributes. Earlier hosts ignore them and
  // keep their normal whole-card link to the plugin's first page.
  const open = /^[a-zA-Z0-9_-]{1,64}$/.test(goal.id) ? ` data-open="goals" data-item="${goal.id}"` : "";
  const rail = value ? `<div class="rail"><div style="width:${value}"></div></div>` : "";
  const html = `<div class="focus"${open}><div class="eyebrow">${t.focused}</div>` +
    `<div class="headline"><strong>${escape(name)}</strong><b>${state}</b></div>${rail}` +
    `<div class="step">${escape(line(step, 150))}</div></div>`;
  return { title, text, ...(value && { value, progress: score.ratio! }), html };
}
