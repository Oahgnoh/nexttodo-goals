import { version } from "../plugin.json";
import { el, focusControl, icon } from "./dom";
import { same } from "./goals";
import { boardReader, connect, errorKey, loadBoard, ui, type Board } from "./host";
import { periodRange, shiftDay, validDay } from "./periods";
import { activityOf, reviewExport, reviewOf, reviewPeriod, type Report, type Span, type Unit } from "./review";
import { limits, reviewKey, reviewNotes, type Journal } from "./review-note";
import { reviewStrings } from "./review-strings";
import { strings } from "./strings";
import "./review.css";

const main = document.querySelector("main")!;
const node = (name: string) => document.getElementById(`review-${name}`)!;
const button = node;
const note = node("note") as HTMLTextAreaElement, step = node("step") as HTMLTextAreaElement;
const scope = node("export-scope") as HTMLSelectElement;
const units = ["week", "month", "year"] as const;
const notes = reviewNotes(nt.storage);
const batch = 6;
let t = reviewStrings.zh, common = strings.zh;
let unit: Unit = "week", anchor: string | undefined;
let board: Board | undefined, report: Report | undefined;
let baseline: Journal, journalPeriod: Span | undefined, limit = batch;
let revision = 0, busy = false, reading = true, conflicted = false;
let dropBack: (() => void) | undefined;
let file: { blob: Blob; name: string; expires: number } | undefined;
let chosenActivity: string | undefined;
let activitySignature = "";

function dirty() {
  return note.value !== (baseline?.note ?? "") || step.value !== (baseline?.step ?? "");
}
function message(text = "", error = false) {
  node("message").textContent = text;
  node("message").toggleAttribute("data-error", error);
}
function invalidate() {
  revision++;
  if (!file) return;
  file = undefined;
  button("download").hidden = true;
  scope.value = "";
  message(t.stale, true);
}
function controls() {
  const blocked = busy || reading || !report;
  for (const key of [...units, "current", "date"]) button(key).toggleAttribute("disabled", blocked);
  button("next").toggleAttribute("disabled", blocked || !board || !report || report.period.to >= board.clock.day);
  button("prev").toggleAttribute("disabled", blocked || !report || report.period.from <= "0001-01-01");
  note.disabled = step.disabled = !journalPeriod || baseline === null;
  note.readOnly = step.readOnly = busy || reading || !report;
  button("write").toggleAttribute("disabled", note.disabled || note.readOnly);
  button("save").toggleAttribute("disabled", blocked || conflicted || !dirty() || baseline === null);
  for (const key of ["reload", "close"]) button(key).toggleAttribute("disabled", busy);
  scope.disabled = blocked;
  button("export").toggleAttribute("disabled", blocked || !scope.value || !!file);
  button("download").hidden = !file;
  if (dirty() && !dropBack) dropBack = ui.onBack(() => { dropBack = undefined; void close(); });
  if (!dirty() && dropBack) { dropBack(); dropBack = undefined; }
}

function goalRow(row: Report["active"][number], current: boolean) {
  const card = el("article");
  const single = row.series.length === 1;
  if (!single) card.append(el("h3", "", row.name));
  for (const s of row.series) {
    const label = s.kind === "tasks" ? t.oneOff : t[s.kind];
    const unitName = s.unit ?? (s.kind === "tasks" ? t.tasks : s.by === "days" ? t.days : t.times);
    const format = (value: number) => s.kind === "milestone" ? t.milestone : `${s.kind === "sum" ? "+" : ""}${value} ${unitName}`;
    const caption = [s.title, s.kind !== "milestone" && label].filter(Boolean).join(" · ");
    const source = el("span", "series-source");
    if (single) source.append(el("span", "goal-name", row.name));
    if (caption) source.append(el("span", single ? "subtle" : "", caption));
    const summary = el("summary", "", source, el("strong", "", format(s.value)), icon("chevron-right"));
    const detail = document.createElement("details");
    detail.append(summary);
    // Long years stay compact until a user opens a specific series.
    detail.ontoggle = () => {
      if (!detail.open || detail.childElementCount > 1) return;
      const list = el("ul");
      for (const point of s.days) list.append(el("li", "", el("time", "", point.day), el("span", "", format(point.value))));
      detail.append(list);
    };
    card.append(detail);
  }
  if (row.completedOn) card.append(el("p", "", el("strong", "", t.completed), ` · ${row.completedOn}`));
  if (row.idle) card.append(el("p", "", `${current ? t.stalled : t.gap} · ${t.idle(row.idle)}`));
  if (row.missing) card.append(el("p", "subtle", t.partial));
  return card;
}

function drawActivity(report: Report) {
  const chart = document.getElementById("activity-chart")!, empty = document.getElementById("activity-empty")!,
    detail = document.getElementById("activity-detail")!;
  const { period, weekStart } = report;
  const month = period.unit === "month", year = period.unit === "year";
  const legend = node("legend");
  node("activity-help").textContent = year ? t.monthlyHelp : t.activityHelp;
  const buckets = activityOf(report, board?.clock.day ?? report.period.to);
  const signature = JSON.stringify([period, buckets, report.readError, report.incomplete]);
  const focused = chart.contains(document.activeElement) ? document.activeElement?.id : undefined;
  if (signature !== activitySignature) {
    activitySignature = signature;
    chosenActivity = undefined;
    chart.scrollLeft = 0;
  }
  chart.replaceChildren();
  legend.hidden = true;
  if (!buckets.some(bucket => bucket.count > 0)) {
    chart.hidden = true;
    empty.hidden = false;
    empty.textContent = t.activityEmpty;
    detail.textContent = "";
    node("activity-range").textContent = "";
    return;
  }
  chart.hidden = false;
  chart.dataset.unit = period.unit;
  empty.hidden = true;
  node("activity-range").textContent = t.activityShown(buckets[0].from, buckets.at(-1)!.to);
  const max = Math.max(1, ...buckets.map(bucket => bucket.count));
  const lang = document.documentElement.lang === "en" ? "en" : "zh";
  const axis = new Intl.DateTimeFormat(lang, { timeZone: "UTC", ...(year ? { month: "short" } : { weekday: "short" }) });
  // Align the month to the account calendar. A draft can pin an older week
  // even after a preference change, so use its actual start for the week axis.
  const first = month ? periodRange("week", { today: period.from, weekStart }).from : period.from;
  let offset = 0;
  if (!year) {
    for (let i = 0; i < 7; i++) {
      const day = shiftDay(first, i);
      if (day === period.from) offset = i;
      chart.append(el("span", "weekday", axis.format(new Date(day + "T00:00Z"))));
    }
  }
  if (month) {
    legend.replaceChildren(...t.legend.map((label, level) => el("span", "", el("i", `heat level-${level}`), label)));
    legend.hidden = false;
  }
  function showDetail() {
    const chosen = buckets.find(bucket => bucket.key === chosenActivity);
    if (!chosen) { detail.textContent = t.activityPrompt; return; }
    const range = chosen.from === chosen.to ? chosen.from : `${chosen.from} – ${chosen.to}`;
    detail.textContent = chosen.count ? t.activityDetail(range, chosen.count) : t.activityNoneDetail(range);
  }
  buckets.forEach((bucket, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.id = `activity-${bucket.key}`;
    button.className = "activity-bucket";
    button.setAttribute("aria-pressed", String(chosenActivity === bucket.key));
    const range = bucket.from === bucket.to ? bucket.from : `${bucket.from} – ${bucket.to}`;
    button.setAttribute("aria-label", `${range} · ${bucket.count ? t.activityCount(bucket.count) : t.activityNone}`);
    const label = year ? axis.format(new Date(bucket.from + "T00:00Z")) : String(Number(bucket.key.slice(8)));
    if (month) {
      if (i === 0) button.style.gridColumnStart = String(offset + 1);
      button.classList.add("heat", `level-${Math.min(3, bucket.count)}`);
    } else {
      const bar = el("span", "activity-bar");
      bar.style.height = `${bucket.count ? Math.max(6, Math.round(40 * bucket.count / max)) : 2}px`;
      bar.dataset.count = String(bucket.count);
      button.append(el("span", "activity-count", String(bucket.count)), bar);
    }
    button.append(el("span", "activity-label", label));
    button.onclick = () => {
      chart.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
      chosenActivity = bucket.key;
      button.setAttribute("aria-pressed", "true");
      showDetail();
      button.focus({ preventScroll: true });
    };
    chart.append(button);
  });
  const slots = year ? 12 : month ? Number(period.to.slice(8)) : 7;
  for (let i = buckets.length; i < slots; i++) {
    const placeholder = el("span", "activity-future");
    placeholder.setAttribute("aria-hidden", "true");
    chart.append(placeholder);
  }
  showDetail();
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
}

function draw() {
  const list = node("goals"), stats = node("stats");
  const selection = scope.value;
  scope.replaceChildren(new Option(t.select, ""));
  for (const key of units) button(key).toggleAttribute("selected", unit === key);
  button("more").hidden = true;
  if (!report) {
    node("legend").hidden = true;
    node("activity-help").textContent = "";
    for (const field of [list, stats, node("range"), node("basis"), node("calendar"), document.getElementById("activity-chart")!,
      document.getElementById("activity-detail")!, document.getElementById("activity-empty")!, node("activity-range")]) field.replaceChildren();
    document.getElementById("activity-empty")!.hidden = true;
    activitySignature = "";
    chosenActivity = undefined;
    node("warning").textContent = reading ? common.loading : common.failed;
    controls();
    return;
  }
  const { period, weekStart, timeZone, current, active, gaps, withRecords, days, completed, incomplete, readError } = report;
  const range = `${period.from} – ${period.to}`;
  node("range").textContent = range;
  button("date").setAttribute("aria-label", `${t.date} · ${range}`);
  node("calendar").textContent = `${timeZone} · ${t[weekStart]}`;
  node("warning").textContent = [readError && t.denied, incomplete && t.partial, baseline === null && t.unreadable].filter(Boolean).join(" ");
  const metric = (symbol: string, label: string, value: number) => el("div", "", el("span", "", icon(symbol), label), el("strong", "", String(value)));
  stats.replaceChildren(metric("pencil", t.withRecords, withRecords), metric("check", t.completed, completed),
    metric("clock", current ? t.stalled : t.gap, gaps.length));
  drawActivity(report);
  const rows = [...new Set([...active, ...gaps])];
  list.replaceChildren(...rows.slice(0, limit).map(row => goalRow(row, current)));
  if (!active.length) list.prepend(el("p", "subtle", t.empty));
  button("more").hidden = rows.length <= limit;
  node("basis").textContent = [t.recordedDays(days), t.activityBasis, t.basis, current ? t.now : t.past].join(" · ");
  main.querySelector('label[for="review-note"]')!.textContent = t.noteLabels[unit];
  main.querySelector('label[for="review-step"]')!.textContent = t.stepLabels[unit];
  scope.add(new Option(t.all, "all"));
  active.forEach((row, i) => scope.add(new Option(`${i + 1}. ${row.name}`, `goal:${row.id}`)));
  scope.value = selection;
  if (!scope.value) scope.selectedIndex = 0;
  controls();
}

function fill(value: Journal) {
  baseline = value;
  note.value = value?.note ?? "";
  step.value = value?.step ?? "";
  conflicted = false;
}

// The draft belongs to the period the user saw. Midnight or a remote change
// of week start must never redirect a pending edit to a different storage key.
async function display(snapshot?: Board, error?: unknown) {
  invalidate();
  const ticket = revision;
  board = snapshot;
  if (snapshot) {
    reading = true;
    controls();
    const period = dirty() && journalPeriod ? journalPeriod : reviewPeriod(unit, anchor ?? snapshot.clock.day, snapshot.calendar.weekStart);
    try {
      const stored = await notes.read(period);
      if (ticket !== revision) return;
      const next = reviewOf(snapshot, period);
      if (!journalPeriod || reviewKey(period) !== reviewKey(journalPeriod)) { limit = batch; scope.value = ""; message(); }
      if (!dirty() || !journalPeriod) fill(stored);
      else if (!same(baseline, stored) && !busy) { conflicted = true; message(t.changed, true); }
      journalPeriod = period;
      report = next;
      reading = false;
      draw();
      return;
    } catch (e) { error = e; }
  }
  if (ticket !== revision) return;
  reading = false;
  report = undefined;
  draw();
  message(common[errorKey(error)], true);
}
const readBoard = boardReader((value, error) => { void display(value, error); });
function refresh() {
  invalidate();
  reading = true;
  controls();
  return readBoard();
}

async function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  controls();
  try { await action(); }
  catch (error) { message(common[errorKey(error)], true); }
  finally { busy = false; controls(); }
}
async function discard() {
  if (dirty() && !await ui.confirm(t.discard)) return false;
  fill(baseline);
  return true;
}
function close() {
  return run(async () => { if (await discard()) await ui.close(); });
}
function change(target: Unit, date?: string) {
  if (!board || (date && (!validDay(date) || date > board.clock.day))) return;
  void run(async () => {
    if (!await discard()) return;
    anchor = date;
    unit = target;
    await display(board);
  });
}
function save() {
  if (!report || conflicted || !dirty()) return;
  const { period } = report;
  void run(async () => {
    if (!note.value.trim() && !step.value.trim() && baseline && !await ui.confirm(t.clear)) return;
    try {
      const saved = await notes.save(period, baseline, note.value, step.value);
      fill(saved);
      message(saved ? t.saved : t.cleared);
    } catch (error) {
      conflicted = errorKey(error) === "conflict";
      message(conflicted ? t.changed : common[errorKey(error)], true);
      note.focus({ preventScroll: true });
    }
  });
}

async function prepare() {
  const scopeId = scope.value;
  if (!scopeId || !report || reading) return;
  if (scopeId === "all" && dirty()) { message(t.dirty, true); return; }
  const { period } = report;
  const expected = reviewExport(report, scopeId, baseline, version);
  const ticket = revision;
  const label = scope.selectedOptions[0].text;
  if (!await ui.confirm(t.ask(node("range").textContent!, label.length > 160 ? label.slice(0, 159) + "…" : label, expected.goals.length))) {
    message(t.cancel);
    return;
  }
  // Re-read permissions and source records *after* the user confirms. Do not
  // silently broaden the selection or hand off the old view on a failed read.
  const [fresh, journal] = await Promise.all([loadBoard(), scopeId === "all" ? notes.read(period) : undefined]);
  const next = reviewOf(fresh, period);
  if (revision !== ticket || document.hidden || !same(period, reviewPeriod(unit, anchor ?? fresh.clock.day, fresh.calendar.weekStart)) ||
      scopeId !== "all" && !next.active.some(row => `goal:${row.id}` === scopeId) ||
      !same(expected, reviewExport(next, scopeId, journal, version))) {
    scope.value = "";
    message(t.stale, true);
    void refresh();
    return;
  }
  file = { blob: new Blob([JSON.stringify(expected, null, 2)], { type: "application/json" }), expires: Date.now() + 60_000,
    name: `goals-${period.unit}-${period.from}-${period.to}.json` };
  message(t.ready(expected.goals.length));
  controls();
  focusControl(button("download"), { preventScroll: false });
}

async function download() {
  if (!file || busy || document.hidden) return;
  if (Date.now() >= file.expires) { invalidate(); controls(); return; }
  const { blob, name } = file;
  file = undefined;
  busy = true;
  // files.save requires a fresh real tap or keypress. No await before the
  // call, and Promise<void> is not a receipt that the file was kept.
  try {
    const result = nt.files.save(blob, name);
    controls();
    await result;
    message(t.requested);
  } catch (error) { message(errorKey(error) === "unsupported" ? common.unsupported : t.notSaved, true); }
  finally { busy = false; controls(); focusControl(button("export")); }
}

note.maxLength = limits.note;
step.maxLength = limits.step;
note.oninput = step.oninput = () => {
  if (file) invalidate();
  if (!conflicted) message();
  controls();
};
button("save").onclick = save;
button("write").onclick = () => {
  note.focus({ preventScroll: true });
  note.scrollIntoView({ block: "center" });
};
button("reload").onclick = () => run(async () => { if (!report || await discard()) { message(); await refresh(); } });
button("close").onclick = close;
for (const key of units) button(key).onclick = () => change(key, anchor);
button("current").onclick = () => change(unit);
button("prev").onclick = () => report && change(unit, shiftDay(report.period.from, -1));
button("next").onclick = () => report && change(unit, shiftDay(report.period.to, 1));
button("date").onclick = async () => {
  try { const date = await ui.pickDate(); if (date) change(unit, date); }
  catch (error) { message(common[errorKey(error)], true); }
};
button("more").onclick = () => { limit += batch; draw(); };
scope.onchange = () => { file = undefined; message(); controls(); };
button("export").onclick = () => run(prepare);
button("download").onclick = download;
connect(main, ({ language }) => {
  t = reviewStrings[language];
  common = strings[language];
  document.title = t.title;
  main.querySelector(".units")!.setAttribute("aria-label", t.period);
  button("prev").setAttribute("aria-label", t.prev);
  button("next").setAttribute("aria-label", t.next);
  for (const label of main.querySelectorAll<HTMLElement>("[data-label]")) {
    label.textContent = String(t[label.dataset.label as keyof typeof t]);
  }
  draw();
}, refresh);
document.addEventListener("visibilitychange", () => { if (document.hidden) invalidate(); });
window.addEventListener("pagehide", () => {
  invalidate();
  board = report = undefined;
  reading = true;
  draw();
});
