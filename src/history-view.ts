import { el, focusControl, icon, ntButton, type NtSelect } from "./dom";
import type { Board } from "./host";
import { dailyHistory, historyWindow, plot, type DayPoint, type WindowSize } from "./history";
import { category } from "./overview";
import { strings } from "./strings";
import "./history.css";

const zh = {
  scope: "选择目标", allGoals: "全部目标", range: "时间范围", all: "全部", recent: (n: number) => `近 ${n} 天`,
  pair: "最近两个记录日", single: "最近记录日", subtotal: "已核实小计",
  empty: "无可用记录", incomplete: "部分来源不可用，无法确认的记录不计入。", timeline: "按日明细",
  tasks: "每日完成事项",
  tasksNote: "仅统计当前计入进度、仍为已完成且有完成时间的一次性事项。",
  basis: "只标有记录的日期，不推算历史百分比。",
  frozen: "趋势按现有来源重算，不是当时冻结的摘要。", sparse: "密集日期按列保留最高与最低值，明细列出全部记录。",
  max: "最高", min: "最低", total: "范围合计", count: (n: number) => `${n} 项`, sources: (n: number) => `${n} 条来源`,
  newer: "较新日期", older: "较早日期", before: "上一组来源", after: "下一组来源", detail: "来源明细",
};
const en: typeof zh = {
  scope: "Select a goal", allGoals: "All goals", range: "Date range", all: "All", recent: n => `${n} days`,
  pair: "Last two recorded days", single: "Last recorded day", subtotal: "Verified subtotal",
  empty: "No records available", incomplete: "Some sources are unavailable. Unverified records are excluded.", timeline: "Daily timeline",
  tasks: "Tasks completed per day",
  tasksNote: "Only currently counted one-off tasks still done with a known completion time.",
  basis: "Only recorded days are plotted. Historical percentages are not estimated.",
  frozen: "Rebuilt from available records, separate from the frozen snapshot.", sparse: "Dense dates show column highs and lows. All records are listed below.",
  max: "High", min: "Low", total: "Range total", count: n => `${n} task${n === 1 ? "" : "s"}`, sources: n => `${n} source${n === 1 ? "" : "s"}`,
  newer: "Newer dates", older: "Older dates", before: "Previous sources", after: "Next sources", detail: "Source details",
};

type State = { goalId: string; range: WindowSize; page: number; day: string; sourcePage: number };
// Stored goal IDs cannot contain a colon, including goals named “All”.
const allGoals = ":all";
export const newHistory = (goalId = allGoals, range: WindowSize = 30): State => ({ goalId, range, page: 0, day: "", sourcePage: 0 });
const pageSize = 7, sourceSize = 8;

function button(id: string, text: string, click: () => void) {
  const node = document.createElement("button");
  node.textContent = text;
  node.id = id;
  node.onclick = click;
  return node;
}

function graph(view: ReturnType<typeof historyWindow>, t: typeof zh) {
  const { low, high, columns, y } = plot(view);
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
  stroke(stems, "history-bars");
  stroke(marks, "history-dots");
  const figure = el("figure", "history-plot", el("div", "pair", `${t.max} ${high}`, el("span", "", `${t.min} ${low}`)), svg,
    el("figcaption", "pair", el("span", "", view.from), el("span", "", view.to)));
  return { figure, sparse: columns.size < view.visible.length };
}

function recentChange(points: DayPoint[], t: typeof zh) {
  const last = points.at(-1)!, previous = points.at(-2);
  const dates = previous ? `${previous.day} → ${last.day}` : last.day;
  const row = el("p", "history-change", el("span", "", `${previous ? t.pair : t.single} · ${dates}`));
  if (previous) row.append(el("strong", "", `${previous.value} → ${t.count(last.value)}`));
  return row;
}

export function historyPage(board: Board, state: State, language: keyof typeof strings) {
  const t = language === "zh" ? zh : en;
  const labels = strings[language];
  const goals = new Map(board.goals.map(goal => [goal.id, goal]));
  if (state.goalId !== allGoals && !goals.has(state.goalId)) Object.assign(state, newHistory(allGoals, state.range));
  const scope = el("nt-select") as NtSelect;
  scope.id = "history-goal";
  scope.setAttribute("aria-label", t.scope);
  scope.append(new Option(t.allGoals, allGoals));
  for (const goal of goals.values()) scope.append(new Option(`${goal.name} · ${labels[category(goal)]}`, goal.id));
  scope.value = state.goalId;
  const title = el("h1", "card-title", icon("chart-column"), el("span", "", labels.history));
  const card = el("section", "detail-card", el("div", "card-head", title, scope));
  card.id = "history-card";
  const body = el("div", "history-body");
  body.id = "history-body";
  body.tabIndex = -1;
  card.append(body);
  const timelineBlock = el("section", "detail-card history-timeline-block");
  const page = el("section", "detail history", card, timelineBlock);
  let data: ReturnType<typeof dailyHistory> | undefined;
  scope.onchange = () => {
    if (scope.value === state.goalId || (scope.value !== allGoals && !goals.has(scope.value))) return;
    Object.assign(state, newHistory(scope.value, state.range));
    data = undefined;
    render();
    rise(body);
    if (!timelineBlock.hidden) rise(timelineBlock);
  };

  function rise(node: Element | null) {
    if (!node || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    node.classList.add("rise");
    node.addEventListener("animationend", () => node.classList.remove("rise"), { once: true });
  }
  function change(patch: Partial<State>, focus: string) {
    Object.assign(state, patch);
    render();
    if (patch.range !== undefined) rise(body.querySelector(".history-plot"));
    else if (patch.page !== undefined) rise(timelineBlock.querySelector(".history-timeline"));
    else rise(timelineBlock.querySelector(".history-sources"));
    const control = document.getElementById(focus) ?? body;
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
  function timeline({ day, value, sources }: DayPoint) {
    const id = `history-${day}`, open = state.day === day;
    const row = button(id, "", () => change({ day: open ? "" : day, sourcePage: 0 }, id));
    row.className = "history-day";
    row.setAttribute("aria-expanded", String(open));
    const when = el("time", "", day);
    when.setAttribute("datetime", day);
    const count = t.sources(sources.length);
    const label = t.count(value);
    row.append(el("span", "", when, el("span", "basis", count)), el("span", "history-number", label), icon(open ? "chevron-up" : "chevron-down"));
    const item = el("li", "", row);
    if (open) {
      const last = Math.ceil(sources.length / sourceSize) - 1;
      state.sourcePage = Math.min(last, state.sourcePage);
      const start = state.sourcePage * sourceSize;
      const list = el("ol", "history-sources");
      list.setAttribute("aria-label", t.detail);
      for (const source of sources.slice(start, start + sourceSize)) {
        const owner = state.goalId === allGoals ? `${source.goalName} · ` : "";
        list.append(el("li", "history-source", `${source.time} · ${source.title}`, el("span", "basis", `${owner}ID · ${source.id}`)));
      }
      item.append(list);
      if (last) item.append(pages(state.sourcePage, last, true, sourcePage => change({ sourcePage }, id)));
    }
    return item;
  }
  function render() {
    body.replaceChildren();
    timelineBlock.replaceChildren();
    const goal = goals.get(state.goalId);
    const info = el("div", "history-info");
    info.id = "history-info";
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
    data ??= dailyHistory(goal ?? board.goals, board);
    const view = historyWindow(data.points, board.clock.day, state.range);
    const header = el("div", "history-header", el("strong", "", t.tasks));
    header.setAttribute("role", "status");
    body.append(header);
    if (data.incomplete) body.append(el("p", "basis", t.incomplete));
    const days = view.visible;
    timelineBlock.hidden = !days.length;
    if (days.length) {
      const amount = days.reduce((total, p) => total + p.value, 0);
      header.append(el("span", "history-value", el("span", "basis", data.incomplete ? t.subtotal : t.total), t.count(amount)));
      const { figure, sparse } = graph(view, t);
      body.append(figure, recentChange(days, t));
      if (sparse) info.append(el("p", "basis", t.sparse));
    } else header.append(el("span", "history-empty", t.empty));
    if (goal?.summary) info.append(el("p", "basis", t.frozen));
    info.append(el("p", "basis", t.tasksNote, " ", t.basis));
    body.append(info);
    if (!days.length) return;
    const last = Math.ceil(days.length / pageSize) - 1;
    state.page = Math.min(state.page, last);
    const end = days.length - state.page * pageSize;
    const list = el("ol", "history-timeline");
    for (let i = end - 1; i >= Math.max(0, end - pageSize); i--) list.append(timeline(days[i]));
    const dates = el("div", "history-days");
    dates.id = "history-days";
    dates.append(list);
    if (last) dates.append(pages(state.page, last, false, page => change({ page, day: "" }, `history-${days[days.length - page * pageSize - 1].day}`)));
    timelineBlock.append(el("h2", "card-title", icon("list"), t.timeline), dates);
  }
  render();
  return page;
}
