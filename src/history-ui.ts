import { el } from "./dom";
import { formatDayLabel } from "./date-label";
import type { strings } from "./strings";

export type Language = keyof typeof strings;
export const zh = {
  scope: "选择目标", allGoals: "全部目标", range: "时间范围", all: "全部", allTime: "全部时间", recent: (n: number) => `近 ${n} 天`,
  short: (n: number) => `${n}天`, tabs: ["概览", "分布", "记录"],
  total: "完成事项", subtotal: "已核实小计", active: "活跃天数", average: "活跃日均", peak: "单日最高",
  tasks: "项", days: "天", count: (n: number) => `${n} 项`, compare: (n: number) => `较前 ${n} 天`,
  trend: "完成趋势", daily: "按日", weekly: "按周", unit: "统计粒度", bars: "每日完成", line: "近 7 天活跃日均",
  weekBars: "每周完成", weekLine: "周内活跃日均", view: (n: number) => `查看 ${n} 项`,
  insight: (n: number, d?: number) => `近 7 天完成 ${n} 项` + (d === undefined ? "" : d ? `，比前 7 天${d > 0 ? "多" : "少"} ${Math.abs(d)} 项` : "，与前 7 天持平"),
  blank: "空白表示无可核实记录", noRecord: "无可核实记录", filter: "按完成日期筛选", weekFilter: "按完成周筛选",
  reset: "显示全部日期", allDays: "全部日期", previous: "上一个有记录的日期", next: "下一个有记录的日期",
  prevWeek: "上一个有记录的周", nextWeek: "下一个有记录的周", records: "完成记录", newer: "上一页记录", older: "下一页记录",
  info: "统计说明", note: "只统计当前计入进度、仍为已完成且有可靠完成时间的一次性事项。活跃天数是有完成记录的天数，活跃日均为完成量除以活跃天数。单日最高并列时显示最近一天。",
  basis: "空白日期表示没有可核实的记录，不代表完成量为零。均线为当日及之前 6 个自然日的完成量除以活跃天数，无活跃日时断开。按周以周一为起点，只汇总范围内的日期，折线为周内活跃日均。",
  compareNote: "与此前等长周期比较；全部时间、来源不完整或缺少可比记录时不显示环比。选择日期或周仅筛选下方记录。时段按当前时区统计。",
  sparse: "密集日期按列展示最高值并标记最低值，可用方向键或日期按钮逐项查看。",
  frozen: "按现有记录统计，与冻结摘要可能不同。", incomplete: "部分记录无法核实，未计入统计。",
  empty: "无可用记录", showAll: "查看全部时间", start: "完成关联的一次性事项后，记录会显示在这里。",
  distribution: "目标分布", goals: (n: number) => `${n} 个目标`, others: "其他", expand: "完整分布", less: "收起",
  share: (n: number, p: string) => `前两个目标共 ${n} 项，占 ${p}`, byWeekday: "星期分布",
  weekdays: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"], heat: "完成时段", heatHint: "每格为完成事项数",
  low: "少", high: "多", hour: "时", local: "当地时间", busiest: (time: string, n: number, p: string) => `${time}完成最多，共 ${n} 项，占 ${p}`,
};
export type Copy = typeof zh;
export const en: Copy = {
  scope: "Select a goal", allGoals: "All goals", range: "Date range", all: "All", allTime: "All time", recent: n => `Last ${n} days`, short: n => `${n}d`,
  tabs: ["Overview", "Breakdown", "Records"], total: "Completed", subtotal: "Verified subtotal", active: "Active days", average: "Per active day", peak: "Daily high",
  tasks: "tasks", days: "days", count: n => `${n} task${n === 1 ? "" : "s"}`, compare: n => `vs prior ${n}d`,
  trend: "Completion trend", daily: "Daily", weekly: "Weekly", unit: "Group by", bars: "Daily total", line: "7-day active-day avg.",
  weekBars: "Weekly total", weekLine: "Avg. per active day", view: n => `View ${n}`,
  insight: (n, d) => `${n} task${n === 1 ? "" : "s"} in the last 7 days` + (d === undefined ? "" : d ? `, ${Math.abs(d)} ${d > 0 ? "more" : "fewer"} than the prior 7` : ", same as the prior 7"),
  blank: "Gaps mean no verified records", noRecord: "No verified records", filter: "Filter by completion date", weekFilter: "Filter by week",
  reset: "Show all dates", allDays: "All dates", previous: "Previous active day", next: "Next active day", prevWeek: "Previous active week", nextWeek: "Next active week",
  records: "Completed tasks", newer: "Previous page", older: "Next page", info: "How it works",
  note: "Only counted one-off tasks that are still done and have a verified completion time are included. The average divides completions by days with records. Tied highs show the latest date.",
  basis: "Gaps mean no verified records, not zero completions. The line averages each day and the preceding six calendar days over active days only. With none, the line breaks. Weeks start Monday and only include dates in range; the line shows each week’s average per active day.",
  compareNote: "Changes compare the preceding period of equal length. No changes for all time, incomplete sources or missing comparison records. Selecting a day or week only filters records. Times use your current time zone.",
  sparse: "Dense bars show the high with a low marker. Use arrow keys or date controls to inspect individual dates.",
  frozen: "Current records may differ from the frozen snapshot.", incomplete: "Some records could not be verified and are excluded.",
  empty: "No records available", showAll: "View all time", start: "Complete a linked one-off task to see it here.",
  distribution: "By goal", goals: n => `${n} goal${n === 1 ? "" : "s"}`, others: "Other", expand: "Full breakdown", less: "Show less",
  share: (n, p) => `Top two goals: ${n} tasks (${p})`, byWeekday: "By weekday", weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  heat: "Time of completion", heatHint: "Tasks per slot", low: "Low", high: "High", hour: "", local: "Local time",
  busiest: (time, n, p) => `Most completions: ${time} · ${n} (${p})`,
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
  check: "m5 12 4.5 4.5L19 7", done: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6",
  average: "M4 19V9m5 10v-6m5 6V5m5 14V9M2 21h20", peak: "M2 19 10 5l5 8 3-4 5 10zM7 10l3 2 2-2",
  trend: "m3 17 6-6 4 4 8-9m-6 0h6v6", pie: "M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8Z",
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
export function rise(node: HTMLElement) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node.classList.add("rise");
  node.addEventListener("animationend", () => node.classList.remove("rise"), { once: true });
}
