import { createGoal, editGoal, same, validDay, validate, type Goal, type GoalFields } from "./goals";
import { connect, dialogArgs, errorKey, loadBoard, newId, store, ui, type Board } from "./host";
import { TaskGuide } from "./task-guide";
import { inputsFor, validId } from "./links";
import { hasUsableTemplate } from "./templates";
import { validPeriod, type Period } from "./periods";
import { measure, type Input, type Mode, type Result, type ResultMode } from "./progress";
import { isNumeric as numeric, parseNumber, type Entry } from "./entries";
import { editorStrings, type EditorKey } from "./editor-strings";
import { measured, measurementDrafts, methodsFor, symbols, type Method } from "./editor-methods";
import { el, focusControl, icon, type NtSelect } from "./dom";
import "./style.css";
import "./editor.css";
import "./create-goal.css";

const main = document.querySelector("main")!;
const fields = document.querySelector<HTMLElement>("#fields")!;
const templates = document.getElementById("templates")!;
const name = document.querySelector<HTMLInputElement>("#name")!;
const description = document.querySelector<HTMLTextAreaElement>("#description")!;
const start = document.querySelector<HTMLInputElement>("#start")!;
const due = document.querySelector<HTMLInputElement>("#due")!;
const clearDue = document.querySelector<HTMLButtonElement>("#clear-due")!;
const pace = document.querySelector<NtSelect>("#pace")!;
const whole = document.querySelector<HTMLElement & { checked: boolean }>("#whole")!;
const countBy = document.querySelector<NtSelect>("#count-by")!;
const period = document.querySelector<HTMLSelectElement>("#period")!;
const quota = document.querySelector<HTMLInputElement>("#period-target")!;
const look = document.querySelector<HTMLButtonElement>("#look")!;
const mode = document.getElementById("mode")!;
const changeMode = document.querySelector<HTMLButtonElement>("#change-mode")!;
const reselect = document.querySelector<HTMLButtonElement>("#reselect-mode")!;
const advanced = document.querySelector<HTMLDetailsElement>("#advanced")!;
const periodFields = document.getElementById("period-fields")!;
const settingsHint = document.getElementById("settings-hint")!;
const help = document.getElementById("mode-help")!;
const lock = document.getElementById("mode-lock")!;
const measurement = document.getElementById("measurement")!;
const baseline = document.querySelector<HTMLInputElement>("#baseline")!;
const target = document.querySelector<HTMLInputElement>("#target")!;
const unit = document.querySelector<HTMLInputElement>("#unit")!;
const preview = document.getElementById("preview")!;
const save = document.querySelector<HTMLElement>("#save")!;
const cancel = document.querySelector<HTMLElement>("#cancel")!;
const error = document.querySelector<HTMLElement>("#error")!;
const footer = document.querySelector("footer")!;
const guide = new TaskGuide(help, labels);
let source: Board | undefined;
let generation = 0;
async function refreshLinks() {
  if (!previous || previous.progress || guide.partial || saved || pending) return;
  const read = ++generation;
  source = undefined;
  guide.hide();
  try {
    const board = await loadBoard();
    if (read === generation) source = board;
  } catch (e) {
    if (read === generation) issue = errorKey(e);
  }
  if (read === generation) labels();
}

const args = dialogArgs();
const creating = args && typeof args === "object" && !Array.isArray(args) && args.newGoal === true &&
  typeof args.hasTemplates === "boolean" && args.goalId === undefined ? args : undefined;
const draft = creating?.draft as ReturnType<typeof captureDraft> | null | undefined;

// Parse once so retries use the same IDs. Malformed dialog arguments must not start a new goal.
function requestFor(args: ReturnType<typeof dialogArgs>): { goalId: string; resultId?: string; create: boolean; setup?: boolean } | null {
  if (args == null) return { goalId: newId(), create: true };
  if (creating) {
    if (draft === null) return { goalId: newId(), create: true };
    return draft && validId(draft.id) && methodsFor(false).includes(draft.mode) && draft.appearance &&
      draft.measurements?.sum && draft.measurements.latest && draft.measurements.frequency ?
      { goalId: draft.id, create: true } : null;
  }
  if (typeof args === "string" && args.trim()) return { goalId: args, create: false };
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const { goalId, resultId } = args;
  if (typeof goalId !== "string" || !goalId.trim()) return null;
  if (args.setup === true && resultId === undefined) return { goalId, create: false, setup: true };
  if (resultId === undefined) return { goalId, resultId: newId(), create: true };
  return typeof resultId === "string" && resultId.trim() ? { goalId, resultId, create: false } : null;
}

const request = requestFor(args);
const isResult = !!request?.resultId;
const creatingGoal = request?.create && !isResult;
if (creatingGoal) main.classList.add("creation-sheet");
let method: Method = isResult ? "milestone" : "";
let folded = false;
const cards = methodsFor(isResult).map(kind => {
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "method";
  radio.value = kind;
  radio.id = `method-${kind || "later"}`;
  const title = el("strong"), example = el("span", "example");
  title.id = `${radio.id}-title`;
  example.id = `${radio.id}-example`;
  radio.setAttribute("aria-labelledby", title.id);
  const face = el("span", "method-face", icon(symbols[kind]), el("span", "method-copy", title, example));
  const label = el("label", "method-card", radio, face);
  mode.append(label);
  radio.oninput = () => {
    if (radio.checked && !configured && !pending && !saved) chooseMethod(kind);
  };
  // Arrow navigation also fires a synthetic click. Only a tap/click or an
  // explicit keyboard confirmation should collapse the choices.
  radio.onclick = event => {
    if (event.detail > 0) foldMethods(true);
  };
  return { kind, label, radio, title, example };
});
const selectedRadio = () => cards.find(card => card.kind === method)!.radio;
if (isResult) {
  look.hidden = true;
  for (const field of fields.querySelectorAll<HTMLElement>("[data-goal-only]")) field.hidden = true;
}

let previous: Goal | undefined;
let previousResult: Result | undefined;
let order = 0;
type Progress = Mode | ResultMode | null;
let configured: Progress = null;
let canSwitch = false;
let switching = false;
let originalDraft = "";
let allocateNewResult = false;
let appearance: Pick<GoalFields, "icon" | "color"> = { icon: null, color: null };
let t = editorStrings.zh;
let issue: EditorKey | null = null;
let loading = false;
let pending = false;
let saved = false;
let lastAttempt: { draft: string; next: Goal } | undefined;

let entries: Entry[] = [];
let counted: Input | undefined;

const amounts = () => ({ baseline: baseline.value, target: target.value, unit: unit.value, whole: whole.checked,
  period: period.value, quota: quota.value, countBy: countBy.value });
let measurements = measurementDrafts(null);

function showMethod(kind: Method) {
  method = kind;
  if (!measured(kind)) return;
  const values = measurements[kind];
  baseline.value = values.baseline;
  target.value = values.target;
  unit.value = values.unit;
  whole.checked = values.whole;
  period.value = values.period;
  quota.value = values.quota;
  countBy.value = values.countBy;
}

// Preserve raw input and hidden card drafts without validating or writing them.
function captureDraft(id: string) {
  if (measured(method)) measurements[method] = amounts();
  return { id, name: name.value, description: description.value, start: start.value, due: due.value,
    pace: pace.value, appearance, mode: method, measurements, advanced: advanced.open, attempt: lastAttempt ?? null };
}

function restoreDraft(value: ReturnType<typeof captureDraft>) {
  name.value = value.name;
  description.value = value.description;
  start.value = value.start;
  due.value = value.due;
  pace.value = value.pace;
  appearance = value.appearance;
  measurements = value.measurements;
  showMethod(value.mode);
  advanced.open = value.advanced;
  lastAttempt = value.attempt ?? undefined;
}

templates.onclick = async () => {
  if (!request || !creating || pending || saved || templates.hidden) return;
  const templateDraft = captureDraft(request.goalId);
  // Both the result and the return arguments must fit the host's 100 KB cap.
  const returning = { newGoal: true, hasTemplates: false, draft: templateDraft };
  if (new Blob([JSON.stringify(returning)]).size > 100_000) {
    issue = "draftTooLarge";
    return explain(templates);
  }
  pending = true;
  templates.toggleAttribute("disabled", true);
  try { await ui.close({ templateDraft }); }
  catch (e) { pending = false; issue = errorKey(e); explain(templates); }
};

function chooseMethod(kind: Method) {
  if (measured(method)) measurements[method] = amounts();
  showMethod(kind);
  labels();
}

function foldMethods(compact: boolean) {
  folded = compact && !configured;
  mode.classList.toggle("compact", folded || !!configured);
  reselect.hidden = !folded;
  for (const { label, radio } of cards) label.hidden = (folded || !!configured) && !radio.checked;
}

reselect.onclick = () => {
  foldMethods(false);
  selectedRadio().focus();
  if (creatingGoal && mode.offsetHeight < innerHeight - footer.offsetHeight) mode.scrollIntoView({ block: "nearest" });
};
mode.onkeydown = event => {
  if (event.key.startsWith("Arrow")) foldMethods(false);
  else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    foldMethods(true);
  }
};

function displayProgress(progress: Progress) {
  measurements = measurementDrafts(progress);
  showMethod(progress?.kind ?? "");
}

function draftKey() {
  return JSON.stringify([name.value, description.value, start.value, due.value, pace.value, appearance, measured(method) && amounts()]);
}

function settingsSummary() {
  const used = (!isResult && !switching && (description.value.trim() || start.value || pace.value === "even")) ||
    ((method === "sum" || method === "latest") && (whole.checked || (method === "sum" && period.value)));
  settingsHint.textContent = used ? t.settingsUsed : "";
}

async function frequencyInput(goalId: string, resultId?: string) {
  const inputs = inputsFor(goalId, await loadBoard());
  return inputs.incomplete ? { incomplete: true } : resultId ? inputs.byResult?.get(resultId) : inputs.root;
}

function readProgress(): { progress: Progress } | { problem: EditorKey; control: HTMLElement } {
  // Preserve saved modes, including the milestone's completion time, even if a control was changed externally.
  if (configured && !numeric(configured) && configured.kind !== "frequency") return { progress: configured };
  const kind = configured?.kind ?? method;
  if (kind === "" && !isResult) return { progress: null };
  if (kind === "tasks") return { progress: { kind } };
  if (kind === "results" && !isResult) return { progress: { kind } };
  if (kind === "milestone" && isResult) return { progress: { kind, doneAt: null } };
  const to = parseNumber(target.value);
  const rule = { unit: period.value, target: parseNumber(quota.value) };
  if (kind === "frequency") {
    const by = configured?.kind === "frequency" ? configured.by : countBy.value;
    if (by !== "times" && by !== "days") return { problem: "conflict", control: countBy };
    if (!Number.isSafeInteger(to) || to <= 0) return { problem: "integerTarget", control: target };
    if (!rule.unit) return { problem: "requiredPeriod", control: period };
    if (!Number.isSafeInteger(rule.target) || rule.target <= 0) return { problem: "integerTarget", control: quota };
    if (!validPeriod(rule, by)) return { problem: "daysLimit", control: quota };
    return { progress: { kind, by, target: to, period: rule } };
  }
  if (kind !== "sum" && kind !== "latest") return { problem: "conflict", control: selectedRadio() };
  const from = numeric(configured) ? configured.start : parseNumber(baseline.value);
  const scale = numeric(configured) ? configured.unit : unit.value.trim();
  if (!Number.isFinite(from)) return { problem: "badNumber", control: baseline };
  if (!Number.isFinite(to)) return { problem: "badNumber", control: target };
  if (to === from) return { problem: "equalTarget", control: target };
  if (kind === "sum" && to < from) return { problem: "increasing", control: target };
  if (!scale) return { problem: "unitRequired", control: unit };
  let periodRule: Period | undefined;
  if (kind === "sum" && rule.unit) {
    if (!validPeriod(rule)) return { problem: "positiveTarget", control: quota };
    periodRule = rule;
  }
  return { progress: { kind, start: from, target: to, unit: scale, ...(whole.checked ? { wholeUnits: true } : {}),
    ...(periodRule ? { period: periodRule } : {}) } };
}

function impact(next: Progress, compact = false) {
  if (!configured || !("target" in configured) || !next || !("target" in next)) return "";
  const changes: string[] = [];
  if (!same(configured.period, next.period)) {
    const describe = (p?: Period) => p ? `${{ day: t.perDay, week: t.perWeek, month: t.perMonth }[p.unit]} ${p.target}` : t.noPeriod;
    changes.push(`${t.periodTarget}：${describe(configured.period)} → ${describe(next.period)}`);
  }
  if (next.target === configured.target) return changes.join("\n");
  const source = numeric(configured) ? { entries } : counted;
  const before = measure(configured, source);
  const after = measure(next, source);
  // Only the host confirmation is limited to 500 characters. Keep full units in the live preview.
  const label = numeric(next) ? next.unit : t[next.by];
  const scale = compact && label.length > 32 ? `${Array.from(label).slice(0, 32).join("")}…` : label;
  const missing = before.state === "incomplete" ? t.incomplete : t.none;
  const value = (n: number | null) => n === null ? missing : `${n} ${scale}`;
  const percent = (n: number | null) => n === null ? missing : `${n}%`;
  changes.push(t.impact(value(configured.target), value(next.target), value(before.current), percent(before.percent), percent(after.percent)));
  return changes.join("\n");
}

function previewChange() {
  const draft = readProgress();
  preview.textContent = "progress" in draft ? impact(draft.progress) : "";
  preview.hidden = !preview.textContent;
}

function labels() {
  document.title = isResult ? (request?.create ? t.addResult : t.editResult) : (request?.create ? t.create : t.editTitle);
  for (const node of main.querySelectorAll<HTMLElement>("[data-text]")) {
    node.textContent = t[node.dataset.text as EditorKey];
  }
  document.querySelector("label[for=name]")!.textContent = isResult ? t.resultName : t.name;
  name.placeholder = isResult ? t.resultPlaceholder : t.placeholder;
  description.placeholder = t.optional;
  for (const { kind, label, radio, title, example } of cards) {
    title.textContent = t.methods[kind];
    example.textContent = t.examples[kind];
    radio.checked = kind === method;
    radio.disabled = !!configured || pending || saved;
    if (configured) radio.removeAttribute("aria-describedby");
    else radio.setAttribute("aria-describedby", error.parentElement === label ? `${example.id} ${error.id}` : example.id);
  }
  foldMethods(folded);
  mode.classList.toggle("locked", !!configured);
  changeMode.hidden = !canSwitch;
  changeMode.textContent = switching ? t.keepMode : t.changeMode;
  for (const field of fields.querySelectorAll<HTMLElement>("[data-goal-only]")) field.hidden = isResult || switching;
  pace.setAttribute("aria-label", t.paceLabel);
  countBy.setAttribute("aria-label", t.countBy);
  for (const control of [pace, whole, templates]) control.toggleAttribute("disabled", pending || saved);
  const kind = method;
  const frequency = kind === "frequency";
  const periodic = kind === "sum" || frequency;
  advanced.hidden = (isResult || switching) && kind !== "sum" && kind !== "latest";
  document.getElementById("pace-help")!.hidden = isResult || switching || pace.value !== "even";
  const slot = document.getElementById(frequency ? "required-period" : "optional-period")!;
  if (periodFields.parentElement !== slot) slot.append(periodFields);
  countBy.toggleAttribute("disabled", !!configured || pending || saved);
  period.disabled = pending || saved;
  period.options[0].disabled = frequency;
  document.getElementById("counting")!.hidden = !frequency;
  periodFields.hidden = !periodic;
  document.getElementById("period-value")!.hidden = !period.value;
  measurement.hidden = !periodic && kind !== "latest";
  measurement.classList.toggle("frequency", frequency);
  baseline.parentElement!.hidden = unit.parentElement!.hidden = frequency;
  target.inputMode = quota.inputMode = frequency ? "numeric" : "decimal";
  target.labels![0].textContent = frequency || (kind === "sum" && period.value) ? t.lifetimeTarget : t.targetValue;
  whole.hidden = measurement.hidden || frequency;
  help.textContent = t.help[kind];
  help.hidden = !!configured;
  if (creatingGoal) updateEnterHints();
  lock.textContent = switching ? t.switching : !configured ? "" : isResult ? (numeric(configured) ? t.lockResultScale : t.lockResult)
    : !canSwitch ? t.unavailableMode : numeric(configured) ? t.fixedScale : "";
  lock.hidden = !lock.textContent;
  mode.setAttribute("aria-describedby", configured ? "mode-lock" : "mode-help mode-lock");
  settingsSummary();
  previewChange();
  look.setAttribute("aria-label", t.look);
  const glyph = look.querySelector("nt-glyph")!;
  glyph.setAttribute("icon", appearance.icon ?? "target");
  glyph.setAttribute("color", appearance.color ?? "");
  syncDue();
  for (const key of ["start", "due"] as const) {
    for (const action of ["pick", "clear"] as const) {
      document.getElementById(`${action}-${key}`)!.setAttribute("aria-label", t[action] + t[key]);
    }
  }
  error.hidden = !issue;
  error.textContent = issue ? t[issue] : "";
  save.textContent = fields.hidden ? t.retry : pending ? t.saving : allocateNewResult ? t.reviewWeights : t.save;
  save.hidden = saved || (fields.hidden && !issue);
  cancel.textContent = saved ? t.close : t.cancel;
  for (const button of [save, cancel]) button.toggleAttribute("disabled", pending);
  for (const control of fields.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[type=text],textarea")) {
    control.readOnly = pending || saved || (!!configured && (control === baseline || control === unit)) ||
      (switching && (control === name || control === due));
  }
  for (const button of fields.querySelectorAll("button")) button.disabled = pending || saved || (switching && button !== changeMode && button !== reselect);
  if (guide.partial) {
    fields.hidden = true;
    error.hidden = true;
    guide.explain();
    save.textContent = pending ? t.saving : guide.retryLabel;
    save.hidden = false;
    cancel.textContent = t.close;
  } else if (previous && !previous.progress && kind === "tasks" && !saved) {
    if (source) guide.show(previous, source, pending);
    else save.toggleAttribute("disabled", true);
  } else guide.hide();
}

// On a short screen the footer can be a whole viewport away from the field.
function explain(control: HTMLElement) {
  if (advanced.contains(control)) advanced.open = true;
  if (mode.contains(control)) control.parentElement!.append(error);
  else {
    control.setAttribute("aria-describedby", error.id);
    (control.closest(".input-line") ?? control).after(error);
  }
  labels();
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: "center" });
}

function resetIssue() {
  if (!issue || pending || saved) return;
  fields.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
  fields.querySelector("[aria-describedby=error]")?.removeAttribute("aria-describedby");
  period.setAttribute("aria-describedby", "period-help");
  pace.setAttribute("aria-describedby", "pace-help");
  footer.prepend(error);
  issue = null;
  labels();
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    if (!request) { issue = "missing"; return; }
    if (creating) {
      if (draft) restoreDraft(draft);
      // Invalid or concurrently removed templates are not a reason to block
      // ordinary creation, nor should they advertise a usable library.
      if (creating.hasTemplates) {
        try { templates.hidden = !await hasUsableTemplate(nt.storage); }
        catch (e) { issue = errorKey(e); }
      }
    }
    if (request.resultId || !request.create) {
      const owner = await store.get(request.goalId);
      if (!owner) { issue = "missing"; return; }
      if (owner.archivedAt !== null || owner.status === "completed") { issue = "conflict"; return; }
      if (request.resultId) {
        if (owner.progress?.kind !== "results") { issue = "conflict"; return; }
        const results = await store.getResults(owner.id);
        if (request.create) {
          allocateNewResult = !!owner.progress.weights;
          order = (results.at(-1)?.order ?? -1) + 1;
        } else {
          previousResult = results.find(result => result.id === request.resultId);
          if (!previousResult) { issue = "resultMissing"; return; }
          name.value = previousResult.title;
          due.value = previousResult.due ?? "";
          order = previousResult.order;
          configured = previousResult.progress;
        }
      } else {
        previous = owner;
        name.value = owner.name;
        description.value = owner.description;
        start.value = owner.start ?? "";
        due.value = owner.due ?? "";
        pace.value = owner.evenPace ? "even" : "deadlines";
        appearance = { icon: owner.icon, color: owner.color };
        configured = owner.progress;
      }
    }
    if (configured) displayProgress(configured);
    if (configured?.kind === "frequency") {
      counted = await frequencyInput(request.goalId, request.resultId);
    }
    if (numeric(configured)) {
      const current = await store.entryTarget(request.goalId, request.resultId ?? null);
      measure(configured, { entries: current.entries });
      entries = current.entries;
    }
    // A denied native read must not prevent editing a title, only switching modes.
    canSwitch = !!previous && !!configured && await store.canChangeMode(previous) && await nt.data().then(() => true, () => false);
    if (previous && !configured) await refreshLinks();
    originalDraft = draftKey();
    fields.hidden = false;
    if (request.create && !isResult) {
      // With no templates left, this form can render before the host focuses
      // its sandbox. Restore the opener (or name) once, without stealing focus.
      const initial = draft && !templates.hidden ? templates : name;
      const focusInitial = () => {
        if (document.activeElement === document.body) focusControl(initial);
      };
      if (document.hasFocus()) focusInitial();
      else window.addEventListener("focus", focusInitial, { once: true });
    } else if (!request.setup || configured) name.focus();
  } catch (e) {
    issue = errorKey(e);
  } finally {
    loading = false;
    labels();
    if (request?.setup && !configured && !fields.hidden) {
      // The sandbox may block autofocus, and the initial pageshow can reset
      // scrolling after a fast storage read. Position the rendered control once.
      const position = () => requestAnimationFrame(() => {
        const radio = selectedRadio();
        if (document.activeElement !== document.body && document.activeElement !== radio) return;
        radio.focus({ preventScroll: true });
        radio.scrollIntoView({ block: "center" });
      });
      if (document.readyState === "complete") position();
      else window.addEventListener("pageshow", position, { once: true });
    }
  }
}

function invalid(key: EditorKey, control: HTMLElement) {
  issue = key;
  control.setAttribute("aria-invalid", "true");
  explain(control);
}

async function submit() {
  if (loading || pending || saved) return;
  if (guide.partial) {
    pending = true;
    labels();
    try {
      await guide.retry();
      saved = true;
      await ui.close(request!.goalId);
    } catch (e) { issue = saved ? "saved" : errorKey(e); }
    finally { pending = false; labels(); }
    return;
  }
  resetIssue();
  if (fields.hidden || !request) return load();
  const changes = { name: name.value.trim(), description: description.value,
    start: start.value.trim() || null, due: due.value.trim() || null, ...appearance };
  if (isResult) {
    if (!changes.name) return invalid("resultRequired", name);
    if (!validDay(changes.due)) return invalid("badDate", due);
  } else {
    const problem = validate(changes);
    if (problem === "name") return invalid("required", name);
    if (problem === "range") { advanced.open = true; return invalid("range", due); }
    if (problem) return invalid("badDate", problem === "start" ? start : due);
  }
  const draft = readProgress();
  if ("problem" in draft) return invalid(draft.problem, draft.control);
  const { progress } = draft;
  if (switching && progress?.kind === previous?.progress?.kind) return invalid("chooseOther", selectedRadio());

  pending = true;
  labels();
  try {
    const summary = impact(progress, true);
    if (summary && !await ui.confirm(t.confirmTarget(summary))) return;
    const { goalId, resultId } = request;
    if (summary && configured?.kind === "frequency" && !same(counted, await frequencyInput(goalId, resultId))) {
      issue = "conflict";
      return;
    }
    const previewEntries = summary && numeric(configured) ? entries : undefined;
    if (resultId) {
      if (!progress || progress.kind === "results") { issue = "conflict"; return; }
      const result: Result = { version: 1, id: resultId, goalId, order, title: changes.name, due: changes.due, progress };
      // The next dialog owns the only write. Back/cancel at either step is a no-op.
      if (allocateNewResult) {
        await ui.close({ goalId, add: result });
        return;
      }
      await store.saveResult(result, previousResult, previewEntries);
    } else if (switching) {
      if (!previous?.progress || progress?.kind === "milestone" || !canSwitch) { issue = "conflict"; return; }
      if (!await ui.confirm(t.confirmMode(t.methods[previous.progress.kind], t.methods[progress?.kind ?? ""]))) return;
      await nt.data(); // Recheck read permission after the prompt, before the storage guard.
      await store.changeMode(previous, progress);
    } else {
      if (progress?.kind === "milestone") { issue = "conflict"; return; }
      const values = { ...changes, progress, evenPace: pace.value === "even" };
      // Retain the same ID and timestamp on an identical retry, even after a lost reply.
      const key = JSON.stringify(values);
      if (lastAttempt?.draft !== key) {
        const next = previous ? editGoal(previous, values, Date.now()) : createGoal(goalId, values, Date.now());
        lastAttempt = { draft: key, next };
      }
      if (previous && !previous.progress && progress?.kind === "tasks") {
        if (!source) { issue = "conflict"; return; }
        await guide.commit(guide.prepare(lastAttempt.next)());
      } else await store.save(lastAttempt.next, previous, previewEntries);
    }
    saved = true;
    await ui.close(goalId);
  } catch (e) {
    const key = errorKey(e);
    issue = saved ? "saved" : key === "failed" ? "saveFailed" : key;
  } finally {
    pending = false;
    if (guide.partial) { labels(); save.focus({ preventScroll: true }); }
    else if (issue && !saved) {
      if (previous && !previous.progress && method === "tasks") await refreshLinks();
      explain(switching ? selectedRadio() : lastInput);
    }
    else {
      labels();
      if (!saved) (switching ? selectedRadio() : lastInput === quota || lastInput === period ? lastInput : target).focus();
    }
  }
}

let lastInput: HTMLElement = name;
changeMode.onclick = () => {
  if (!canSwitch || !previous?.progress || pending || saved) return;
  resetIssue();
  if (!switching && draftKey() !== originalDraft) return invalid("dirtyMode", changeMode);
  switching = !switching;
  configured = switching ? null : previous.progress;
  displayProgress(previous.progress);
  labels();
  (switching ? selectedRadio() : changeMode).focus();
};
period.onchange = labels;
// Host choices emit change, unlike text fields which also emit input.
for (const field of [pace, countBy, whole]) field.onchange = () => { resetIssue(); labels(); };
whole.querySelector("span")!.onclick = () => {
  if (whole.hasAttribute("disabled")) return;
  whole.checked = !whole.checked;
  whole.dispatchEvent(new Event("change", { bubbles: true }));
};
target.oninput = quota.oninput = previewChange;
fields.addEventListener("input", resetIssue);
fields.addEventListener("input", settingsSummary);
// The keyboard can cover the bottom of the host dialog. Only advance to an
// empty required field; a complete draft still submits on Enter.
function nextMissing(current: HTMLInputElement) {
  if (!creatingGoal || !measured(method)) return;
  const inputs = method === "frequency" ? [name, target, quota] : [name, baseline, target, unit];
  const index = inputs.indexOf(current);
  if (index >= 0) return inputs.slice(index + 1).find(input => !input.value.trim());
}
function updateEnterHints() {
  for (const input of [name, baseline, target, unit, quota]) {
    input.enterKeyHint = nextMissing(input) ? "next" : "done";
  }
}
fields.addEventListener("focusin", ({ target }) => {
  if (target instanceof HTMLElement && target.matches("input, textarea, select, nt-select, nt-switch")) lastInput = target;
  if (creatingGoal && target instanceof HTMLInputElement) updateEnterHints();
});
fields.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && event.target instanceof HTMLInputElement && event.target.type === "text") {
    event.preventDefault();
    const next = nextMissing(event.target);
    if (next && event.target.value.trim() && !pending && !saved) {
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: "nearest" });
      return;
    }
    void submit();
  }
});
look.onclick = async () => {
  try {
    const label = Array.from(name.value.trim() || t.create).slice(0, 100).join("");
    const result = await ui.pickLook({ name: label, ...appearance });
    if (result) { resetIssue(); appearance = result; labels(); }
  } catch (e) {
    issue = errorKey(e);
    if (issue === "unsupported") look.hidden = true;
    labels();
  }
};
function syncDue() { clearDue.hidden = !due.value.trim(); }
due.oninput = syncDue;
for (const control of [start, due]) {
  const picker = document.getElementById(`pick-${control.id}`)!;
  picker.onclick = async () => {
    try {
      const date = await ui.pickDate();
      if (date) { resetIssue(); control.value = date; syncDue(); settingsSummary(); }
    } catch (e) {
      issue = errorKey(e);
      if (issue === "unsupported") picker.hidden = true;
      labels();
    }
  };
  document.getElementById(`clear-${control.id}`)!.onclick = () => {
    resetIssue();
    control.value = "";
    syncDue();
    settingsSummary();
    control.focus();
  };
}
cancel.onclick = async () => {
  if (pending) return;
  try { await ui.close(saved ? request?.goalId : null); } catch (e) { issue = errorKey(e); labels(); }
};
save.onclick = submit;
window.addEventListener("pagehide", () => { generation++; source = undefined; guide.hide(); });
connect(main, ({ language }) => { t = editorStrings[language]; labels(); },
  request && !request.create && !isResult ? refreshLinks : undefined);
void load();
