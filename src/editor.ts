import { createGoal, editGoal, validate, type Goal, type GoalFields } from "./goals";
import { connect, dialogArgs, errorKey, newId, store, ui } from "./host";
import { validId } from "./links";
import { editorStrings, type EditorKey } from "./editor-strings";
import { goalAccent } from "./accent";
import { focusControl, type NtSegmented } from "./dom";
import { pickDateWheel } from "./date-wheel";
import "./dialogs.css";
import "./editor.css";

const main = document.querySelector("main")!;
const fields = document.getElementById("fields")!;
const name = document.querySelector<HTMLInputElement>("#name")!;
const description = document.querySelector<HTMLTextAreaElement>("#description")!;
const start = document.querySelector<HTMLInputElement>("#start")!;
const due = document.querySelector<HTMLInputElement>("#due")!;
const pace = document.querySelector<NtSegmented>("#pace")!;
const look = document.querySelector<HTMLButtonElement>("#look")!;
const save = document.getElementById("save")!;
const cancel = document.getElementById("cancel")!;
const error = document.getElementById("error")!;
const footer = document.querySelector("footer")!;

let previous: Goal | undefined;
let appearance: Pick<GoalFields, "icon" | "color"> = { icon: null, color: null };
let t = editorStrings.zh;
let language: "zh" | "en" = "zh";
let dark = false;
let layout: "narrow" | "wide" = "narrow";
let issue: EditorKey | null = null;
let loading = false;
let pending = false;
let saved = false;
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

function actionLabel(action: "pick" | "clear", key: "start" | "due") {
  const name = t[key];
  return t[action] + (language === "en" ? name.charAt(0).toLowerCase() + name.slice(1) : name);
}

function labels() {
  document.title = request?.create ? t.create : t.editTitle;
  for (const node of main.querySelectorAll<HTMLElement>("[data-text]")) {
    node.textContent = t[node.dataset.text as EditorKey];
  }
  name.placeholder = t.placeholder;
  description.placeholder = t.optional;
  document.getElementById("pace-help")!.hidden = pace.value !== "even";
  look.setAttribute("aria-label", t.look);
  const glyph = look.querySelector("nt-glyph")!;
  glyph.setAttribute("icon", appearance.icon ?? "target");
  glyph.setAttribute("color", appearance.color ?? "");
  const accent = goalAccent({ color: appearance.color });
  if (accent) look.style.setProperty("--goal-accent", accent);
  else look.style.removeProperty("--goal-accent");
  for (const key of ["start", "due"] as const) {
    for (const action of ["pick", "clear"] as const) {
      document.getElementById(`${action}-${key}`)!.setAttribute("aria-label", actionLabel(action, key));
    }
  }
  syncDates();
  error.hidden = !issue;
  error.textContent = issue ? t[issue] : "";
  save.textContent = fields.hidden ? t.retry : pending ? t.saving : request?.create ? t.createAction : t.saveAction;
  save.hidden = saved || (fields.hidden && !issue);
  cancel.textContent = saved ? t.close : t.cancel;
  for (const button of [save, cancel]) button.toggleAttribute("disabled", pending);
  pace.toggleAttribute("disabled", pending || saved);
  for (const control of [name, start, due, description]) control.readOnly = pending || saved;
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
      start.value = owner.start ?? "";
      due.value = owner.due ?? "";
      pace.value = owner.evenPace ? "even" : "deadlines";
      appearance = { icon: owner.icon, color: owner.color };
    } else {
      const today = dayString(new Date());
      start.value = today;
      due.value = addMonths(today, 3);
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
  const values: GoalFields = { name: name.value.trim(), description: description.value,
    start: start.value.trim() || null, due: due.value.trim() || null, ...appearance,
    evenPace: pace.value === "even" };
  const problem = validate(values);
  if (problem === "name") return invalid("required", name);
  if (problem === "range") return invalid("range", due);
  if (problem) return invalid("badDate", problem === "start" ? start : due);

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
function syncDates() {
  for (const control of [start, due]) document.getElementById(`clear-${control.id}`)!.hidden = !control.value.trim();
}
for (const control of [start, due]) {
  control.oninput = syncDates;
  const picker = document.getElementById(`pick-${control.id}`)!;
  const row = control.closest<HTMLElement>(".field-row")!;
  function openPicker() {
    resetIssue();
    const key = control.id as "start" | "due";
    void pickDateWheel({
      value: control.value,
      language,
      dark,
      layout,
      trigger: picker,
      text: {
        title: actionLabel("pick", key),
        year: t.yearCol,
        month: t.monthCol,
        day: t.dayCol,
        cancel: t.cancel,
        confirm: t.confirm,
      },
    }).then(date => {
      if (!date) return;
      resetIssue();
      control.value = date;
      syncDates();
      control.focus();
    });
  }
  picker.onclick = openPicker;
  // Tap the row itself like the Countdown date row; the date text stays editable.
  row.addEventListener("click", event => {
    const target = event.target as Element;
    if (target === control || target.closest(".row-end")) return;
    event.preventDefault();
    openPicker();
  });
  document.getElementById(`clear-${control.id}`)!.onclick = () => {
    resetIssue();
    control.value = "";
    syncDates();
    control.focus();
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
  labels();
});
void load();
