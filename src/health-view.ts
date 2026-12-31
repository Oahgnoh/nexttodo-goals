import { el } from "./dom.ts";
import type { Goal } from "./goals";
import { advice, type Health } from "./health.ts";
import type { Mode, ResultMode, Score } from "./progress";

const zh = {
  time: (n: number, total: number) => `时间进度 · 已过 ${n} / ${total} 天`,
  rule: "按时间判断进度：起止日都算在内，只计已过整天。实际进度与时间进度相差不超过 10 个百分点为正常。",
  dates: "按时间判断进度需要开始和截止日期，暂不比较。", sameDay: "同日目标不比较进度。",
  upcoming: "尚未开始", overdue: "已逾期", near: "临近截止", stalled: "停滞",
  ahead: "领先", behind: "落后", onTrack: "正常", points: "个百分点",
  pace: { ahead: "进度领先", behind: "进度落后", onTrack: "进度正常" },
  milestones: (n: number) => `${n} 个子目标到期未完成`, due: "今日到期，尚未完成", late: "已逾期，尚未完成",
  days: (n: number) => `含今天还剩 ${n} 天`,
  today: "今天截止",
  idle: (date: string, n: number) => `最近进展 ${date}，已连续 ${n} 个完整自然日无进展。`,
  tasks: (_n: number) => "项", times: "次", daysUnit: "天", remaining: "还剩", decrease: "还需减少", rounded: "向上取整",
  daily: (v: string) => `若均分，建议每天 ${v}`,
};
const en: typeof zh = {
  time: (n, total) => `Time elapsed · ${n} / ${total} days`,
  rule: "Compare with elapsed time: count full days elapsed and include both dates in the total. A gap of up to 10 percentage points either way is on track.",
  dates: "Set a start and a due date to compare progress with elapsed time.", sameDay: "No time comparison for a single-day goal.",
  upcoming: "Not started", overdue: "Overdue", near: "Due soon", stalled: "Stalled",
  ahead: "Ahead", behind: "Behind", onTrack: "On track", points: "percentage points",
  pace: { ahead: "Ahead of schedule", behind: "Behind schedule", onTrack: "On track" },
  milestones: n => `${n} unfinished subgoal${n === 1 ? "" : "s"} due`, due: "Incomplete · deadline is today", late: "Overdue and incomplete",
  days: n => `${n} day${n === 1 ? "" : "s"} left including today`,
  today: "Due today",
  idle: (date, n) => `Last progress: ${date}. No progress for ${n} full calendar days.`,
  tasks: n => n === 1 ? "task" : "tasks", times: "times", daysUnit: "days", remaining: "Remaining:", decrease: "Decrease needed:", rounded: "rounded up",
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
  if (health.dueMilestones.size) return { tone: "warn", symbol: "flag", text: t.milestones(health.dueMilestones.size) };
  if (health.near) return { tone: "warn", symbol: "clock", text: health.near === 1 ? t.today : t.near };
  if (health.comparison?.status === "behind") return { tone: "warn", symbol: "triangle-alert", text: t.pace.behind };
  if (health.stalled) return { tone: "warn", symbol: "clock", text: t.stalled };
}

export function showHealth(t: Labels, panel: HTMLElement, info: HTMLElement, goal: Goal, health: Health, track: (percent: number) => HTMLElement) {
  const { time, comparison, near, stalled, dueMilestones } = health;
  const section = el("div", "health");
  if (time) {
    info.append(el("div", "pair", el("span", "", t.time(time.elapsed, time.total)),
      el("strong", "time-percent", `${time.percent}%`)), track(time.percent));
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
  if (dueMilestones.size) section.append(el("p", "health-flag", t.milestones(dueMilestones.size)));
  if (stalled) section.append(el("p", "health-flag", `${t.stalled} · ${t.idle(stalled.since, stalled.days)}`));
  if (section.childElementCount) panel.append(section);
}

export function dailyLabel(t: Labels, split: NonNullable<ReturnType<typeof advice>>, unit: string | null) {
  const { amount, daily, left, whole } = split;
  if (!daily || !left) return "";
  const value = whole || Number.isInteger(daily) ? daily : Number(daily.toPrecision(4));
  const rounded = whole && daily !== amount / left ? ` (${t.rounded})` : "";
  return t.daily(`${value !== daily ? "≈" : ""}${value} ${unit ?? t.tasks(value)}`) + rounded;
}

export function showAdvice(t: Labels, container: HTMLElement, mode: Mode | ResultMode, score: Score,
    today: string, due: string | null, childDue?: string | null) {
  const split = advice(mode, score, today, due, childDue);
  if (!split) return;
  const { amount, left, daily, decrease } = split;
  const unit = mode.kind === "frequency" ? (mode.by === "times" ? t.times : t.daysUnit) : "unit" in mode ? mode.unit : null;
  const quantity = (value: number) => `${value} ${unit ?? t.tasks(value)}`;
  const line = el("p", "remaining", `${decrease ? t.decrease : t.remaining} ${quantity(amount)}`);
  if (left) line.append(` · ${t.days(left)}`);
  // A reading describes a state, not a workload that can be divided into days.
  if (mode.kind !== "latest" && daily && left) line.append(el("span", "daily", dailyLabel(t, split, unit)));
  container.append(line);
}
