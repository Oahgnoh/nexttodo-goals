import { connect, createDialog, dialogArgs, errorKey, ui } from "./host";
import { validId } from "./links";
import { validDay, type Goal } from "./goals";
import { nextDay } from "./periods";
import { codeOf } from "./creation";
import { goalAccent } from "./accent";
import { createStrings, type CreateText } from "./create-strings";
import { pickDateWheel } from "./date-wheel";
import { pickFolderSheet } from "./folder-picker";
import "./dialogs.css";
import "./create-form.css";

const creation = createDialog();

const main = document.querySelector("main")!;
const title = document.querySelector<HTMLInputElement>("#task-title")!;
const pickFolder = document.querySelector<HTMLButtonElement>("#pick-folder")!;
const folder = document.querySelector<HTMLElement>("#task-folder")!;
const start = document.querySelector<HTMLInputElement>("#task-start")!;
const due = document.querySelector<HTMLInputElement>("#task-due")!;
const pickStart = document.querySelector<HTMLButtonElement>("#pick-start")!;
const pickDue = document.querySelector<HTMLButtonElement>("#pick-due")!;
const goalDatesSwitch = document.querySelector<HTMLElement & { checked: boolean }>("#use-goal-dates")!;
const submitButton = document.querySelector<HTMLElement>("#create-submit")!;
const cancelButton = document.querySelector<HTMLElement>("#create-cancel")!;
const error = document.querySelector<HTMLElement>("#create-error")!;
const destinationText = document.querySelector<HTMLElement>("#create-destination")!;
const destinationName = document.querySelector<HTMLElement>("#create-destination-name")!;
const heroTile = document.querySelector<HTMLElement>("#create-goal-tile")!;
const heroGlyph = heroTile.querySelector("nt-glyph")!;
const dateRows = [start, due].map(control => control.closest<HTMLElement>(".field-row")!);

let t = createStrings.zh;
let language: "zh" | "en" = "zh";
let dark = false;
let layout: "narrow" | "wide" = "narrow";
let destination: Goal | undefined;
/** `undefined`: not chosen yet, `null`: the root, otherwise a folder ID. */
let folderId: string | null | undefined;
let folderName = "";
let useGoalDates = false;
let manualStart = "";
let manualDue = "";
let issue: CreateText | null = null;
let loading = true;
let submitting = false;
let blocked = false;
let saved = false;
let lastControl: HTMLElement = title;

const pad = (value: number) => String(value).padStart(2, "0");
function localDay() {
  const today = new Date();
  return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
}

function issueFor(value: unknown): CreateText {
  const code = codeOf(value);
  if (code === "folder_missing") return "folderMissing";
  if (code === "folder_archived") return "folderArchived";
  if (code === "folder_readonly") return "folderReadonly";
  if (code === "destination") return "destination";
  if (code === "pending" || code === "unfinished") return "pending";
  if (code === "binding") return "binding";
  if (code === "cleanup") return "cleanup";
  if (code === "rejected") return "rejected";
  const key = errorKey(value);
  return key === "unavailable" || key === "unfinished" ? "failed" : key;
}

function goalDatesAvailable() {
  return !!destination && !!destination.start && !!destination.due &&
    validDay(destination.start) && validDay(destination.due);
}

function folderLabel() {
  if (folderId === null) return t.rootFolder;
  if (folderId === undefined) return "";
  return folderName;
}

function render() {
  document.title = t.title;
  for (const node of main.querySelectorAll<HTMLElement>("[data-text]")) {
    const key = node.dataset.text as CreateText;
    node.textContent = t[key];
  }
  title.placeholder = t.titlePlaceholder;
  const chosen = folderLabel();
  pickFolder.setAttribute("aria-label", folderId === undefined ? t.chooseFolder : t.changeFolder);
  folder.textContent = chosen || t.chooseFolder;
  folder.classList.toggle("muted", !chosen);
  pickStart.setAttribute("aria-label", t.pickStart);
  pickDue.setAttribute("aria-label", t.pickDue);
  goalDatesSwitch.checked = useGoalDates;
  goalDatesSwitch.setAttribute("aria-label", t.useGoalDates);
  if (useGoalDates && destination && goalDatesAvailable()) {
    start.value = destination.start!;
    due.value = destination.due!;
  }
  const locked = useGoalDates;
  for (const row of dateRows) row.classList.toggle("is-locked", locked);
  submitButton.textContent = submitting ? t.creating : t.create;
  cancelButton.textContent = saved || blocked ? t.close : t.cancel;
  cancelButton.toggleAttribute("disabled", submitting);
  submitButton.hidden = saved || loading || blocked;
  const busy = submitting || saved || blocked || loading;
  for (const node of [submitButton, pickFolder, title, goalDatesSwitch]) {
    node.toggleAttribute("disabled", busy || (node === goalDatesSwitch && !goalDatesAvailable()));
  }
  for (const node of [start, due, pickStart, pickDue]) {
    node.toggleAttribute("disabled", busy || locked);
  }
  error.hidden = !issue && !saved && !loading;
  error.textContent = saved ? t.saved : loading ? t.loading : issue ? t[issue] : "";
}

function explain(control: HTMLElement) {
  lastControl = control;
  control.setAttribute("aria-invalid", "true");
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: "center" });
}

function clearIssue() {
  if (!issue || submitting || blocked) return;
  issue = null;
  main.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
  render();
}

async function load() {
  const args = dialogArgs();
  if (!args || typeof args !== "object" || Array.isArray(args) || !validId(args.goalId)) {
    loading = false;
    blocked = true;
    issue = "destination";
    render();
    return;
  }
  try {
    destination = await creation.destination(args.goalId);
    destinationName.textContent = destination.name;
    destinationText.hidden = false;
    heroGlyph.setAttribute("icon", destination.icon ?? "target");
    const accent = goalAccent(destination);
    if (accent) heroTile.style.setProperty("--goal-accent", accent);
    const today = localDay();
    start.value = today;
    due.value = destination.due === today ? today : nextDay(today);
  } catch (value) {
    issue = issueFor(value);
    blocked = true;
  } finally {
    loading = false;
    render();
    if (!issue) title.focus();
  }
}

// Invalidate older reads on a new choice or a rights change. No writes on data.
let folderRead = 0;
async function checkFolder(selected: string) {
  const read = ++folderRead;
  folderId = selected;
  folderName = "";
  render();
  try {
    const name = await creation.folder(selected);
    if (read !== folderRead) return;
    folderName = name;
    render();
  } catch (value) {
    if (read !== folderRead) return;
    folderId = undefined;
    if (!blocked && !submitting && !saved) issue = issueFor(value);
    render();
  }
}

async function chooseFolder() {
  if (submitting || saved || blocked || loading) return;
  clearIssue();
  try {
    const options = await creation.folders();
    const picked = await pickFolderSheet({
      folders: options.map(item => ({ id: item.id, name: item.name, path: item.path })),
      value: folderId,
      trigger: pickFolder,
      text: { title: t.folderTitle, root: t.rootFolder, cancel: t.cancel, empty: t.folderEmpty },
    });
    if (!picked) return;
    if (picked.id === null) {
      folderRead++;
      folderId = null;
      folderName = t.rootFolder;
      render();
      pickFolder.focus({ preventScroll: true });
      return;
    }
    await checkFolder(picked.id);
    if (issue) explain(pickFolder);
  } catch (value) {
    issue = issueFor(value);
    render();
    explain(pickFolder);
  }
}

function chooseDate(which: "start" | "due") {
  if (submitting || saved || blocked || loading || useGoalDates) return;
  clearIssue();
  const control = which === "start" ? start : due;
  const button = which === "start" ? pickStart : pickDue;
  void pickDateWheel({
    value: control.value,
    language,
    dark,
    layout,
    trigger: button,
    text: {
      title: which === "start" ? t.pickStart : t.pickDue,
      year: t.yearCol,
      month: t.monthCol,
      day: t.dayCol,
      cancel: t.cancel,
      confirm: t.confirm,
    },
  }).then(selected => {
    if (!selected) return;
    control.value = selected;
    clearIssue();
    render();
    control.focus();
  });
}

function toggleGoalDates() {
  const wanted = goalDatesSwitch.checked;
  if (wanted === useGoalDates) return;
  if (wanted && (submitting || saved || blocked || loading || !goalDatesAvailable())) {
    goalDatesSwitch.checked = useGoalDates;
    return;
  }
  clearIssue();
  if (wanted) {
    manualStart = start.value;
    manualDue = due.value;
    useGoalDates = true;
  } else {
    useGoalDates = false;
    start.value = manualStart;
    due.value = manualDue;
  }
  render();
}

async function submit() {
  if (loading || submitting || saved || blocked || !destination) return;
  clearIssue();
  const value = title.value.trim();
  const startDay = start.value.trim();
  const dueDay = due.value.trim();
  if (!value) {
    issue = "required";
    render();
    return explain(title);
  }
  if (folderId === undefined) {
    issue = "chooseFolderError";
    render();
    return explain(pickFolder);
  }
  if (!startDay) {
    issue = "startRequired";
    render();
    return explain(start);
  }
  if (!validDay(startDay)) {
    issue = "badDate";
    render();
    return explain(start);
  }
  if (!dueDay) {
    issue = "dueRequired";
    render();
    return explain(due);
  }
  if (!validDay(dueDay)) {
    issue = "badDate";
    render();
    return explain(due);
  }
  if (startDay > dueDay) {
    issue = "range";
    render();
    return explain(due);
  }
  submitting = true;
  render();
  try {
    await creation.submit({ goalId: destination.id, title: value, expected: destination,
      folderId, start: startDay, due: dueDay });
    saved = true;
    await ui.close(true);
  } catch (valueToHandle) {
    issue = issueFor(valueToHandle);
    blocked = ["pending", "binding", "cleanup", "destination", "conflict", "unsupported"].includes(issue);
    if (issue === "forbidden" || issue === "missing" || issue.startsWith("folder")) {
      folderRead++;
      folderId = undefined;
      folderName = "";
      lastControl = pickFolder;
    }
  } finally {
    submitting = false;
    render();
    if (issue && !blocked && !saved) lastControl.focus({ preventScroll: true });
    if (issue) error.scrollIntoView({ block: "nearest" });
  }
}

title.onfocus = () => { lastControl = title; };
for (const control of [start, due]) {
  control.onfocus = () => { lastControl = control; };
  control.oninput = () => clearIssue();
  const row = control.closest<HTMLElement>(".field-row")!;
  row.addEventListener("click", event => {
    const target = event.target as Element;
    if (useGoalDates || target === control || target.closest(".row-end")) return;
    event.preventDefault();
    chooseDate(control === start ? "start" : "due");
  });
}
pickFolder.onclick = () => void chooseFolder();
pickStart.onclick = () => chooseDate("start");
pickDue.onclick = () => chooseDate("due");
goalDatesSwitch.addEventListener("change", toggleGoalDates);
submitButton.onclick = () => void submit();
cancelButton.onclick = () => { if (!submitting) void ui.close(saved ? true : null); };
main.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && event.target === title) {
    event.preventDefault();
    void submit();
  }
});
connect(main, ({ language: nextLanguage, layout: nextLayout, theme }) => {
  language = nextLanguage;
  dark = theme.dark;
  layout = nextLayout === "wide" ? "wide" : "narrow";
  t = createStrings[language];
  render();
}, () => {
  if (typeof folderId === "string") void checkFolder(folderId);
});
window.addEventListener("pagehide", () => {
  folderRead++;
  folderName = folder.textContent = "";
});
void load();
