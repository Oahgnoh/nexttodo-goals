import { el } from "./dom";
import { formatDayLabel } from "./date-label";
import type { strings } from "./strings";

export type Language = keyof typeof strings;
export const zh = {
  scope: "选择目标", allGoals: "全部目标", resetGoal: "显示全部目标", range: "时间范围", all: "全部",
  short: (n: number) => `${n}天`, more: "更多统计", collapse: "收起统计", breakdown: "查看分布",
  total: "完成事项", subtotal: "已核实小计", active: "活跃天数", average: "活跃日均", peak: "单日最高",
  tasks: (_n: number) => "项", days: (_n: number) => "天", count: (n: number) => `${n} 项`,
  compare: (n: number, d: number) => d ? `比前 ${n} 天${d > 0 ? "多" : "少"} ${Math.abs(d)} 项` : `与前 ${n} 天持平`,
  trend: "完成趋势", daily: "按日", weekly: "按周", unit: "统计粒度", view: (n: number) => `查看 ${n} 项`,
  pick: "点选柱形筛选记录", clear: "取消筛选", noRecord: "无可核实记录", filter: "按完成日期筛选", weekFilter: "按完成周筛选",
  reset: "显示全部日期", allDays: "全部日期", previous: "上一个有记录的日期", next: "下一个有记录的日期",
  prevWeek: "上一个有记录的周", nextWeek: "下一个有记录的周", records: "完成记录", newer: "上一页记录", older: "下一页记录",
  info: "统计说明", note: "只统计计入进度、当前已达成且完成时间可靠的一次性事项。空白表示没有可核实的记录。",
  basis: "活跃天数是有完成记录的天数。日均只算活跃日，最高值并列时取最近一天。周一为每周起点，日期和时段按当前时区计算。",
  compareNote: "对比所选范围与之前等长的时段。全部时间、记录不完整或上期无记录时不比较。点选日期或周只筛选完成记录。",
  sparse: "密集日期按列展示最高值并标记最低值，可用方向键或日期按钮逐项查看。",
  frozen: "按现有记录统计，与冻结摘要可能不同。", incomplete: "部分记录无法核实，未计入统计。",
  empty: "无可用记录", showAll: "查看全部时间", start: "完成关联的一次性事项后，记录会显示在这里。",
  distribution: "目标分布", others: "其他", expand: "完整分布", less: "收起",
  byWeekday: "星期分布",
  weekdays: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
  weekdaysShort: ["一", "二", "三", "四", "五", "六", "日"], heat: "完成时段", heatHint: "每 4 小时完成项数",
  low: "少", high: "多", hour: "时", local: "当地时间", busiest: (time: string, n: number, p: string) => `${time} 时最多 · ${n} 项 · ${p}`,
};
export type Copy = typeof zh;
export const en: Copy = {
  scope: "Select a goal", allGoals: "All goals", resetGoal: "Show all goals", range: "Date range", all: "All", short: n => `${n}d`,
  more: "More stats", collapse: "Hide stats", breakdown: "Breakdown", total: "Completed", subtotal: "Verified subtotal", active: "Active days", average: "Per active day", peak: "Daily high",
  tasks: n => n === 1 ? "task" : "tasks", days: n => n === 1 ? "day" : "days", count: n => `${n} task${n === 1 ? "" : "s"}`,
  compare: (n, d) => d ? `${Math.abs(d)} ${d > 0 ? "more" : "fewer"} than the prior ${n} days` : `Same as the prior ${n} days`,
  trend: "Completion trend", daily: "Daily", weekly: "Weekly", unit: "Group by", view: n => `View ${n}`,
  pick: "Select a bar to filter tasks", clear: "Clear filter", noRecord: "No verified records", filter: "Filter by completion date", weekFilter: "Filter by week",
  reset: "Show all dates", allDays: "All dates", previous: "Previous active day", next: "Next active day", prevWeek: "Previous active week", nextWeek: "Next active week",
  records: "Completed tasks", newer: "Previous page", older: "Next page", info: "How it works",
  note: "Only one-off tasks that count toward progress, are still done and have a verified completion time are included. Gaps mean no verified records.",
  basis: "Only days with completions count toward the average. Tied highs show the latest date. Weeks start Monday. Dates and times use your current time zone.",
  compareNote: "Changes compare the preceding period of equal length. No comparison for all time, incomplete sources or missing prior records. Selecting a day or week only filters the task list.",
  sparse: "Dense bars show the high with a low marker. Use arrow keys or date controls to inspect individual dates.",
  frozen: "Current records may differ from the frozen snapshot.", incomplete: "Some records could not be verified and are excluded.",
  empty: "No records available", showAll: "View all time", start: "Complete a linked one-off task to see it here.",
  distribution: "By goal", others: "Other", expand: "Full breakdown", less: "Show less",
  byWeekday: "By weekday", weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  weekdaysShort: ["M", "T", "W", "T", "F", "S", "S"],
  heat: "By time", heatHint: "Tasks per 4-hour slot", low: "Low", high: "High", hour: "", local: "Local time",
  busiest: (time, n, p) => `Busiest: ${time} · ${n} (${p})`,
};

export function shortDate(day: string, language: Language, includeYear = false) {
  const date = formatDayLabel(day, language);
  if (includeYear) return date;
  return language === "zh" ? date.replace(/^\d+年/, "").replace(" ", " · ") : date.replace(/, \d+$/, "");
}
export const monthDay = (day: string) => `${+day.slice(5, 7)}/${+day.slice(8)}`;
export const percent = (n: number) => n > 0 && n < .05 ? "<0.1%" : `${+n.toFixed(1)}%`;
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  return node;
}
const paths = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  down: "m6 9 6 6 6-6", left: "m15 6-6 6 6 6", right: "m9 6 6 6-6 6", x: "M6 6l12 12M6 18 18 6",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 7.7v.1",
  calendar: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 14h1m3 0h1m3 0h.1M8 17h1m3 0h1",
  check: "m5 12 4.5 4.5L19 7", trend: "m3 17 6-6 4 4 8-9m-6 0h6v6",
  decline: "m3 7 6 6 4-4 8 9m-6 0h6v-6", steady: "M4 12h16",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2", warning: "M2 20 12 3l10 17ZM12 10v4m0 3v.1",
};
export function mark(name: keyof typeof paths, size = 16) {
  const node = svg("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": 1.85, "aria-hidden": "true" });
  node.append(svg("path", { d: paths[name] }));
  return node;
}
export function tool(id: string, symbol: keyof typeof paths, label: string, click: () => void) {
  const node = el("button", "history-tool", mark(symbol, 18)) as HTMLButtonElement;
  node.id = id;
  node.title = label;
  node.setAttribute("aria-label", label);
  node.onclick = click;
  return node;
}
export function enter(node: HTMLElement, direction = 0) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const motion = direction ? direction > 0 ? "switch-next" : "switch-prev" : "surface-enter";
  if (node.classList.contains(motion)) {
    // Only the persistent scope/range container needs to replay a motion.
    for (const animation of node.getAnimations()) {
      if (animation instanceof CSSAnimation) { animation.currentTime = 0; animation.play(); }
    }
    return;
  }
  node.classList.remove("surface-enter", "switch-next", "switch-prev");
  node.classList.add(motion);
}
