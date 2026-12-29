import { parseNumber, type Entry } from "./entries";
import { effectiveTime, localMinute } from "./entry-time";
import { entryStrings, type EntryKey } from "./entry-strings";
import { validDay } from "./goals";
import { connect, dialogArgs, entryZone, errorKey, newId, store, ui } from "./host";
import { validId } from "./links";
import type { Numeric } from "./progress";
import "./style.css";
import "./entry-form.css";

const main = document.querySelector("main")!;
const destination = document.getElementById("entry-destination")!;
const fields = document.getElementById("entry-fields")!;
const amount = document.querySelector<HTMLInputElement>("#entry-value")!;
const day = document.querySelector<HTMLInputElement>("#entry-day")!;
const time = document.querySelector<HTMLInputElement>("#entry-time")!;
const note = document.querySelector<HTMLTextAreaElement>("#entry-note")!;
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
let mode: Numeric | undefined;
let previous: Entry | undefined;
let attempt: Entry | undefined;
let manual = false;
let busy: "loading" | "picking" | "saving" | null = "loading";
let retryLoad = false;
let saved = false;
let issue: EntryKey | null = null;
let lastInput: HTMLInputElement | HTMLTextAreaElement = amount;

function render() {
  document.title = request?.entryId ? t.editEntry : t.logEntry;
  main.querySelector("h1")!.textContent = document.title;
  for (const node of fields.querySelectorAll<HTMLElement>("[data-text]")) {
    node.textContent = t[node.dataset.text as EntryKey];
  }
  if (fields.hidden) destination.textContent = busy === "loading" ? t.loading : "";
  destination.hidden = !destination.textContent;
  if (mode) {
    const sum = mode.kind === "sum";
    fields.querySelector("label[for=entry-value]")!.textContent = `${sum ? t.increase : t.reading} · ${mode.unit}`;
    document.getElementById("entry-help")!.textContent = sum ? t.increaseHelp : t.readingHelp;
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
  for (const picker of [pickDay, pickTime]) picker.disabled = !!busy || saved;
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
    const { goalId, resultId, entryId } = request;
    const target = await store.entryTarget(goalId, resultId);
    if (entryId) {
      previous = target.entries.find(entry => entry.id === entryId);
      if (!previous) { issue = "missing"; return; }
      if (previous.revoked) { issue = "revoked"; return; }
      amount.value = String(previous.value);
      note.value = previous.note;
      showMinute(previous);
    } else {
      if (target.paused) { issue = "pausedGoal"; return; }
      const zone = await entryZone();
      showMinute(localMinute(Date.now(), zone));
    }
    mode = target.mode;
    destination.textContent = target.resultTitle ? `${target.name} · ${target.resultTitle}` : target.name;
    fields.hidden = false;
  } catch (e) {
    issue = errorKey(e);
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

async function submit() {
  if (busy || saved) return;
  if (retryLoad) return load();
  if (fields.hidden || !request || !mode) return;
  clearIssue();
  const value = parseNumber(amount.value);
  const date = day.value.trim();
  const minute = time.value.trim();
  if (!Number.isFinite(value)) return explain("badNumber", amount, true);
  if (mode.kind === "sum" && value <= 0) return explain("positive", amount, true);
  if (!validDay(date)) return explain("badDate", day, true);
  if (!clock.test(minute)) return explain("badTime", time, true);
  if (note.value.length > note.maxLength) return explain("longNote", note, true);

  busy = "saving";
  render();
  try {
    // A lost reply may mean the write already succeeded. Replay the entire entry,
    // including its exact timestamps; keep the ID even if the draft changes.
    if (!attempt || attempt.value !== value || attempt.day !== date || attempt.time !== minute || attempt.note !== note.value) {
      const retained = previous?.day === date && previous.time === minute ? previous.at : null;
      const zone = retained === null ? await entryZone() : "";
      const now = Date.now();
      const automatic = !previous && !manual;
      if (automatic) showMinute(localMinute(now, zone));
      const at = retained ?? (automatic ? now : effectiveTime(date, minute, zone));
      if (at === null) { issue = "skippedTime"; return; }
      attempt = {
        version: 1, id: previous?.id ?? attempt?.id ?? newId(), goalId: request.goalId, resultId: request.resultId,
        kind: mode.kind, day: automatic ? day.value : date, time: automatic ? time.value : minute,
        at, value, note: note.value, revoked: false, createdAt: previous?.createdAt ?? now,
        updatedAt: Math.max(now, previous?.updatedAt ?? 0),
      };
    }
    // A dialog opened by a task panel inherits the task in the host context.
    await store.saveEntry(attempt, previous, nt.context.task);
    saved = true;
    await ui.close(true);
  } catch (e) {
    const key = errorKey(e);
    issue = saved ? "saved" : key === "failed" ? "saveFailed" : key;
  } finally {
    busy = null;
    if (issue === "skippedTime") explain(issue, time, true);
    else if (issue && !saved) explain(issue, lastInput);
    else {
      render();
      if (issue) error.scrollIntoView({ block: "nearest" });
    }
  }
}

function canRefresh() {
  return !document.hidden && !fields.hidden && !busy && !previous && !manual && !attempt;
}

let refreshId = 0;
async function resume() {
  if (!canRefresh()) return;
  const id = ++refreshId;
  const zone = await entryZone();
  if (id === refreshId && canRefresh()) showMinute(localMinute(Date.now(), zone));
}

fields.addEventListener("input", ({ target }) => {
  if (busy || saved) return;
  if (target === day || target === time) manual = true;
  clearIssue();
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
document.addEventListener("visibilitychange", resume);
window.addEventListener("pageshow", event => { if (event.persisted) void resume(); });
connect(main, ({ language }) => { t = entryStrings[language]; render(); });
void load();
