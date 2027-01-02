import { el } from "./dom.ts";
import type { Goal } from "./goals";
import type { Health } from "./health.ts";
import type { Score } from "./progress";

const zh = {
  time: (percent: number) => `时间已过 ${percent}%`,
  dates: "补全起止日期后可对照进度", sameDay: "同日目标不比较进度",
  upcoming: "尚未开始", overdue: "已逾期", near: "临近截止", stalled: "停滞",
  pace: { ahead: "进度领先", behind: "进度落后", onTrack: "进度正常" },
  today: "今天截止",
  idle: (n: number) => `已 ${n} 天无进展`,
  tasks: (_n: number) => "项", remaining: (n: number) => `剩 ${n} 项`,
};
const en: typeof zh = {
  time: percent => `${percent}% elapsed`,
  dates: "Set both dates to check pace", sameDay: "No pace check for one-day goals",
  upcoming: "Not started", overdue: "Overdue", near: "Due soon", stalled: "Stalled",
  pace: { ahead: "Ahead of schedule", behind: "Behind schedule", onTrack: "On track" },
  today: "Due today",
  idle: n => `No progress for ${n} days`,
  tasks: n => n === 1 ? "task" : "tasks", remaining: n => `${n} left`,
};
export const healthStrings = { zh, en };
type Labels = typeof zh;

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

// The overview shows one reason. Details reuse its tone and keep all flags.
export function healthSummary(t: Labels, health: Health) {
  if (health.phase === "overdue") return { tone: "error", symbol: "clock", text: t.overdue };
  if (health.phase === "upcoming") return { tone: "muted", symbol: "clock", text: t.upcoming };
  if (health.near) return { tone: "warn", symbol: "clock", text: health.near === 1 ? t.today : t.near };
  if (health.comparison?.status === "behind") return { tone: "warn", symbol: "triangle-alert", text: t.pace.behind };
  if (health.stalled) return { tone: "warn", symbol: "clock", text: t.stalled };
}

export function healthGuidance(t: Labels, goal: Goal, health: Health) {
  const { phase, time, comparison, near, stalled } = health;
  const row = el("div", "action-guidance health");
  // The hero already shows the countdown and actual completion percentage.
  if (near) row.append(el("p", "health-flag", near === 1 ? t.today : t.near));
  if (phase !== "active") {
    const status = el("p", "pace-status", t[phase]);
    status.dataset.tone = phase === "overdue" ? "error" : "muted";
    row.append(status);
  } else if (comparison && time) {
    const pace = el("p", "pace-status", t.pace[comparison.status], el("span", "pace-time", ` · ${t.time(time.percent)}`));
    pace.dataset.tone = comparison.status === "behind" ? "warn" : "normal";
    row.append(pace);
  } else if (goal.evenPace) {
    row.append(el("p", "muted", goal.start && goal.due ? t.sameDay : t.dates));
  }
  if (stalled) row.append(el("p", "health-flag", t.idle(stalled.days)));
  if (row.childElementCount) return row;
}
