import { completeGoal, progressOf, reopenGoal, same, transition, type Goal, type Transition } from "./goals";
import type { Score } from "./progress";
import { category, focusOutlook, matchingCards, overviewPlan, viewOf, type Filter, type ListTools, type OverviewCard } from "./overview";
import { boardReader, connect, errorKey, formatDate, loadBoard, openAction, readTask, recoverCreate, showReview, store, ui, type Board } from "./host";
import { blocked, nextAction, type Action } from "./next";
import { actionButton, reasonText } from "./next-view";
import { canConfirmGoal, detailAction, detailDestination, detailLabels, detailLayout } from "./detail-action";
import { attachMenu, closeDetailMenu } from "./detail-menu";
import { healthOf } from "./health";
import { healthStrings, healthSummary, progressTone, showAdvice, showHealth } from "./health-view";
import { historyCard, newHistory } from "./history-view";
import "./next.css";
import { creationLinked } from "./creation";
import { inputsFor, type PendingCreate } from "./links";
import { taskList, type TaskFilter } from "./task-list";
import { el, focusControl, icon, ntButton, progressBar as track, type NtSelect } from "./dom";
import { confirmationDay, memorialDays } from "./memorial";
import { strings, type TextKey } from "./strings";
import "./style.css";
import "./regular-tile.css";
import "./goal-detail.css";

const main = document.querySelector("main")!;
const landscape = document.querySelector<HTMLTemplateElement>("#landscape")!;
let t = strings.zh;
let healthText = healthStrings.zh;
let board: Board;
let taskFilter: TaskFilter = "allTasks";
let historyState = newHistory();
const detailFolds = new Map<string, boolean>();
let filter: Filter = "active";
let listTools: ListTools | undefined;
let stepsExpanded = false;
let selected: string | null = null;
let unregister: (() => void) | undefined;
let listOffset = 0;
let busy = false;
let issue: TextKey | null = null;
let loadIssue: TextKey | null = null;
let pendingItem: string | undefined;
let lastItem: string | undefined;
let appearance = "";
let titleExpanded = false;
let summaryExpanded = false;
let celebrateId: string | undefined;
let returnSpot: { id: string; offset: number } | undefined;
let notice: { goalId: string; neighbor?: string } | undefined;

function crest(goal: Goal) {
  const glyph = el("nt-glyph");
  glyph.setAttribute("size", "25");
  glyph.setAttribute("icon", goal.icon ?? "target");
  if (goal.color) glyph.setAttribute("color", goal.color);
  const badge = el("span", "crest", glyph);
  badge.setAttribute("aria-hidden", "true");
  return badge;
}

function action(key: TextKey, symbol: string, click: () => void, variant: "filled" | "text" | "tonal" = "text", id: string = key) {
  const button = ntButton(variant, icon(symbol), el("span", "", t[key]));
  button.id = id;
  button.onclick = click;
  return button;
}

// Format each distinct calendar day once per language; keep the ISO day if the formatter fails.
const dates = new Map<string, Promise<string> | string>();
function day(value: string | null, fallback = t.none) {
  if (!value) return el("span", "muted", fallback);
  const time = el("time", "", value);
  time.setAttribute("datetime", value);
  time.title = value;
  // Reuse resolved text synchronously: measuring the list with shorter ISO
  // placeholders would change row heights and move the return focus on phones.
  const cached = dates.get(value);
  if (typeof cached === "string") time.textContent = cached;
  else {
    const request = cached ?? formatDate(value);
    if (!cached) dates.set(value, request);
    void request.then(label => {
      if (dates.get(value) === request) dates.set(value, label);
      time.textContent = label;
    });
  }
  return time;
}

function scoreText(score: Score) {
  if (score.state === "incomplete") return t.incomplete;
  return score.percent === null ? t.unset : `${score.percent}%`;
}

function completionNotice() {
  if (notice) {
    const bar = el("section", "completion-notice");
    bar.id = "completion-notice";
    bar.dataset.tone = "success";
    bar.setAttribute("role", "status");
    bar.append(icon("check"), el("span", "", t.completedNotice));
    const view = ntButton("text", t.viewCompleted);
    view.id = "view-completed";
    view.onclick = () => {
      const goalId = notice!.goalId;
      notice = undefined;
      filter = "completed";
      listTools = undefined;
      draw();
      window.scrollTo(0, 0);
      const target = document.getElementById(`goal-${goalId}`) ?? document.getElementById("goal-filter") ??
        document.getElementById("goal-filter-active");
      target?.focus({ preventScroll: true });
    };
    bar.append(view);
    return bar;
  }
}

function confirmBasis(source: Board, goalId: string) {
  if (source.readError || source.incomplete.has(goalId)) return;
  const goal = source.goals.find(g => g.id === goalId);
  if (!goal || goal.status !== "active" || goal.archivedAt !== null || goal.summary) return;
  if (source.creates.some(p => p.link.goalId === goalId)) return;
  const links = source.byGoal.get(goalId) ?? [];
  if (links.some(l => !source.tasks.has(l.taskId) && !source.deleted.has(l.taskId))) return;
  const evaluation = progressOf(goal, inputsFor(goalId, source)).evaluation;
  if (!canConfirmGoal(goal, evaluation, { recovering: false, restricted: false })) return;
  return { goal, links, evaluation,
    tasks: links.map(link => ({ link, task: source.tasks.get(link.taskId), deleted: source.deleted.has(link.taskId) })) };
}

function confirmable(source: Board, goal: Goal, evaluation: ReturnType<typeof progressOf>["evaluation"]) {
  const recovering = source.creates.some(p => p.link.goalId === goal.id);
  const invisible = (source.byGoal.get(goal.id) ?? []).some(l => !source.tasks.has(l.taskId) && !source.deleted.has(l.taskId));
  return canConfirmGoal(goal, evaluation, { recovering, restricted: source.readError || invisible || source.incomplete.has(goal.id) });
}

// A card confirm uses the same guarded freeze as goal details. Preflight and
// post-confirmation reads must agree on the goal, score inputs and permissions.
async function confirmGoalFlow(goalId: string): Promise<"done" | "cancelled" | "changed"> {
  const pre = confirmBasis(board, goalId);
  if (!pre) return "changed";
  const first = await loadBoard();
  const ready = confirmBasis(first, goalId);
  if (!ready || !same(ready, pre)) return "changed";
  if (!await ui.confirm(t.completeConfirm(shortName(ready.goal.name)))) return "cancelled";
  const fresh = await loadBoard();
  const after = confirmBasis(fresh, goalId);
  if (!after || !same(after, ready)) return "changed";
  await store.save(completeGoal(after.goal, Date.now(), inputsFor(goalId, fresh)), after.goal);
  return "done";
}

async function confirmFromCard(goalId: string) {
  const { cards } = overviewPlan(board, filter, !!listTools);
  const ids = (listTools ? matchingCards(cards, listTools, nt.context.language) : cards).map(card => card.goal.id);
  const index = ids.indexOf(goalId);
  const neighbor = ids[index + 1] ?? ids[index - 1] ?? ids.find(id => id !== goalId);
  await run(async () => {
    const result = await confirmGoalFlow(goalId);
    if (result === "cancelled") return;
    await refresh();
    if (result === "changed") {
      issue = "conflict";
      draw();
      return;
    }
    notice = { goalId, neighbor };
    draw();
    const target = neighbor ? document.getElementById(`goal-${neighbor}`) :
      document.getElementById("goal-filter-active") ?? document.getElementById("goal-filter");
    target?.focus({ preventScroll: true });
  });
}

function stamp(at: number) {
  return new Date(at).toLocaleString(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" });
}

function caption(score: Score) {
  if (score.state === "incomplete") return t.incomplete;
  return score.total ? `${score.current} / ${score.total}` : t.noTasks;
}

function memorialCard(goal: Goal, score: Score) {
  const summary = goal.summary!;
  const end = confirmationDay(summary.at, board.zone);
  const card = el("div", celebrateId === goal.id ? "memorial celebrate" : "memorial");
  card.append(el("div", "memorial-head", el("span", "memorial-kicker", t.completedOn), end ? day(end) : el("span", "", stamp(summary.at))));
  card.append(el("h2", "memorial-title", goal.name));
  const main = el("strong", "memorial-value"), unit = el("span", "memorial-unit"), percent = el("span", "memorial-percent");
  main.textContent = String(score.current);
  unit.textContent = t.memorialTasksUnit(score.total ?? 0);
  percent.textContent = score.percent === null ? "" : `${score.percent}%`;
  card.append(el("div", "pair memorial-metric", el("span", "memorial-final", main, unit), percent));
  card.append(el("p", "basis", caption(score)));
  const days = memorialDays(goal.start, summary.at, board.zone);
  if (days !== undefined) card.append(el("p", "memorial-days", t.memorialDays(days)));
  card.append(el("p", "memorial-feedback", t.memorialDone));
  card.append(el("p", "basis", t.frozenBasis));
  return card;
}

function stepButton(next: Action, place: "detail" | "focus" | "overview" = "detail") {
  return actionButton(t, next, () => void run(async () => {
    await refresh();
    if (!loadIssue) await openAction(next, board);
  }), place);
}

function taskAmount(cls: string, current: number, total: number) {
  const amount = el("span", cls, t.tasksDone(current, total));
  const left = total - current;
  if (left > 0) amount.append(el("span", "tile-left", `${healthText.remaining} ${left} ${healthText.tasks(left)}`));
  return amount;
}

function tileProgress(copy: HTMLElement, goal: Goal, score: Score, pending?: HTMLElement) {
  const { current, total, percent } = score;
  if (current === null || total === null || percent === null || goal.summary?.legacy || goal.summary?.historical) {
    const symbol = score.state === "incomplete" ? "triangle-alert" : "circle";
    copy.append(el("span", "tile-value placeholder", icon(symbol), goal.summary?.legacy?.result ?? scoreText(score)));
    return;
  }
  const value = taskAmount("tile-value", current, total);
  const row = el("span", "tile-progress", value, el("span", "percentage", `${percent}%`));
  if (pending) row.append(pending);
  copy.append(row, track(percent));
}

function tileNotice({ goal, view }: OverviewCard) {
  const { score } = view.evaluation;
  if (score.state === "incomplete") return; // Already displayed instead of the amount.
  if (board.creates.some(item => item.link.goalId === goal.id)) return { tone: "warn", symbol: "rotate-ccw", text: t.unfinished };
  if (goal.summary) return goal.status === "completed" ? { tone: "success", symbol: "check", text: t.completedOn } :
    { tone: "muted", symbol: "folder", text: t.archivedOn };
  if (goal.status === "paused") return { tone: "muted", symbol: "pause", text: t.paused };
  if (score.achieved) return { tone: "success", symbol: "check", text: t.readyPending, cls: "met" };
  const health = healthOf(goal, view, board);
  const alert = health && healthSummary(healthText, health);
  if (alert) return { ...alert, cls: "health-summary" };
  if (nextAction(goal, board)) return;
  const reason = blocked(goal, board, view.evaluation);
  if (reason.key === "notLinked" || reason.key === "noneReady") return;
  return { tone: "muted", symbol: "clock", text: reasonText(t, reason), cls: "step-hint" };
}

function tile(card: OverviewCard) {
  const { goal, view } = card;
  const { score } = view.evaluation;
  const title = el("span", "tile-heading", crest(goal), el("span", "goal-name", goal.name));
  const copy = el("span", "tile-copy", title);
  const meta = el("span", "meta");
  if (card.pinned) meta.append(el("span", "focus-tag", icon("star"), t.focused));
  const notice = tileNotice(card);
  const badge = notice && el("span", `tile-notice ${notice.cls ?? ""}`, icon(notice.symbol), notice.text);
  const pending = notice?.cls === "met" && score.percent !== null;
  tileProgress(copy, goal, score, pending ? badge : undefined);
  if (goal.due) meta.append(el("span", "date", icon("calendar"), day(goal.due)));
  if (badge && !pending) meta.append(badge);
  if (meta.hasChildNodes()) copy.append(meta);
  const button = el("button", "tile", copy);
  button.dataset.tone = notice?.tone ?? progressTone(goal, score);
  button.id = `goal-${goal.id}`;
  button.onclick = () => openGoal(goal);
  const stack = el("div", "regular", button);
  if (confirmable(board, goal, view.evaluation)) stack.append(confirmButton(goal, true));
  return el("nt-card", "", stack);
}

function confirmButton(goal: Goal, regular = false) {
  const button = regular ? el("button", "", icon("check"), el("span", "", t.quickConfirm)) : ntButton("filled", icon("check"), t.complete);
  button.className = "goal-confirm";
  button.id = `confirm-${goal.id}`;
  button.setAttribute("aria-label", `${t.complete} · ${goal.name}`);
  if (regular) button.title = t.complete;
  button.onclick = () => void confirmFromCard(goal.id);
  return button;
}

function focusProgress(copy: HTMLElement, score: Score) {
  const { current, total, percent } = score;
  if (percent === null || current === null || total === null) {
    copy.append(el("span", "muted", scoreText(score)));
    return;
  }
  const amount = taskAmount("focus-amount", current, total);
  copy.append(el("span", "pair focus-metric", amount, el("span", "percentage", `${percent}%`)), track(percent));
}

function focusTile(card: OverviewCard) {
  const { goal, view } = card;
  const { score } = view.evaluation;
  const { health, next, reason, recovering } = focusOutlook(card, board);
  const heading = el("span", "pair focus-heading", el("span", "focus-tag", icon("star"), t.focused));
  const alert = health && healthSummary(healthText, health);
  const schedule = el("span", "focus-schedule");
  if (health && health.phase !== "active") schedule.append(healthText[health.phase]);
  else if (alert) schedule.append(health?.left && health.left !== 1 ? `${alert.text} · ${healthText.days(health.left)}` : alert.text);
  else if (health?.left) schedule.append(health.left === 1 ? healthText.today : healthText.days(health.left));
  else if (goal.due && !score.achieved) schedule.append(day(goal.due));
  if (schedule.hasChildNodes()) heading.append(schedule);
  const copy = el("span", "tile-copy", heading, el("span", "goal-name", goal.name));
  focusProgress(copy, score);
  const actions = el("div", "focus-actions");
  if (recovering) copy.append(el("span", "step-hint", t.unfinished));
  else if (score.achieved) copy.append(el("span", "met", t.readyPending));
  else if (reason && (reason.key === "notLinked" || reason.key === "noneReady") && score.state === "unset") {
    copy.append(el("span", "focus-link", t.inDetails(t.addTask), icon("chevron-right")));
  } else if (reason) {
    copy.append(el("span", "step-hint", reasonText(t, reason)));
  }
  // Keep the goal and the native task shortcut separate tab stops.
  const face = el("button", "tile", copy, landscape.content.cloneNode(true));
  face.dataset.tone = recovering ? "warn" : progressTone(goal, score, alert?.tone);
  face.id = `goal-${goal.id}`;
  face.onclick = () => openGoal(goal);
  const stack = el("div", "tile-stack", face);
  if (confirmable(board, goal, view.evaluation)) actions.append(confirmButton(goal));
  else if (next) actions.append(stepButton(next, "focus"));
  if (actions.childElementCount) stack.append(actions);
  return el("div", "focus-goal", el("nt-card", "", stack));
}

// These queries describe the plugin iframe, not the host window. Only the
// disclosure changes on resize; never re-read data or tear down a focused menu.
const wideOverview = matchMedia("(min-width: 54rem)");
const shortOverview = matchMedia("(max-height: 40rem)");
function arrangeSteps(section: Element) {
  const steps = section.querySelectorAll<HTMLElement>(".up-next .step");
  const toggle = section.querySelector<HTMLElement>("#toggle-steps");
  section.classList.toggle("split", wideOverview.matches && !!steps.length && !!section.querySelector(".focus-goal"));
  if (!toggle) return;
  const limit = wideOverview.matches ? steps.length : shortOverview.matches ? 1 : 2;
  const active = document.activeElement;
  toggle.hidden = steps.length <= limit;
  toggle.setAttribute("aria-expanded", String(stepsExpanded));
  toggle.textContent = stepsExpanded ? t.fewerSteps : t.moreSteps(steps.length - limit);
  steps.forEach((step, i) => {
    step.hidden = !stepsExpanded && i >= limit;
    if (step.hidden && step === active) toggle.focus();
  });
  if (toggle.hidden && toggle === active) steps[0].focus();
}
for (const query of [wideOverview, shortOverview]) query.addEventListener("change", () => {
  const section = main.querySelector(".overview");
  if (section) arrangeSteps(section);
});

function reviewAction(wide: boolean) {
  const button = wide ? ntButton("text", icon("calendar"), el("span", "", t.goalReview)) :
    el("button", "", icon("calendar"), el("span", "", t.quickReview));
  button.className = "review-action";
  button.id = wide ? "goalReview-wide" : "goalReview";
  button.setAttribute("aria-label", t.goalReview);
  button.title = t.goalReview;
  button.onclick = () => void run(async () => {
    try { await showReview(t.goalReview); }
    finally { focusControl(main.querySelector(".review-action")); }
  });
  return button;
}

function statusFilter(counts: Record<Filter, number>) {
  const wide = nt.context.layout === "wide";
  const wrapper = el("div", "status-filter");
  const status = el("nt-select") as NtSelect;
  status.id = "goal-filter";
  status.setAttribute("aria-label", t.goalStatus);
  for (const key of Object.keys(counts) as Filter[]) {
    status.append(new Option(`${t[key]} · ${counts[key]}`, key));
  }
  status.value = filter;
  status.hidden = wide;
  const choose = (next: Filter) => {
    if (filter === next) return;
    filter = next;
    listTools = undefined;
    issue = null;
    notice = undefined;
    draw();
    window.scrollTo(0, 0);
    const target = document.getElementById(wide ? `goal-filter-${filter}` : "goal-filter");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  };
  status.onchange = () => choose(status.value as Filter);
  wrapper.append(status);
  if (wide) {
    const group = el("div", "status-radios");
    group.id = "goal-filter-wide";
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", t.goalStatus);
    for (const key of Object.keys(counts) as Filter[]) {
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "goal-status";
      input.value = key;
      input.id = `goal-filter-${key}`;
      input.checked = filter === key;
      input.onchange = () => { if (input.checked) choose(key); };
      group.append(el("label", "status-radio", input,
        el("span", "status-face", el("span", "", t[key]), el("span", "status-count", String(counts[key])))));
    }
    group.addEventListener("keydown", event => {
      if (!(event.target instanceof HTMLInputElement) || (event.key !== "Home" && event.key !== "End")) return;
      event.preventDefault();
      const keys = Object.keys(counts) as Filter[];
      const next = keys[event.key === "Home" ? 0 : keys.length - 1];
      const input = document.getElementById(`goal-filter-${next}`) as HTMLInputElement | null;
      if (input) { input.checked = true; choose(next); }
    });
    wrapper.append(group);
  }
  return wrapper;
}

function searchableList(section: HTMLElement, cards: OverviewCard[], tools: ListTools) {
  const search = document.createElement("input");
  search.id = "goal-search";
  search.type = "search";
  search.autocomplete = "off";
  search.placeholder = t.searchGoal;
  search.setAttribute("aria-label", t.searchGoal);
  search.value = tools.query;
  const sort = el("nt-select") as NtSelect;
  sort.id = "goal-sort";
  sort.setAttribute("aria-label", t.sortGoals);
  for (const [key, text] of [["default", t.defaultOrder], ["due", t.dueFirst], ["name", t.name]]) {
    sort.append(new Option(text, key));
  }
  sort.value = tools.order;
  const clear = el("button", "", icon("x"));
  clear.id = "goal-clear";
  clear.title = t.clearSearch;
  clear.setAttribute("aria-label", t.clearSearch);
  const controls = el("div", "goal-tools", el("div", "search-box", search, clear), sort);
  controls.id = "goal-tools";
  const grid = el("div", "grid");
  const empty = el("nt-empty", "", t.noGoalsFound);
  empty.setAttribute("role", "status");
  section.append(controls, grid, empty);
  // Keep the input, composition and caret intact. Reuse card nodes until the next board refresh.
  const rendered = new Map<OverviewCard, HTMLElement>();
  function update() {
    tools.query = search.value;
    tools.order = sort.value as ListTools["order"];
    const matches = matchingCards(cards, tools, nt.context.language);
    clear.hidden = !tools.query;
    empty.hidden = !!matches.length;
    grid.hidden = !matches.length;
    grid.replaceChildren(...matches.map(card => {
      const node = rendered.get(card) ?? tile(card);
      rendered.set(card, node);
      return node;
    }));
  }
  clear.onclick = () => { search.value = ""; update(); search.focus(); };
  search.oninput = sort.onchange = update;
  update();
}

function overview() {
  const wide = nt.context.layout === "wide";
  const create = action("create", "plus", () => void run(() => edit()), "filled");
  if (!board.goals.length) {
    const empty = el("div", "welcome-copy", el("h1", "empty-title", t.empty));
    empty.setAttribute("role", "status");
    empty.append(el("span", "hint", t.hint));
    return el("section", "welcome", empty, el("div", "actions", create));
  }
  const actions = el("div", "actions", reviewAction(wide), create);
  const section = el("section", "overview", el("header", "", el("h1", "", t.title), actions));
  const { counts, focus, steps, cards } = overviewPlan(board, filter, !!listTools);
  if (focus) section.append(focusTile(focus));
  if (steps.length) {
    const heading = el("div", "pair", el("h2", "section-heading", icon("clock"), t.upNext));
    const list = el("div", "steps", ...steps.map(step => stepButton(step, "overview")));
    list.id = "overview-steps";
    if (steps.length > 1) {
      const toggle = el("button");
      toggle.id = "toggle-steps";
      toggle.setAttribute("aria-controls", list.id);
      toggle.onclick = () => {
        stepsExpanded = !stepsExpanded;
        arrangeSteps(section);
      };
      heading.append(toggle);
    }
    section.append(el("nt-card", "up-next", heading, list));
    arrangeSteps(section);
  }
  const status = statusFilter(counts);
  if (counts[filter] >= 8 || listTools) {
    const toggle = el("button", "", icon(listTools ? "x" : "search"));
    toggle.id = "goal-find";
    toggle.title = listTools ? `${t.close} · ${t.findGoals}` : t.findGoals;
    toggle.setAttribute("aria-label", toggle.title);
    toggle.setAttribute("aria-expanded", String(!!listTools));
    if (listTools) toggle.setAttribute("aria-controls", "goal-tools");
    toggle.onclick = () => {
      listTools = listTools ? undefined : { query: "", order: "default" };
      draw();
      const target = document.getElementById(listTools ? "goal-search" : "goal-find") ?? main.querySelector<HTMLElement>(".status-radio input:checked,#goal-filter:not([hidden])");
      target?.focus();
      target?.scrollIntoView({ block: "nearest" });
    };
    status.append(toggle);
  }
  if (focus && !cards.length) section.append(status);
  else section.append(el("div", "pair goal-list-heading", el("h2", "", t.overview), status));
  if (listTools) searchableList(section, cards, listTools);
  else if (cards.length) section.append(el("div", "grid", ...cards.map(card => tile(card))));
  else if (!counts[filter]) {
    const empty = { active: t.noActive, paused: t.noPaused, archived: t.noArchived, completed: t.noCompleted };
    section.append(el("nt-empty", "", empty[filter]));
  }
  return section;
}

function shortName(name: string) {
  const chars = Array.from(name);
  return chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : name;
}

async function templateDialog(action: "copyGoal" | "saveTemplate", id: string) {
  const result = await ui.dialog("template", { title: t[action], args: { action, id } });
  await refresh();
  if (typeof result !== "string" || loadIssue) return;
  const goal = board.goals.find(g => g.id === result);
  if (goal) openGoal(goal);
}

async function linkDialog(goalId?: string, existing?: string) {
  const taskId = existing ?? await ui.pickTask().catch(error => {
    if (["missing", "forbidden"].includes(errorKey(error))) throw Object.assign(new Error(), { code: "unavailable" });
    throw error;
  });
  if (!taskId) return;
  const args: Record<string, string> = goalId ? { taskId, goalId } : { taskId };
  if (await ui.dialog("link", { title: existing ? t.manageLink : t.linkHere, args })) taskFilter = "allTasks";
  await refresh();
}

function canCreate(goal: Goal) {
  return !goal.summary && goal.status === "active" && !board.readError && !board.incomplete.has(goal.id) &&
    !board.creates.some(p => p.link.goalId === goal.id);
}

async function newTask(goalId: string) {
  const saved = await ui.dialog("create-task", { title: t.createTask, args: { goalId } });
  if (saved) taskFilter = "allTasks";
  // A host back/exit returns null even when the native batch already committed.
  await refresh();
  if (saved && selected === goalId) locate("linked-tasks");
  else main.querySelector(".recovery")?.scrollIntoView({ block: "nearest" });
}

function recovery(item: PendingCreate, primary = false) {
  const { taskId, goalId } = item.link;
  const owner = board.goals.find(g => g.id === goalId);
  const task = board.tasks.get(taskId);
  const current = board.links.get(taskId);
  const linked = creationLinked(current, item);
  const conflict = !linked && (current || board.invalidLinks.has(taskId) || !owner || owner.summary);
  const label = [!selected && owner?.name, task?.title].filter(Boolean).map(name => shortName(String(name))).join(" › ");
  const hint = linked ? t.needsCleanup : conflict ? t.createConflict : task ? t.needsLink :
    board.deleted.has(taskId) ? t.createUndone : t.checkCreation;
  const buttons = el("div", "actions");
  function control(key: TextKey, action: "dismiss" | "link" | "cleanup") {
    const button = ntButton(action === "dismiss" ? "danger" : "text", el("span", "", t[key]));
    button.id = `${key}-${item.operationId}`;
    button.onclick = () => void run(async () => {
      if (action === "dismiss" && !await ui.confirm(t.dismissPrompt)) return;
      try {
        await recoverCreate(item, action);
        if (action !== "dismiss") taskFilter = "allTasks";
      } finally { await refresh(); }
    });
    return button;
  }
  if (linked) buttons.append(control("finishCreate", "cleanup"));
  else {
    if (!conflict) buttons.append(control(task ? "retryLink" : "checkAgain", "link"));
    buttons.append(control("dismissCreate", "dismiss"));
  }
  if (primary) {
    // Never turn discarding a recovery journal into the recommended action.
    if (conflict) buttons.prepend(action("retry", "rotate-ccw", () => void refresh()));
    buttons.firstElementChild?.removeAttribute("variant");
    buttons.firstElementChild?.classList.add("primary");
  }
  const notice = el("section", "recovery", el("strong", "", label || t.createTask), el("p", "basis", hint), buttons);
  notice.setAttribute("role", "status");
  return notice;
}

async function openTask(id: string) {
  try {
    // Scope or deletion may have changed since the last draw. Never navigate by an unchecked stored ID.
    if (!await readTask(id)) throw Object.assign(new Error(), { code: "unavailable" });
    await ui.open(id);
  } catch (error) {
    const key = errorKey(error);
    if (key === "missing" || key === "forbidden") throw Object.assign(new Error(), { code: "unavailable" });
    throw error;
  }
}

function command(key: TextKey, symbol: string, click?: () => void, id: string = key) {
  const button = el("button", "row-action", icon(symbol), t[key]);
  button.id = id;
  if (click) button.onclick = click;
  return button;
}

const titleSize = new ResizeObserver(([entry]) => {
  const title = entry.target;
  if (!title.isConnected) return;
  const toggle = document.getElementById("title-toggle")!;
  toggle.hidden = !titleExpanded && title.scrollHeight <= title.clientHeight + 1;
});

function detailHeading(goal: Goal, status: string) {
  const title = el("h1", "", goal.name);
  title.id = "goal-title";
  const toggle = el("button", "row-action");
  toggle.id = "title-toggle";
  toggle.hidden = true;
  toggle.setAttribute("aria-controls", title.id);
  function update() {
    title.classList.toggle("compact", !titleExpanded);
    toggle.textContent = titleExpanded ? t.foldTitle : t.fullTitle;
    toggle.setAttribute("aria-expanded", String(titleExpanded));
  }
  toggle.onclick = () => {
    titleExpanded = !titleExpanded;
    update();
    if (!titleExpanded) title.scrollIntoView({ block: "nearest" });
  };
  update();
  titleSize.observe(title);
  return el("div", "heading", crest(goal), el("div", "", el("span", "status", status), title, toggle));
}

// Only explicit choices survive redraws. A new detail starts with its own
// defaults, and a missing source or an error can bypass the fold altogether.
function disclosure(id: string, label: string, content: HTMLElement, initial = false) {
  const toggle = el("button", "fold-toggle", label);
  toggle.id = `${id}-toggle`;
  toggle.setAttribute("aria-controls", content.id);
  function update(open: boolean) {
    toggle.setAttribute("aria-expanded", String(open));
    content.hidden = !open;
  }
  toggle.onclick = () => {
    const open = !!content.hidden;
    detailFolds.set(id, open);
    update(open);
  };
  update(detailFolds.get(id) ?? initial);
  return el("div", "detail-fold", el("h2", "", toggle), content);
}

function reveal(target: HTMLElement) {
  const toggle = target.closest(".detail-fold")?.querySelector<HTMLButtonElement>(".fold-toggle");
  if (toggle && target !== toggle && toggle.getAttribute("aria-expanded") === "false") toggle.click();
}

function locate(id: string) {
  const target = document.getElementById(id);
  if (target) reveal(target);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}

function details(goal: Goal) {
  const archived = goal.archivedAt !== null;
  const view = viewOf(goal, board);
  const { evaluation, legacy } = view;
  const historical = legacy || goal.summary?.historical;
  const { score } = evaluation;
  const links = board.byGoal.get(goal.id) ?? [];
  const pending = board.creates.filter(p => p.link.goalId === goal.id);
  const recovering = pending.length > 0;
  const invisible = links.some(l => !board.tasks.has(l.taskId) && !board.deleted.has(l.taskId));
  const restricted = invisible || board.incomplete.has(goal.id);
  const next = nextAction(goal, board);
  const primary = detailAction(goal, evaluation, { recovering, restricted, hasNext: !!next });
  const blockedView = primary === "recover" || primary === "retry";
  const layout = detailLayout(goal, links.length, blockedView, score.state === "unset");
  const labels = detailLabels[nt.context.language];
  const health = !blockedView ? healthOf(goal, view, board) : undefined;
  // Don't archive a score based on changed links or a stale task snapshot.
  async function freeze() {
    const fresh = await loadBoard();
    if (!same(links, fresh.byGoal.get(goal.id) ?? []) || fresh.readError ||
        !same(evaluation, viewOf(goal, fresh).evaluation)) {
      throw Object.assign(new Error(), { code: "conflict" });
    }
    const inputs = inputsFor(goal.id, fresh);
    const next = transition(goal, "archive", Date.now(), inputs);
    await store.save(next, goal);
    await refresh();
  }
  const previous = board.focus, pinned = previous?.goalId === goal.id;
  const status = archived ? `${t.archived} · ${t[goal.status]}` : t[goal.status];
  const more = command("more", "ellipsis");
  const header = el("header", "", action("back", "chevron-left", back), more);
  const body = el("div", "detail-body", detailHeading(goal, status));
  if (pinned) body.querySelector(".status")!.append(el("span", "focus-hint", ` · ${t.focused}`));
  const page = el("section", "detail", header, el("nt-card", "", body));
  const panel = el("section", "score-panel");
  const guidance = el("div", "action-guidance");
  body.append(panel);
  const suppress = !goal.summary && blockedView;
  body.dataset.tone = suppress ? "error" : progressTone(goal, score, health && healthSummary(healthText, health)?.tone);
  panel.append(el("div", "pair", el("h2", "", historical ? t.progress : t.tasks),
    el("strong", "percentage", suppress ? t.incomplete : scoreText(score))));
  if (!suppress) {
    if (score.percent !== null) panel.append(track(score.percent));
    if (!historical) panel.append(el("p", "basis", caption(score)));
  }

  function change(key: Transition, symbol: string, menu = true) {
    return (menu ? command : action)(key, symbol, () => void run(async () => {
      if (key === "archive" && !goal.summary) return freeze();
      await store.save(transition(goal, key, Date.now()), goal);
      await refresh();
    }));
  }
  const create = () => (primary === "addTask" ? command : action)("createTask", "plus", () => void run(() => newTask(goal.id)));
  const link = () => (primary === "addTask" ? command : action)("linkTask", "link", () => void run(() => linkDialog(goal.id)));
  const summary = el("div", "snapshot");
  if (goal.summary) {
    summary.id = "snapshot";
    summary.tabIndex = -1;
    if (goal.status === "completed" && (summaryExpanded || archived) && !historical) summary.append(memorialCard(goal, score));
    else {
      summary.append(goal.status === "completed" ? t.completedOn : t.archivedOn, " · ", stamp(goal.summary.at));
      if (legacy) summary.append(el("p", "basis", legacy.result), el("p", "basis", legacy.basis));
      if (goal.status === "completed" && summaryExpanded) summary.append(el("p", "basis", t.frozenBasis));
    }
  }
  function highlight(control: HTMLElement) {
    control.classList.add("primary");
    control.removeAttribute("variant");
    panel.append(control);
  }
  switch (primary) {
    case "recover":
      if (board.readError) panel.append(el("p", "alert", t.readError));
      pending.forEach((item, i) => panel.append(recovery(item, !i)));
      break;
    case "retry": {
      const reason = invisible ? `${t.hiddenTask} · ${board.readError ? t.readError : t.unavailable}` : t.checkData;
      panel.append(el("p", "step-hint alert", reason));
      highlight(action("retry", "rotate-ccw", () => void refresh()));
      break;
    }
    case "restore": highlight(change("restore", "rotate-ccw", false)); break;
    case "resume": highlight(change("resume", "play", false)); break;
    case "viewSummary": {
      const show = action(summaryExpanded ? "collapseSummary" : "viewSummary", "file-text", () => {
        summaryExpanded = !summaryExpanded;
        if (summaryExpanded && goal.status === "completed") {
          window.setTimeout(() => { celebrateId = undefined; }, 320);
        }
        draw();
        if (summaryExpanded) locate("snapshot");
      }, "filled", "viewSummary");
      show.setAttribute("aria-expanded", String(summaryExpanded));
      show.setAttribute("aria-controls", "snapshot");
      highlight(show);
      break;
    }
    case "complete":
      panel.append(el("span", "met", t.readyPending));
      highlight(action("complete", "check", () => void run(async () => {
        const result = await confirmGoalFlow(goal.id);
        if (result === "cancelled") return;
        if (result === "changed") {
          issue = "conflict";
          await refresh();
          draw();
          return;
        }
        notice = undefined;
        summaryExpanded = false;
        celebrateId = goal.id;
        await refresh();
        focusControl(document.getElementById("viewSummary"));
      })));
      break;
    case "openTask": highlight(stepButton(next!)); break;
    case "addTask": {
      const trigger = command("addTask", "plus");
      highlight(trigger);
      attachMenu(page, trigger, canCreate(goal) ? [create(), link()] : [link()]);
      break;
    }
  }
  if (goal.summary) panel.append(summary);
  if (archived) panel.append(el("p", "muted", t.archiveNote));
  if (!blockedView && !goal.summary && goal.status === "active" && !score.achieved) {
    showAdvice(healthText, guidance, score, board.clock.day, goal.due);
    if (!next) {
      const reason = blocked(goal, board, evaluation);
      if (reason.key !== "notLinked") panel.append(el("p", "step-hint", reasonText(t, reason)));
    }
  }
  const info = el("div", "detail-info");
  info.id = "detail-info";
  info.tabIndex = -1;
  if (health) showHealth(healthText, guidance, info, goal, health, track);
  if (guidance.childElementCount) panel.insertBefore(guidance, panel.querySelector(":scope > .primary"));
  if (goal.start || goal.due) {
    const facts = el("dl", "facts");
    for (const [label, value] of [[t.start, goal.start], [t.due, goal.due]] as const) {
      if (value) facts.append(el("div", "fact", el("dt", "muted", label), el("dd", "", day(value))));
    }
    info.append(facts);
  }
  if (goal.description) info.append(el("div", "notes", el("h3", "muted", t.description), el("p", "", goal.description)));

  const commands: HTMLElement[] = [];
  if (!goal.summary) commands.push(command("edit", "pencil", () => void run(() => edit(goal))));
  const eligible = !archived && goal.status === "active";
  if (pinned || (eligible && !blockedView && typeof nt.cards?.set === "function" && typeof nt.cards.list === "function")) {
    const toggle = el("button", "", icon("star"), pinned ? t.unpinFocus : t.pinFocus);
    toggle.id = "focus-card";
    toggle.setAttribute("aria-checked", String(pinned));
    toggle.onclick = () => void run(async () => {
      if (!pinned && !await ui.confirm(t.focusPrompt(shortName(goal.name)))) return;
      await store.setFocus(goal, previous, pinned ? null : nt.context.language);
      await refresh();
    });
    commands.push(toggle);
  }
  commands.push(command("copyGoal", "copy", () => void run(() => templateDialog("copyGoal", goal.id))),
    command("saveTemplate", "bookmark", () => void run(() => templateDialog("saveTemplate", goal.id))));
  if (pinned) info.append(el("p", "basis", eligible ? t.focusHint : t.focusIdle));
  if (info.childElementCount) {
    const label = health?.time ? `${labels.moreInfo} · ${labels.calculation}` : labels.moreInfo;
    body.append(disclosure("info", label, info));
  }
  if (archived) {
    if (blockedView) commands.push(change("restore", "rotate-ccw"));
  } else {
    if (goal.status === "active") commands.push(change("pause", "pause"));
    if (goal.status === "paused" && blockedView) commands.push(change("resume", "play"));
    if (goal.status === "completed") commands.push(command("reopen", "rotate-ccw", () => void run(async () => {
      if (!await ui.confirm(t.reopenPrompt)) return;
      await store.save(reopenGoal(goal, Date.now()), goal);
      summaryExpanded = false;
      celebrateId = undefined;
      await refresh();
    })));
    if (!blockedView) commands.push(change("archive", "flag"));
  }
  commands.push(command("remove", "trash-2", () => void run(async () => {
    if (!await ui.confirm(t.confirm(shortName(goal.name)))) return;
    try { await store.remove(goal); }
    finally { await refresh(); }
  })));
  attachMenu(page, more, commands);
  const showChoices = !goal.summary && primary !== "addTask";
  if (showChoices || links.length) {
    const label = `${t.taskList} · ${links.length}`;
    const bar = el("div", "pair");
    if (!layout.foldLinks) bar.append(el("h2", "", label));
    if (showChoices) {
      const choices = el("div", "actions");
      if (canCreate(goal)) choices.append(create());
      choices.append(link());
      bar.append(choices);
    }
    const section = el("section", "linked-tasks");
    if (bar.childElementCount) section.append(bar);
    section.id = "linked-tasks";
    section.tabIndex = -1;
    if (goal.summary) section.append(el("p", "basis", t.liveLinks));
    else if (links.some(l => l.role === "action")) section.append(el("p", "basis", t.manageHint));
    if (links.length) section.append(taskList(t, board, links, taskFilter, {
      filter: key => { taskFilter = key; draw(); },
      open: id => void run(() => openTask(id)),
      manage: id => void run(() => linkDialog(undefined, id)),
    }));
    else section.append(el("p", "basis", t.emptyLinks));
    const card = el("nt-card", "");
    card.append(layout.foldLinks ? disclosure("links", label, section, layout.linksOpen) : section);
    page.append(card);
  }
  const history = historyCard(goal, board, historyState, document.documentElement.lang, disclosure, reveal);
  if (history) page.append(el("div", "detail-log", history));
  return page;
}

function back() {
  closeDetailMenu();
  notice = undefined;
  celebrateId = undefined;
  const id = selected;
  selected = null;
  unregister?.();
  unregister = undefined;
  issue = null;
  draw();
  window.scrollTo(0, listOffset);
  const tile = document.getElementById(`goal-${id}`);
  (tile ?? document.getElementById("goal-search") ?? main).focus({ preventScroll: true });
  tile?.scrollIntoView({ block: "nearest" });
}

function registerBack() {
  unregister?.();
  unregister = ui.onBack(() => {
    unregister = undefined; // NextTodo already popped this level.
    back();
  }, { title: t.details });
}

function openGoal(goal: Goal, section?: string) {
  if (!selected) listOffset = window.scrollY;
  notice = undefined;
  celebrateId = undefined;
  titleExpanded = summaryExpanded = false;
  historyState = newHistory();
  detailFolds.clear();
  taskFilter = "allTasks";
  selected = goal.id;
  filter = category(goal);
  registerBack();
  issue = null;
  draw();
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
  // Recovery and access warnings take precedence over a requested section.
  if (!section || main.querySelector(".alert, .recovery")) return;
  if (section === "links") locate("linked-tasks");
  if (section === "info") locate("detail-info");
  if (section === "history") {
    document.getElementById("history-toggle")?.click();
    locate("history-toggle");
  }
}

function draw() {
  closeDetailMenu();
  titleSize.disconnect();
  const focusId = document.activeElement?.id;
  const records = board?.goals;
  const active = records?.find((g) => g.id === selected);
  if (active && filter !== category(active)) {
    filter = category(active);
    listTools = undefined;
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
    if (board?.invalid) body.append(el("p", "alert", t.invalid(board.invalid)));
    if (!active && board?.readError) body.append(el("div", "alert", t.readError, action("retry", "rotate-ccw", () => void refresh())));
    if (!active && board?.cleanup.length) body.append(el("div", "alert", t.cleanup, action("retryCleanup", "rotate-ccw", () => void run(async () => {
      await store.retryRemoval(board.cleanup[0]);
      await refresh();
    }))));
    if (!active) for (const item of board?.creates ?? []) body.append(recovery(item));
    body.append(!records ? el("p", "muted", t.loading) : active ? details(active) : overview());
  }
  main.replaceChildren(body);
  const bar = !active && completionNotice();
  if (bar) {
    const preferred = notice?.neighbor;
    const wanted = notice?.goalId;
    const anchor = (preferred ? document.getElementById(`goal-${preferred}`) : null)?.closest(".regular,.focus-goal") ??
      (wanted ? document.getElementById(`goal-${wanted}`)?.closest(".regular,.focus-goal") : null) ??
      [...main.querySelectorAll(".regular,.focus-goal")].at(-1);
    if (anchor) anchor.after(bar);
    else {
      const fallback = main.querySelector(".welcome .actions, .overview > header, .goal-list-heading, .status-filter");
      if (fallback) fallback.after(bar); else main.prepend(bar);
    }
  }
  if (focusId && focusId !== main.id) {
    let target = document.getElementById(focusId);
    if (focusId === "goalReview" || focusId === "goalReview-wide") target = main.querySelector(".review-action");
    if (focusId.startsWith("goal-filter") && (!target || !target.getClientRects().length)) {
      target = document.getElementById(nt.context.layout === "wide" ? `goal-filter-${filter}` : "goal-filter");
    }
    focusControl(target ?? main);
  }
}

const refresh = boardReader((snapshot, error) => {
  if (snapshot) {
    if (board?.clock.day !== snapshot.clock.day) dates.clear();
    snapshot.goals.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    board = snapshot;
    if (notice && !snapshot.goals.some(g => g.id === notice!.goalId)) notice = undefined;
    loadIssue = null;
    if (pendingItem) {
      const destination = detailDestination(pendingItem);
      const goal = board.goals.find(g => g.id === destination?.id);
      pendingItem = undefined;
      if (goal) return openGoal(goal, destination?.section);
      if (selected) back();
      issue = "missing";
    }
  } else {
    loadIssue = errorKey(error);
    notice = undefined;
  }
  draw();
  if (returnSpot && snapshot) {
    const target = document.getElementById(returnSpot.id) ?? main;
    if (selected) reveal(target);
    window.scrollTo(0, returnSpot.offset);
    focusControl(target);
    if (target !== main) target.scrollIntoView({ block: "nearest" });
    returnSpot = undefined;
  }
});

// The host allows one open dialog. Keep the unsaved form only in this call,
// never in plugin storage or in the template's arguments.
async function newGoal() {
  let draft = null;
  for (;;) {
    const answer = await ui.dialog("editor", { title: t.create,
      args: board.hasTemplates || draft ? { newGoal: true, hasTemplates: board.hasTemplates, draft } : null });
    if (!answer || typeof answer !== "object" || Array.isArray(answer) || !answer.templateDraft) return answer;
    draft = answer.templateDraft;
    try {
      const id = await ui.dialog("template", { title: t.fromTemplate, args: { action: "templates", id: null } });
      if (typeof id === "string") return id;
    } catch (e) { await nt.ui.toast(t[errorKey(e)]).catch(() => {}); }
    // Cancel, native back, or confirmed template deletion: the library may
    // have changed, but none of these should discard the ordinary draft.
    await refresh();
  }
}

async function edit(goal?: Goal) {
  const id = goal ? await ui.dialog("editor", { title: t.editTitle, args: goal.id }) : await newGoal();
  if (typeof id !== "string") return;
  await refresh();
  const saved = board?.goals.find((g) => g.id === id);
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
    if (issue === "conflict" || issue === "missing" || issue === "unavailable") await refresh();
    else draw();
    main.querySelector(".alert")?.scrollIntoView({ block: "nearest" });
  } finally {
    busy = false;
    main.removeAttribute("aria-busy");
  }
}

connect(main, ({ language, layout, theme }) => {
  const changed = t !== strings[language];
  t = strings[language];
  healthText = healthStrings[language];
  document.title = t.title;
  main.setAttribute("aria-label", t.title);
  if (changed) dates.clear();
  // A repeated go to the same item is a new navigation, but changing theme
  // with the old item still in context must not reopen a dismissed detail.
  const { item } = nt.context;
  const view = `${language}:${layout}:${theme.base}:${theme.dark}`;
  if (item !== lastItem || (!returnSpot && appearance === view)) {
    returnSpot = undefined;
    pendingItem = item;
    if (item && board) void refresh();
    if (!item && lastItem && selected) back();
  }
  lastItem = item;
  appearance = view;
  if (selected && (changed || !unregister)) registerBack();
  draw();
}, refresh);
window.addEventListener("pagehide", () => {
  closeDetailMenu();
  titleSize.disconnect();
  returnSpot = { id: document.activeElement?.id ?? "", offset: window.scrollY };
  unregister?.();
  unregister = undefined;
  // Never paint formerly authorized titles from the page cache on resume.
  board?.tasks.clear();
  board?.deleted.clear();
  main.replaceChildren();
});
