import { el } from "./dom";
import { ordinal, type Analysis, type WindowSize } from "./history";
import { mark, percent, shortDate, svg, type Copy, type Language } from "./history-ui";

// The area and mean use cumulative observations. Calendar buckets bound the
// number of marks even for an all-time view, without filling missing days.
function miniatures(a: Analysis) {
  const { from, to, visible } = a.view;
  const start = ordinal(from), span = ordinal(to) - start + 1;
  const slots = Math.min(span, 32);
  const buckets = new Map<number, { total: number; mean: number; peak: number; activity: number }>();
  let total = 0;
  visible.forEach(({ day, value }, i) => {
    const slot = Math.floor((ordinal(day) - start) * slots / span);
    const prev = buckets.get(slot);
    total += value;
    buckets.set(slot, { total, mean: total / (i + 1), peak: Math.max(value, prev?.peak ?? 0), activity: (prev?.activity ?? 0) + 1 });
  });
  const items = [...buckets];
  const image = () => svg("svg", { class: "history-mini", viewBox: "0 0 100 44", "aria-hidden": "true" });
  const spark = (key: "total" | "mean") => {
    const node = image();
    const values = items.map(([, b]) => b[key]);
    const lo = key === "total" ? 0 : Math.min(...values), high = Math.max(...values);
    const points = items.map(([i, b]) => [slots > 1 ? 3 + i * 94 / (slots - 1) : 50, high === lo ? 22 : 40 - (b[key] - lo) * 35 / (high - lo)]);
    const d = `M${points.join(" L")}`;
    const last = points.at(-1)!;
    if (points.length > 1) {
      node.append(svg("path", { d: `${d} V43 H${points[0][0]} Z`, fill: "currentColor", opacity: .1 }),
        svg("path", { d, fill: "none", stroke: "currentColor", "stroke-width": 2.2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    }
    node.append(svg("circle", { cx: last[0], cy: last[1], r: 2.6, fill: "currentColor" }));
    return node;
  };
  const squares = image(), bars = image();
  const maxActive = Math.max(...items.map(([, b]) => b.activity));
  for (let i = 0; i < slots; i++) {
    const bucket = buckets.get(i);
    squares.append(svg("rect", { x: 2 + Math.floor(i / 4) * 12, y: 1 + (i % 4) * 11, width: 9, height: 9, rx: 2,
      fill: "currentColor", opacity: bucket ? .35 + .55 * bucket.activity / maxActive : .09 }));
    if (!bucket) continue;
    const h = bucket.peak * 39 / a.peak!.value;
    const w = Math.min(12, 70 / slots);
    bars.append(svg("rect", { x: (i + .5) * 100 / slots - w / 2, y: 42 - h, width: w, height: h, rx: Math.min(w / 2, 2),
      fill: "currentColor", opacity: bucket.peak === a.peak!.value ? 1 : .38 }));
  }
  return [spark("total"), squares, spark("mean"), bars];
}

export function metrics(a: Analysis, range: WindowSize, incomplete: boolean, language: Language, t: Copy) {
  const stats = el("dl", "history-stats history-card");
  stats.setAttribute("aria-live", "polite");
  const mini = miniatures(a);
  const c = a.comparison;
  const deltas = c && [c.percent, c.days, c.average];
  const values = [a.total, a.active, a.average.toFixed(1), a.peak!.value];
  const icons = ["done", "calendar", "average", "peak"] as const;
  [incomplete ? t.subtotal : t.total, t.active, t.average, t.peak].forEach((label, i) => {
    const amount = values[i];
    const unit = i === 1 ? t.days : t.tasks;
    const suffix = language === "en" && Number(amount) === 1 ? unit.slice(0, -1) : unit;
    const value = el("dd", "", String(amount), " ", el("span", "", suffix));
    const caption = el("div", "history-change");
    if (i === 3) caption.textContent = shortDate(a.peak!.day, language, a.view.from.slice(0, 4) !== a.view.to.slice(0, 4));
    else if (deltas && range !== "all") {
      const delta = +deltas[i].toFixed(i === 1 ? 0 : 1);
      const unitText = i === 0 ? "%" : ` ${language === "en" && Math.abs(delta) === 1 ? unit.slice(0, -1) : unit}`;
      caption.append(t.compare(range), " ", el("b", delta > 0 ? "up" : "", `${delta > 0 ? "+" : ""}${delta}${unitText}`));
    }
    const cell = el("div", i === 0 ? "history-value" : "", el("dt", "", mark(icons[i], 17), label), value, caption, mini[i]);
    if (String(amount).length > 4) cell.classList.add("long-value");
    stats.append(cell);
  });
  return stats;
}

export function distribution(a: Analysis, t: Copy, single: boolean, goalName: (id: string) => string,
  color: (id: string) => string, select: (id: string) => void) {
  const card = el("section", "history-card history-distribution");
  const rows = a.distribution;
  const head = el("div", "history-header", el("h2", "", single ? t.byWeekday : t.distribution));
  card.append(head);
  if (single) {
    const max = Math.max(...a.weekdays);
    const chart = el("div", "history-weekdays");
    a.weekdays.forEach((count, i) => {
      const bar = el("i");
      bar.style.height = `${count * 100 / max}%`;
      const label = el("div", "", el("strong", "", count ? String(count) : "–"), el("div", "", bar), t.weekdays[i]);
      label.setAttribute("aria-label", `${t.weekdays[i]} · ${count ? t.count(count) : t.noRecord}`);
      chart.append(label);
    });
    card.append(chart, el("div", "history-insight", mark("calendar"), t.busiest(t.weekdays[a.weekdays.indexOf(max)], max, percent(max * 100 / a.total))));
    return card;
  }
  head.append(el("span", "", t.goals(rows.length)));
  const ring = svg("svg", { viewBox: "0 0 160 160", "aria-hidden": "true" });
  const center = el("div", "history-center", el("strong", "", String(a.total)), t.total);
  if (String(a.total).length > 4) center.classList.add("long-value");
  const legend = el("div", "history-legend");
  const list = el("div", "history-breakdown", el("div", "history-ring", ring, center), legend);
  card.append(list);
  const extra = rows.length > 5;
  const main = extra ? rows.slice(0, 4) : rows;
  const shown = [...main];
  if (extra) {
    const count = a.total - main.reduce((sum, row) => sum + row.count, 0);
    shown.push({ goalId: "", count, percent: count * 100 / a.total });
  }
  const more = el("button", "history-expand", t.expand);
  const name = (id: string) => id ? goalName(id) : t.others;
  const ink = (id: string) => id ? color(id) : "var(--nt-text-variant)";
  const choose = (id: string) => id ? select(id) : toggle(true);
  const rowButton = (row: typeof rows[number]) => {
    const { goalId, count } = row;
    const button = el("button", "history-key", el("i"), el("bdi", "", name(goalId)), el("b", "", String(count)), el("span", "", percent(row.percent)));
    button.title = `${name(goalId)} · ${t.count(count)} · ${percent(row.percent)}`;
    button.style.setProperty("--key", ink(goalId));
    button.onclick = () => choose(goalId);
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
  let start = 0;
  for (const row of shown) {
    const gap = shown.length === 1 ? 0 : Math.min(.66, row.percent / 5);
    const segment = svg("circle", { cx: 80, cy: 80, r: 68, fill: "none", "stroke-width": 21,
      pathLength: 100, "stroke-dasharray": `${row.percent - gap} ${100 - row.percent + gap}`, "stroke-dashoffset": -start - gap / 2,
      transform: "rotate(-90 80 80)" });
    segment.style.setProperty("--ring-color", ink(row.goalId));
    start += row.percent;
    const item = rowButton(row);
    const title = svg("title", {});
    title.textContent = item.title;
    segment.append(title);
    segment.onclick = () => choose(row.goalId);
    ring.append(segment);
    legend.append(item);
  }
  if (rows.length > 1) {
    const n = rows[0].count + rows[1].count;
    const foot = el("div", "history-insight history-share", mark("pie"), t.share(n, percent(n * 100 / a.total)));
    if (extra) foot.append(more);
    card.append(foot);
  }
  return card;
}

export function heatmap(a: Analysis, t: Copy) {
  const scale = el("div", "history-scale", t.low);
  const cell = (n: number) => {
    const tile = el("i");
    tile.style.setProperty("--strength", `${Math.min(1, n * 2) * 100}%`);
    tile.style.setProperty("--darken", `${Math.max(0, n * 2 - 1) * 100}%`);
    return tile;
  };
  for (const n of [0, .22, .45, .7, 1]) scale.append(cell(n));
  scale.append(t.high);
  const head = el("div", "history-header", el("h2", "", t.heat), el("span", "heat-hint", t.heatHint), scale);
  const grid = el("div", "history-heat-grid", el("span"), ...t.weekdays.map(day => el("span", "", day)));
  const max = Math.max(...a.heat.flat()), top = Math.max(...a.slots);
  const time = (i: number) => `${String(i * 4).padStart(2, "0")}–${String(i * 4 + 4).padStart(2, "0")}${t.hour}`;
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
  return el("section", "history-card history-heat", head, grid, foot);
}
