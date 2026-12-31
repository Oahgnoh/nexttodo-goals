import { connect, errorKey, linkRequest, loadBoard, saveLink, ui, unlink, type Board } from "./host";
import { canCount, eligible, type Link } from "./links";
import { TaskGuide } from "./task-guide";
import { linkStrings, type LinkText } from "./link-strings";
import "./style.css";
import "./link-form.css";

type Place = Pick<Link, "goalId" | "resultId">;
type Destination = Place & Pick<Link, "role">;
type Select = HTMLElement & { value: string };
const main = document.querySelector("main")!;
const node = (id: string) => document.getElementById(id)!;
const goal = document.querySelector<Select>("#link-goal")!;
const result = document.querySelector<Select>("#link-result")!;
const role = document.querySelector<Select>("#link-role")!;
const save = node("link-save"), remove = node("unlink"), cancel = node("link-cancel"), retry = node("link-retry");
const request = linkRequest();
const guide = new TaskGuide(node("link-help"), render);
let t = linkStrings.zh;
let board: Board | undefined;
let original: Link | undefined;
let place: Place | undefined;
let destination: Destination | undefined;
const roles = new Map<string, Link["role"]>();
const slot = ({ goalId, resultId }: Place) => JSON.stringify([goalId, resultId]);
let loadError: LinkText | undefined;
let issue: LinkText | undefined;
let reading = false, dirty = false, pending = false, saved = false;
let lastControl = goal;

function same(a?: Destination, b?: Destination) {
  return a?.goalId === b?.goalId && a?.resultId === b?.resultId && a?.role === b?.role;
}

function changed(current?: Link) {
  return !same(original, current) || original?.linkedAt !== current?.linkedAt;
}

function resolve(data: Board, location: Place) {
  const owner = data.goals.find(g => g.id === location.goalId);
  const rows = owner?.progress?.kind === "results" ? data.results.get(owner.id) ?? [] : [];
  const child = rows.find(r => r.id === location.resultId && r.goalId === location.goalId);
  return { owner, rows, child, valid: !!owner && (location.resultId === null || !!child) };
}

// Only plugin-owned names go into confirmations. Bound each name separately so
// neither the role nor the second location can be truncated by the host.
function describe(data: Board, position: Destination, compact = false) {
  const { owner, child } = resolve(data, position);
  const name = (value: string) => {
    if (!compact) return value;
    const chars = Array.from(value.replace(/\s+/g, " "));
    return chars.length > 36 ? `${chars.slice(0, 24).join("")}…${chars.slice(-10).join("")}` : chars.join("");
  };
  const target = position.resultId === null ? t.root : name(child?.title ?? t.missingResult);
  return `${name(owner?.name ?? t.missingGoal)} › ${target} · ${t[position.role]}`;
}

function text(id: string, value = "") {
  const element = node(id);
  element.textContent = value;
  element.hidden = !value;
}

function showSelect(control: Select, show: boolean) {
  control.hidden = !show;
  const label = main.querySelector<HTMLElement>(`label[for="${control.id}"]`);
  if (label) label.hidden = !show;
}

function render() {
  document.title = t.title;
  for (const label of main.querySelectorAll<HTMLElement>("[data-text]")) label.textContent = t[label.dataset.text as LinkText];
  for (const control of [goal, result, role]) {
    control.setAttribute("aria-label", t[control.dataset.ariaLabel as LinkText]);
  }
  cancel.textContent = saved ? t.close : t.cancel;
  save.textContent = pending ? t.saving : t.save;
  destination = undefined;
  node("link-current").hidden = node("link-fields").hidden = save.hidden = remove.hidden = retry.hidden = true;
  text("link-task");
  text("link-notice");
  text("link-error");
  guide.hide();
  cancel.toggleAttribute("disabled", pending);
  if (saved) return text("link-notice", t.saved);
  if (guide.partial) {
    guide.explain();
    save.hidden = false;
    save.textContent = pending ? t.saving : guide.retryLabel;
    save.toggleAttribute("disabled", pending);
    cancel.textContent = t.close;
    return;
  }
  if (!request) return text("link-error", t.invalidRequest);
  if (loadError) {
    retry.hidden = false;
    retry.toggleAttribute("disabled", reading || pending);
    return text("link-error", t[loadError]);
  }
  if (!board || !place) return text("link-notice", t.loading);

  const data = board;
  const { taskId } = request;
  const deleted = data.deleted.has(taskId);
  const task = data.readError || deleted ? undefined : data.tasks.get(taskId);
  if (task && !reading) text("link-task", task.title.trim() || t.untitled);
  const current = data.links.get(taskId);
  if (data.invalidLinks.has(taskId)) return text("link-error", t.invalidLink);
  const stale = changed(current);
  const old = current && resolve(data, current);
  node("link-current").hidden = false;
  text("current-link", current ? describe(data, current) : t.unlinked);
  node("link-frozen").hidden = !old?.owner?.summary;
  remove.hidden = !current;
  remove.toggleAttribute("disabled", pending || stale || reading);
  const choices = data.goals.filter(g => g.archivedAt === null && g.status !== "completed" && !data.incomplete.has(g.id));
  const warning = stale ? "conflict" : issue;
  retry.hidden = !(warning === "conflict" || warning === "missing" || (!task && !deleted));
  retry.toggleAttribute("disabled", reading || pending);
  if (warning) text("link-error", t[warning]);
  if (!task) return text("link-notice", deleted ? t.deleted : t.unavailable);
  if (!choices.length) return text("link-notice", t.noGoals);
  if (old && !old.valid) text("link-notice", t.staleLocation);

  node("link-fields").hidden = false;
  const { owner, child, rows, valid } = resolve(data, place);
  const selectable = !!owner && choices.includes(owner);
  const ready = selectable && valid;
  goal.replaceChildren(new Option(t.choose, ""), ...choices.map(g =>
    new Option(g.status === "paused" ? `${g.name} · ${t.paused}` : g.name, g.id)));
  goal.value = selectable ? place.goalId : "";
  goal.toggleAttribute("disabled", pending);
  showSelect(result, selectable && owner.progress?.kind === "results");
  result.replaceChildren(new Option(t.root, ""), ...rows.map(row => new Option(row.title, row.id)));
  if (place.resultId !== null && !child) {
    const missing = new Option(t.missingResult, place.resultId);
    missing.disabled = true;
    result.append(missing);
  }
  result.value = place.resultId ?? "";
  result.toggleAttribute("disabled", pending);
  showSelect(role, ready);
  node("link-preview").hidden = !ready;
  text("link-help");
  if (!ready) {
    if (place.goalId && !warning) text("link-error", t.missing);
    return;
  }
  const kind = (child?.progress ?? owner.progress)?.kind;
  const frequency = kind === "frequency";
  // Ending a repeat can remove due.repeat. Opening its existing link must not
  // turn off the history that the goal is still counting.
  const ended = frequency && !task.repeating && original?.role === "count" && slot(original) === slot(place);
  const first = !kind && eligible(task);
  const countable = ended || (canCount(owner, child, task) && (frequency || task.status !== "dropped" ||
    (original?.role === "count" && slot(original) === slot(place))));
  showSelect(role, countable);
  role.replaceChildren(...(countable ? [new Option(t.count, "count"), new Option(t.action, "action")] :
    [new Option(t.action, "action")]));
  const selected = countable ? roles.get(slot(place)) ?? "count" : "action";
  role.value = selected;
  role.toggleAttribute("disabled", pending || !countable);
  if (first) {
    guide.show(owner, data, pending || reading, task);
    if (!guide.choice) { node("link-preview").hidden = true; return; }
  } else text("link-help", ended ? t.endedRepeat : frequency ? (countable ? t.frequencyHint : t.repeatNeeded) :
    kind === "results" ? t.rootHelp : kind === "milestone" ? t.manualHelp : kind === "sum" || kind === "latest" ? t.actionHelp :
    task.repeating ? t.repeatHelp : task.status === "dropped" ? t.droppedHelp : t.countHelp);
  destination = { ...place, role: first ? guide.choice! : selected };
  text("next-link", describe(data, destination));
  save.hidden = false;
  save.toggleAttribute("disabled", pending || stale || reading);
}

// A data event may arrive while a read, a confirmation or our own write is in
// flight. Only apply the newest read; never silently replace the editing base.
async function refresh() {
  if (!request || saved || guide.partial) return;
  dirty = true;
  if (reading) return;
  reading = true;
  guide.hide();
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
      if (!place) {
        original = next.links.get(request.taskId);
        if (original) roles.set(slot(original), original.role);
        const prior = original && resolve(next, original);
        const editable = prior?.valid && prior.owner?.archivedAt === null && prior.owner.status !== "completed";
        place = request.goalId ? { goalId: request.goalId, resultId: request.resultId ?? null } :
          editable && original ? { goalId: original.goalId, resultId: original.resultId } : { goalId: "", resultId: null };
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
  if (guide.partial) {
    pending = true;
    render();
    try { await guide.retry(); saved = true; await ui.close(true); }
    catch (e) { issue = errorKey(e); }
    finally { pending = false; render(); }
    return;
  }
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
    } else if (after && !same(before, after)) {
      const { owner, child } = resolve(data, after);
      const task = data.tasks.get(request.taskId);
      if (!owner || !task) { issue = "conflict"; return; }
      const batch = !owner.progress && after.role === "count" ? guide.prepare()({ task, previous: before }) : undefined;
      if (before && !await ui.confirm(t.movePrompt(describe(data, before, true), describe(data, after, true)))) return;
      if (!same(after, destination) || !board || changed(board.links.get(request.taskId))) { issue = "conflict"; return; }
      if (batch) await guide.commit(batch);
      else await saveLink({ version: 1, taskId: request.taskId, ...after, linkedAt: Date.now() }, before,
        { parent: owner, result: child, task });
    }
    saved = true;
    await ui.close(true);
  } catch (error) {
    const key = errorKey(error);
    // A permission change may first be detected by the write-time recheck.
    if (key === "unavailable" || key === "forbidden") board?.tasks.clear();
    issue = key === "failed" ? "saveFailed" : key;
    if (issue === "conflict" && !guide.partial) await refresh();
  } finally {
    pending = false;
    render();
    if (guide.partial) save.focus({ preventScroll: true });
    else if (issue && !saved) {
      lastControl.focus({ preventScroll: true });
      node("link-error").scrollIntoView({ block: "nearest" });
    }
  }
}

for (const control of [goal, result, role]) {
  control.addEventListener("focusin", () => { lastControl = control; });
  control.onchange = () => {
    if (pending || saved || !place) return;
    lastControl = control;
    guide.reset();
    if (control === goal) place = { goalId: goal.value, resultId: null };
    if (control === result) place.resultId = result.value || null;
    if (control === role) roles.set(slot(place), role.value === "count" ? "count" : "action");
    issue = undefined;
    render();
  };
}
save.onclick = () => void submit(false);
remove.onclick = () => void submit(true);
retry.onclick = () => {
  if (!request || pending || reading) return;
  if (board && (issue === "conflict" || changed(board.links.get(request.taskId)))) {
    place = undefined;
    guide.reset();
    roles.clear();
  }
  issue = undefined;
  void refresh();
};
cancel.onclick = async () => {
  if (pending) return;
  try { await ui.close(saved || guide.partial ? true : null); }
  catch (error) { issue = errorKey(error); render(); }
};
window.addEventListener("pagehide", () => {
  board?.tasks.clear();
  guide.hide();
  text("link-task");
});
connect(main, ({ language }) => { t = linkStrings[language]; render(); }, refresh);
