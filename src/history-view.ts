import { goalAccent } from "./accent";
import { formatDayLabel } from "./date-label";
import { el, icon, type NtSegmented } from "./dom";
import { dailyHistory, historyWindow, plot, recordPage, type DayPoint, type WindowSize } from "./history";
import { errorKey, ui, type Board } from "./host";
import { category } from "./overview";
import { shiftDay } from "./periods";
import { strings } from "./strings";
import "./history.css";

const zh = {
  scope: "选择目标", allGoals: "全部目标", range: "时间范围", all: "全部", recent: (n: number) => `${n}天`,
  total: "完成事项", subtotal: "已核实小计", active: "活跃天数", peak: "单日最高", tasks: "每日完成事项",
  count: (n: number) => `${n} 项`, days: (n: number) => `${n} 天`,
  filter: "按完成日期筛选", hint: "点选柱形，查看当天记录", reset: "显示全部日期", allDays: "全部日期",
  previous: "上一个有记录的日期", next: "下一个有记录的日期", records: "完成记录", newer: "上一页记录", older: "下一页记录",
  info: "统计说明", note: "只统计当前计入进度、仍为已完成且有完成时间的一次性事项。活跃天数是有完成记录的天数。",
  basis: "空白日期表示没有可核实的记录，不代表完成量为零。", sparse: "日期密集时，同一列标出最高值和最低值。",
  frozen: "按现有记录统计，与冻结摘要可能不同。", incomplete: "部分记录无法核实，未计入统计。",
  empty: "无可用记录", showAll: "查看全部时间", start: "完成关联的一次性事项后，记录会显示在这里。",
};
const en: typeof zh = {
  scope: "Select a goal", allGoals: "All goals", range: "Date range", all: "All", recent: n => `${n}d`,
  total: "Completed", subtotal: "Verified subtotal", active: "Active days", peak: "Daily high", tasks: "Tasks per day",
  count: n => `${n} task${n === 1 ? "" : "s"}`, days: n => `${n} day${n === 1 ? "" : "s"}`,
  filter: "Filter by completion date", hint: "Select a bar to see that day’s tasks", reset: "Show all dates", allDays: "All dates",
  previous: "Previous active day", next: "Next active day", records: "Completed tasks", newer: "Previous page", older: "Next page",
  info: "How it works", note: "Only counted one-off tasks that are still done and have a completion time are included. Active days have at least one completion.",
  basis: "Gaps mean no verified records, not zero completions.", sparse: "For dense dates, each column marks its high and low.",
  frozen: "Current records may differ from the frozen snapshot.", incomplete: "Some records could not be verified and are excluded.",
  empty: "No records available", showAll: "View all time", start: "Complete a linked one-off task to see it here.",
};

type Language = keyof typeof strings;
type State = { goalId: string; range: WindowSize; page: number; day: string; info: boolean };
// Stored goal IDs cannot contain a colon, including goals named “All”.
const allGoals = ":all";
const windows = [7, 30, 90, "all"] as const;
export const newHistory = (goalId = allGoals, range: WindowSize = 30): State => ({ goalId, range, page: 0, day: "", info: false });

function rise(node: HTMLElement) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node.classList.add("rise");
  node.addEventListener("animationend", () => node.classList.remove("rise"), { once: true });
}

function tool(id: string, symbol: string, label: string, click: () => void) {
  const node = el("button", "history-tool", icon(symbol)) as HTMLButtonElement;
  node.id = id;
  node.title = label;
  node.setAttribute("aria-label", label);
  node.onclick = click;
  return node;
}

function metric(label: string, count: string, cls = "") {
  const [number, unit] = count.split(" ");
  return el("div", cls, el("dt", "", label), el("dd", "", number, " ", el("span", "", unit)));
}

// Keep each bar on its calendar date, not its index among recorded days. The
// slider walks the original days so dense columns remain individually usable.
function graph(view: ReturnType<typeof historyWindow>, scale: ReturnType<typeof plot>, t: typeof zh,
  day: string, select: (day: string) => void) {
  const { visible: days, from, to } = view;
  const { columns, span, position, high, height } = scale;
  const canvas = el("div", "history-canvas");
  const bars = el("div", "history-bars");
  const chart = el("figure", "history-plot", canvas);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const label = (date: string) => sameYear ? `${+date.slice(5, 7)}/${+date.slice(8)}` : date;
  const axis = el("figcaption", "history-axis");
  if (span === 0) axis.append(el("span", "", from));
  else {
    axis.append(el("span", "", label(from)));
    if (span > 1 && sameYear) axis.append(el("span", "", label(shiftDay(from, Math.round(span / 2)))));
    axis.append(el("span", "", label(to)));
  }
  chart.append(axis);
  for (const n of high > 1 ? [high, Math.floor(high / 2), 0] : [high, 0]) {
    const tick = el("div", "history-tick", el("span", "", String(n)));
    tick.style.bottom = `${height(n)}%`;
    canvas.append(tick);
  }
  chart.style.setProperty("--digits", String(String(high).length));
  const positions = days.map(point => position(point.day));
  let spacing = 32;
  for (let i = 1; i < positions.length; i++) spacing = Math.min(spacing, positions[i] - positions[i - 1]);
  bars.style.setProperty("--column", `${spacing * .35}%`);
  for (const [x, { min, max }] of columns) {
    const bar = el("span", "history-bar");
    bar.style.left = `${x / 2}%`;
    bar.style.height = `${height(max)}%`;
    if (min !== max) {
      const mark = el("span", "history-low");
      mark.style.bottom = `${100 * min / max}%`;
      bar.append(mark);
    }
    bars.append(bar);
  }
  canvas.append(bars);
  if (days.length === 1) {
    chart.setAttribute("aria-label", `${days[0].day} · ${t.count(days[0].value)}`);
    return chart;
  }

  const indicator = el("span", "history-indicator");
  bars.append(indicator);
  const status = el("span", "history-readout");
  status.setAttribute("role", "status");
  let index = days.findIndex(point => point.day === day);
  const prev = tool("history-earlier", "chevron-left", t.previous, () => pick(index - 1));
  const next = tool("history-later", "chevron-right", t.next, () => pick(index + 1));
  const clear = tool("history-reset", "x", t.reset, () => pick(-1));
  const controls = el("div", "history-selection", prev, status, next, clear);
  chart.append(controls);
  canvas.id = "history-chart";
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "slider");
  canvas.setAttribute("aria-label", t.filter);
  canvas.setAttribute("aria-controls", "history-days");
  canvas.setAttribute("aria-valuemin", "0");
  canvas.setAttribute("aria-valuemax", String(days.length));
  function update() {
    const point = days[index];
    const text = point ? `${point.day} · ${t.count(point.value)}` : t.allDays;
    canvas.setAttribute("aria-valuenow", String(index + 1));
    canvas.setAttribute("aria-valuetext", text);
    status.textContent = point ? `${label(point.day)} · ${t.count(point.value)}` : t.hint;
    indicator.hidden = prev.hidden = next.hidden = clear.hidden = !point;
    if (point) {
      indicator.style.left = `${Math.round(positions[index]) / 2}%`;
      indicator.style.height = `${height(point.value)}%`;
    }
    prev.disabled = index === 0;
    next.disabled = index === days.length - 1;
    controls.classList.toggle("filtered", !!point);
  }
  function pick(i: number) {
    if (i === index || i < -1 || i >= days.length) return;
    index = i;
    update();
    select(days[i]?.day ?? "");
    if (i < 0 || !controls.contains(document.activeElement)) canvas.focus({ preventScroll: true });
  }
  canvas.onclick = event => {
    const rect = bars.getBoundingClientRect();
    const at = (event.clientX - rect.left) * 200 / rect.width;
    let closest = 0;
    for (let i = 1; i < positions.length; i++) {
      if (Math.abs(positions[i] - at) < Math.abs(positions[closest] - at)) closest = i;
    }
    if (Math.abs(positions[closest] - at) * rect.width / 200 <= Math.max(16, rect.width * spacing / 400)) {
      pick(closest === index ? -1 : closest);
    }
  };
  canvas.onkeydown = event => {
    switch (event.key) {
      case "ArrowRight": case "ArrowUp": pick(index + 1); break;
      case "ArrowLeft": case "ArrowDown": pick(index < 0 ? days.length - 1 : index - 1); break;
      case "Home": case "Escape": pick(-1); break;
      case "End": pick(days.length - 1); break;
      default: return;
    }
    event.preventDefault();
  };
  update();
  return chart;
}

export function historyPage(board: Board, state: State, language: Language, openTask: (id: string) => void) {
  const t = language === "zh" ? zh : en;
  const labels = strings[language];
  const goals = new Map(board.goals.map(goal => [goal.id, goal]));
  if (state.goalId !== allGoals && !goals.has(state.goalId)) Object.assign(state, newHistory(allGoals, state.range));
  const choices = [{ value: allGoals, label: t.allGoals }];
  for (const goal of goals.values()) choices.push({ value: goal.id, label: `${goal.name} · ${labels[category(goal)]}` });
  const name = el("bdi", "history-goal-name");
  const arrow = icon("chevron-down");
  arrow.setAttribute("size", "16");
  const scope = el("button", "history-scope", name, arrow) as HTMLButtonElement;
  scope.id = "history-goal";
  scope.setAttribute("aria-haspopup", "menu");
  scope.setAttribute("aria-expanded", "false");
  const scopeError = el("p", "alert");
  scopeError.setAttribute("role", "alert");
  scopeError.hidden = true;
  const ranges = el("nt-segmented", "history-ranges") as NtSegmented;
  ranges.id = "history-range";
  ranges.setAttribute("aria-label", t.range);
  for (const n of windows) ranges.append(new Option(n === "all" ? t.all : t.recent(n), String(n)));
  ranges.value = String(state.range);
  const title = el("h1", "card-title", icon("chart-column"), el("span", "", labels.history));
  const body = el("div", "history-body");
  body.id = "history-body";
  const card = el("section", "detail-card", el("div", "card-head history-head", title, scope), scopeError, ranges, body);
  card.id = "history-card";
  const records = el("section", "detail-card history-records");
  const page = el("section", "detail history", card, records);
  let data: ReturnType<typeof dailyHistory> | undefined;
  scope.onclick = async () => {
    if (scope.getAttribute("aria-expanded") === "true") return;
    scope.setAttribute("aria-expanded", "true");
    scopeError.hidden = true;
    let picked: string | null;
    try {
      picked = await ui.choose(choices, { at: scope, value: state.goalId });
    } catch (error) {
      scopeError.textContent = labels[errorKey(error)];
      scopeError.hidden = false;
      return;
    } finally {
      scope.setAttribute("aria-expanded", "false");
    }
    // A data refresh or Back may have replaced this view while the menu was open.
    if (!scope.isConnected || !picked || picked === state.goalId || (picked !== allGoals && !goals.has(picked))) return;
    Object.assign(state, newHistory(picked, state.range));
    data = undefined;
    render();
    rise(body);
  };
  ranges.onchange = () => {
    const range = windows.find(n => String(n) === ranges.value);
    if (range === undefined || range === state.range) return;
    Object.assign(state, { range, day: "", page: 0 });
    render();
    rise(body);
  };

  function showRecords(days: DayPoint[]) {
    const { groups, index, last } = recordPage(days, state.page);
    state.page = index;
    const head = el("div", "card-head", el("h2", "card-title", icon("list"), t.records));
    if (last) {
      const move = (to: number) => {
        state.page = to;
        showRecords(days);
        const forward = to === 0 || (to > index && to < last);
        const target = records.querySelector<HTMLElement>(forward ? "#history-next" : "#history-prev")!;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      };
      const prev = tool("history-prev", "chevron-left", t.newer, () => move(index - 1));
      const next = tool("history-next", "chevron-right", t.older, () => move(index + 1));
      prev.disabled = index === 0;
      next.disabled = index === last;
      const counter = el("span", "", `${index + 1} / ${last + 1}`);
      counter.setAttribute("role", "status");
      head.append(el("div", "history-pages", prev, counter, next));
    }
    const dates = el("div", "history-days");
    dates.id = "history-days";
    for (const { day, rows, offset, value } of groups) {
      const time = el("time", "", formatDayLabel(day, language));
      time.setAttribute("datetime", day);
      const count = rows.length === value ? t.count(value) : `${offset + 1}–${offset + rows.length} / ${value}`;
      const heading = el("h3", "history-day", time, el("span", "", count));
      const list = el("ol", "history-sources");
      for (const source of rows) {
        const meta = state.goalId === allGoals ? `${source.time} · ${source.goalName}` : source.time;
        const copy = el("span", "task-copy", el("span", "task-title", source.title), el("span", "basis", meta));
        const open = el("button", "task-open", el("span", "history-check", icon("check")), copy, icon("chevron-right"));
        open.id = `history-task-${source.id}`;
        open.title = labels.openTask;
        open.onclick = () => openTask(source.id);
        list.append(el("li", "history-source", open));
      }
      dates.append(heading, list);
    }
    records.replaceChildren(head, dates);
    rise(dates);
  }

  function render() {
    body.replaceChildren();
    records.replaceChildren();
    const goal = goals.get(state.goalId);
    scope.value = state.goalId;
    name.textContent = goal?.name ?? t.allGoals;
    scope.title = goal ? `${goal.name} · ${labels[category(goal)]}` : t.allGoals;
    scope.setAttribute("aria-label", `${t.scope} · ${scope.title}`);
    scope.classList.toggle("filtered", !!goal);
    page.style.setProperty("--goal-accent", goalAccent(goal));
    data ??= dailyHistory(goal ?? board.goals, board);
    const view = historyWindow(data.points, board.clock.day, state.range);
    const days = view.visible;
    const selected = days.length > 1 && days.find(p => p.day === state.day);
    if (state.day && !selected) { state.day = ""; state.page = 0; }
    records.hidden = !days.length;
    const scale = days.length ? plot(view) : undefined;
    if (scale) {
      const total = days.reduce((sum, p) => sum + p.value, 0);
      const stats = el("dl", "history-stats", metric(data.incomplete ? t.subtotal : t.total, t.count(total), "history-value"),
        metric(t.active, t.days(days.length)), metric(t.peak, t.count(scale.high)));
      stats.setAttribute("aria-live", "polite");
      body.append(stats);
    }
    if (data.incomplete) body.append(el("p", "history-warning", icon("triangle-alert"), t.incomplete));
    const info = el("div", "history-info");
    info.id = "history-info";
    const note = el("div", "history-explanation", el("p", "", t.note), el("p", "", t.basis));
    note.id = "history-explanation";
    if (scale && scale.columns.size < days.length) note.append(el("p", "", t.sparse));
    const toggle = el("button", "history-help", t.info, icon("chevron-down"));
    toggle.id = "history-help";
    toggle.setAttribute("aria-controls", note.id);
    function explain(open: boolean) {
      state.info = open;
      toggle.setAttribute("aria-expanded", String(open));
      note.hidden = !open;
    }
    toggle.onclick = () => explain(!state.info);
    explain(state.info);
    info.append(el("div", "history-header", el("strong", "", t.tasks), toggle), note);
    if (goal?.summary) info.append(el("p", "history-frozen", t.frozen));
    body.append(info);
    if (scale) {
      body.append(graph(view, scale, t, state.day, day => {
        state.day = day;
        state.page = 0;
        showRecords(day ? days.filter(p => p.day === day) : days);
      }));
      showRecords(selected ? [selected] : days);
    } else {
      const empty = el("div", "history-placeholder", el("strong", "history-empty", t.empty));
      empty.setAttribute("role", "status");
      if (data.points.length) {
        const all = el("button", "row-action", t.showAll, icon("chevron-right"));
        all.id = "history-show-all";
        all.onclick = () => {
          ranges.value = "all";
          ranges.dispatchEvent(new Event("change"));
          body.tabIndex = -1;
          body.focus({ preventScroll: true });
        };
        empty.append(all);
      } else if (!data.incomplete) empty.append(el("p", "", t.start));
      body.append(empty);
    }
  }
  render();
  return page;
}
