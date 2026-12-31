import { el, focusControl, icon, ntButton } from "./dom";
import type { Goal } from "./goals";
import type { Board } from "./host";
import { dailyHistory, historyWindow, plot, seriesFor, type DayPoint, type Evidence, type Series, type WindowSize } from "./history";
import "./history.css";

const zh = {
  title: "趋势与历史", source: "查看子目标", range: "时间范围", all: "全部", recent: (n: number) => `近 ${n} 天`,
  pair: "最近两个记录日", single: "最近记录日", info: "数据说明",
  empty: "无可用记录", incomplete: "部分来源不可用，无法确认的记录不计入。", timeline: "按日明细",
  sum: "累计数量", latest: "当日最新值", frequency: "每日打卡次数", days: "打卡天数", tasks: "每日完成事项", milestone: "手动完成",
  sumNote: "从起点累计有效增量，含范围之前的记录。日期按录入时的归属日。",
  latestNote: "按记录归属日取最后一次有效读数。同一时刻按记录 ID 决定。",
  frequencyNote: "只统计当前计入进度的事项，含关联前的记录。按实际完成日计次，不按排期日。",
  daysNote: "按实际完成日去重。计入进度的事项同日完成多次也只算一天，含关联前的记录。",
  tasksNote: "仅统计当前计入进度、仍为已完成且有完成时间的一次性事项。",
  milestoneNote: "仅显示当前保留的手动完成时间。",
  basis: "只标有记录的日期，不按当前目标值或进度占比推算历史百分比。",
  frozen: "以下按现有来源重算，不是当时冻结的摘要。", sparse: "密集日期按列保留最高与最低值，明细列出全部记录。",
  max: "最高", min: "最低", last: "最近记录", total: "范围合计", added: "当日增加", count: "次", day: "天", item: "项",
  reached: "已手动完成", edited: "已更新", picked: "当日最新", due: "排期", occurrence: "序号", entries: (n: number) => `${n} 条来源`,
  newer: "较新日期", older: "较早日期", before: "上一组来源", after: "下一组来源", detail: "来源明细",
};
const en: typeof zh = {
  title: "Trends & history", source: "Subgoal", range: "Date range", all: "All", recent: n => `${n} days`,
  pair: "Last two recorded days", single: "Last recorded day", info: "About the data",
  empty: "No records available", incomplete: "Some sources are unavailable. Unverified records are excluded.", timeline: "Daily timeline",
  sum: "Running total", latest: "Last reading each day", frequency: "Check-ins per day", days: "Check-in days",
  tasks: "Tasks completed per day", milestone: "Manual completion",
  sumNote: "Adds valid amounts to the starting value, including earlier days. Uses the day saved on each entry.",
  latestNote: "Last valid reading for each saved day. The entry ID breaks ties at the same instant.",
  frequencyNote: "Actual completion dates for current counted links, including earlier records. Scheduled dates do not count.",
  daysNote: "One day per distinct completion date across current counted links, including dates before linking.",
  tasksNote: "Only currently counted one-off tasks still done with a known completion time.",
  milestoneNote: "Only the currently retained manual completion time is available.",
  basis: "Only recorded days are plotted. Current targets and weights never stand in for past percentages.",
  frozen: "Rebuilt from available records, separate from the frozen snapshot.", sparse: "Dense dates show column highs and lows. All records are listed below.",
  max: "High", min: "Low", last: "Last recorded", total: "Range total", added: "Added", count: "times", day: "days", item: "tasks",
  reached: "Completed manually", edited: "Updated", picked: "Last that day", due: "Scheduled", occurrence: "No.", entries: n => `${n} source${n === 1 ? "" : "s"}`,
  newer: "Newer dates", older: "Older dates", before: "Previous sources", after: "Next sources", detail: "Source details",
};

type State = { open: boolean; id: string | null; range: WindowSize; page: number; day: string; sourcePage: number };
export const newHistory = (): State => ({ open: false, id: null, range: 30, page: 0, day: "", sourcePage: 0 });
const pageSize = 7, sourceSize = 8;

function button(id: string, text: string, click: () => void) {
  const node = document.createElement("button");
  node.textContent = text;
  node.id = id;
  node.onclick = click;
  return node;
}

function graph(view: ReturnType<typeof historyWindow>, counts: boolean, t: typeof zh) {
  const { low, high, columns, y } = plot(view, counts);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "-4 0 208 80");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  function stroke(d: string, cls: string) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("class", cls);
    path.setAttribute("d", d);
    svg.append(path);
  }
  stroke("M0 4H200 M0 40H200 M0 76H200", "history-grid");
  let marks = "", stems = "";
  for (const [x, { min, max }] of columns) {
    stems += `M${x} 76V${y(max)}`;
    marks += `M${x} ${y(max)}v0.01`;
    if (min !== max) marks += `M${x} ${y(min)}v0.01`;
  }
  if (counts) stroke(stems, "history-bars");
  stroke(marks, "history-dots");
  const figure = el("figure", "history-plot", el("div", "pair", `${t.max} ${high}`, el("span", "", `${t.min} ${low}`)), svg,
    el("figcaption", "pair", el("span", "", view.from), el("span", "", view.to)));
  return { figure, sparse: columns.size < view.visible.length };
}

// The collapsed preview covers the full series; inside the chart use only the
// selected range, never inventing a comparison for a single recorded day.
function recentChange(points: DayPoint[], unit: string | null, t: typeof zh, expanded: boolean) {
  const last = points.at(-1)!, previous = points.at(-2);
  const dates = previous ? `${previous.day} → ${last.day}` : last.day;
  const row = el("p", expanded ? "history-change" : "trend-preview", el("span", "", `${previous ? t.pair : t.single} · ${dates}`));
  // A lone reading is already in the chart header; the day's increment is not.
  const amount = previous ? `${previous.value} → ${last.value}` : !expanded ? String(last.value) :
    last.delta !== undefined ? `${t.added} +${last.delta}` : null;
  if (unit !== null && amount !== null) row.append(el("strong", "", `${amount} ${unit}`));
  return row;
}

function evidence(row: Evidence, t: typeof zh, unit: string, picked: boolean) {
  const item = el("li", "history-source");
  if (row.kind === "entry") {
    const e = row.entry;
    const text = [e.time, `${e.kind === "sum" ? "+" : ""}${e.value} ${unit}`, picked && t.picked, e.updatedAt > e.createdAt && t.edited];
    item.append(el("strong", "", text.filter(Boolean).join(" · ")));
    if (e.note) item.append(el("p", "history-note", e.note));
    item.append(el("span", "basis", `ID · ${e.id}`));
  } else if (row.kind === "completion") {
    item.append(row.title, el("span", "basis", `${t.due} ${row.row.due} · ${t.occurrence} ${row.row.again + 1} · ID ${row.taskId}`));
  } else item.append(`${row.time} · ${row.title}`, el("span", "basis", `ID · ${row.id}`));
  return item;
}

// Only a direct numeric goal needs a preview. Share its authorized daily
// series with the full view; task and subgoal timelines still load on demand.
export function historyCard(goal: Goal, board: Board, state: State, language: string, preview: boolean,
    disclosure: (id: string, label: string, content: HTMLElement) => HTMLElement, reveal: (target: HTMLElement) => void) {
  const t = language === "zh" ? zh : en;
  const body = el("div", "history-body");
  body.id = "history-body";
  const toggle = button("history-toggle", t.title, () => { state.open = !state.open; render(); });
  toggle.setAttribute("aria-controls", body.id);
  toggle.prepend(icon("trending-up"));
  const section = el("section", "", el("h2", "", toggle));
  const card = el("nt-card", "history", section);
  let summary: HTMLElement | undefined;
  let data: ReturnType<typeof dailyHistory> | undefined;
  const mode = goal.progress;
  if (preview && mode && (mode.kind === "sum" || mode.kind === "latest")) {
    data = dailyHistory(goal, { id: null, title: goal.name, mode }, board);
    if (data.points.length && !data.incomplete) {
      summary = recentChange(data.points, mode.unit, t, false);
      summary.id = "trend-preview";
      section.append(summary);
    }
  }
  section.append(body);
  function change(patch: Partial<State>, focus: string) {
    Object.assign(state, patch);
    render();
    const control = document.getElementById(focus) ?? toggle;
    reveal(control);
    focusControl(control);
    control.scrollIntoView({ block: "nearest" });
  }
  function pages(index: number, last: number, sources: boolean, go: (i: number) => void) {
    const prefix = sources ? "sources" : "history";
    const prev = ntButton("text", sources ? t.before : t.newer);
    const next = ntButton("text", sources ? t.after : t.older);
    prev.id = `${prefix}-prev`;
    next.id = `${prefix}-next`;
    prev.onclick = () => { if (index > 0) go(index - 1); };
    next.onclick = () => { if (index < last) go(index + 1); };
    prev.toggleAttribute("disabled", index === 0);
    next.toggleAttribute("disabled", index === last);
    return el("div", "history-pages", prev, el("span", "basis", `${index + 1} / ${last + 1}`), next);
  }
  function timeline(point: DayPoint, series: Series, unit: string) {
    const { day, value, delta, sources } = point;
    const id = `history-${day}`, open = state.day === day;
    const row = button(id, "", () => change({ day: open ? "" : day, sourcePage: 0 }, id));
    row.className = "history-day";
    row.setAttribute("aria-expanded", String(open));
    const when = el("time", "", day);
    when.setAttribute("datetime", day);
    const count = t.entries(sources.length);
    const label = series.mode.kind === "milestone" ? t.reached : `${value} ${unit}`;
    row.append(el("span", "", when, el("span", "basis", count)), el("span", "history-number", label), icon(open ? "chevron-up" : "chevron-down"));
    if (delta !== undefined) row.children[1].append(el("span", "basis", `${t.added} +${delta} ${unit}`));
    const item = el("li", "", row);
    if (open) {
      const last = Math.ceil(sources.length / sourceSize) - 1;
      state.sourcePage = Math.min(last, state.sourcePage);
      const start = state.sourcePage * sourceSize;
      const list = el("ol", "history-sources");
      list.setAttribute("aria-label", t.detail);
      for (const source of sources.slice(start, start + sourceSize)) {
        list.append(evidence(source, t, unit, series.mode.kind === "latest" && source === sources[0]));
      }
      item.append(list);
      if (last) item.append(pages(state.sourcePage, last, true, sourcePage => change({ sourcePage }, id)));
    }
    return item;
  }
  function render() {
    toggle.setAttribute("aria-expanded", String(state.open));
    if (summary) {
      summary.hidden = state.open;
      if (state.open) toggle.removeAttribute("aria-describedby");
      else toggle.setAttribute("aria-describedby", summary.id);
    }
    body.hidden = !state.open;
    body.replaceChildren();
    if (!state.open) return;
    const series = seriesFor(goal, board.results.get(goal.id) ?? []);
    const selected = series.find(s => s.id === state.id) ?? series[0];
    if (goal.summary) body.append(el("p", "basis", t.frozen));
    if (!selected) { body.append(el("p", "history-empty", t.empty)); return; }
    if (state.id !== selected.id) Object.assign(state, { id: selected.id, day: "", page: 0 });
    if (series.length > 1) {
      const select = document.createElement("select");
      select.id = "history-series";
      select.setAttribute("aria-label", t.source);
      series.forEach((s, i) => select.add(new Option(`${i + 1}. ${s.title}`, s.id!, false, s === selected)));
      select.onchange = () => { data = undefined; change({ id: select.value, page: 0, day: "" }, select.id); };
      body.append(select);
    }
    const info = el("div");
    info.id = "history-info";
    if (selected.id !== null) (series.length === 1 ? body : info).append(el("p", "history-title", selected.title));
    const ranges = el("div", "history-ranges");
    ranges.setAttribute("role", "group");
    ranges.setAttribute("aria-label", t.range);
    for (const range of [7, 30, 90, "all"] as const) {
      const id = `history-range-${range}`;
      const option = el("nt-chip", "", range === "all" ? t.all : t.recent(range));
      option.id = id;
      option.onclick = () => change({ range, page: 0, day: "" }, id);
      option.toggleAttribute("selected", range === state.range);
      ranges.append(option);
    }
    body.append(ranges);
    data ??= dailyHistory(goal, selected, board);
    const view = historyWindow(data.points, board.clock.day, state.range);
    const { mode } = selected;
    const key = mode.kind === "frequency" && mode.by === "days" ? "days" : mode.kind;
    const counts = !("unit" in mode);
    const unit = "unit" in mode ? mode.unit : key === "days" ? t.day : key === "tasks" ? t.item : t.count;
    const header = el("div", "history-header", el("strong", "", t[key]));
    header.setAttribute("role", "status");
    body.append(header);
    if (data.incomplete) body.append(el("p", "basis", t.incomplete));
    const days = view.visible;
    if (days.length) {
      const amount = counts ? days.reduce((total, p) => total + p.value, 0) : days.at(-1)!.value;
      const headline = key === "milestone" ? t.reached : `${amount} ${unit}`;
      header.append(el("span", "history-value", el("span", "basis", counts ? t.total : t.last), headline));
      const { figure, sparse } = graph(view, counts, t);
      body.append(figure, recentChange(days, key === "milestone" || key === "days" ? null : unit, t, true));
      if (sparse) info.append(el("p", "basis", t.sparse));
    } else header.append(el("span", "history-empty", t.empty));
    info.append(el("p", "basis", t[`${key}Note`], " ", t.basis));
    body.append(disclosure(info.id, t.info, info));
    if (!days.length) return;
    const last = Math.ceil(days.length / pageSize) - 1;
    state.page = Math.min(state.page, last);
    const end = days.length - state.page * pageSize;
    const list = el("ol", "history-timeline");
    for (let i = end - 1; i >= Math.max(0, end - pageSize); i--) list.append(timeline(days[i], selected, unit));
    const dates = el("div", "", list);
    dates.id = "history-days";
    if (last) dates.append(pages(state.page, last, false, page => change({ page, day: "" }, `history-${days[days.length - page * pageSize - 1].day}`)));
    body.append(disclosure(dates.id, t.timeline, dates));
  }
  render();
  return card;
}
