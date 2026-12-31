import { el, progressBar } from "./dom.ts";
import type { Goal } from "./goals";
import { advice, type Health } from "./health.ts";
import type { Score } from "./progress";

const zh = {
  time: (n: number, total: number) => `时间进度 · 已过 ${n} / ${total} 天`,
  rule: "按时间判断进度：起止日都算在内，只计已过整天。实际进度与时间进度相差不超过 10 个百分点为正常。",
  dates: "按时间判断进度需要开始和截止日期，暂不比较。", sameDay: "同日目标不比较进度。",
  upcoming: "尚未开始", overdue: "已逾期", near: "临近截止", stalled: "停滞",
  ahead: "领先", behind: "落后", onTrack: "正常", points: "个百分点",
  pace: { ahead: "进度领先", behind: "进度落后", onTrack: "进度正常" },
  days: (n: number) => `含今天还剩 ${n} 天`,
  today: "今天截止",
  idle: (date: string, n: number) => `最近进展 ${date}，已连续 ${n} 个完整自然日无进展。`,
  tasks: (_n: number) => "项", remaining: "还剩", rounded: "向上取整",
  daily: (v: string) => `若均分，建议每天 ${v}`,
};
const en: typeof zh = {
  time: (n, total) => `Time elapsed · ${n} / ${total} days`,
  rule: "Compare with elapsed time: count full days elapsed and include both dates in the total. A gap of up to 10 percentage points either way is on track.",
  dates: "Set a start and a due date to compare progress with elapsed time.", sameDay: "No time comparison for a single-day goal.",
  upcoming: "Not started", overdue: "Overdue", near: "Due soon", stalled: "Stalled",
  ahead: "Ahead", behind: "Behind", onTrack: "On track", points: "percentage points",
  pace: { ahead: "Ahead of schedule", behind: "Behind schedule", onTrack: "On track" },
  days: n => `${n} day${n === 1 ? "" : "s"} left including today`,
  today: "Due today",
  idle: (date, n) => `Last progress: ${date}. No progress for ${n} full calendar days.`,
  tasks: n => n === 1 ? "task" : "tasks", remaining: "Remaining:", rounded: "rounded up",
  daily: v => `Even split: ${v} per day`,
};
export const healthStrings = { zh, en };
type Labels = typeof zh;

function verdict(t: Labels, health: Health) {
  const { phase, comparison } = health;
  if (phase !== "active") return t[phase];
  if (!comparison) return;
  const { status, points } = comparison;
  const amount = Math.abs(points);
  const rounded = Number(amount.toFixed(2));
  // Don't render a just-outside gap as an apparently inclusive boundary.
  const value = status !== "onTrack" && rounded === 10 ? ">10" : rounded;
  if (status === "onTrack") return `${t.onTrack} (${rounded && points > 0 ? "+" : ""}${Number(points.toFixed(2))} ${t.points})`;
  return `${t[status]} ${value} ${t.points}`;
}

export function scoreText(t: { incomplete: string; unset: string }, score: Score) {
  if (score.state === "incomplete") return t.incomplete;
  return score.percent === null ? t.unset : `${score.percent}%`;
}

// A position's own score takes precedence over any schedule indication.
export function progressTone(goal: Goal, score: Score, schedule = "normal") {
  if (score.state === "incomplete") return "error";
  if (goal.status === "paused" || (goal.archivedAt !== null && goal.status !== "completed")) return "muted";
  if (score.state === "unset") return "muted";
  return score.achieved ? "success" : schedule;
}

// The overview shows one reason. Details reuse its tone for the overall bar
// while retaining each individual flag and calculation.
export function healthSummary(t: Labels, health: Health) {
  if (health.phase === "overdue") return { tone: "error", symbol: "clock", text: t.overdue };
  if (health.phase === "upcoming") return { tone: "muted", symbol: "clock", text: t.upcoming };
  if (health.near) return { tone: "warn", symbol: "clock", text: health.near === 1 ? t.today : t.near };
  if (health.comparison?.status === "behind") return { tone: "warn", symbol: "triangle-alert", text: t.pace.behind };
  if (health.stalled) return { tone: "warn", symbol: "clock", text: t.stalled };
}

export function showHealth(t: Labels, panel: HTMLElement, info: HTMLElement, goal: Goal, health: Health) {
  const { time, comparison, near, stalled } = health;
  const section = el("div", "health");
  if (time) {
    info.append(el("div", "pair", el("span", "", t.time(time.elapsed, time.total)),
      el("strong", "time-percent", `${time.percent}%`)), progressBar(time.percent));
  } else if (goal.evenPace) info.append(el("p", "basis", goal.start && goal.due ? t.sameDay : t.dates));
  const status = comparison ? t.pace[comparison.status] : verdict(t, health);
  const paceTone = health.phase === "overdue" ? "error" : health.phase === "upcoming" ? "muted" :
    comparison?.status === "behind" ? "warn" : "normal";
  function pace(cls: string, text: string) {
    const line = el("p", cls, text);
    line.dataset.tone = paceTone;
    return line;
  }
  if (status) section.append(pace("pace-status", status));
  if (comparison) info.append(pace("pace-detail", verdict(t, health)!), el("p", "basis", t.rule));
  if (near) section.append(el("p", "health-flag", panel.querySelector(".remaining") ?
    (near === 1 ? t.today : t.near) : `${t.near} · ${t.days(near)}`));
  if (stalled) section.append(el("p", "health-flag", `${t.stalled} · ${t.idle(stalled.since, stalled.days)}`));
  if (section.childElementCount) panel.append(section);
}

export function showAdvice(t: Labels, container: HTMLElement, score: Score, today: string, due: string | null) {
  const split = advice(score, today, due);
  if (!split) return;
  const { amount, left, daily } = split;
  const line = el("p", "remaining", `${t.remaining} ${amount} ${t.tasks(amount)}`);
  if (left) line.append(` · ${t.days(left)}`);
  if (daily && left) {
    const rounded = daily !== amount / left ? ` (${t.rounded})` : "";
    line.append(el("span", "daily", t.daily(`${daily} ${t.tasks(daily)}`) + rounded));
  }
  container.append(line);
}
