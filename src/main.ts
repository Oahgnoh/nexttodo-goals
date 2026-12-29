import { transition, type Goal, type Transition } from "./goals";
import { connect, errorKey, formatDate, store, ui } from "./host";
import { strings, type TextKey } from "./strings";
import "./style.css";

type Filter = Goal["status"] | "archived";
const main = document.querySelector("main")!;
const landscape = document.querySelector<HTMLTemplateElement>("#landscape")!;
const category = (goal: Goal): Filter => goal.archivedAt !== null ? "archived" : goal.status;
let t = strings.zh;
let records: Goal[] | undefined;
let invalid = 0;
let filter: Filter = "active";
let selected: string | null = null;
let unregister: (() => void) | undefined;
let listOffset = 0;
let busy = false;
let issue: TextKey | null = null;
let loadIssue: TextKey | null = null;

function el(tag: string, cls = "", ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

function icon(name: string) {
  const node = el("nt-icon");
  node.setAttribute("name", name);
  node.setAttribute("size", "18");
  node.setAttribute("aria-hidden", "true");
  return node;
}

function crest(goal: Goal) {
  const glyph = el("nt-glyph");
  glyph.setAttribute("size", "25");
  glyph.setAttribute("icon", goal.icon ?? "target");
  if (goal.color) glyph.setAttribute("color", goal.color);
  const badge = el("span", "crest", glyph);
  badge.setAttribute("aria-hidden", "true");
  return badge;
}

function action(key: TextKey, symbol: string, click: () => void, variant = "text") {
  const button = el("nt-button", "", icon(symbol), t[key]);
  button.id = key;
  if (variant) button.setAttribute("variant", variant);
  button.onclick = click;
  return button;
}

// Format each distinct calendar day once per language; keep the ISO day if the formatter fails.
const dates = new Map<string, Promise<string>>();
function day(value: string | null, fallback = t.none) {
  if (!value) return el("span", "muted", fallback);
  const time = el("time", "", value);
  time.setAttribute("datetime", value);
  time.title = value;
  if (!dates.has(value)) dates.set(value, formatDate(value));
  void dates.get(value)!.then((label) => { time.textContent = label; });
  return time;
}

function tile(goal: Goal) {
  const title = el("span", "goal-name", goal.name);
  const meta = el("span", "meta", el("span", "date", icon("calendar"), day(goal.due, t.noDue)),
    el("span", "muted", goal.summary?.result ?? t.unconfigured));
  const button = el("button", "tile", crest(goal), el("span", "tile-copy", title, meta), icon("chevron-right"));
  button.id = `goal-${goal.id}`;
  button.onclick = () => openGoal(goal);
  return el("nt-card", "", button);
}

function overview(goals: Goal[]) {
  const create = action("create", "plus", () => void run(() => edit()), "");
  if (!goals.length) {
    const empty = el("nt-empty", "", el("span", "empty-title", t.empty));
    empty.setAttribute("role", "status");
    const hint = el("span", "hint", t.hint);
    hint.slot = "sub";
    empty.append(hint);
    return el("section", "welcome", landscape.content.cloneNode(true), empty, create);
  }
  const section = el("section", "overview", el("header", "", el("h1", "", t.overview), create));
  const nav = el("nav", "tabs");
  const groups: Record<Filter, Goal[]> = { active: [], paused: [], completed: [], archived: [] };
  for (const goal of goals) groups[category(goal)].push(goal);
  for (const key of Object.keys(groups) as Filter[]) {
    if (key === "completed" && !groups.completed.length && filter !== key) continue;
    const button = el("button", "tab", t[key], el("span", "count", String(groups[key].length)));
    button.id = `filter-${key}`;
    button.setAttribute("aria-pressed", String(filter === key));
    button.onclick = () => {
      filter = key;
      issue = null;
      draw();
    };
    nav.append(button);
  }
  section.append(nav);
  const current = groups[filter];
  const empty = { active: t.noActive, paused: t.noPaused, archived: t.noArchived, completed: t.noCompleted };
  section.append(current.length ? el("div", "grid", ...current.map(tile)) : el("nt-empty", "", empty[filter]));
  return section;
}

function details(goal: Goal) {
  const archived = goal.archivedAt !== null;
  const status = archived ? `${t.archived} · ${t[goal.status]}` : t[goal.status];
  const header = el("header", "", action("back", "chevron-left", back));
  if (!archived && goal.status !== "completed") header.append(action("edit", "pencil", () => void run(() => edit(goal)), "tonal"));
  const heading = el("div", "heading", crest(goal), el("div", "", el("span", "status", status), el("h1", "", goal.name)));
  const facts = el("dl", "facts");
  for (const [label, value] of [[t.start, day(goal.start)], [t.due, day(goal.due, t.noDue)],
    [t.progress, goal.summary?.result ?? t.unconfigured]] as const) {
    facts.append(el("div", "fact", el("dt", "muted", label), el("dd", "", value)));
  }
  const body = el("div", "detail-body", heading, facts);
  if (goal.description) body.append(el("div", "notes", el("h2", "muted", t.description), el("p", "", goal.description)));
  const buttons = el("div", "actions");
  function change(key: Transition, symbol: string, variant: string) {
    return action(key, symbol, () => void run(async () => {
      await store.save(transition(goal, key, Date.now()), goal);
      await refresh();
    }), variant);
  }
  if (archived) {
    body.append(el("p", "muted", t.archiveNote));
    buttons.append(change("restore", "rotate-ccw", "tonal"));
  } else {
    if (goal.status === "active") buttons.append(change("pause", "pause", "tonal"));
    if (goal.status === "paused") buttons.append(change("resume", "play", "tonal"));
    buttons.append(change("archive", "flag", "text"));
  }
  const remove = action("remove", "trash-2", () => void run(async () => {
    const chars = Array.from(goal.name);
    const label = chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : goal.name;
    if (!await ui.confirm(t.confirm(label))) return;
    await store.remove(goal);
    await refresh();
  }), "danger");
  return el("section", "detail", header, el("nt-card", "", body), el("div", "toolbar", buttons, remove));
}

function back() {
  const id = selected;
  selected = null;
  unregister?.();
  unregister = undefined;
  issue = null;
  draw();
  window.scrollTo(0, listOffset);
  const tile = document.getElementById(`goal-${id}`);
  (tile ?? main).focus({ preventScroll: true });
  tile?.scrollIntoView({ block: "nearest" });
}

function registerBack() {
  unregister?.();
  unregister = ui.onBack(() => {
    unregister = undefined; // NextTodo already popped this level.
    back();
  }, { title: t.details });
}

function openGoal(goal: Goal) {
  listOffset = window.scrollY;
  selected = goal.id;
  filter = category(goal);
  registerBack();
  issue = null;
  draw();
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

function draw() {
  const focusId = document.activeElement?.id;
  const active = records?.find((g) => g.id === selected);
  if (active && filter !== category(active)) {
    filter = category(active);
    listOffset = 0;
  }
  if (selected && records && !active) { back(); return; }
  const body = document.createDocumentFragment();
  if (loadIssue || issue) {
    const alert = el("div", "alert", t[(loadIssue ?? issue)!]);
    alert.setAttribute("role", "alert");
    if (loadIssue) alert.append(action("retry", "rotate-ccw", () => void refresh()));
    body.append(alert);
  }
  if (!loadIssue) {
    if (invalid) body.append(el("p", "alert", t.invalid(invalid)));
    body.append(!records ? el("p", "muted", t.loading) : active ? details(active) : overview(records));
  }
  main.replaceChildren(body);
  if (focusId && focusId !== main.id) {
    const target = document.getElementById(focusId);
    if (target?.tagName === "BUTTON") target.focus({ preventScroll: true });
    else main.focus({ preventScroll: true }); // nt-button has a closed, non-delegating shadow root.
  }
}

// Coalesce a burst of data events; never let a slower read overwrite a newer one.
let dirty = false;
let inFlight: Promise<void> | undefined;
function refresh(): Promise<void> {
  dirty = true;
  return inFlight ??= readChanges();
}
async function readChanges() {
  while (dirty) {
    dirty = false;
    try {
      const snapshot = await store.list();
      if (dirty) continue;
      records = snapshot.goals.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      invalid = snapshot.invalid;
      loadIssue = null;
    } catch (e) {
      loadIssue = errorKey(e);
    }
  }
  inFlight = undefined;
  draw();
}

async function edit(goal?: Goal) {
  const id = await ui.dialog("editor", { title: goal ? t.editTitle : t.create, args: goal?.id ?? null });
  if (typeof id !== "string") return;
  await refresh();
  const saved = records?.find((g) => g.id === id);
  if (saved && !goal && !loadIssue) openGoal(saved);
}

async function run(task: () => Promise<void>) {
  if (busy) return;
  busy = true;
  issue = null;
  main.setAttribute("aria-busy", "true");
  try {
    await task();
  } catch (e) {
    issue = errorKey(e);
    if (issue === "conflict" || issue === "missing") await refresh();
    else draw();
    main.querySelector(".alert")?.scrollIntoView({ block: "nearest" });
  } finally {
    busy = false;
    main.removeAttribute("aria-busy");
  }
}

connect(main, ({ language }) => {
  const changed = t !== strings[language];
  t = strings[language];
  document.title = t.title;
  main.setAttribute("aria-label", t.title);
  if (changed) dates.clear();
  if (selected && (changed || !unregister)) registerBack();
  draw();
}, refresh);
window.addEventListener("pagehide", () => { unregister?.(); unregister = undefined; });
