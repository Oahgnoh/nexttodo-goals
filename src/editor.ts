import { createGoal, editGoal, validate, type Goal, type GoalFields } from "./goals";
import { connect, dialogArgs, errorKey, newId, store, ui } from "./host";
import { strings, type TextKey } from "./strings";
import "./style.css";

const main = document.querySelector("main")!;
const fields = document.querySelector<HTMLElement>("#fields")!;
const name = document.querySelector<HTMLInputElement>("#name")!;
const description = document.querySelector<HTMLTextAreaElement>("#description")!;
const start = document.querySelector<HTMLInputElement>("#start")!;
const due = document.querySelector<HTMLInputElement>("#due")!;
const look = document.querySelector<HTMLButtonElement>("#look")!;
const save = document.querySelector<HTMLElement>("#save")!;
const cancel = document.querySelector<HTMLElement>("#cancel")!;
const error = document.querySelector<HTMLElement>("#error")!;
const footer = document.querySelector("footer")!;
const args = dialogArgs();
const editId = typeof args === "string" ? args : null;
const id = editId ?? newId();
let previous: Goal | undefined;
let appearance: Pick<GoalFields, "icon" | "color"> = { icon: null, color: null };
let t = strings.zh;
let issue: TextKey | null = null;
let pending = false;
let saved = false;
let lastAttempt: Goal | undefined;

function labels() {
  document.title = editId ? t.editTitle : t.create;
  for (const node of main.querySelectorAll<HTMLElement>("[data-text]")) {
    node.textContent = t[node.dataset.text as TextKey];
  }
  name.placeholder = t.placeholder;
  description.placeholder = t.optional;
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
    control.readOnly = pending || saved;
  }
  for (const button of fields.querySelectorAll("button")) button.disabled = pending || saved;
}

// On a short screen the footer can be a whole viewport away from the field.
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
  fields.querySelector("[aria-describedby]")?.removeAttribute("aria-describedby");
  footer.prepend(error);
  issue = null;
  labels();
}

async function load() {
  try {
    if (editId) {
      previous = await store.get(editId);
      if (!previous) { issue = "missing"; return; }
      if (previous.archivedAt !== null || previous.status === "completed") { issue = "conflict"; return; }
      name.value = previous.name;
      description.value = previous.description;
      start.value = previous.start ?? "";
      due.value = previous.due ?? "";
      appearance = { icon: previous.icon, color: previous.color };
    }
    fields.hidden = false;
    name.focus();
  } catch (e) {
    issue = errorKey(e);
  } finally {
    labels();
  }
}

async function submit() {
  if (pending || saved) return;
  resetIssue();
  if (fields.hidden) return load();
  const changes = { name: name.value.trim(), description: description.value,
    start: start.value.trim() || null, due: due.value.trim() || null, ...appearance };
  const invalid = validate(changes);
  if (invalid) {
    issue = invalid === "name" ? "required" : invalid === "range" ? "range" : "badDate";
    const control = invalid === "name" ? name : invalid === "start" ? start : due;
    control.setAttribute("aria-invalid", "true");
    explain(control);
    return;
  }

  pending = true;
  labels();
  try {
    // Retain the same ID and timestamp on an identical retry, even after a lost reply.
    const attempt = lastAttempt;
    const same = attempt && (Object.keys(changes) as (keyof GoalFields)[]).every((key) => changes[key] === attempt[key]);
    const next = same ? attempt : previous ? editGoal(previous, changes, Date.now()) : createGoal(id, changes, Date.now());
    lastAttempt = next;
    await store.save(next, previous);
    saved = true;
    await ui.close(id);
  } catch (e) {
    const key = errorKey(e);
    issue = saved ? "saved" : key === "failed" ? "saveFailed" : key;
  } finally {
    pending = false;
    if (issue && !saved) explain(lastInput);
    else labels();
  }
}

let lastInput: HTMLElement = name;
fields.addEventListener("input", resetIssue);
fields.addEventListener("focusin", ({ target }) => {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) lastInput = target;
});
fields.addEventListener("keydown", (event) => {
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
  try { await ui.close(saved ? id : null); } catch (e) { issue = errorKey(e); labels(); }
};
save.onclick = submit;
connect(main, ({ language }) => { t = strings[language]; labels(); });
void load();
