import { el } from "./dom";
import { ordinal, type Analysis } from "./history";
import { mark, monthDay, shortDate, svg, tool, type Copy, type Language } from "./history-ui";
import { shiftDay } from "./periods";

// CSS sizes the chart; only the density of marks depends on physical width.
// A frame redraw, tab change or navigation must not keep an old plot alive.
class HistoryCanvas extends HTMLElement {
  draw?: (width: number) => void;
  private observer = new ResizeObserver(entries => {
    const width = entries[0].contentRect.width;
    if (width > 0 && this.isConnected) this.draw?.(width);
  });
  connectedCallback() { this.observer.observe(this); }
  disconnectedCallback() { this.observer.disconnect(); }
}
customElements.define("goals-history-canvas", HistoryCanvas);

export type TrendState = { day: string; weekly: boolean };
export function trend(a: Analysis, state: TrendState, t: Copy, language: Language,
  change: (day: string) => void, switchMode: (weekly: boolean) => void, openLog: () => void) {
  const { from, to, visible } = a.view;
  const weekly = state.weekly;
  const rows = weekly ? a.weeks : visible;
  const start = ordinal(from), span = ordinal(to) - start;
  const crossYear = from.slice(0, 4) !== to.slice(0, 4);
  const mondayOffset = (start % 7 + 10) % 7;
  const slot = (day: string) => weekly ? Math.floor((ordinal(day) - start + mondayOffset) / 7) : ordinal(day) - start;
  const length = slot(to) + 1;
  const positions = rows.map(r => slot(r.day));
  const pos = (i: number) => (i + .5) / length;
  const line = weekly ? a.weeks.map(w => ({ day: w.day, value: w.average })) : a.rolling;
  const maximum = line.reduce((m, p) => Math.max(m, p.value ?? 0), rows.reduce((m, p) => Math.max(m, p.value), 1));
  const step = Math.pow(10, Math.floor(Math.log10(maximum / 5)));
  const tick = Math.max(1, [1, 2, 2.5, 5, 10].map(n => n * step).find(n => n >= maximum / 5 && Number.isInteger(n)) ?? Math.ceil(maximum / 5));
  const high = Math.ceil(maximum / tick) * tick;
  const height = (value: number) => `${100 * value / high}%`;
  const head = el("div", "history-header", el("h2", "", t.trend));
  const legend = el("div", "history-trend-key", el("span", "", weekly ? t.weekBars : t.bars), el("span", "", weekly ? t.weekLine : t.line));
  const mode = el("div", "history-mode");
  mode.setAttribute("role", "group");
  mode.setAttribute("aria-label", t.unit);
  for (const week of [false, true]) {
    const button = el("button", "", week ? t.weekly : t.daily);
    button.id = week ? "history-weekly" : "history-daily";
    button.setAttribute("aria-pressed", String(week === weekly));
    button.onclick = () => { if (week !== weekly) switchMode(week); };
    mode.append(button);
  }
  head.append(legend, mode);
  const canvas = document.createElement("goals-history-canvas") as HistoryCanvas;
  canvas.className = "history-canvas";
  canvas.id = "history-chart";
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "slider");
  canvas.setAttribute("aria-label", weekly ? t.weekFilter : t.filter);
  canvas.setAttribute("aria-controls", "history-days");
  canvas.setAttribute("aria-valuemin", "0");
  canvas.setAttribute("aria-valuemax", String(rows.length));
  const bars = el("div", "history-bars");
  const axis = el("figcaption", "history-axis");
  const chart = el("figure", "history-plot", canvas, axis);
  chart.style.setProperty("--digits", String(String(high).length));
  for (let value = 0; value <= high; value += tick) {
    const grid = el("div", "history-tick", el("span", "", String(value)));
    grid.style.bottom = height(value);
    canvas.append(grid);
  }
  const curve = svg("svg", { class: "history-line", viewBox: "0 0 1000 150", preserveAspectRatio: "none", "aria-hidden": "true" });
  const path = svg("path", { fill: "none", stroke: "currentColor", "stroke-width": 2.4, "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" });
  curve.append(path);
  const indicator = el("span", "history-indicator");
  const bubble = el("span", "history-bubble");
  bubble.setAttribute("aria-hidden", "true");
  canvas.append(bars, indicator, curve, bubble);
  // Select by original day, not by sampled bar. A merged column defaults to
  // its peak; keys and step buttons still traverse every underlying record day.
  const columns = new Map<number, { index: number; min: number }>();
  let resolution = 0;
  const column = (x: number) => Math.floor(pos(x) * resolution);
  canvas.draw = width => {
    resolution = Math.min(length, Math.max(1, Math.floor(width / 3)));
    columns.clear();
    positions.forEach((x, i) => {
      const key = column(x), prev = columns.get(key);
      if (!prev) columns.set(key, { index: i, min: rows[i].value });
      else {
        prev.min = Math.min(prev.min, rows[i].value);
        if (rows[prev.index].value <= rows[i].value) prev.index = i;
      }
    });
    canvas.style.setProperty("--bar-width", `${Math.min(32, width / resolution * .61)}px`);
    const frag = document.createDocumentFragment();
    for (const { index: i, min } of columns.values()) {
      const bar = el("span", "history-bar");
      bar.dataset.day = rows[i].day;
      bar.style.left = `${pos(positions[i]) * 100}%`;
      bar.style.height = height(rows[i].value);
      if (min < rows[i].value) {
        const mark = el("i");
        mark.style.bottom = `${min * 100 / rows[i].value}%`;
        bar.append(mark);
      }
      frag.append(bar);
    }
    bars.replaceChildren(frag);
    // Cubic horizontal tangents stay between adjacent observations. Do not
    // bridge empty rolling windows or weeks, including after downsampling.
    let d = "", lastX = 0, lastY = 0, lastSlot = -2, lastPixel = -1;
    for (const sample of line) {
      const xSlot = slot(sample.day);
      if (sample.value === null) { lastSlot = -2; continue; }
      const connected = lastSlot === xSlot - 1;
      lastSlot = xSlot;
      const x = pos(xSlot) * 1000, y = 150 - 150 * sample.value / high;
      const pixel = Math.floor(pos(xSlot) * width);
      if (pixel === lastPixel) { if (!connected) lastSlot = -2; continue; }
      const mid = (lastX + x) / 2;
      d += connected ? `C${mid} ${lastY} ${mid} ${y} ${x} ${y}` : `M${x} ${y}h.01`;
      lastPixel = pixel; lastX = x; lastY = y;
    }
    path.setAttribute("d", d);
    const limit = Math.max(2, Math.floor(width / ((crossYear ? 5.7 : 3.7) * parseFloat(getComputedStyle(axis).fontSize))));
    const count = Math.min(width < 360 ? 5 : 7, limit, length);
    axis.replaceChildren();
    for (let i = 0; i < count; i++) {
      const x = Math.round(i * (length - 1) / Math.max(1, count - 1));
      const date = shiftDay(from, weekly ? Math.max(0, x * 7 - mondayOffset) : x);
      const label = el("span", "", crossYear ? (span > 600 ? date.slice(0, 7) : date.slice(2).replaceAll("-", "/")) : monthDay(date));
      const left = pos(x);
      label.style.left = `${100 * left}%`;
      label.style.transform = `translateX(-${count === 1 ? 50 : i === 0 ? 10 : i === count - 1 ? 90 : 50}%)`;
      axis.append(label);
    }
  };
  let index = rows.findIndex(p => p.day === state.day);
  const status = el("span", "history-readout");
  const prev = tool("history-earlier", "left", weekly ? t.prevWeek : t.previous, () => pick(index - 1));
  const next = tool("history-later", "right", weekly ? t.nextWeek : t.next, () => pick(index + 1));
  const view = el("button", "history-view");
  view.id = "history-view-records";
  view.onclick = openLog;
  const selection = el("div", "history-selection", prev, status, next, view);
  const compact = (i: number) => weekly ? `${monthDay(rows[i].day)}–${monthDay(a.weeks[i].end)}` : crossYear ? rows[i].day : monthDay(rows[i].day);
  function hint(i: number) {
    const point = rows[i];
    bubble.hidden = !point;
    if (!point) return;
    const left = pos(positions[i]);
    bubble.textContent = `${compact(i)} · ${t.count(point.value)}`;
    bubble.style.setProperty("--at", `${left * 100}%`);
    bubble.style.bottom = `calc(${height(point.value)} + 6px)`;
  }
  function update() {
    const point = rows[index];
    const date = point ? (weekly ? `${point.day} – ${a.weeks[index].end}` : point.day) : "";
    canvas.setAttribute("aria-valuenow", String(index + 1));
    canvas.setAttribute("aria-valuetext", point ? `${date} · ${t.count(point.value)}` : t.allDays);
    indicator.hidden = selection.hidden = !point;
    if (point) {
      indicator.style.left = `${pos(positions[index]) * 100}%`;
      indicator.style.height = height(point.value);
      status.textContent = weekly ? compact(index) : shortDate(point.day, language, crossYear);
      view.replaceChildren(t.view(point.value), mark("right"));
      prev.disabled = index === 0; next.disabled = index === rows.length - 1;
    }
    hint(index);
  }
  function pick(i: number) {
    if (i === index || i < -1 || i >= rows.length) return;
    index = i;
    update();
    change(rows[i]?.day ?? "");
  }
  function hit(x: number) {
    const rect = canvas.getBoundingClientRect();
    const at = (x - rect.left) / rect.width;
    const exact = columns.get(Math.floor(at * resolution));
    if (exact) return exact.index;
    let nearest = -1, distance = 13;
    for (const { index: i } of columns.values()) {
      const delta = Math.abs(pos(positions[i]) - at) * rect.width;
      if (delta < distance) { nearest = i; distance = delta; }
    }
    return nearest;
  }
  let drag: { x: number; y: number; horizontal: boolean } | undefined;
  let swiped = false;
  canvas.onpointerdown = e => {
    swiped = false;
    if (e.isPrimary && e.pointerType !== "mouse") drag = { x: e.clientX, y: e.clientY, horizontal: false };
  };
  canvas.onpointermove = e => {
    if (e.pointerType === "mouse") { const i = hit(e.clientX); hint(i >= 0 ? i : index); return; }
    if (!drag || !e.isPrimary) return;
    const dx = Math.abs(e.clientX - drag.x);
    if (!drag.horizontal && dx > 6 && dx > Math.abs(e.clientY - drag.y)) drag.horizontal = true;
    if (drag.horizontal) { const i = hit(e.clientX); if (i >= 0) hint(i); }
  };
  canvas.onpointerup = e => {
    swiped = !!drag?.horizontal;
    if (swiped) { const i = hit(e.clientX); if (i >= 0) pick(i); else hint(index); }
    drag = undefined;
  };
  canvas.onpointercancel = () => { drag = undefined; hint(index); };
  canvas.onpointerleave = () => hint(index);
  canvas.onclick = e => {
    // After a swipe browsers may still synthesize a click.
    if (swiped) return;
    const i = hit(e.clientX);
    if (i >= 0) pick(i === index ? -1 : i);
    canvas.focus({ preventScroll: true });
  };
  canvas.onkeydown = event => {
    switch (event.key) {
      case "ArrowRight": case "ArrowUp": pick(index + 1); break;
      case "ArrowLeft": case "ArrowDown": pick(index < 0 ? rows.length - 1 : index - 1); break;
      case "Home": case "Escape": pick(-1); break;
      case "End": pick(rows.length - 1); break;
      default: return;
    }
    event.preventDefault();
  };
  update();
  const recent = a.recent;
  const foot = el("div", "history-insight");
  if (recent) foot.append(mark("trend", 18), el("span", "", t.insight(recent.total, recent.previous ? recent.total - recent.previous : undefined)));
  foot.append(el("span", recent ? "history-gap" : "", t.blank));
  const card = el("section", "history-card history-trend", head, chart, selection, foot);
  return { card, pick, index: () => index };
}
