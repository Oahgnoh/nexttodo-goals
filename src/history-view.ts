import { GOAL_ACCENTS, goalAccent } from "./accent";
import { formatDayLabel } from "./date-label";
import { el, type NtSegmented } from "./dom";
import { analyze, dailyHistory, recordPage, type Analysis, type DayPoint, type WindowSize } from "./history";
import { distribution, heatmap, metrics } from "./history-charts";
import { trend, type TrendState } from "./history-trend";
import { en, mark, monthDay, rise, shortDate, tool, zh, type Language } from "./history-ui";
import { errorKey, ui, type Board } from "./host";
import { category } from "./overview";
import { getHistoryPreferences, historyRanges, setHistoryInfo, setHistoryRange, setHistoryWeekly } from "./preferences";
import { strings } from "./strings";
import "./history.css";

type State = TrendState & { goalId: string; range: WindowSize; page: number; info: boolean; tab: number; size?: number };
// Stored goal IDs cannot contain a colon, including goals named “All”.
const allGoals = ":all";
export function newHistory(goalId = allGoals, range?: WindowSize): State {
  const prefs = getHistoryPreferences();
  return { goalId, ...prefs, range: range ?? prefs.range, page: 0, day: "", tab: 0 };
}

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
  for (const n of historyRanges) ranges.append(new Option(n === "all" ? t.all : t.short(n), String(n)));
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
  help.onclick = () => {
    explain(!state.info);
    void setHistoryInfo(state.info);
  };
  explain(state.info);
  const tabs = el("div", "history-tabs");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", labels.history);
  const tabButtons = t.tabs.map((text, i) => {
    const button = el("button", "", text);
    button.id = `history-tab-${i}`;
    button.setAttribute("aria-controls", "history-body");
    button.onclick = () => { if (state.tab !== i) setTab(i); };
    return button;
  });
  tabs.append(...tabButtons);
  const body = el("div", "history-body");
  body.id = "history-body";
  const records = el("section", "history-card history-records");
  const page = el("section", "detail history", el("h1", "sr-only", labels.history), head, tabs, error, note, notice, body);
  page.style.setProperty("--history-teal", GOAL_ACCENTS.teal);
  page.style.setProperty("--history-blue", GOAL_ACCENTS.blue);
  page.style.setProperty("--history-orange", GOAL_ACCENTS.orange);
  page.lang = language;
  page.id = "history-card";
  function setTab(i: number, animate = true) {
    state.tab = i;
    body.dataset.tab = String(i);
    tabButtons.forEach((button, index) => button.setAttribute("aria-pressed", String(index === i)));
    if (animate) {
      rise(body);
      tabButtons[i].focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }
  setTab(state.tab, false);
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
    Object.assign(state, { goalId: id, day: "", page: 0 });
    data = undefined;
    render();
    scope.focus({ preventScroll: true });
    rise(body);
  }
  function changeRange(value: string) {
    const range = historyRanges.find(n => String(n) === value);
    if (range === undefined || range === state.range) return;
    Object.assign(state, { range, day: "", page: 0 });
    void setHistoryRange(range);
    render();
    rise(body);
  }
  const rangeText = (range: WindowSize) => range === "all" ? t.allTime : t.recent(range);
  choose(scope, choices, () => state.goalId, changeGoal);
  choose(mobileRange, historyRanges.map(n => ({ value: String(n), label: rangeText(n) })), () => String(state.range), changeRange);
  ranges.onchange = () => changeRange(ranges.value);

  function showRecords(days: DayPoint[]) {
    const { groups, index, last, total } = recordPage(days, state.page, state.size);
    state.page = index;
    const head = el("div", "history-header", el("h2", "", t.records));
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
        const target = tabs.offsetWidth ? tabButtons[2] : page.querySelector<HTMLElement>("#history-chart");
        target?.focus({ preventScroll: true });
      });
      filter.append(prev, el("span", "", `${label} · ${t.count(total)}`), next, reset);
    } else head.append(el("span", "record-total", t.count(total)));
    head.append(filter);
    if (last) {
      const move = (to: number) => {
        state.page = to;
        showRecords(days);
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
        const meta = el("span", "basis", el("span", "history-time", source.time), el("span", "meta-dot", " · "), el("bdi", "", goal));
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
    rise(list);
  }
  function drawTrend() {
    const { visible } = analysis.view;
    const rows = state.weekly ? analysis.weeks : visible;
    if (state.day && !rows.some(p => p.day === state.day)) { state.day = ""; state.page = 0; }
    const refreshLog = () => {
      const index = chart.index();
      showRecords(index < 0 ? visible : state.weekly ? analysis.weeks[index].days : [visible[index]]);
    };
    chart = trend(analysis, state, t, language, day => {
      state.day = day;
      state.page = 0;
      refreshLog();
    }, weekly => {
      Object.assign(state, { weekly, day: "", page: 0 });
      void setHistoryWeekly(weekly);
      drawTrend();
      page.querySelector<HTMLElement>(weekly ? "#history-weekly" : "#history-daily")?.focus({ preventScroll: true });
    }, () => setTab(2));
    const prior = body.querySelector(".history-trend");
    if (prior) prior.replaceWith(chart.card); else body.append(chart.card);
    refreshLog();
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
      body.append(metrics(analysis, state.range, data.incomplete, language, t));
      drawTrend();
      body.append(distribution(analysis, t, !!goal, id => names.get(id)!, color, changeGoal), heatmap(analysis, t), records);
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
