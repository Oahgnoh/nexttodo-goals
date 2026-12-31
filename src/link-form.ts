import { connect, errorKey, linkRequest, loadBoard, saveLink, ui, unlink, type Board } from "./host";
import { canCount, type Link } from "./links";
import { same } from "./goals";
import { linkStrings, type LinkText } from "./link-strings";
import type { NtSelect } from "./dom";
import "./style.css";
import "./link-form.css";

type Destination = Pick<Link, "goalId" | "role">;
const main = document.querySelector("main")!;
const node = (id: string) => document.getElementById(id)!;
const goal = document.querySelector<HTMLSelectElement>("#link-goal")!;
const role = document.querySelector<NtSelect>("#link-role")!;
const save = node("link-save"), remove = node("unlink"), cancel = node("link-cancel"), retry = node("link-retry");
const request = linkRequest();
let t = linkStrings.zh;
let board: Board | undefined;
let original: Link | undefined;
let goalId: string | undefined;
let destination: Destination | undefined;
const roles = new Map<string, Link["role"]>();
let loadError: LinkText | undefined;
let issue: LinkText | undefined;
let reading = false, dirty = false, pending = false, saved = false;
let lastControl: HTMLElement = goal;

function changed(current?: Link) {
  return !same(original, current);
}

// Only plugin-owned names go into confirmations. Bound each name separately so
// neither the role nor the second location can be truncated by the host.
function describe(data: Board, position: Destination, compact = false) {
  let name = data.goals.find(g => g.id === position.goalId)?.name ?? t.missingGoal;
  if (compact) {
    const chars = Array.from(name.replace(/\s+/g, " "));
    name = chars.length > 36 ? `${chars.slice(0, 24).join("")}…${chars.slice(-10).join("")}` : chars.join("");
  }
  return `${name} · ${t[position.role]}`;
}

function text(id: string, value = "") {
  const element = node(id);
  element.textContent = value;
  element.hidden = !value;
}

function showRole(show: boolean) {
  role.hidden = main.querySelector<HTMLLabelElement>('label[for="link-role"]')!.hidden = !show;
}

function render() {
  document.title = t.title;
  for (const label of main.querySelectorAll<HTMLElement>("[data-text]")) label.textContent = t[label.dataset.text as LinkText];
  cancel.textContent = saved ? t.close : t.cancel;
  save.textContent = pending ? t.saving : t.save;
  destination = undefined;
  node("link-current").hidden = node("link-fields").hidden = save.hidden = remove.hidden = retry.hidden = true;
  text("link-task");
  text("link-notice");
  text("link-error");
  cancel.toggleAttribute("disabled", pending);
  if (saved) return text("link-notice", t.saved);
  if (!request) return text("link-error", t.invalidRequest);
  if (loadError) {
    retry.hidden = false;
    retry.toggleAttribute("disabled", reading || pending);
    return text("link-error", t[loadError]);
  }
  if (!board || goalId === undefined) return text("link-notice", t.loading);

  const data = board;
  const { taskId } = request;
  const deleted = data.deleted.has(taskId);
  const task = data.readError || deleted ? undefined : data.tasks.get(taskId);
  if (task && !reading) text("link-task", task.title.trim() || t.untitled);
  const current = data.links.get(taskId);
  if (data.invalidLinks.has(taskId)) return text("link-error", t.invalidLink);
  const stale = changed(current);
  const old = current && data.goals.find(g => g.id === current.goalId);
  node("link-current").hidden = false;
  text("current-link", current ? describe(data, current) : t.unlinked);
  node("link-frozen").hidden = !old?.summary;
  remove.hidden = !current;
  remove.toggleAttribute("disabled", pending || stale || reading);
  const choices = data.goals.filter(g => g.archivedAt === null && g.status !== "completed" && !data.incomplete.has(g.id));
  const warning = stale ? "conflict" : issue;
  retry.hidden = !(warning === "conflict" || warning === "missing" || (!task && !deleted));
  retry.toggleAttribute("disabled", reading || pending);
  if (warning) text("link-error", t[warning]);
  if (!task) return text("link-notice", deleted ? t.deleted : t.unavailable);
  if (!choices.length) return text("link-notice", t.noGoals);
  if (current && !old) text("link-notice", t.staleLocation);

  node("link-fields").hidden = false;
  const owner = choices.find(g => g.id === goalId);
  goal.replaceChildren(new Option(t.choose, ""), ...choices.map(g =>
    new Option(g.status === "paused" ? `${g.name} · ${t.paused}` : g.name, g.id)));
  goal.value = owner ? goalId : "";
  goal.disabled = pending;
  node("link-preview").hidden = !owner;
  text("link-help");
  if (!owner) {
    showRole(false);
    if (goalId && !warning) text("link-error", t.missing);
    return;
  }
  const countable = canCount(owner, task) && (task.status !== "dropped" ||
    (original?.role === "count" && original.goalId === goalId));
  showRole(countable);
  role.replaceChildren(new Option(t.action, "action"));
  if (countable) role.prepend(new Option(t.count, "count"));
  const selected = countable ? roles.get(goalId) ?? "count" : "action";
  role.value = selected;
  role.setAttribute("aria-label", t.role);
  role.toggleAttribute("disabled", pending || !countable);
  text("link-help", task.repeating ? t.repeatHelp : task.status === "dropped" ? t.droppedHelp : t.countHelp);
  destination = { goalId, role: selected };
  text("next-link", describe(data, destination));
  save.hidden = false;
  save.toggleAttribute("disabled", pending || stale || reading);
}

// A data event may arrive while a read, a confirmation or our own write is in
// flight. Only apply the newest read; never silently replace the editing base.
async function refresh() {
  if (!request || saved) return;
  dirty = true;
  if (reading) return;
  reading = true;
  text("link-task");
  save.toggleAttribute("disabled", true);
  remove.toggleAttribute("disabled", true);
  while (dirty) {
    dirty = false;
    try {
      const next = await loadBoard(request.taskId);
      if (dirty) continue;
      board = next;
      if (next.tasks.has(request.taskId) && (issue === "unavailable" || issue === "forbidden")) issue = undefined;
      loadError = undefined;
      if (goalId === undefined) {
        original = next.links.get(request.taskId);
        if (original) roles.set(original.goalId, original.role);
        const prior = next.goals.find(g => g.id === original?.goalId);
        goalId = request.goalId ?? (prior && !prior.summary ? prior.id : "");
      }
    } catch (error) {
      board = undefined;
      loadError = errorKey(error);
    }
  }
  reading = false;
  render();
}

async function submit(unlinking: boolean) {
  if (!request || pending || reading || saved) return;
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
      if (!await ui.confirm(t.unlinkPrompt(describe(data, before, true)))) return;
      await unlink(before);
    } else if (after && (!before || before.goalId !== after.goalId || before.role !== after.role)) {
      const owner = data.goals.find(g => g.id === after.goalId);
      const task = data.tasks.get(request.taskId);
      if (!owner || !task) { issue = "conflict"; return; }
      if (before && !await ui.confirm(t.movePrompt(describe(data, before, true), describe(data, after, true)))) return;
      if (!same(after, destination) || !board || changed(board.links.get(request.taskId))) { issue = "conflict"; return; }
      await saveLink({ version: 1, taskId: request.taskId, ...after, resultId: null, linkedAt: Date.now() }, before,
        { parent: owner, task });
    }
    saved = true;
    await ui.close(true);
  } catch (error) {
    const key = errorKey(error);
    // A permission change may first be detected by the write-time recheck.
    if (key === "unavailable" || key === "forbidden") board?.tasks.clear();
    issue = key === "failed" ? "saveFailed" : key;
    if (issue === "conflict") await refresh();
  } finally {
    pending = false;
    render();
    if (issue && !saved) {
      lastControl.focus({ preventScroll: true });
      node("link-error").scrollIntoView({ block: "nearest" });
    }
  }
}

for (const control of [goal, role]) {
  control.onfocus = () => { lastControl = control; };
  control.onchange = () => {
    if (pending || saved || goalId === undefined) return;
    lastControl = control;
    if (control === goal) goalId = goal.value;
    if (control === role) roles.set(goalId, role.value === "count" ? "count" : "action");
    issue = undefined;
    render();
  };
}
save.onclick = () => void submit(false);
remove.onclick = () => void submit(true);
retry.onclick = () => {
  if (!request || pending || reading) return;
  if (board && (issue === "conflict" || changed(board.links.get(request.taskId)))) {
    goalId = undefined;
    roles.clear();
  }
  issue = undefined;
  void refresh();
};
cancel.onclick = async () => {
  if (pending) return;
  try { await ui.close(saved ? true : null); }
  catch (error) { issue = errorKey(error); render(); }
};
window.addEventListener("pagehide", () => {
  board?.tasks.clear();
  text("link-task");
});
connect(main, ({ language }) => { t = linkStrings[language]; render(); }, refresh);
