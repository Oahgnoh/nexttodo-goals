import { el, type NtSegmented } from "./dom";
import type { Analysis, WindowSize } from "./history";
import { enter, mark, percent, shortDate, type Copy, type Language } from "./history-ui";

// Only two numbers compete with the chart. The comparison always follows the
// selected window, not the selected bar or a separate rolling seven days.
export function summary(a: Analysis, range: WindowSize, incomplete: boolean, t: Copy) {
  const metric = (cls: string, label: string, value: number, unit: string) =>
    el("div", cls, el("dt", "", label), el("dd", "", String(value), " ", el("span", "", unit)));
  const value = metric("history-value", incomplete ? t.subtotal : t.total, a.total, t.tasks(a.total));
  const active = metric("history-active", t.active, a.active, t.days(a.active));
  const row = el("div", "history-summary", el("dl", "history-stats", value, active));
  row.setAttribute("aria-live", "polite");
  if (range !== "all" && a.change !== undefined) {
    const direction = a.change === 0 ? "steady" : a.change > 0 ? "trend" : "decline";
    row.append(el("p", "history-change", mark(direction), t.compare(range, a.change)));
  }
  return row;
}

export type StatsState = { expanded: boolean; timing: boolean };
export function moreStats(a: Analysis, t: Copy, language: Language, state: StatsState,
  goalName: (id: string) => string, color: (id: string) => string, select: (id: string) => void) {
  const byGoal = a.distribution.length > 1;
  // One day has no meaningful daily average, peak or recurring time pattern.
  if (a.active === 1 && !byGoal) return;
  const label = byGoal ? t.distribution : t.byWeekday;
  const caption = el("span");
  const button = el("button", "history-more", caption, mark("down", 15));
  button.id = "history-more";
  const content = el("div", "history-extra-content");
  const panel = el("div", "history-extra", content);
  panel.id = "history-extra";
  button.setAttribute("aria-controls", panel.id);
  function build() {
    const places = () => byGoal ? distribution(a, t, goalName, color, select) : weekdays(a, t);
    if (a.active === 1) { content.append(places()); return; }
    const peak = a.peak!;
    const date = shortDate(peak.day, language, a.view.from.slice(0, 4) !== a.view.to.slice(0, 4));
    const stats = el("dl", "history-secondary",
      el("div", "", el("dt", "", t.average), el("dd", "", `${a.average.toFixed(1)} ${t.tasks(+a.average.toFixed(1))}`)),
      el("div", "", el("dt", "", t.peak), el("dd", "", t.count(peak.value), el("span", "", date))));
    const tabs = el("nt-segmented", "history-breakdown-mode") as NtSegmented;
    tabs.id = "history-breakdown-mode";
    tabs.setAttribute("aria-label", t.breakdown);
    tabs.append(new Option(label, "distribution"), new Option(t.heat, "time"));
    tabs.value = state.timing ? "time" : "distribution";
    const pane = el("div", "history-pane");
    function show() { pane.replaceChildren(state.timing ? heatmap(a, t) : places()); }
    tabs.onchange = () => {
      state.timing = tabs.value === "time";
      show();
      enter(pane, state.timing ? 1 : -1);
    };
    show();
    content.append(stats, tabs, pane);
  }
  function toggle(open: boolean) {
    state.expanded = open;
    if (open && !content.hasChildNodes()) build();
    caption.textContent = open ? t.collapse : a.active === 1 ? label : t.more;
    button.setAttribute("aria-expanded", String(open));
    panel.inert = !open;
  }
  toggle(state.expanded);
  button.onclick = () => toggle(!state.expanded);
  return { button, panel };
}

function weekdays(a: Analysis, t: Copy) {
  const max = Math.max(...a.weekdays);
  const chart = el("div", "history-weekdays");
  a.weekdays.forEach((count, i) => {
    const bar = el("i");
    bar.style.height = `${count * 100 / max}%`;
    const label = el("div", "", el("strong", "", count ? String(count) : "–"), el("div", "", bar), t.weekdays[i]);
    label.setAttribute("aria-label", `${t.weekdays[i]} · ${count ? t.count(count) : t.noRecord}`);
    chart.append(label);
  });
  return chart;
}

// One labelled, actionable row per goal replaces the ring and its duplicate
// legend. Group the long tail, but keep every underlying goal reachable.
function distribution(a: Analysis, t: Copy, goalName: (id: string) => string,
  color: (id: string) => string, select: (id: string) => void) {
  const rows = a.distribution;
  const legend = el("div", "history-legend");
  const list = el("div", "history-breakdown", legend);
  const extra = rows.length > 5;
  const shown = extra ? rows.slice(0, 4) : rows;
  if (extra) {
    const count = a.total - shown.reduce((sum, row) => sum + row.count, 0);
    shown.push({ goalId: "", count, percent: count * 100 / a.total });
  }
  const more = el("button", "history-expand", t.expand);
  const rowButton = (row: typeof rows[number]) => {
    const { goalId, count } = row;
    const name = goalId ? goalName(goalId) : t.others;
    const track = el("span", "history-track", el("i"));
    track.style.setProperty("--share", `${row.percent}%`);
    track.style.setProperty("--key", goalId ? color(goalId) : "var(--nt-text-variant)");
    const share = percent(row.percent);
    const button = el("button", "history-key", el("bdi", "", name), track, el("b", "", String(count)),
      el("span", "history-share", share), mark("right", 15));
    button.title = `${name} · ${t.count(count)} · ${share}`;
    button.setAttribute("aria-label", button.title);
    button.onclick = () => goalId ? select(goalId) : toggle(true);
    return button;
  };
  function toggle(expanded: boolean) {
    more.setAttribute("aria-expanded", String(expanded));
    more.textContent = expanded ? t.less : t.expand;
    legend.replaceChildren(...(expanded ? rows : shown).map(rowButton));
    list.classList.toggle("expanded", expanded);
    if (expanded) legend.querySelectorAll("button")[4].focus();
    else more.focus();
  }
  more.onclick = () => toggle(more.getAttribute("aria-expanded") !== "true");
  more.setAttribute("aria-expanded", "false");
  legend.append(...shown.map(rowButton));
  if (extra) list.append(more);
  return list;
}

function heatmap(a: Analysis, t: Copy) {
  const scale = el("div", "history-scale", t.low);
  const cell = (n: number) => {
    const tile = el("i");
    tile.style.setProperty("--strength", `${Math.min(1, n * 2) * 100}%`);
    tile.style.setProperty("--darken", `${Math.max(0, n * 2 - 1) * 100}%`);
    return tile;
  };
  for (const n of [0, .22, .45, .7, 1]) scale.append(cell(n));
  scale.append(t.high);
  const head = el("div", "history-header", el("span", "", t.heatHint), scale);
  const grid = el("div", "history-heat-grid", el("span"), ...t.weekdays.map((day, i) => {
    const label = el("span", "heat-weekday", el("span", "heat-weekday-full", day),
      el("span", "heat-weekday-compact", t.weekdaysShort[i]));
    label.title = day;
    return label;
  }));
  const max = Math.max(...a.heat.flat()), top = Math.max(...a.slots);
  const time = (i: number) => `${String(i * 4).padStart(2, "0")}–${String(i * 4 + 4).padStart(2, "0")}`;
  const summary = t.busiest(time(a.slots.indexOf(top)), top, percent(top * 100 / a.total));
  const readout = el("span", "", summary);
  readout.setAttribute("role", "status");
  const controls: HTMLButtonElement[] = [];
  let picked = -1;
  function inspect(index: number) {
    if (picked >= 0) controls[picked].setAttribute("aria-pressed", "false");
    picked = index;
    if (index >= 0) controls[index].setAttribute("aria-pressed", "true");
    readout.textContent = controls[index]?.title ?? summary;
  }
  a.heat.forEach((row, i) => {
    grid.append(el("span", "heat-time", time(i)));
    row.forEach((n, j) => {
      const index = i * 7 + j;
      const strength = n / max;
      const tile = cell(strength);
      tile.textContent = n ? String(n) : "";
      if (strength >= .74) tile.classList.add("strong");
      const button = el("button", "heat-cell", tile) as HTMLButtonElement;
      button.title = `${t.weekdays[j]} · ${time(i)} · ${n ? t.count(n) : t.noRecord}`;
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", "false");
      button.tabIndex = index === 0 ? 0 : -1;
      button.onclick = () => inspect(picked === index ? -1 : index);
      button.onfocus = () => { for (const other of controls) other.tabIndex = other === button ? 0 : -1; };
      button.onkeydown = event => {
        if (event.key === "Escape") { inspect(-1); return; }
        const delta = new Map([["ArrowLeft", -1], ["ArrowRight", 1], ["ArrowUp", -7], ["ArrowDown", 7]]).get(event.key);
        if (delta === undefined) return;
        event.preventDefault();
        if (controls[index + delta]) { controls[index + delta].focus(); inspect(index + delta); }
      };
      controls.push(button);
      grid.append(button);
    });
  });
  const foot = el("div", "history-insight", mark("clock"), readout, el("span", "heat-local", t.local));
  return el("section", "history-heat", head, grid, foot);
}
