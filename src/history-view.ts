import { goalAccent } from "./accent";
import { formatDayLabel } from "./date-label";
import { el, icon, type NtSegmented } from "./dom";
import { analyze, dailyHistory, recordPage, type Analysis, type DayPoint, type WindowSize } from "./history";
import { moreStats, summary, type StatsState } from "./history-charts";
import { trend, type TrendState } from "./history-trend";
import { en, enter, mark, monthDay, shortDate, tool, zh, type Language } from "./history-ui";
import { errorKey, ui, type Board } from "./host";
import { category } from "./overview";
import { strings } from "./strings";
import "./history.css";

type State = TrendState & StatsState & { goalId: string; range: WindowSize; page: number; info: boolean; size?: number };
// Stored goal IDs cannot contain a colon, including goals named “All”.
const allGoals = ":all";
const windows = [7, 30, 90, "all"] as const;
export const newHistory = (goalId = allGoals, range: WindowSize = 30): State =>
  ({ goalId, range, page: 0, day: "", info: false, expanded: false, timing: false, weekly: false });

// Keep custom near-white and near-black swatches visible against the current
// surface. The host already supplies a theme-adjusted primary for unset colours.
function swatch(hex: string, dark: boolean) {
  if (!hex) return "var(--nt-primary)";
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const lightness = (r * .299 + g * .587 + b * .114) / 255;
  const contrast = dark ? lightness : 1 - lightness;
  if (contrast >= .46) return hex;
  const mix = Math.round(100 * (.46 - contrast) / (1 - contrast));
  return `color-mix(in srgb, var(--nt-text) ${mix}%, ${hex})`;
}

export function historyPage(board: Board, state: State, language: Language, openTask: (id: string) => void) {
  const t = language === "zh" ? zh : en;
  const labels = strings[language];
  const goals = new Map(board.goals.map(goal => [goal.id, goal]));
  if (state.goalId !== allGoals && !goals.has(state.goalId)) Object.assign(state, newHistory(allGoals, state.range));
  // Keep page boundaries fixed during a native detail resize or host refresh.
  state.size ??= (document.getElementById("goals")?.clientWidth ?? 0) >= 600 ? 5 : 8;
  const counts = new Map<string, number>();
  for (const { name } of goals.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  const names = new Map<string, string>();
  const choices = [{ value: allGoals, label: t.allGoals }];
  for (const goal of goals.values()) {
    const name = counts.get(goal.name)! > 1 ? `${goal.name} · ${goal.id}` : goal.name;
    names.set(goal.id, name);
    choices.push({ value: goal.id, label: `${name} · ${labels[category(goal)]}` });
  }
  const dark = document.getElementById("goals")?.style.colorScheme === "dark";
  const color = (id: string) => swatch(goalAccent(goals.get(id)), dark);
  const name = el("bdi", "history-goal-name");
  const scope = el("button", "history-scope", mark("grid"), name, mark("down", 15)) as HTMLButtonElement;
  scope.id = "history-goal";
  const dates = el("span", "history-dates");
  const ranges = el("nt-segmented", "history-ranges") as NtSegmented;
  ranges.id = "history-range";
  ranges.setAttribute("aria-label", t.range);
  for (const n of windows) ranges.append(new Option(n === "all" ? t.all : t.short(n), String(n)));
  const mobileRange = el("button", "history-mobile-range");
  mobileRange.id = "history-mobile-range";
  const help = el("button", "history-help", mark("info", 17), el("span", "", t.info));
  help.id = "history-help";
  help.setAttribute("aria-label", t.info);
  const head = el("div", "history-head", scope, dates, ranges, mobileRange, help);
  const notice = el("div", "history-info");
  notice.id = "history-info";
  const error = el("p", "alert");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const note = el("div", "history-explanation history-card", ...[t.note, t.basis, t.compareNote].map(text => el("p", "", text)));
  note.id = "history-explanation";
  const sparse = el("p", "", t.sparse);
  note.append(sparse);
  help.setAttribute("aria-controls", note.id);
  function explain(open: boolean) {
    state.info = open;
    note.hidden = !open;
    help.setAttribute("aria-expanded", String(open));
  }
  help.onclick = () => { explain(!state.info); if (state.info) enter(note); };
  explain(state.info);
  const body = el("div", "history-body");
  body.id = "history-body";
  const records = el("section", "history-card history-records");
  records.setAttribute("aria-labelledby", "history-record-title");
  records.tabIndex = -1;
  const page = el("section", "detail history", el("h1", "sr-only", labels.history), head, error, note, notice, body);
  page.lang = language;
  page.id = "history-card";
  let data: ReturnType<typeof dailyHistory> | undefined;
  let analysis: Analysis;
  let chart: ReturnType<typeof trend>;
  function choose(button: HTMLElement, options: { value: string; label: string }[], current: () => string, select: (id: string) => void) {
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.onclick = async () => {
      if (button.getAttribute("aria-expanded") === "true") return;
      button.setAttribute("aria-expanded", "true");
      error.hidden = true;
      try {
        const id = await ui.choose(options, { at: button, value: current() });
        if (button.isConnected && id && id !== current() && options.some(o => o.value === id)) select(id);
      } catch (e) {
        error.textContent = labels[errorKey(e)];
        error.hidden = false;
      } finally {
        button.setAttribute("aria-expanded", "false");
      }
    };
  }
  function changeGoal(id: string) {
    Object.assign(state, { goalId: id, day: "", page: 0, expanded: false, timing: false });
    data = undefined;
    render();
    scope.focus({ preventScroll: true });
    scope.scrollIntoView({ block: "nearest" });
    enter(body);
  }
  function changeRange(value: string) {
    const range = windows.find(n => String(n) === value);
    if (range === undefined || range === state.range) return;
    Object.assign(state, { range, day: "", page: 0 });
    render();
    enter(body);
  }
  const rangeText = (range: WindowSize) => range === "all" ? t.allTime : t.recent(range);
  choose(scope, choices, () => state.goalId, changeGoal);
  choose(mobileRange, windows.map(n => ({ value: String(n), label: rangeText(n) })), () => String(state.range), changeRange);
  ranges.onchange = () => changeRange(ranges.value);

  function showRecords(days: DayPoint[], direction = 0) {
    const { groups, index, last, total } = recordPage(days, state.page, state.size);
    state.page = index;
    const title = el("h2", "card-title", icon("check"), t.records);
    title.id = "history-record-title";
    const head = el("div", "history-header", title);
    const filter = el("div", "history-filter");
    if (state.day) {
      const i = chart.index();
      const week = state.weekly ? analysis.weeks[i] : undefined;
      const crossYear = analysis.view.from.slice(0, 4) !== analysis.view.to.slice(0, 4);
      const label = week ? `${monthDay(week.day)}–${monthDay(week.end)}` : shortDate(state.day, language, crossYear);
      const move = (delta: number) => {
        chart.pick(i + delta);
        const id = delta > 0 ? "history-forward" : "history-backward";
        const target = records.querySelector<HTMLElement>(`#${id}:enabled`) ?? records.querySelector<HTMLElement>("#history-reset");
        target?.focus({ preventScroll: true });
      };
      const prev = tool("history-backward", "left", week ? t.prevWeek : t.previous, () => move(-1));
      const next = tool("history-forward", "right", week ? t.nextWeek : t.next, () => move(1));
      prev.disabled = i === 0;
      next.disabled = i === (state.weekly ? analysis.weeks : analysis.view.visible).length - 1;
      const reset = tool("history-reset", "x", t.reset, () => {
        chart.pick(-1);
        page.querySelector<HTMLElement>("#history-chart")?.focus();
      });
      filter.append(prev, el("span", "", `${label} · ${t.count(total)}`), next, reset);
    }
    head.append(filter);
    if (last) {
      const move = (to: number) => {
        state.page = to;
        showRecords(days, to - index);
        const forward = to === 0 || (to > index && to < last);
        const target = records.querySelector<HTMLElement>(forward ? "#history-next" : "#history-prev")!;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      };
      const prev = tool("history-prev", "left", t.newer, () => move(index - 1));
      const next = tool("history-next", "right", t.older, () => move(index + 1));
      prev.disabled = index === 0;
      next.disabled = index === last;
      const counter = el("span", "", `${index + 1} / ${last + 1}`);
      counter.setAttribute("role", "status");
      head.append(el("div", "history-pages", prev, counter, next));
    }
    const list = el("div", "history-days");
    list.id = "history-days";
    list.classList.toggle("one-day", !!state.day && !state.weekly);
    for (const { day, rows, offset, value } of groups) {
      const time = el("time", "", formatDayLabel(day, language));
      time.setAttribute("datetime", day);
      const count = rows.length === value ? t.count(value) : `${offset + 1}–${offset + rows.length} / ${value}`;
      const heading = el("h3", "history-day", time, el("span", "", count));
      const items = el("ol", "history-sources");
      for (const source of rows) {
        const goal = names.get(source.goalId)!;
        const meta = el("span", "basis", el("span", "history-time", source.time));
        if (state.goalId === allGoals) meta.append(el("span", "meta-dot", " · "), el("bdi", "", goal));
        const copy = el("span", "task-copy", el("span", "task-title", source.title), meta);
        const open = el("button", "task-open", el("span", "history-check", mark("check", 13)), copy, mark("right", 15));
        open.id = `history-task-${source.id}`;
        open.style.setProperty("--source", color(source.goalId));
        open.title = `${labels.openTask} · ${source.title} · ${goal}`;
        open.onclick = () => openTask(source.id);
        items.append(el("li", "history-source", open));
      }
      list.append(heading, items);
    }
    records.replaceChildren(head, list);
    if (direction) enter(list, direction);
  }
  function drawTrend(incomplete: boolean) {
    const { visible } = analysis.view;
    const mode = el("nt-segmented", "history-mode") as NtSegmented;
    mode.id = "history-mode";
    mode.setAttribute("aria-label", t.unit);
    mode.append(new Option(t.daily, "day"), new Option(t.weekly, "week"));
    mode.value = state.weekly ? "week" : "day";
    const head = el("div", "history-header", el("h2", "card-title", icon("chart-column"), t.trend), mode);
    const graph = el("div", "history-graph");
    const extra = moreStats(analysis, t, language, state, id => names.get(id)!, color, changeGoal);
    const card = el("section", "history-card history-trend", head, summary(analysis, state.range, incomplete, t), graph);
    if (extra) card.append(extra.panel);
    body.append(card);
    const refreshLog = (direction = 0) => {
      const i = chart.index();
      showRecords(i < 0 ? visible : state.weekly ? analysis.weeks[i].days : [visible[i]], direction);
    };
    function draw() {
      chart = trend(analysis, state, t, day => {
        const direction = day > state.day ? 1 : -1;
        state.day = day;
        state.page = 0;
        refreshLog(direction);
      }, () => {
        records.focus({ preventScroll: true });
        records.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      });
      if (state.day && chart.index() < 0) { state.day = ""; state.page = 0; }
      if (extra) chart.actions.append(extra.button);
      graph.replaceChildren(chart.chart, chart.actions);
      refreshLog();
    }
    draw();
    mode.onchange = () => {
      Object.assign(state, { weekly: mode.value === "week", day: "", page: 0 });
      draw();
      enter(chart.chart, state.weekly ? 1 : -1);
    };
  }
  function render() {
    body.replaceChildren();
    records.replaceChildren();
    notice.replaceChildren();
    const goal = goals.get(state.goalId);
    scope.value = state.goalId;
    name.textContent = names.get(state.goalId) ?? t.allGoals;
    scope.title = goal ? `${name.textContent} · ${labels[category(goal)]}` : t.allGoals;
    scope.setAttribute("aria-label", `${t.scope} · ${scope.title}`);
    page.style.setProperty("--goal-accent", color(state.goalId));
    ranges.value = String(state.range);
    mobileRange.replaceChildren(rangeText(state.range), mark("down", 15));
    mobileRange.setAttribute("aria-label", `${t.range} · ${rangeText(state.range)}`);
    data ??= dailyHistory(goal ?? board.goals, board);
    analysis = analyze(data, board.clock.day, state.range);
    const { from, to, visible } = analysis.view;
    const date = (day: string) => day.replaceAll("-", ".");
    dates.replaceChildren(mark("calendar"), from === to ? date(from) : `${date(from)} – ${date(to).slice(from.slice(0, 4) === to.slice(0, 4) ? 5 : 0)}`);
    sparse.hidden = visible.length < 90;
    if (data.incomplete) notice.append(el("p", "history-warning", mark("warning"), t.incomplete));
    if (goal?.summary) notice.append(el("p", "history-frozen", t.frozen));
    records.hidden = !visible.length;
    if (visible.length) {
      drawTrend(data.incomplete);
      body.append(records);
    } else {
      // On pageshow the host first draws with its authorized task cache
      // cleared. Only a complete empty snapshot proves a selection is gone.
      if (!data.incomplete) { state.day = ""; state.page = 0; }
      const empty = el("div", "history-placeholder history-card", mark("trend", 32), el("strong", "history-empty", t.empty));
      empty.setAttribute("role", "status");
      if (data.points.length) {
        const all = el("button", "", t.showAll, mark("right"));
        all.id = "history-show-all";
        all.onclick = () => { changeRange("all"); scope.focus({ preventScroll: true }); };
        empty.append(all);
      } else if (!data.incomplete) empty.append(el("p", "", t.start));
      body.append(empty, records);
    }
  }
  render();
  return page;
}
