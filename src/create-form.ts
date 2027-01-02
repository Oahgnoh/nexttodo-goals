import { connect, createDialog, dialogArgs, errorKey, ui } from "./host";
import { validId } from "./links";
import { validDay, type Goal } from "./goals";
import { nextDay } from "./periods";
import { codeOf } from "./creation";
import { goalAccent } from "./accent";
import { createStrings, type CreateText } from "./create-strings";
import { pickDateWheel } from "./date-wheel";
import { formatDayLabel } from "./date-label";
import "./dialogs.css";
import "./create-form.css";

const creation = createDialog();

const main = document.querySelector("main")!;
const title = document.querySelector<HTMLInputElement>("#task-title")!;
const pickFolder = document.querySelector<HTMLButtonElement>("#pick-folder")!;
const clearFolder = document.querySelector<HTMLButtonElement>("#clear-folder")!;
const folderFields = document.querySelector<HTMLElement>("#folder-fields")!;
const folder = document.querySelector<HTMLElement>("#task-folder")!;
const start = document.querySelector<HTMLElement>("#task-start")!;
const due = document.querySelector<HTMLElement>("#task-due")!;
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
/** null is the root folder; a string is a chosen folder ID. */
let folderId: string | null = null;
let folderName = "";
let pendingFolder: string | null = null;
let useGoalDates = false;
let startDay = "";
let dueDay = "";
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

function render() {
  if (!loading) main.removeAttribute("aria-busy");
  document.title = t.title;
  for (const node of main.querySelectorAll<HTMLElement>("[data-text]")) {
    const key = node.dataset.text as CreateText;
    node.textContent = t[key];
  }
  title.placeholder = t.titlePlaceholder;
  const atRoot = folderId === null;
  const folderText = atRoot ? t.rootFolder : folderName || t.folderLoading;
  pickFolder.setAttribute("aria-label", atRoot ? t.chooseFolder : t.changeFolder);
  if (folder.textContent !== folderText) folder.textContent = folderText;
  folder.classList.toggle("muted", !atRoot && !folderName);
  clearFolder.hidden = atRoot;
  clearFolder.setAttribute("aria-label", t.clearFolder);
  folderFields.classList.toggle("has-folder", !atRoot);
  goalDatesSwitch.checked = useGoalDates;
  goalDatesSwitch.setAttribute("aria-label", t.useGoalDates);
  const available = goalDatesAvailable();
  const usingGoal = useGoalDates && available;
  const shownStart = usingGoal ? destination!.start! : startDay;
  const shownDue = usingGoal ? destination!.due! : dueDay;
  start.textContent = shownStart ? formatDayLabel(shownStart, language) : "";
  due.textContent = shownDue ? formatDayLabel(shownDue, language) : "";
  start.dataset.placeholder = t.dateUnset;
  due.dataset.placeholder = t.dateUnset;
  const locked = useGoalDates;
  for (const row of dateRows) row.classList.toggle("is-locked", locked);
  submitButton.textContent = submitting ? t.creating : t.create;
  cancelButton.textContent = saved || blocked ? t.close : t.cancel;
  cancelButton.toggleAttribute("disabled", submitting);
  submitButton.hidden = saved || loading || blocked;
  const busy = submitting || saved || blocked || loading;
  submitButton.toggleAttribute("disabled", busy || pendingFolder !== null);
  for (const node of [pickFolder, clearFolder, title, goalDatesSwitch]) {
    node.toggleAttribute("disabled", busy || (node === goalDatesSwitch && !available));
  }
  for (const node of [pickStart, pickDue]) {
    node.toggleAttribute("disabled", busy || locked);
  }
  for (const node of [start, due]) {
    if (busy || locked) node.setAttribute("aria-disabled", "true");
    else node.removeAttribute("aria-disabled");
  }
  error.hidden = !issue && !saved;
  error.textContent = saved ? t.saved : issue ? t[issue] : "";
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
    startDay = today;
    dueDay = destination.due === today ? today : nextDay(today);
  } catch (value) {
    issue = issueFor(value);
    blocked = true;
  } finally {
    loading = false;
    render();
    if (!issue && document.activeElement === document.body) title.focus({ preventScroll: true });
  }
}

// Keep the last validated row intact until the new ID and name can be shown
// together. A data event during a pick must recheck the pick, not the old ID.
let folderRead = 0;
async function checkFolder(selected: string) {
  const read = ++folderRead;
  if (pendingFolder !== null || selected !== folderId) {
    pendingFolder = selected;
    submitButton.toggleAttribute("disabled", true);
  }
  try {
    const name = await creation.folder(selected);
    if (read !== folderRead) return;
    if (pendingFolder === null && name === folderName) return;
    pendingFolder = null;
    folderId = selected;
    folderName = name;
    render();
  } catch (value) {
    if (read !== folderRead) return;
    // Falling back to the default root keeps the dialog usable after a stale pick.
    pendingFolder = null;
    folderId = null;
    folderName = "";
    if (!blocked && !submitting && !saved) issue = issueFor(value);
    render();
  }
}

async function chooseFolder() {
  if (submitting || saved || blocked || loading) return;
  clearIssue();
  try {
    const selected = await ui.pickFolder();
    if (!selected) return;
    await checkFolder(selected);
    if (issue) explain(pickFolder);
  } catch (value) {
    issue = issueFor(value);
    render();
    explain(pickFolder);
  }
}

function clearFolderChoice() {
  if (submitting || saved || blocked || loading) return;
  folderRead++;
  pendingFolder = null;
  folderId = null;
  folderName = "";
  clearIssue();
  render();
  pickFolder.focus({ preventScroll: true });
}

function chooseDate(which: "start" | "due") {
  if (submitting || saved || blocked || loading || useGoalDates) return;
  clearIssue();
  const button = which === "start" ? pickStart : pickDue;
  void pickDateWheel({
    value: which === "start" ? startDay : dueDay,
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
    if (which === "start") startDay = selected;
    else dueDay = selected;
    clearIssue();
    render();
  });
}

// The row only holds the switch: the host switch flips itself and reports the
// new state with change, while the row and its label stay inert.
function setGoalDates(next: boolean) {
  if (next === useGoalDates) {
    goalDatesSwitch.checked = useGoalDates;
    return;
  }
  if (next && (submitting || saved || blocked || loading || !goalDatesAvailable())) {
    goalDatesSwitch.checked = useGoalDates;
    return;
  }
  clearIssue();
  useGoalDates = next;
  render();
}

async function submit() {
  if (loading || submitting || saved || blocked || pendingFolder !== null || !destination) return;
  clearIssue();
  const value = title.value.trim();
  const usingGoal = useGoalDates && goalDatesAvailable();
  const chosenStart = usingGoal ? destination.start! : startDay;
  const chosenDue = usingGoal ? destination.due! : dueDay;
  if (!value) {
    issue = "required";
    render();
    return explain(title);
  }
  if (!chosenStart) {
    issue = "startRequired";
    render();
    return explain(pickStart);
  }
  if (!validDay(chosenStart)) {
    issue = "badDate";
    render();
    return explain(pickStart);
  }
  if (!chosenDue) {
    issue = "dueRequired";
    render();
    return explain(pickDue);
  }
  if (!validDay(chosenDue)) {
    issue = "badDate";
    render();
    return explain(pickDue);
  }
  if (chosenStart > chosenDue) {
    issue = "range";
    render();
    return explain(pickDue);
  }
  submitting = true;
  render();
  try {
    await creation.submit({ goalId: destination.id, title: value, expected: destination,
      folderId, start: chosenStart, due: chosenDue });
    saved = true;
    await ui.close(true);
  } catch (valueToHandle) {
    issue = issueFor(valueToHandle);
    blocked = ["pending", "binding", "cleanup", "destination", "conflict", "unsupported"].includes(issue);
    if (issue === "forbidden" || issue === "missing" || issue.startsWith("folder")) {
      folderRead++;
      folderId = null;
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
for (const button of [pickFolder, clearFolder, pickStart, pickDue]) {
  button.addEventListener("focus", () => { lastControl = button; });
}
pickFolder.onclick = () => void chooseFolder();
clearFolder.onclick = clearFolderChoice;
pickStart.onclick = () => chooseDate("start");
pickDue.onclick = () => chooseDate("due");
goalDatesSwitch.addEventListener("change", () => setGoalDates(goalDatesSwitch.checked));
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
  const selected = pendingFolder ?? folderId;
  if (selected !== null) void checkFolder(selected);
});
window.addEventListener("pagehide", () => {
  folderRead++;
  pendingFolder = null;
  folderName = "";
  folder.textContent = "";
});
void load();
