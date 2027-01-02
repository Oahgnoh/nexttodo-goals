import { createGoal, editGoal, validDay, type Goal, type GoalFields } from "./goals";
import { connect, dialogArgs, errorKey, newId, store, ui } from "./host";
import { validId } from "./links";
import { editorColorStrings, editorStrings, type EditorKey } from "./editor-strings";
import { GOAL_ACCENTS, goalAccent } from "./accent";
import { focusControl, type NtSegmented } from "./dom";
import { pickDateWheel } from "./date-wheel";
import { formatDayLabel } from "./date-label";
import "./dialogs.css";
import "./editor.css";

const main = document.querySelector("main")!;
const fields = document.getElementById("fields")!;
const name = document.querySelector<HTMLInputElement>("#name")!;
const description = document.querySelector<HTMLTextAreaElement>("#description")!;
const start = document.querySelector<HTMLElement>("#start")!;
const due = document.querySelector<HTMLElement>("#due")!;
const pickStart = document.querySelector<HTMLButtonElement>("#pick-start")!;
const pickDue = document.querySelector<HTMLButtonElement>("#pick-due")!;
const pace = document.querySelector<NtSegmented>("#pace")!;
const look = document.querySelector<HTMLButtonElement>("#look")!;
const colorPanel = document.querySelector<HTMLElement>("#color-panel")!;
const colorLabel = document.querySelector<HTMLElement>("#color-label")!;
const colorOptions = document.querySelector<HTMLElement>("#color-options")!;
const customColor = document.querySelector<HTMLInputElement>("#custom-color")!;
const customColorLabel = document.querySelector<HTMLElement>("#custom-color-label")!;
const save = document.getElementById("save")!;
const cancel = document.getElementById("cancel")!;
const error = document.getElementById("error")!;
const footer = document.querySelector("footer")!;

let previous: Goal | undefined;
let appearance: Pick<GoalFields, "color"> = { color: null };
let t = editorStrings.zh;
let colorT = editorColorStrings.zh;
let language: "zh" | "en" = "zh";
let dark = false;
let layout: "narrow" | "wide" = "narrow";
let issue: EditorKey | null = null;
let loading = false;
let pending = false;
let saved = false;
let colorOpen = false;
let startDay = "";
let dueDay = "";
let lastAttempt: { draft: string; next: Goal } | undefined;
let lastInput: HTMLElement = name;

const pad = (value: number) => String(value).padStart(2, "0");
function dayString(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function addMonths(day: string, months: number) {
  const [year, month, date] = day.split("-").map(Number);
  const target = new Date(year, month - 1 + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(date, last));
  return dayString(target);
}

// Parse once so retries use the same ID. Never create a goal on malformed dialog arguments.
function requestFor(): { goalId: string; create: boolean } | null {
  const args = dialogArgs();
  if (args == null) return { goalId: newId(), create: true };
  return validId(args) ? { goalId: args, create: false } : null;
}
const request = requestFor();
main.classList.toggle("new-goal", !!request?.create);

function pickLabel(key: "start" | "due") {
  const label = t[key];
  return t.pick + (language === "en" ? label.charAt(0).toLowerCase() + label.slice(1) : label);
}

function buildColors() {
  for (const [name, hex] of Object.entries(GOAL_ACCENTS)) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "color-option";
    option.dataset.color = name;
    option.style.setProperty("--swatch", hex);
    colorOptions.append(option);
  }
  const fallback = document.createElement("button");
  fallback.type = "button";
  fallback.className = "color-option";
  fallback.dataset.color = "default";
  fallback.style.setProperty("--swatch", "var(--nt-primary)");
  colorOptions.prepend(fallback);
}
buildColors();

type ColorName = keyof typeof editorColorStrings.zh.names;
function colorName(value: string) {
  if (value === "default") return colorT.defaultColor;
  return colorT.names[value as ColorName] ?? colorT.customColor;
}
function colorValue() {
  return appearance.color ?? "default";
}
function syncCustomColor() {
  customColor.value = goalAccent(appearance) || GOAL_ACCENTS.blue;
}
function renderColors() {
  colorLabel.textContent = colorT.title;
  customColorLabel.textContent = colorT.customColor;
  colorPanel.hidden = !colorOpen;
  look.setAttribute("aria-expanded", String(colorOpen));
  look.dataset.value = colorValue();
  for (const option of colorOptions.querySelectorAll<HTMLButtonElement>("button[data-color]")) {
    const label = colorName(option.dataset.color!);
    option.setAttribute("aria-label", label);
    option.title = label;
    option.setAttribute("aria-pressed", String(colorValue() === option.dataset.color));
  }
  customColor.setAttribute("aria-label", colorT.customColor);
  customColor.disabled = pending || saved;
  if (!colorOpen) syncCustomColor();
}

function labels() {
  document.title = request?.create ? t.create : t.editTitle;
  for (const node of main.querySelectorAll<HTMLElement>("[data-text]")) {
    node.textContent = t[node.dataset.text as EditorKey];
  }
  name.placeholder = t.placeholder;
  description.placeholder = t.optional;
  look.setAttribute("aria-label", t.look);
  look.title = t.look;
  const accent = goalAccent({ color: appearance.color });
  if (accent) look.style.setProperty("--goal-accent", accent);
  else look.style.removeProperty("--goal-accent");
  renderColors();
  for (const [node, value] of [[start, startDay], [due, dueDay]] as const) {
    node.textContent = value ? formatDayLabel(value, language) : "";
    node.dataset.placeholder = t.dateUnset;
  }
  error.hidden = !issue;
  error.textContent = issue ? t[issue] : "";
  save.textContent = fields.hidden ? t.retry : pending ? t.saving : request?.create ? t.createAction : t.saveAction;
  save.hidden = saved || (fields.hidden && !issue);
  cancel.textContent = saved ? t.close : t.cancel;
  for (const button of [save, cancel]) button.toggleAttribute("disabled", pending);
  pace.toggleAttribute("disabled", pending || saved);
  for (const control of [name, description]) control.readOnly = pending || saved;
  for (const button of fields.querySelectorAll("button")) button.disabled = pending || saved;
}

function explain(control: HTMLElement) {
  control.setAttribute("aria-describedby", error.id);
  const after = control.closest(".hero") ?? control.closest(".note-card") ?? control.closest(".fields") ?? control;
  after.after(error);
  labels();
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: "center" });
}

function resetIssue() {
  if (!issue || pending || saved) return;
  fields.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
  fields.querySelector("[aria-describedby=error]")?.removeAttribute("aria-describedby");
  pace.setAttribute("aria-describedby", "pace-help");
  footer.before(error);
  issue = null;
  labels();
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    if (!request) { issue = "missing"; return; }
    if (!request.create) {
      const owner = await store.get(request.goalId);
      if (!owner) { issue = "missing"; return; }
      if (owner.summary) { issue = "conflict"; return; }
      previous = owner;
      name.value = owner.name;
      description.value = owner.description;
      startDay = owner.start ?? "";
      dueDay = owner.due ?? "";
      pace.value = owner.evenPace ? "even" : "deadlines";
      appearance = { color: owner.color };
    } else {
      const today = dayString(new Date());
      startDay = today;
      dueDay = addMonths(today, 3);
    }
    fields.hidden = false;
    // The host may focus the sandbox after rendering. Do not steal focus on return.
    const focusInitial = () => {
      if (document.activeElement === document.body) focusControl(name);
    };
    if (document.hasFocus()) focusInitial();
    else window.addEventListener("focus", focusInitial, { once: true });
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
  const goalName = name.value.trim();
  if (!goalName) return invalid("required", name);
  if (!startDay) return invalid("startRequired", pickStart);
  if (!validDay(startDay)) return invalid("badDate", pickStart);
  if (!dueDay) return invalid("dueRequired", pickDue);
  if (!validDay(dueDay)) return invalid("badDate", pickDue);
  if (startDay > dueDay) return invalid("range", pickDue);
  const values: GoalFields = { name: goalName, description: description.value,
    start: startDay, due: dueDay, ...appearance, evenPace: pace.value === "even" };

  pending = true;
  labels();
  try {
    // Retain the same ID and timestamp on an identical retry, even after a lost reply.
    const key = JSON.stringify(values);
    if (lastAttempt?.draft !== key) {
      const next = previous ? editGoal(previous, values, Date.now()) : createGoal(request.goalId, values, Date.now());
      lastAttempt = { draft: key, next };
    }
    await store.save(lastAttempt.next, previous);
    saved = true;
    await ui.close(request.goalId);
  } catch (e) {
    const key = errorKey(e);
    issue = saved ? "saved" : key === "failed" ? "saveFailed" : key;
  } finally {
    pending = false;
    if (issue && !saved) explain(lastInput);
    else labels();
  }
}

pace.onchange = () => { if (pending || saved) return; resetIssue(); labels(); };
fields.addEventListener("input", resetIssue);
fields.addEventListener("focusin", ({ target }) => {
  if (target instanceof HTMLElement && target.matches("input, textarea, nt-select")) lastInput = target;
});
fields.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && event.target instanceof HTMLInputElement) {
    event.preventDefault();
    void submit();
  }
});
look.onclick = () => {
  if (pending || saved) return;
  colorOpen = !colorOpen;
  labels();
};
colorOptions.addEventListener("click", event => {
  if (pending || saved || !(event.target instanceof Element)) return;
  const option = event.target.closest<HTMLButtonElement>("button[data-color]");
  if (!option) return;
  colorOpen = false;
  appearance = { color: option.dataset.color === "default" ? null : option.dataset.color as GoalFields["color"] };
  resetIssue();
  labels();
  look.focus({ preventScroll: true });
});
customColor.addEventListener("change", () => {
  if (pending || saved || !colorOpen) return;
  colorOpen = false;
  appearance = { color: customColor.value as GoalFields["color"] };
  resetIssue();
  labels();
  look.focus({ preventScroll: true });
});
document.addEventListener("pointerdown", event => {
  if (!colorOpen || !(event.target instanceof Node)) return;
  if (colorPanel.contains(event.target) || look.contains(event.target)) return;
  colorOpen = false;
  labels();
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !colorOpen) return;
  event.preventDefault();
  colorOpen = false;
  labels();
  look.focus({ preventScroll: true });
});
for (const control of [start, due]) {
  const key = control.id as "start" | "due";
  const picker = key === "start" ? pickStart : pickDue;
  picker.onclick = () => {
    resetIssue();
    void pickDateWheel({
      value: key === "start" ? startDay : dueDay,
      language,
      dark,
      layout,
      trigger: picker,
      text: {
        title: pickLabel(key),
        year: t.yearCol,
        month: t.monthCol,
        day: t.dayCol,
        cancel: t.cancel,
        confirm: t.confirm,
      },
    }).then(date => {
      if (!date) return;
      resetIssue();
      if (key === "start") startDay = date;
      else dueDay = date;
      labels();
    });
  };
}
cancel.onclick = async () => {
  if (pending) return;
  try { await ui.close(saved ? request?.goalId : null); } catch (e) { issue = errorKey(e); labels(); }
};
save.onclick = submit;
connect(main, ({ language: nextLanguage, layout: nextLayout, theme }) => {
  language = nextLanguage;
  dark = theme.dark;
  layout = nextLayout === "wide" ? "wide" : "narrow";
  t = editorStrings[language];
  colorT = editorColorStrings[language];
  labels();
});
void load();
