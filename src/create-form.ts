import { connect, createDialog, dialogArgs, errorKey, loadBoard, ui, type Board } from "./host";
import { TaskGuide } from "./task-guide";
import { validDay } from "./goals";
import { codeOf } from "./creation";
import { createStrings, type CreateText } from "./create-strings";
import "./style.css";
import "./create-form.css";

const creation = createDialog();
type Request = { goalId: string; resultId: string | null };
type Destination = Awaited<ReturnType<typeof creation.destination>>;
type Select = HTMLElement & { value: string };

const main = document.querySelector("main")!;
const title = document.querySelector<HTMLInputElement>("#task-title")!;
const pickFolder = document.querySelector<HTMLElement>("#pick-folder")!;
const folder = document.querySelector<HTMLElement>("#task-folder")!;
const role = document.querySelector<Select>("#task-role")!;
const roleLabel = main.querySelector<HTMLElement>('label[for="task-role"]');
const roleHelp = document.querySelector<HTMLElement>("#role-help")!;
const due = document.querySelector<HTMLInputElement>("#task-due")!;
const pickDue = document.querySelector<HTMLElement>("#pick-due")!;
const clearDue = document.querySelector<HTMLElement>("#clear-due")!;
const submitButton = document.querySelector<HTMLElement>("#create-submit")!;
const cancelButton = document.querySelector<HTMLElement>("#create-cancel")!;
const error = document.querySelector<HTMLElement>("#create-error")!;
const destinationText = document.querySelector<HTMLElement>("#create-destination")!;
const guide = new TaskGuide(roleHelp, render);
let source: Board | undefined;
let generation = 0;

async function refreshLinks() {
  if (!destination || destination.parent.progress || saved || blocked || submitting || guide.partial) return;
  const read = ++generation;
  source = undefined;
  guide.hide();
  try {
    const board = await loadBoard();
    if (read === generation) source = board;
  } catch (e) { if (read === generation) issue = issueFor(e); }
  if (read === generation) render();
}

let t = createStrings.zh;
let request: Request | null = null;
let destination: Destination | undefined;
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
  return key === "linked" || key === "unavailable" || key === "unfinished" ? "failed" : key;
}

function requestFor(value: ReturnType<typeof dialogArgs>): Request | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { goalId, resultId } = value as Record<string, unknown>;
  if (typeof goalId !== "string" || !goalId.trim()) return null;
  if (resultId !== null && typeof resultId !== "string") return null;
  return { goalId, resultId: resultId as string | null };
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
  role.setAttribute("aria-label", t.role);
  submitButton.textContent = submitting ? t.creating : t.create;
  cancelButton.textContent = saved || blocked ? t.close : t.cancel;
  cancelButton.toggleAttribute("disabled", submitting);
  submitButton.hidden = saved || loading || blocked;
  for (const node of [submitButton, pickFolder, pickDue, clearDue, title, role, due]) {
    node.toggleAttribute("disabled", submitting || saved || blocked || loading);
  }
  const kind = destination?.result?.progress.kind ?? destination?.parent.progress?.kind;
  role.hidden = !destination?.countable;
  if (roleLabel) roleLabel.hidden = role.hidden;
  role.toggleAttribute("disabled", role.hidden || submitting || saved || blocked || loading);
  if (role.hidden) role.value = "action";
  roleHelp.hidden = !kind;
  roleHelp.textContent = kind === "frequency" ? t.repeat : kind === "results" ? t.root : kind === "milestone" ? t.manual :
    destination?.countable ? t.roleHelp : t.actionOnly;
  document.getElementById("create-fields")!.hidden = guide.partial;
  if (guide.partial) {
    guide.explain();
    submitButton.hidden = false;
    submitButton.textContent = submitting ? t.saving : guide.retryLabel;
    cancelButton.textContent = t.close;
  } else if (!kind && destination && !blocked && !saved) {
    if (source) guide.show(destination.parent, source, submitting || loading, "new");
    submitButton.toggleAttribute("disabled", submitting || loading || !source || !guide.choice);
  } else guide.hide();
  error.hidden = guide.partial || (!issue && !saved && !loading);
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
  request = requestFor(dialogArgs());
  if (!request) {
    loading = false;
    blocked = true;
    issue = "destination";
    render();
    return;
  }
  try {
    destination = await creation.destination(request.goalId, request.resultId);
    const label = [destination.parent.name, destination.result?.title].filter(Boolean).join(" · ");
    destinationText.textContent = label;
    destinationText.hidden = !label;
    role.value = destination.countable ? "count" : "action";
    await refreshLinks();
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

async function chooseDue() {
  if (submitting || saved || blocked) return;
  clearIssue();
  try {
    const selected = await ui.pickDate();
    if (selected) due.value = selected;
    due.focus();
  } catch (value) {
    issue = issueFor(value);
    render();
    explain(pickDue);
  }
}

async function submit() {
  if (loading || submitting || saved || blocked || !request) return;
  if (guide.partial) {
    submitting = true;
    render();
    try { await guide.retry(); saved = true; await ui.close(true); }
    catch (e) { issue = issueFor(e); }
    finally { submitting = false; render(); }
    return;
  }
  if (!destination || (!destination.parent.progress && (!source || !guide.choice))) return guide.focus();
  clearIssue();
  const value = title.value.trim();
  if (!value) {
    issue = "required";
    lastControl = title;
    render();
    explain(title);
    return;
  }
  if (!folderId) {
    issue = "chooseFolderError";
    lastControl = pickFolder;
    render();
    explain(pickFolder);
    return;
  }
  if (!validDay(due.value.trim() || null)) {
    issue = "badDate";
    lastControl = due;
    render();
    explain(due);
    return;
  }
  submitting = true;
  issue = null;
  const folder = folderId;
  render();
  try {
    const setup = !destination.parent.progress && guide.choice === "count" ? guide.prepare() : undefined;
    if (setup) await setup().verify();
    // The journal first links a legal action. Once the host has committed,
    // continuation is storage-only, even on a failure of the very first link.
    await creation.submit({ goalId: request.goalId, resultId: request.resultId, title: value, expected: destination,
      folderId: folder, due: due.value.trim() || null, role: destination.countable && role.value === "count" ? "count" : "action" },
      setup && ((link, finish) => guide.commit(setup({ previous: link, task: { id: link.taskId, folderId: folder, title: value,
        status: "ready", repeating: false, due: null, start: null } }), finish)));
    saved = true;
    await ui.close(true);
  } catch (valueToHandle) {
    issue = issueFor(valueToHandle);
    blocked = !guide.partial && ["pending", "binding", "cleanup", "destination", "conflict", "unsupported"].includes(issue);
    if (guide.partial) issue = null;
    if (issue === "forbidden" || issue === "missing" || issue?.startsWith("folder")) {
      folderRead++;
      folderId = undefined;
      folderName = "";
      lastControl = pickFolder;
    }
  } finally {
    submitting = false;
    if (!saved && !guide.partial) await refreshLinks();
    render();
    if (issue && !blocked && !saved) lastControl.focus({ preventScroll: true });
    if (issue) error.scrollIntoView({ block: "nearest" });
  }
}

title.onfocus = () => { lastControl = title; };
role.addEventListener("focusin", () => { lastControl = role; });
due.onfocus = () => { lastControl = due; };
title.oninput = clearIssue;
due.oninput = clearIssue;
pickFolder.onclick = () => void chooseFolder();
pickFolder.setAttribute("tabindex", "-1");
pickFolder.addEventListener("keydown", event => {
  if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  pickFolder.click();
});
pickDue.onclick = () => void chooseDue();
clearDue.onclick = () => { if (!submitting && !saved && !blocked) { clearIssue(); due.value = ""; due.focus(); } };
submitButton.onclick = () => void submit();
cancelButton.onclick = () => { if (!submitting) void ui.close(saved ? true : null); };
main.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && event.target === title) {
    event.preventDefault();
    void submit();
  }
});
connect(main, ({ language }) => { t = createStrings[language]; render(); }, () => {
  if (folderId) void checkFolder(folderId);
  void refreshLinks();
});
window.addEventListener("pagehide", () => {
  generation++;
  source = undefined;
  guide.hide();
  folderRead++;
  folderName = folder.textContent = "";
});
void load();
