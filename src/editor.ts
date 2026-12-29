import { createGoal, editGoal, validDay, validate, type Goal, type GoalFields } from "./goals";
import { connect, dialogArgs, errorKey, newId, store, ui } from "./host";
import { measure, type Mode, type Result, type ResultMode } from "./progress";
import { isNumeric as numeric, parseNumber, type Entry } from "./entries";
import { editorStrings, type EditorKey } from "./editor-strings";
import "./style.css";
import "./editor.css";

const main = document.querySelector("main")!;
const fields = document.querySelector<HTMLElement>("#fields")!;
const name = document.querySelector<HTMLInputElement>("#name")!;
const description = document.querySelector<HTMLTextAreaElement>("#description")!;
const start = document.querySelector<HTMLInputElement>("#start")!;
const due = document.querySelector<HTMLInputElement>("#due")!;
const pace = document.querySelector<HTMLSelectElement>("#pace")!;
const whole = document.querySelector<HTMLInputElement>("#whole")!;
const look = document.querySelector<HTMLButtonElement>("#look")!;
const mode = document.querySelector<HTMLSelectElement>("#mode")!;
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

// Parse once so retries use the same IDs. Malformed dialog arguments must not start a new goal.
function requestFor(args: ReturnType<typeof dialogArgs>): { goalId: string; resultId?: string; create: boolean } | null {
  if (args == null) return { goalId: newId(), create: true };
  if (typeof args === "string" && args.trim()) return { goalId: args, create: false };
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const { goalId, resultId } = args;
  if (typeof goalId !== "string" || !goalId.trim()) return null;
  if (resultId === undefined) return { goalId, resultId: newId(), create: true };
  return typeof resultId === "string" && resultId.trim() ? { goalId, resultId, create: false } : null;
}

const request = requestFor(dialogArgs());
const isResult = !!request?.resultId;
const kinds = isResult ? ["milestone", "tasks", "sum", "latest"] : ["", "tasks", "sum", "latest", "results"];
for (const kind of kinds) mode.add(new Option("", kind));
if (isResult) {
  look.hidden = true;
  for (const field of fields.querySelectorAll<HTMLElement>("[data-goal-only]")) field.hidden = true;
}

let previous: Goal | undefined;
let previousResult: Result | undefined;
let order = 0;
type Progress = Mode | ResultMode | null;
let configured: Progress = null;
let appearance: Pick<GoalFields, "icon" | "color"> = { icon: null, color: null };
let t = editorStrings.zh;
let issue: EditorKey | null = null;
let loading = false;
let pending = false;
let saved = false;
let lastAttempt: { draft: string; next: Goal } | undefined;

let entries: Entry[] = [];

function readProgress(): { progress: Progress } | { problem: EditorKey; control: HTMLElement } {
  // Preserve saved modes, including the milestone's completion time, even if a control was changed externally.
  if (configured && !numeric(configured)) return { progress: configured };
  const kind = configured?.kind ?? mode.value;
  if (kind === "" && !isResult) return { progress: null };
  if (kind === "tasks") return { progress: { kind } };
  if (kind === "results" && !isResult) return { progress: { kind } };
  if (kind === "milestone" && isResult) return { progress: { kind, doneAt: null } };
  if (kind !== "sum" && kind !== "latest") return { problem: "conflict", control: mode };
  const from = configured?.start ?? parseNumber(baseline.value);
  const to = parseNumber(target.value);
  const scale = configured?.unit ?? unit.value.trim();
  if (!Number.isFinite(from)) return { problem: "badNumber", control: baseline };
  if (!Number.isFinite(to)) return { problem: "badNumber", control: target };
  if (to === from) return { problem: "equalTarget", control: target };
  if (kind === "sum" && to < from) return { problem: "increasing", control: target };
  if (!scale) return { problem: "unitRequired", control: unit };
  return { progress: { kind, start: from, target: to, unit: scale, ...(whole.checked ? { wholeUnits: true } : {}) } };
}

function impact(next: Progress, compact = false) {
  if (!numeric(configured) || !numeric(next) || next.target === configured.target) return "";
  const before = measure(configured, { entries });
  const after = measure(next, { entries });
  // Only the host confirmation is limited to 500 characters. Keep full units in the live preview.
  const scale = compact && next.unit.length > 32 ? `${Array.from(next.unit).slice(0, 32).join("")}…` : next.unit;
  const value = (n: number | null) => n === null ? t.none : `${n} ${scale}`;
  const percent = (n: number | null) => n === null ? t.none : `${n}%`;
  return t.impact(value(configured.target), value(next.target), value(before.current), percent(before.percent), percent(after.percent));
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
  for (const option of mode.options) option.text = option.value ? t[option.value as Mode["kind"] | ResultMode["kind"]] : t.unconfigured;
  mode.disabled = !!configured || pending || saved;
  pace.disabled = whole.disabled = pending || saved;
  measurement.hidden = mode.value !== "sum" && mode.value !== "latest";
  document.getElementById("whole-label")!.hidden = measurement.hidden;
  help.textContent = t.help[mode.value as keyof typeof t.help];
  help.hidden = !help.textContent;
  lock.hidden = !configured;
  lock.textContent = numeric(configured) ? (isResult ? t.lockResultScale : t.lockGoalScale) : (isResult ? t.lockResult : t.lockGoal);
  previewChange();
  look.setAttribute("aria-label", t.look);
  const glyph = look.querySelector("nt-glyph")!;
  glyph.setAttribute("icon", appearance.icon ?? "target");
  glyph.setAttribute("color", appearance.color ?? "");
  for (const key of ["start", "due"] as const) {
    for (const action of ["pick", "clear"] as const) {
      document.getElementById(`${action}-${key}`)!.setAttribute("aria-label", t[action] + t[key]);
    }
  }
  error.hidden = !issue;
  error.textContent = issue ? t[issue] : "";
  save.textContent = fields.hidden ? t.retry : pending ? t.saving : t.save;
  save.hidden = saved || (fields.hidden && !issue);
  cancel.textContent = saved ? t.close : t.cancel;
  for (const button of [save, cancel]) button.toggleAttribute("disabled", pending);
  for (const control of fields.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")) {
    if (control !== whole) control.readOnly = pending || saved || (!!configured && (control === baseline || control === unit));
  }
  for (const button of fields.querySelectorAll("button")) button.disabled = pending || saved;
}

// On a short screen the footer can be a whole viewport away from the field.
function explain(control: HTMLElement) {
  control.setAttribute("aria-describedby", control === mode ? `mode-help mode-lock ${error.id}` : error.id);
  (control.closest(".input-line") ?? control).after(error);
  labels();
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: "center" });
}

function resetIssue() {
  if (!issue || pending || saved) return;
  fields.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
  fields.querySelector("[aria-describedby=error]")?.removeAttribute("aria-describedby");
  mode.setAttribute("aria-describedby", "mode-help mode-lock");
  footer.prepend(error);
  issue = null;
  labels();
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    if (!request) { issue = "missing"; return; }
    if (request.resultId || !request.create) {
      const owner = await store.get(request.goalId);
      if (!owner) { issue = "missing"; return; }
      if (owner.archivedAt !== null || owner.status === "completed") { issue = "conflict"; return; }
      if (request.resultId) {
        if (owner.progress?.kind !== "results") { issue = "conflict"; return; }
        const results = await store.getResults(owner.id);
        if (request.create) {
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
    if (configured) mode.value = configured.kind;
    if (numeric(configured)) {
      const current = await store.entryTarget(request.goalId, request.resultId ?? null);
      measure(configured, { entries: current.entries });
      entries = current.entries;
      baseline.value = String(configured.start);
      target.value = String(configured.target);
      unit.value = configured.unit;
      whole.checked = !!configured.wholeUnits;
    }
    fields.hidden = false;
    name.focus();
  } catch (e) {
    issue = errorKey(e);
  } finally {
    loading = false;
    labels();
  }
}

function invalid(key: EditorKey, control: HTMLElement) {
  issue = key;
  control.setAttribute("aria-invalid", "true");
  explain(control);
}

async function submit() {
  if (loading || pending || saved) return;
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
    if (problem === "range") return invalid("range", due);
    if (problem) return invalid("badDate", problem === "start" ? start : due);
  }
  const draft = readProgress();
  if ("problem" in draft) return invalid(draft.problem, draft.control);
  const { progress } = draft;

  pending = true;
  labels();
  try {
    const summary = impact(progress, true);
    if (summary && !await ui.confirm(t.confirmTarget(summary))) return;
    const { goalId, resultId } = request;
    if (resultId) {
      if (!progress || progress.kind === "results") { issue = "conflict"; return; }
      await store.saveResult({ version: 1, id: resultId, goalId, order, title: changes.name, due: changes.due, progress },
        previousResult, summary ? entries : undefined);
    } else {
      if (progress?.kind === "milestone") { issue = "conflict"; return; }
      const values = { ...changes, progress, evenPace: pace.value === "even" };
      // Retain the same ID and timestamp on an identical retry, even after a lost reply.
      const key = JSON.stringify(values);
      if (lastAttempt?.draft !== key) {
        const next = previous ? editGoal(previous, values, Date.now()) : createGoal(goalId, values, Date.now());
        lastAttempt = { draft: key, next };
      }
      await store.save(lastAttempt.next, previous, summary ? entries : undefined);
    }
    saved = true;
    await ui.close(goalId);
  } catch (e) {
    const key = errorKey(e);
    issue = saved ? "saved" : key === "failed" ? "saveFailed" : key;
  } finally {
    pending = false;
    if (issue && !saved) explain(lastInput);
    else {
      labels();
      if (!saved) target.focus(); // Target change was cancelled, not the whole edit.
    }
  }
}

let lastInput: HTMLElement = name;
mode.onchange = labels;
target.oninput = previewChange;
fields.addEventListener("input", resetIssue);
fields.addEventListener("focusin", ({ target }) => {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) lastInput = target;
});
fields.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && event.target instanceof HTMLInputElement && event.target !== whole) {
    event.preventDefault();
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
for (const control of [start, due]) {
  const picker = document.getElementById(`pick-${control.id}`)!;
  picker.onclick = async () => {
    try {
      const date = await ui.pickDate();
      if (date) { resetIssue(); control.value = date; }
    } catch (e) {
      issue = errorKey(e);
      if (issue === "unsupported") picker.hidden = true;
      labels();
    }
  };
  document.getElementById(`clear-${control.id}`)!.onclick = () => {
    resetIssue();
    control.value = "";
    control.focus();
  };
}
cancel.onclick = async () => {
  if (pending) return;
  try { await ui.close(saved ? request?.goalId : null); } catch (e) { issue = errorKey(e); labels(); }
};
save.onclick = submit;
connect(main, ({ language }) => { t = editorStrings[language]; labels(); });
void load();
