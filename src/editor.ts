import { createGoal, editGoal, validate, type Goal, type GoalFields } from "./goals";
import { connect, dialogArgs, errorKey, newId, store, ui } from "./host";
import { validId } from "./links";
import { hasUsableTemplate } from "./templates";
import { editorStrings, type EditorKey } from "./editor-strings";
import { focusControl, type NtSelect } from "./dom";
import "./style.css";
import "./editor.css";

const main = document.querySelector("main")!;
const fields = document.getElementById("fields")!;
const templates = document.getElementById("templates")!;
const name = document.querySelector<HTMLInputElement>("#name")!;
const description = document.querySelector<HTMLTextAreaElement>("#description")!;
const start = document.querySelector<HTMLInputElement>("#start")!;
const due = document.querySelector<HTMLInputElement>("#due")!;
const pace = document.querySelector<NtSelect>("#pace")!;
const look = document.querySelector<HTMLButtonElement>("#look")!;
const save = document.getElementById("save")!;
const cancel = document.getElementById("cancel")!;
const error = document.getElementById("error")!;
const footer = document.querySelector("footer")!;

let previous: Goal | undefined;
let appearance: Pick<GoalFields, "icon" | "color"> = { icon: null, color: null };
let t = editorStrings.zh;
let issue: EditorKey | null = null;
let loading = false;
let pending = false;
let saved = false;
let lastAttempt: { draft: string; next: Goal } | undefined;
let lastInput: HTMLElement = name;

function captureDraft(id: string) {
  return { id, name: name.value, description: description.value, start: start.value, due: due.value,
    pace: pace.value, appearance, attempt: lastAttempt ?? null };
}

const args = dialogArgs();
const creating = args && typeof args === "object" && !Array.isArray(args) && args.newGoal === true &&
  typeof args.hasTemplates === "boolean" && args.goalId === undefined ? args : undefined;
const draft = creating?.draft as ReturnType<typeof captureDraft> | null | undefined;

// Parse once so retries use the same ID. Never create a goal on malformed dialog arguments.
function requestFor(): { goalId: string; create: boolean } | null {
  if (args == null || (creating && draft === null)) return { goalId: newId(), create: true };
  if (validId(args)) return { goalId: args, create: false };
  if (!draft || !validId(draft.id) || !draft.appearance || ![draft.name, draft.description, draft.start, draft.due].every(v => typeof v === "string") ||
      (draft.pace !== "deadlines" && draft.pace !== "even")) return null;
  return { goalId: draft.id, create: true };
}
const request = requestFor();
main.classList.toggle("new-goal", !!request?.create);

templates.onclick = async () => {
  if (!request || !creating || pending || saved || templates.hidden) return;
  const templateDraft = captureDraft(request.goalId);
  // Both the reply and the return arguments must fit the host's 100 KB cap.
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

function labels() {
  document.title = request?.create ? t.create : t.editTitle;
  for (const node of main.querySelectorAll<HTMLElement>("[data-text]")) {
    node.textContent = t[node.dataset.text as EditorKey];
  }
  name.placeholder = t.placeholder;
  description.placeholder = t.optional;
  pace.setAttribute("aria-label", t.paceLabel);
  document.getElementById("pace-help")!.hidden = pace.value !== "even";
  look.setAttribute("aria-label", t.look);
  const glyph = look.querySelector("nt-glyph")!;
  glyph.setAttribute("icon", appearance.icon ?? "target");
  glyph.setAttribute("color", appearance.color ?? "");
  for (const key of ["start", "due"] as const) {
    for (const action of ["pick", "clear"] as const) {
      document.getElementById(`${action}-${key}`)!.setAttribute("aria-label", t[action] + t[key]);
    }
  }
  syncDates();
  error.hidden = !issue;
  error.textContent = issue ? t[issue] : "";
  save.textContent = fields.hidden ? t.retry : pending ? t.saving : t.save;
  save.hidden = saved || (fields.hidden && !issue);
  cancel.textContent = saved ? t.close : t.cancel;
  for (const button of [save, cancel]) button.toggleAttribute("disabled", pending);
  for (const control of [pace, templates]) control.toggleAttribute("disabled", pending || saved);
  for (const control of [name, start, due, description]) control.readOnly = pending || saved;
  for (const button of fields.querySelectorAll("button")) button.disabled = pending || saved;
}

function explain(control: HTMLElement) {
  control.setAttribute("aria-describedby", error.id);
  (control.closest(".input-line") ?? control).after(error);
  labels();
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: "center" });
}

function resetIssue() {
  if (!issue || pending || saved) return;
  fields.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
  fields.querySelector("[aria-describedby=error]")?.removeAttribute("aria-describedby");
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
    if (draft) {
      name.value = draft.name;
      description.value = draft.description;
      start.value = draft.start;
      due.value = draft.due;
      pace.value = draft.pace;
      appearance = draft.appearance;
      lastAttempt = draft.attempt ?? undefined;
    }
    if (creating?.hasTemplates) {
      try { templates.hidden = !await hasUsableTemplate(nt.storage); }
      catch (e) { issue = errorKey(e); }
    }
    if (!request.create) {
      const owner = await store.get(request.goalId);
      if (!owner) { issue = "missing"; return; }
      if (owner.archivedAt !== null || owner.status === "completed") { issue = "conflict"; return; }
      previous = owner;
      name.value = owner.name;
      description.value = owner.description;
      start.value = owner.start ?? "";
      due.value = owner.due ?? "";
      pace.value = owner.evenPace ? "even" : "deadlines";
      appearance = { icon: owner.icon, color: owner.color };
    }
    fields.hidden = false;
    // The host may focus the sandbox after rendering. Do not steal focus on return.
    const initial = draft && !templates.hidden ? templates : name;
    const focusInitial = () => {
      if (document.activeElement === document.body) focusControl(initial);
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
    progress: { kind: "tasks" }, evenPace: pace.value === "even" };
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

pace.onchange = () => { resetIssue(); labels(); };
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
  picker.onclick = async () => {
    try {
      const date = await ui.pickDate();
      if (date) { resetIssue(); control.value = date; syncDates(); }
    } catch (e) {
      issue = errorKey(e);
      if (issue === "unsupported") picker.hidden = true;
      labels();
    }
  };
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
connect(main, ({ language }) => { t = editorStrings[language]; labels(); });
void load();
