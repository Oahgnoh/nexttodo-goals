import { clearSkip, connect, errorKey, linkRequest, loadBoard, saveLink, setSkip, ui, unlink, type Board } from "./host";
import type { Link } from "./links";
import { same } from "./goals";
import { focusControl } from "./dom";
import { writeTaskBadge } from "./background-sync";
import { linkStrings, type LinkText } from "./link-strings";
import "./dialogs.css";
import "./link-form.css";

type Destination = Pick<Link, "goalId">;
const main = document.querySelector("main")!;
const node = (id: string) => document.getElementById(id)!;
const goal = document.querySelector<HTMLButtonElement>("#link-goal")!;
const goalName = document.querySelector<HTMLElement>("#link-goal-name")!;
const save = node("link-save"), remove = node("unlink"), cancel = node("link-cancel"), retry = node("link-retry");
const option = node("unlink-option"), confirmUnlink = node("unlink-confirm");
const deleteTask = document.querySelector<HTMLInputElement>("#delete-task")!;
const request = linkRequest();
let t = linkStrings.zh;
let board: Board | undefined;
let original: Link | undefined;
let goalId: string | undefined;
let destination: Destination | undefined;
let loadError: LinkText | undefined;
let issue: LinkText | undefined;
let reading: Promise<void> | undefined;
let dirty = false, pending = false, saved = false, choosing = false, mounted = true;
let confirming = false, nativeDeleted = false;
let releaseBack: (() => void) | undefined;
let lastControl: HTMLElement = goal;
let goalChoices: { value: string; label: string }[] = [];

async function publishBadge(taskId: string, name: string | null) {
  try { await writeTaskBadge(nt, taskId, name); }
  catch { /* Background reconciliation retries after throttles or access changes. */ }
}

function changed(current?: Link) {
  return !same(original, current);
}

// Only plugin-owned names go into confirmations. Bound each name so the second
// location cannot be truncated by the host.
function describe(data: Board, position: Destination, compact = false) {
  let name = data.goals.find(g => g.id === position.goalId)?.name ?? t.missingGoal;
  if (compact) {
    const chars = Array.from(name.replace(/\s+/g, " "));
    name = chars.length > 36 ? `${chars.slice(0, 24).join("")}…${chars.slice(-10).join("")}` : chars.join("");
  }
  return name;
}

function text(id: string, value = "") {
  const element = node(id);
  if (element.textContent !== value) element.textContent = value;
  if (element.hidden !== !value) element.hidden = !value;
}

function clearConfirmation() {
  confirming = deleteTask.checked = false;
  releaseBack?.();
  releaseBack = undefined;
}

function cancelConfirmation() {
  if (pending || !confirming) return;
  clearConfirmation();
  issue = undefined;
  render();
  focusControl(remove.hidden ? cancel : remove);
}

function render() {
  const cancelText = saved ? t.close : t.cancel, saveText = pending ? t.saving : t.save;
  if (cancel.textContent !== cancelText) cancel.textContent = cancelText;
  if (save.textContent !== saveText) save.textContent = saveText;
  cancel.toggleAttribute("disabled", pending);
  retry.toggleAttribute("disabled", pending);
  destination = undefined;
  goalChoices = [];
  // Never hide and re-enable a focused row just to paint the same snapshot.
  const failure = !request ? "invalidRequest" : loadError ?? (board?.invalidLinks.has(request.taskId) ? "invalidLink" : undefined);
  if (!request || saved || failure || !board || goalId === undefined) {
    clearConfirmation();
    option.hidden = confirmUnlink.hidden = true;
    node("link-current").hidden = node("link-fields").hidden = save.hidden = remove.hidden = true;
    goalName.textContent = "";
    goal.disabled = true;
    retry.hidden = !loadError || saved;
    text("link-task");
    text("link-help");
    text("link-error", !saved && failure ? t[failure] : "");
    text("link-notice", saved ? t.saved : nativeDeleted ? t.deletedNotice : failure ? "" : t.loading);
    return;
  }

  const data = board;
  const { taskId } = request;
  const deleted = data.deleted.has(taskId);
  const task = data.readError || deleted ? undefined : data.tasks.get(taskId);
  text("link-task", task ? task.title.trim() || t.untitled : "");
  const current = data.links.get(taskId);
  const stale = changed(current);
  const old = current && data.goals.find(g => g.id === current.goalId);
  node("link-current").hidden = false;
  text("current-link", current ? describe(data, current) : t.unlinked);
  node("link-frozen").hidden = !old?.summary;
  remove.hidden = !current || confirming;
  remove.toggleAttribute("disabled", pending || stale);
  const choices = data.goals.filter(g => !g.summary && !data.incomplete.has(g.id));
  const warning = stale ? "conflict" : issue;
  retry.hidden = !(warning === "conflict" || warning === "missing" || (!task && !deleted && !nativeDeleted));
  text("link-error", warning ? t[warning] : "");
  if (confirming) {
    node("link-fields").hidden = save.hidden = node("link-frozen").hidden = true;
    text("link-notice", nativeDeleted ? t.deletedNotice : t.unlinkPrompt);
    option.hidden = !task || !!task.restricted || stale || nativeDeleted;
    text("delete-task-label", task?.repeating ? t.alsoDeleteRepeat : t.alsoDelete);
    deleteTask.disabled = pending;
    if (option.hidden) deleteTask.checked = false;
    confirmUnlink.hidden = false;
    confirmUnlink.toggleAttribute("disabled", pending || stale || !current);
    if (deleteTask.checked) confirmUnlink.setAttribute("variant", "danger");
    else confirmUnlink.removeAttribute("variant");
    confirmUnlink.textContent = deleteTask.checked ? t.deleteBoth : t.unlinkOnly;
    text("link-help", deleteTask.checked ? (task?.repeating ? t.deleteRepeat : t.deleteHelp) :
      !task || nativeDeleted ? t.unlinkMissing : t.unlinkHelp);
    return;
  }
  option.hidden = confirmUnlink.hidden = true;
  node("link-fields").hidden = !task || !choices.length;
  if (!task || !choices.length) {
    goal.disabled = save.hidden = true;
    goalName.textContent = "";
    text("link-help");
    return text("link-notice", nativeDeleted ? t.deletedNotice : task ? t.noGoals : deleted ? t.deleted : t.unavailable);
  }
  text("link-notice", current && !old ? t.staleLocation : "");
  const owner = choices.find(g => g.id === goalId);
  goalChoices = choices.map(g => ({ value: g.id, label: g.status === "paused" ? `${g.name} · ${t.paused}` : g.name }));
  const label = owner ? describe(data, { goalId: owner.id }) : t.choose;
  if (goalName.textContent !== label) goalName.textContent = label;
  goalName.classList.toggle("muted", !owner);
  goal.setAttribute("aria-label", owner ? `${t.goal}: ${label}` : t.choose);
  goal.disabled = pending;
  save.hidden = !owner;
  if (!owner) {
    text("link-help");
    if (goalId && !warning) text("link-error", t.missing);
    return;
  }
  text("link-help", task.repeating ? t.repeatHelp : task.status === "dropped" ? t.droppedHelp : t.countHelp);
  destination = { goalId };
  save.toggleAttribute("disabled", pending || stale);
}

// A data event may arrive while a read, a confirmation or our own write is in
// flight. Only apply the newest read; never silently replace the editing base.
function refresh() {
  if (!request || saved || !mounted) return;
  dirty = true;
  return reading ??= read(request);
}

async function read(request: NonNullable<ReturnType<typeof linkRequest>>) {
  while (dirty) {
    dirty = false;
    try {
      const next = await loadBoard(request.taskId);
      if (!mounted) break;
      if (dirty) continue;
      // Never carry destructive consent across a change of task or access.
      if (!pending && confirming && deleteTask.checked && !same(board?.tasks.get(request.taskId), next.tasks.get(request.taskId))) {
        clearConfirmation();
        issue = "conflict";
      }
      board = next;
      if (next.tasks.has(request.taskId) && (issue === "unavailable" || issue === "forbidden")) issue = undefined;
      loadError = undefined;
      if (goalId === undefined) {
        original = next.links.get(request.taskId);
        const prior = next.goals.find(g => g.id === original?.goalId);
        goalId = request.goalId ?? (prior && !prior.summary ? prior.id : "");
      }
    } catch (error) {
      board = undefined;
      loadError = errorKey(error);
    }
  }
  reading = undefined;
  if (mounted) render();
}

async function submit(unlinking: boolean) {
  // Wait for revalidation instead of flashing disabled buttons on every data event.
  const deleting = unlinking && deleteTask.checked;
  if (reading) await reading;
  if (!mounted || !request || pending || reading || saved || unlinking !== confirming) return;
  if (deleting !== (unlinking && deleteTask.checked)) return;
  if (!board || (unlinking ? !original : !destination)) return;
  const before = original, after = destination;
  const current = board.links.get(request.taskId);
  if (board.invalidLinks.has(request.taskId) || changed(current)) return;
  const data = board;
  pending = true;
  issue = undefined;
  render();
  try {
    if (unlinking && before) {
      const task = data.tasks.get(request.taskId);
      if (deleting && (!task || task.restricted || nativeDeleted)) { issue = "conflict"; return; }
      // Exclude before unlinking so an interrupted operation cannot be undone
      // by the next automatic reconciliation pass.
      if (!deleting && !nativeDeleted) await setSkip(request.taskId);
      await unlink(before, deleting && task ? { task, apply: async ops => {
        await nt.apply(ops);
        nativeDeleted = true;
      } } : undefined);
      await publishBadge(request.taskId, null);
    } else if (after && (!before || before.goalId !== after.goalId)) {
      const owner = data.goals.find(g => g.id === after.goalId);
      const task = data.tasks.get(request.taskId);
      if (!owner || !task) { issue = "conflict"; return; }
      if (before && !await ui.confirm(t.movePrompt(describe(data, before, true), describe(data, after, true)))) return;
      if (!same(after, destination) || !board || changed(board.links.get(request.taskId))) { issue = "conflict"; return; }
      await saveLink({ version: 2, taskId: request.taskId, goalId: after.goalId, role: "count", linkedAt: Date.now() }, before,
        { parent: owner, task });
      await clearSkip(request.taskId);
      await publishBadge(request.taskId, owner.name);
    }
    saved = true;
    await ui.close(true);
  } catch (error) {
    const key = errorKey(error);
    if (unlinking && (deleting || nativeDeleted) && !saved) {
      deleteTask.checked = false;
      issue = nativeDeleted ? "cleanupLink" : key === "conflict" ? key : "deleteFailed";
      await refresh();
      return;
    }
    // A permission change may first be detected by the write-time recheck.
    if (key === "unavailable" || key === "forbidden") board?.tasks.clear();
    issue = key === "failed" ? "saveFailed" : key;
    if (issue === "conflict") await refresh();
  } finally {
    pending = false;
    render();
    if (issue && !saved) {
      focusControl(confirming ? cancel : lastControl);
      node("link-error").scrollIntoView({ block: "nearest" });
    }
  }
}

goal.onfocus = () => { lastControl = goal; };
goal.onclick = async () => {
  if (reading) await reading;
  if (!mounted || pending || saved || reading || choosing || !goalChoices.length) return;
  choosing = true;
  lastControl = goal;
  try {
    const picked = await ui.choose(goalChoices, { at: goal, ...(goalId ? { value: goalId } : {}) });
    if (!picked || picked === goalId || saved || pending) return;
    goalId = picked;
    issue = undefined;
    render();
  } catch (error) {
    issue = errorKey(error);
    render();
  } finally {
    choosing = false;
  }
};
save.onclick = () => void submit(false);
remove.onclick = () => {
  if (!original || pending || saved || choosing || remove.hasAttribute("disabled")) return;
  issue = undefined;
  confirming = true;
  deleteTask.checked = false;
  releaseBack = ui.onBack(() => {
    releaseBack = undefined;
    cancelConfirmation();
  });
  render();
  focusControl(option.hidden ? cancel : deleteTask, { preventScroll: false });
};
deleteTask.onchange = render;
confirmUnlink.onclick = () => void submit(true);
retry.onclick = () => {
  if (!request || pending || reading) return;
  clearConfirmation();
  if (board && (issue === "conflict" || changed(board.links.get(request.taskId)))) {
    goalId = undefined;
    nativeDeleted = false;
  }
  issue = undefined;
  void refresh();
};
cancel.onclick = async () => {
  if (pending) return;
  if (confirming) return cancelConfirmation();
  try { await ui.close(saved ? true : null); }
  catch (error) { issue = errorKey(error); render(); }
};
window.addEventListener("pagehide", () => {
  mounted = dirty = false;
  clearConfirmation();
  board?.tasks.clear();
  text("link-task");
});
window.addEventListener("pageshow", () => { mounted = true; });
connect(main, ({ language }) => {
  t = linkStrings[language];
  document.title = t.title;
  for (const label of main.querySelectorAll<HTMLElement>("[data-text]")) label.textContent = t[label.dataset.text as LinkText];
  render();
}, refresh);
