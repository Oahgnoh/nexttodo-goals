import { canAddEntry, entryAction, increments, isNumeric, parseNumber, previewEntry, type Entry } from "./entries";
import { effectiveTime, localMinute, nextDayStart } from "./entry-time";
import { entryStrings, type EntryKey } from "./entry-strings";
import { progressOf, same, validDay } from "./goals";
import { connect, dialogArgs, errorKey, loadBoard, newId, store, ui } from "./host";
import { inputsFor, validId } from "./links";
import { measure, type Score } from "./progress";
import { periodText } from "./period-view";
import "./style.css";
import "./entry-form.css";

const main = document.querySelector("main")!;
const destination = document.getElementById("entry-destination")!;
const fields = document.getElementById("entry-fields")!;
const amount = document.querySelector<HTMLInputElement>("#entry-value")!;
const day = document.querySelector<HTMLInputElement>("#entry-day")!;
const time = document.querySelector<HTMLInputElement>("#entry-time")!;
const note = document.querySelector<HTMLTextAreaElement>("#entry-note")!;
const when = document.querySelector<HTMLDetailsElement>("#entry-when")!;
const memo = document.querySelector<HTMLDetailsElement>("#entry-memo")!;
const presets = document.getElementById("entry-increments")!;
const current = document.getElementById("entry-current")!;
const preview = document.getElementById("entry-preview")!;
const forecast = document.getElementById("entry-forecast")!;
const hint = document.getElementById("entry-hint")!;
const fill = forecast.querySelector<HTMLElement>(".fill")!;
const pickDay = document.querySelector<HTMLButtonElement>("#pick-day")!;
const pickTime = document.querySelector<HTMLButtonElement>("#pick-time")!;
const error = document.getElementById("entry-error")!;
const footer = document.querySelector("footer")!;
const save = document.getElementById("entry-save")!;
const cancel = document.getElementById("entry-cancel")!;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function requestFor(args: ReturnType<typeof dialogArgs>) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return;
  const { goalId, resultId, entryId } = args;
  if (!validId(goalId) || (resultId !== null && !validId(resultId))) return;
  if (entryId !== undefined && !validId(entryId)) return;
  return { goalId, resultId, entryId };
}

const request = requestFor(dialogArgs());
let t = entryStrings.zh;
let target: Awaited<ReturnType<typeof readPosition>> | undefined;
let draftId: string;
let previous: Entry | undefined;
let attempt: Entry | undefined;
let manual = false;
let busy: "loading" | "picking" | "saving" | null = "loading";
let retryLoad = false;
let saved = false;
let issue: EntryKey | null = null;
let lastInput: HTMLInputElement | HTMLTextAreaElement = amount;
let zoneChanged = false;
let refreshSequence = 0;

async function readPosition({ goalId, resultId, entryId }: NonNullable<typeof request>) {
  const board = await loadBoard(undefined, false, goalId);
  const goal = board.goals.find(g => g.id === goalId);
  const results = board.results.get(goalId) ?? [];
  const result = results.find(r => r.id === resultId);
  const mode = resultId === null ? goal?.progress : result?.progress;
  if (!goal || goal.summary || !isNumeric(mode) || board.incomplete.has(goalId)) {
    throw Object.assign(new Error(), { code: "conflict" });
  }
  const { score } = progressOf(goal, results, inputsFor(goalId, board)).evaluation;
  if (!entryId && !canAddEntry(goal, mode, score, board.creates)) {
    const code = goal.status === "paused" ? "paused" : score.state === "incomplete" ? "unavailable" : "unfinished";
    throw Object.assign(new Error(), { code });
  }
  const entries = (board.entries.get(goalId) ?? []).filter(e => e.resultId === resultId);
  return { mode, entries, name: goal.name, resultTitle: result?.title, zone: board.zone, calendar: board.calendar };
}

// Use one ID for tie-breaking in the preview, the write and every retry. An
// unchanged edit retains the exact instant, including seconds and DST fold.
function draft(value: number, now: number): Entry | undefined {
  if (!request || !target) return;
  const date = day.value.trim(), minute = time.value.trim();
  if (attempt && attempt.value === value && attempt.day === date && attempt.time === minute && attempt.note === note.value) return attempt;
  const automatic = !previous && !manual;
  const retained = previous?.day === date && previous.time === minute ? previous.at : null;
  const at = retained ?? (automatic ? now : effectiveTime(date, minute, target.zone));
  if (at === null) return;
  const stamp = automatic ? localMinute(now, target.zone) : { day: date, time: minute };
  return { version: 1, id: draftId, goalId: request.goalId, resultId: request.resultId, kind: target.mode.kind,
    ...stamp, at, value, note: note.value, revoked: false, createdAt: previous?.createdAt ?? now,
    updatedAt: Math.max(now, previous?.updatedAt ?? 0) };
}

function updatePreview() {
  if (!target || fields.hidden) return;
  const { entries, mode, zone } = target;
  const now = Date.now();
  const calendar = { ...target.calendar, today: localMinute(now, zone).day };
  let before: Score | undefined;
  try { before = measure(mode, { entries }, calendar); }
  catch { /* Never infer a zero baseline from missing data. */ }
  if (before?.state !== "ready" || before.current === null || before.total === null || before.percent === null) {
    current.textContent = `${t.currentValue} · ${t.incomplete}`;
    preview.hidden = true;
    return;
  }
  const period = periodText(t, mode, before, false);
  const total = `${before.current} / ${before.total} ${mode.unit} · ${before.percent}%`;
  current.textContent = `${t.currentValue} · ${period ? `${t.lifetime} ${total}\n${period}` : total}`;
  const value = parseNumber(amount.value);
  const proposed = Number.isFinite(value) && (mode.kind !== "sum" || value > 0) ? draft(value, now) : undefined;
  if (!proposed || saved) { preview.hidden = true; return; }
  try {
    const { score, superseded } = previewEntry(mode, entries, proposed, calendar);
    document.getElementById("entry-target")!.textContent = `${period ? t.lifetime + " · " : ""}${t.targetValue} ${score.total} ${mode.unit}`;
    document.getElementById("entry-quantity")!.textContent = `${before.current} → ${score.current} ${mode.unit}`;
    document.getElementById("entry-percent")!.textContent = `${before.percent}% → ${score.percent}%`;
    fill.style.width = `${score.percent}%`;
    document.getElementById("entry-period")!.textContent = periodText(t, mode, score, false);
    hint.textContent = superseded ? (before.current === score.current ? t.earlier : t.notLatest) :
      !request?.resultId && score.achieved ? t.wouldReach : "";
    forecast.hidden = false;
  } catch {
    forecast.hidden = true;
    hint.textContent = t.overflow;
  }
  preview.hidden = false;
}

function showPresets() {
  presets.replaceChildren();
  if (target && !previous) for (const value of increments(target.mode)) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `+${value}`;
    button.setAttribute("aria-label", `+${value} ${target.mode.unit}`);
    button.onclick = () => {
      if (busy || saved) return;
      amount.value = String(value);
      clearIssue();
      updatePreview();
      amount.focus({ preventScroll: true });
      amount.select();
    };
    presets.append(button);
  }
  presets.hidden = !presets.childElementCount;
}

function render() {
  document.title = request?.entryId ? t.editEntry : target ? t[entryAction(target.mode, target.entries, request?.resultId)] : t.logEntry;
  main.querySelector("h1")!.textContent = document.title;
  for (const node of fields.querySelectorAll<HTMLElement>("[data-text]")) {
    node.textContent = t[node.dataset.text as EntryKey];
  }
  if (fields.hidden) destination.textContent = busy === "loading" ? t.loading : "";
  destination.hidden = !destination.textContent;
  if (target) {
    const { mode } = target;
    const sum = mode.kind === "sum";
    document.getElementById("entry-label")!.textContent = sum ? t.increase : t.reading;
    document.getElementById("entry-unit")!.textContent = mode.unit;
    amount.placeholder = sum ? "" : t.nowValue;
    memo.querySelector("summary")!.textContent = note.value ? t.editNote : t.addNote;
    document.getElementById("entry-help")!.textContent = sum ? t.increaseHelp : t.readingHelp;
    updatePreview();
  }
  pickDay.setAttribute("aria-label", t.pickDay);
  pickTime.setAttribute("aria-label", t.pickTime);
  error.hidden = !issue;
  error.textContent = issue ? t[issue] : "";
  save.hidden = saved || (fields.hidden && !retryLoad);
  save.textContent = retryLoad ? t.retry : busy === "saving" ? t.saving : t.save;
  cancel.textContent = saved ? t.close : t.cancel;
  save.toggleAttribute("disabled", !!busy);
  cancel.toggleAttribute("disabled", busy === "saving" || busy === "picking");
  for (const input of [amount, day, time, note]) input.readOnly = !!busy || saved;
  for (const button of fields.querySelectorAll("button")) button.disabled = !!busy || saved;
}

function clearIssue() {
  if (!issue) return;
  const field = fields.querySelector('[aria-describedby~="entry-error"]');
  field?.removeAttribute("aria-invalid");
  if (field === amount) amount.setAttribute("aria-describedby", "entry-help");
  else field?.removeAttribute("aria-describedby");
  footer.before(error);
  issue = null;
  render();
}

// Keep the error beside the field even on a short screen with the keyboard open.
function explain(key: EntryKey, field: typeof lastInput, invalid = false) {
  issue = key;
  const group = field.closest("details");
  if (group) group.open = true;
  if (invalid) field.setAttribute("aria-invalid", "true");
  field.setAttribute("aria-describedby", field === amount ? "entry-help entry-error" : "entry-error");
  (field.closest(".input-line") ?? field).after(error);
  render();
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: "center" });
  error.scrollIntoView({ block: "nearest" });
}

function showMinute(minute: { day: string; time: string }) {
  day.value = minute.day;
  time.value = minute.time;
}

async function load() {
  busy = "loading";
  retryLoad = false;
  issue = null;
  render();
  try {
    if (!request) { issue = "missing"; return; }
    const { entryId } = request;
    target = await readPosition(request);
    if (entryId) {
      previous = target.entries.find(entry => entry.id === entryId);
      if (!previous) { issue = "missing"; return; }
      if (previous.revoked) { issue = "revoked"; return; }
      amount.value = String(previous.value);
      note.value = previous.note;
      showMinute(previous);
      when.open = memo.open = true;
    } else {
      showMinute(localMinute(Date.now(), target.zone));
    }
    draftId = previous?.id ?? newId();
    showPresets();
    destination.textContent = target.resultTitle ? `${target.name} · ${target.resultTitle}` : target.name;
    destination.title = destination.textContent;
    fields.hidden = false;
    scheduleMidnight();
  } catch (e) {
    issue = entryError(e);
    retryLoad = true;
  } finally {
    busy = null;
    render();
    if (!fields.hidden) amount.focus();
  }
}

async function pick(field: HTMLInputElement) {
  if (busy || saved || fields.hidden) return;
  const picker = field === day ? pickDay : pickTime;
  busy = "picking";
  render();
  try {
    const value = time.value.trim();
    const selected = field === day ? await ui.pickDate() :
      await ui.pickTime({ at: picker, value: clock.test(value) ? value : undefined });
    if (selected) {
      manual = true;
      field.value = selected;
      clearIssue();
    }
  } catch (e) {
    clearIssue();
    const key = errorKey(e);
    if (key === "unsupported") picker.hidden = true;
    explain(key === "unsupported" ? "manual" : key, field);
  } finally {
    busy = null;
    render();
    field.focus();
  }
}

function entryError(e: unknown) {
  return e && typeof e === "object" && "code" in e && e.code === "paused" ? "pausedGoal" : errorKey(e);
}

async function refreshTarget() {
  if (!request || !target || document.hidden || fields.hidden || busy || saved) return;
  const serial = ++refreshSequence;
  try {
    const fresh = await readPosition(request);
    if (serial !== refreshSequence || busy || saved || !target) return;
    // Never reinterpret a draft as a different unit or kind after a remote edit.
    if (!same(target.mode, fresh.mode)) return;
    if (fresh.zone !== target.zone && (previous || manual || attempt)) zoneChanged = true;
    target = fresh;
    if (!previous && !manual && !attempt) showMinute(localMinute(Date.now(), fresh.zone));
    scheduleMidnight();
    render();
  } catch {
    // Keep the user's draft visible. The save-time read still fails closed.
  }
}

async function submit() {
  if (busy || saved) return;
  if (retryLoad) return load();
  if (fields.hidden || !request || !target) return;
  clearIssue();
  if (zoneChanged) {
    zoneChanged = false;
    return explain("zoneChanged", lastInput);
  }
  const value = parseNumber(amount.value);
  const date = day.value.trim();
  const minute = time.value.trim();
  if (!Number.isFinite(value)) return explain("badNumber", amount, true);
  if (target.mode.kind === "sum" && value <= 0) return explain("positive", amount, true);
  if (!validDay(date)) return explain("badDate", day, true);
  if (!clock.test(minute)) return explain("badTime", time, true);
  if (note.value.length > note.maxLength) return explain("longNote", note, true);

  busy = "saving";
  refreshSequence++;
  render();
  try {
    // Recheck scope and the basis the user previewed; a lost acknowledgement
    // may have added our exact draft already. saveEntry handles that idempotently.
    const fresh = await readPosition(request);
    const committed = attempt && same(fresh.entries.find(e => e.id === draftId), attempt);
    if (!same(target.mode, fresh.mode) || (!committed && !same(target.entries, fresh.entries))) {
      issue = "conflict"; return;
    }
    if (fresh.zone !== target.zone) {
      target = fresh;
      if (!previous && !manual && !attempt) showMinute(localMinute(Date.now(), fresh.zone));
      scheduleMidnight();
      issue = "zoneChanged";
      return;
    }
    target.calendar = fresh.calendar;
    const proposed = draft(value, Date.now());
    if (!proposed) { issue = "skippedTime"; return; }
    try { previewEntry(target.mode, target.entries, proposed, target.calendar); }
    catch { issue = "overflow"; return; }
    attempt = proposed;
    showMinute(attempt);
    // A dialog opened by a task panel inherits the task in the host context.
    await store.saveEntry(attempt, previous, nt.context.task);
    saved = true;
    await ui.close(previous ? true : { added: { version: 1, goalId: attempt.goalId, resultId: attempt.resultId,
      id: attempt.id, updatedAt: attempt.updatedAt } });
  } catch (e) {
    const key = entryError(e);
    issue = saved ? "saved" : key === "failed" ? "saveFailed" : key;
  } finally {
    busy = null;
    if (issue === "skippedTime") explain(issue, time, true);
    else if (issue === "overflow") explain(issue, amount, true);
    else if (issue && !saved) explain(issue, lastInput);
    else {
      render();
      if (issue) error.scrollIntoView({ block: "nearest" });
    }
  }
}

let midnight = 0;
function scheduleMidnight() {
  window.clearTimeout(midnight);
  if (!target || document.hidden) return;
  const now = Date.now();
  const today = localMinute(now, target.zone).day;
  midnight = window.setTimeout(refreshTarget, nextDayStart(today, now, target.zone) - now + 50);
}

fields.addEventListener("input", ({ target }) => {
  if (busy || saved) return;
  if (target === day || target === time) manual = true;
  clearIssue();
  if (target === note) memo.querySelector("summary")!.textContent = note.value ? t.editNote : t.addNote;
  else updatePreview();
});
fields.addEventListener("focusin", ({ target }) => {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) lastInput = target;
});
fields.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && event.target instanceof HTMLInputElement) {
    event.preventDefault();
    void submit();
  }
});
pickDay.onclick = () => pick(day);
pickTime.onclick = () => pick(time);
save.onclick = submit;
cancel.onclick = async () => {
  if (busy === "saving" || busy === "picking") return;
  try { await ui.close(saved ? true : null); } catch (e) { issue = saved ? "saved" : errorKey(e); render(); }
};
when.ontoggle = () => {
  if (when.open && target && !previous && !manual && !attempt) showMinute(localMinute(Date.now(), target.zone));
};
window.addEventListener("pagehide", () => window.clearTimeout(midnight));
connect(main, ({ language }) => { t = entryStrings[language]; render(); }, refreshTarget);
void load();
