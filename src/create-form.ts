import { connect, createDialog, dialogArgs, errorKey, ui } from "./host";
import { validId } from "./links";
import { validDay, type Goal } from "./goals";
import { codeOf } from "./creation";
import { goalAccent } from "./accent";
import { createStrings, type CreateText } from "./create-strings";
import { pickDateWheel } from "./date-wheel";
import "./dialogs.css";
import "./create-form.css";

const creation = createDialog();

const main = document.querySelector("main")!;
const title = document.querySelector<HTMLInputElement>("#task-title")!;
const pickFolder = document.querySelector<HTMLButtonElement>("#pick-folder")!;
const folder = document.querySelector<HTMLElement>("#task-folder")!;
const due = document.querySelector<HTMLInputElement>("#task-due")!;
const pickDue = document.querySelector<HTMLButtonElement>("#pick-due")!;
const clearDue = document.querySelector<HTMLButtonElement>("#clear-due")!;
const submitButton = document.querySelector<HTMLElement>("#create-submit")!;
const cancelButton = document.querySelector<HTMLElement>("#create-cancel")!;
const error = document.querySelector<HTMLElement>("#create-error")!;
const destinationText = document.querySelector<HTMLElement>("#create-destination")!;
const destinationName = document.querySelector<HTMLElement>("#create-destination-name")!;
const heroTile = document.querySelector<HTMLElement>("#create-goal-tile")!;
const heroGlyph = heroTile.querySelector("nt-glyph")!;

let t = createStrings.zh;
let language: "zh" | "en" = "zh";
let dark = false;
let layout: "narrow" | "wide" = "narrow";
let destination: Goal | undefined;
let folderId: string | undefined;
let folderName = "";
let issue: CreateText | null = null;
let loading = true;
let submitting = false;
let blocked = false;
let saved = false;
let lastControl: HTMLElement = title;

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

function render() {
  document.title = t.title;
  for (const node of main.querySelectorAll<HTMLElement>("[data-text]")) {
    const key = node.dataset.text as CreateText;
    node.textContent = t[key];
  }
  title.placeholder = t.titlePlaceholder;
  pickFolder.setAttribute("aria-label", folderName ? t.changeFolder : t.chooseFolder);
  folder.textContent = folderName || t.chooseFolder;
  folder.classList.toggle("muted", !folderName);
  pickDue.setAttribute("aria-label", t.pickDue);
  clearDue.setAttribute("aria-label", t.clearDue);
  clearDue.hidden = !due.value.trim();
  submitButton.textContent = submitting ? t.creating : t.create;
  cancelButton.textContent = saved || blocked ? t.close : t.cancel;
  cancelButton.toggleAttribute("disabled", submitting);
  submitButton.hidden = saved || loading || blocked;
  for (const node of [submitButton, pickFolder, pickDue, clearDue, title, due]) {
    node.toggleAttribute("disabled", submitting || saved || blocked || loading);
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
  if (submitting || saved || blocked) return;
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

function chooseDue() {
  if (submitting || saved || blocked) return;
  clearIssue();
  void pickDateWheel({
    value: due.value,
    language,
    dark,
    layout,
    trigger: pickDue,
    text: {
      title: t.pickDue,
      year: t.yearCol,
      month: t.monthCol,
      day: t.dayCol,
      cancel: t.cancel,
      confirm: t.confirm,
    },
  }).then(selected => {
    if (!selected) return;
    due.value = selected;
    clearIssue();
    render();
    due.focus();
  });
}

async function submit() {
  if (loading || submitting || saved || blocked || !destination) return;
  clearIssue();
  const value = title.value.trim();
  const date = due.value.trim() || null;
  if (!value) {
    issue = "required";
    render();
    return explain(title);
  }
  if (!folderId) {
    issue = "chooseFolderError";
    render();
    return explain(pickFolder);
  }
  if (!validDay(date)) {
    issue = "badDate";
    render();
    return explain(due);
  }
  submitting = true;
  render();
  try {
    await creation.submit({ goalId: destination.id, title: value, expected: destination,
      folderId, due: date });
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
due.onfocus = () => { lastControl = due; };
title.oninput = clearIssue;
due.oninput = () => { clearIssue(); render(); };
pickFolder.onclick = () => void chooseFolder();
pickDue.onclick = () => void chooseDue();
// Tap the row itself like the Countdown date row; the date text stays editable.
due.closest(".field-row")!.addEventListener("click", event => {
  const target = event.target as Element;
  if (target === due || target.closest(".row-end")) return;
  event.preventDefault();
  void chooseDue();
});
clearDue.onclick = () => { if (!submitting && !saved && !blocked) { clearIssue(); due.value = ""; due.focus(); } };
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
  if (folderId) void checkFolder(folderId);
});
window.addEventListener("pagehide", () => {
  folderRead++;
  folderName = folder.textContent = "";
});
void load();
