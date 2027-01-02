import { completeGoal, reopenGoal, same, transition, viewOf, type Goal, type Transition } from "./goals";
import { goalAccent } from "./accent";
import { colorRoles } from "./task-color";
import type { Score } from "./progress";
import { category, isPinned, matchingCards, overviewPlan, togglePin, type Filter, type ListTools, type OverviewCard } from "./overview";
import { boardReader, connect, errorKey, formatDate, loadBoard, readTask, recoverCreate, store, ui, type Board } from "./host";
import { blocked, hasReadyTask, reasonText } from "./task-state";
import { detailAction, detailDestination } from "./detail-action";
import { attachCardMenu, attachMenu, closeDetailMenu } from "./detail-menu";
import { healthOf } from "./health";
import { healthGuidance, healthStrings, healthSummary, progressTone, scoreText } from "./health-view";
import { historyPage, newHistory } from "./history-view";
import { inputsFor, orderedLinks, samePosition, type Link, type PendingCreate, type TaskView } from "./links";
import { taskFilters, taskList, taskFeedback, type TaskFilter } from "./task-list";
import { canCheck, taskUpdate } from "./task-check";
import { nextAction } from "./next-action";
import { nextActionRow } from "./next-action-view";
import { forgetGoalPreferences, getOrder, getSummaryExpanded, getTaskFilter, loadPreferences,
  setOrder, setSummaryExpanded, setTaskFilter } from "./preferences";
import { el, focusControl, icon, ntButton, progressBar as track, type NtSelect } from "./dom";
import { confirmationDay, memorialDays } from "./memorial";
import { completionActivity } from "./insights";
import { editReflection, recentProgressRow, reflectionRow } from "./insights-view";
import { narrowEnglishStatus, strings, type TextKey } from "./strings";
import "./style.css";
import "./regular-tile.css";
import "./next-action.css";
import "./insights.css";
import "./goal-detail.css";

const main = document.querySelector("main")!;
let t = strings.zh;
let healthText = healthStrings.zh;
let board: Board;
let taskFilter: TaskFilter = "doable";
let historyState: ReturnType<typeof newHistory> | undefined;
let filter: Filter = "active";
let listTools: ListTools | undefined;
const searches = new Map<Filter, string>(); // Session only, never stored on the device.
let selected: string | null = null;
let unregister: (() => void) | undefined;
let sidebarSwipeEnabled = false;
let listOffset = 0;
let busy = false;
let issue: TextKey | null = null;
let loadIssue: TextKey | null = null;
let pendingItem: string | undefined;
let lastItem: string | undefined;
let appearance = "";
let summaryExpanded = false;
let celebrateId: string | undefined;
let returnSpot: { id: string; offset: number } | undefined;
let notice: { goalId: string; neighbor?: string } | undefined;
let pageMotion: "detail" | "overview" | null = null;
let taskListMotion: "next" | "prev" | null = null;
let fabEntered = false;
let checking: { taskId: string; filter: TaskFilter } | undefined;

function accentStyle<T extends HTMLElement>(node: T, goal?: Goal): T {
  const accent = goal ? goalAccent(goal) : "";
  if (accent) node.style.setProperty("--goal-accent", accent);
  if (goal) node.dataset.color = goal.color ?? "default";
  return node;
}

// Slide a freshly drawn list in the direction the filter moved, as the community plugin does.
function slideIn(node: Element | null, dir: "next" | "prev") {
  if (!node) return;
  const cls = dir === "next" ? "switch-next" : "switch-prev";
  node.classList.add(cls);
  node.addEventListener("animationend", () => node.classList.remove("switch-next", "switch-prev"), { once: true });
}

function crest(goal: Goal) {
  const glyph = el("nt-glyph");
  glyph.setAttribute("size", "19");
  glyph.setAttribute("icon", goal.icon ?? "target");
  if (goal.color) glyph.setAttribute("color", goal.color);
  const badge = accentStyle(el("span", "crest", glyph), goal);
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
function day(value: string) {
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

function writeReflection(goal: Goal) {
  if (busy || document.getElementById("reflection-dialog")) return;
  editReflection(goal, nt.context.language, async updated => {
    // Use the exact snapshot shown when the dialog opened. A concurrent
    // reopen, edit or removal must not be overwritten by a late save.
    await store.save(updated, goal);
    await refresh();
  });
}

function completionNotice() {
  if (notice) {
    const bar = el("section", "completion-notice");
    bar.id = "completion-notice";
    bar.dataset.tone = "success";
    bar.setAttribute("role", "status");
    bar.append(icon("check"), el("span", "", t.completedNotice));
    const goal = board.goals.find(g => g.id === notice!.goalId);
    if (goal?.status === "completed" && goal.summary && !goal.summary.reflection) {
      bar.append(action("writeReflection", "pencil", () => writeReflection(goal)));
    }
    const view = ntButton("text", t.viewCompleted);
    view.id = "view-completed";
    view.onclick = () => {
      const goalId = notice!.goalId;
      notice = undefined;
      filter = "completed";
      listTools = undefined;
      const scroller = main.querySelector<HTMLElement>(".overview-scroll");
      if (scroller) scroller.scrollTop = 0; else window.scrollTo(0, 0);
      draw();
      const target = document.getElementById(`goal-${goalId}`) ?? selectedFilter();
      target?.focus({ preventScroll: true });
      // Under a saved name or deadline sort the new completion may not be first.
      target?.scrollIntoView({ block: "nearest" });
    };
    bar.append(view);
    return bar;
  }
}

function confirmable(source: Board, goal: Goal, score: Score) {
  // Missing or malformed links already yield an incomplete live score.
  return score.achieved && !goal.summary && goal.status === "active" && !source.readError &&
    !source.creates.some(p => p.link.goalId === goal.id);
}

function confirmBasis(source: Board, goalId: string) {
  const goal = source.goals.find(g => g.id === goalId);
  if (!goal || !confirmable(source, goal, viewOf(goal, source))) return;
  const tasks = (source.byGoal.get(goalId) ?? []).map(link =>
    ({ link, task: source.tasks.get(link.taskId), deleted: source.deleted.has(link.taskId) }));
  return { goal, tasks };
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
  const activity = completionActivity(after.goal, fresh);
  await store.save(completeGoal(after.goal, Date.now(), inputsFor(goalId, fresh), activity), after.goal);
  return "done";
}

function visibleCards(cards: OverviewCard[]) {
  return matchingCards(cards, listTools ?? { query: "", order: getOrder() }, nt.context.language);
}

async function confirmFromCard(goalId: string) {
  const { cards } = overviewPlan(board, filter);
  const ids = visibleCards(cards).map(card => card.goal.id);
  const index = ids.indexOf(goalId);
  const neighbor = ids[index + 1] ?? ids[index - 1];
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
    const target = (neighbor && document.getElementById(`goal-${neighbor}`)) || selectedFilter();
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
  const days = memorialDays(goal.start, summary.at, board.zone);
  const dates = el("span", "memorial-range");
  if (days && days > 1 && goal.start) dates.append(day(goal.start), " – ");
  dates.append(end ? day(end) : stamp(summary.at));
  card.append(el("div", "memorial-head", el("span", "memorial-kicker", t.completedOn), dates));
  card.append(el("h2", "memorial-title", goal.name));
  const main = el("strong", "memorial-value"), unit = el("span", "memorial-unit"), percent = el("span", "memorial-percent");
  main.textContent = String(score.current);
  unit.textContent = t.memorialTasksUnit(score.total ?? 0);
  percent.textContent = score.percent === null ? "" : `${score.percent}%`;
  card.append(el("div", "pair memorial-metric", el("span", "memorial-final", main, unit), percent));
  const duration = [];
  if (days !== undefined) duration.push(t.memorialDays(days));
  if (summary.activeDays !== undefined) duration.push(t.activeDays(summary.activeDays));
  if (duration.length) card.append(el("p", "memorial-days", duration.join(" · ")));
  card.append(el("p", "memorial-feedback", t.memorialDone));
  card.append(el("p", "basis", t.frozenBasis));
  return card;
}

function taskAmount(current: number, total: number) {
  const count = el("span", "", `${current} / ${total} ${healthText.tasks(total)}`);
  count.setAttribute("aria-hidden", "true");
  const amount = el("span", "tile-value", el("span", "sr-only", t.tasksDone(current, total)), count);
  const left = total - current;
  if (left > 0) amount.append(el("span", "tile-left", healthText.remaining(left)));
  return amount;
}

const shortDates = {
  zh: new Intl.DateTimeFormat("zh", { month: "short", day: "numeric", timeZone: "UTC" }),
  en: new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" }),
};
function tileDue(value: string) {
  if (value.slice(0, 4) !== board.clock.day.slice(0, 4)) return day(value);
  const time = el("time", "", shortDates[nt.context.language].format(new Date(value)));
  time.setAttribute("datetime", value);
  time.title = value;
  return time;
}

function tileNotice({ goal, score }: OverviewCard) {
  if (score.state === "incomplete") return; // Already displayed instead of the amount.
  if (board.creates.some(item => item.link.goalId === goal.id)) return { tone: "warn", symbol: "rotate-ccw", text: t.unfinished };
  if (goal.summary) return goal.status === "completed" ? { tone: "success", symbol: "check", text: t.completedOn } :
    { tone: "muted", symbol: "folder", text: t.archivedOn };
  if (goal.status === "paused") return { tone: "muted", symbol: "pause", text: t.paused };
  if (score.achieved) return { tone: "success", symbol: "check", text: t.readyPending, cls: "met" };
  const health = healthOf(goal, score, board);
  const alert = health && healthSummary(healthText, health);
  if (alert) return { ...alert, cls: "health-summary" };
  if (hasReadyTask(goal, board)) return;
  const reason = blocked(goal, board, score);
  if (reason.key === "notLinked" || reason.key === "noneReady") return;
  return { tone: "muted", symbol: "clock", text: reasonText(t, reason), cls: "step-hint" };
}

function cardCommands(button: HTMLElement, card: OverviewCard) {
  // An edit can move this card to the top; a status change can remove it
  // from the current filter. Follow the result in the displayed search order.
  const row = button.closest(".goal-card")!;
  const neighbor = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector(".tile")?.id;
  return goalActions(card, task => run(async () => {
    await task();
    if (button.isConnected || selected || historyState || loadIssue) return;
    const target = document.getElementById(button.id) ?? (neighbor ? document.getElementById(neighbor) : null)
      ?? document.getElementById("goal-search") ?? selectedFilter() ?? document.getElementById("create");
    if (target?.id === "goal-filter") target.tabIndex = -1;
    focusControl(target);
    target?.scrollIntoView({ block: "nearest" });
  })).commands;
}

function tile(card: OverviewCard) {
  const { goal, score } = card;
  const title = el("span", "tile-heading", crest(goal), el("span", "goal-name", goal.name));
  if (isPinned(goal)) {
    const mark = el("span", "pin-mark", icon("pin"), el("span", "sr-only", t.pinned));
    mark.title = t.pinned;
    title.append(mark);
  }
  const copy = el("span", "tile-copy", title);
  const meta = el("span", "meta");
  const { current, total, percent } = score;
  if (current !== null && total !== null && percent !== null) {
    title.append(el("span", "percentage", String(percent), el("span", "", "%")));
    copy.append(track(percent));
    meta.append(taskAmount(current, total));
  } else {
    const symbol = score.state === "incomplete" ? "triangle-alert" : "circle";
    meta.append(el("span", "placeholder", icon(symbol), scoreText(t, score)));
  }
  const canConfirm = confirmable(board, goal, score);
  const notice = tileNotice(card);
  const timing = el("span", "tile-timing");
  if (goal.due) timing.append(el("span", "date", icon("calendar"), tileDue(goal.due)));
  if (notice) {
    if (canConfirm && notice.cls === "met") meta.append(el("span", "sr-only", notice.text));
    else timing.append(el("span", `tile-notice ${notice.cls ?? ""}`, icon(notice.symbol), notice.text));
  }
  if (timing.hasChildNodes()) meta.append(timing);
  copy.append(meta);
  const button = el("button", "tile", copy);
  accentStyle(button, goal);
  const accent = goalAccent(goal);
  if (accent) {
    const roles = colorRoles(accent);
    button.style.setProperty("--tile-color", nt.context.theme.dark ? roles.dark : roles.light);
  }
  button.dataset.tone = notice?.tone ?? progressTone(goal, score);
  button.id = `goal-${goal.id}`;
  button.onclick = () => openGoal(goal);
  attachCardMenu(button, () => cardCommands(button, card));
  const stack = el("div", "regular", button);
  if (canConfirm) stack.append(confirmButton(goal, true));
  const next = nextAction(goal, board);
  if (next) stack.append(nextActionRow(next, nt.context.language,
    control => void run(() => checkTask(next.link, next.task, control, true)),
    () => void run(() => openTask(next.task.id))));
  return el("article", "goal-card", stack);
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

function selectedFilter() {
  return document.getElementById("goal-filter");
}

// Shorten labels rather than scaling the native control and its text.
function fitStatusFilter() {
  const seg = selectedFilter();
  if (!seg) return;
  const bar = seg.parentElement!;
  // Reserve the possible search slot even on tabs with fewer results so a
  // status switch doesn't replace the host's buttons mid-animation.
  const room = bar.clientWidth - (bar.hasAttribute("data-searchable") ? 2 : 1) * 44; // 36px tool + 8px gap
  const en = nt.context.language === "en";
  // Four equal tabs: each has 28px of padding, plus 4px around the group.
  const short = room < (en ? 312 : 284);
  const compact = nt.context.layout !== "wide" || room < 416;
  for (const option of seg.querySelectorAll("option")) {
    const key = option.value as Filter;
    let label = t[key];
    if (en && room < 264) label = narrowEnglishStatus[key];
    else if (short) label = t.compactStatus[key];
    else if (en && key === "completed" && compact) label = t.compactStatus.completed;
    else if (en && key === "archived" && room < 360) label = t.compactStatus.archived;
    if (option.textContent !== label) option.textContent = label;
  }
}
window.addEventListener("resize", fitStatusFilter);

// Host segmented control, as the community plugin uses: options in, one value out.
// A saved sort must remain adjustable even after the list shrinks.
const searchThreshold = 2;
function statusFilter(counts: Record<Filter, number>, choose: (next: Filter) => void) {
  const wrapper = el("div", "status-filter");
  wrapper.toggleAttribute("data-searchable", !!listTools || Object.values(counts).some(n => n >= searchThreshold));
  const seg = el("nt-segmented", "filter-seg") as HTMLElement & { value: string };
  seg.id = "goal-filter";
  seg.setAttribute("aria-label", t.goalStatus);
  for (const key of Object.keys(counts) as Filter[]) {
    const option = new Option(t[key], key);
    option.title = t[key];
    seg.append(option);
  }
  seg.value = filter;
  seg.addEventListener("change", () => {
    const next = seg.value as Filter;
    if (next !== filter) choose(next);
  });
  const history = el("button", "overview-tool", icon("chart-column"));
  history.id = "open-history";
  history.title = t.history;
  history.setAttribute("aria-label", t.history);
  history.onclick = () => openHistory();
  wrapper.append(seg, history);
  return wrapper;
}

function searchableList(host: HTMLElement, cards: OverviewCard[], tools: ListTools) {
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
  host.append(controls, grid, empty);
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
  search.oninput = update;
  sort.onchange = () => {
    update();
    void setOrder(tools.order);
  };
  update();
}

// Floating create button, anchored to the content column like the community plugin.
function createFab() {
  const plus = icon("plus");
  plus.setAttribute("size", "22");
  const button = el("button", "fab", plus, el("span", "", t.create)) as HTMLButtonElement;
  button.id = "create";
  button.type = "button";
  if (!fabEntered) { button.classList.add("surface-enter"); fabEntered = true; }
  button.onclick = () => void run(() => edit());
  return button;
}

function overview() {
  if (!board.goals.length) {
    const create = action("create", "plus", () => void run(() => edit()), "filled");
    const empty = el("div", "welcome-copy", el("h1", "empty-title", t.empty));
    empty.setAttribute("role", "status");
    empty.append(el("span", "hint", t.hint));
    return el("section", "welcome", empty, el("div", "actions", create));
  }
  const section = el("section", "overview");
  const fab = createFab();
  let plan = overviewPlan(board, filter);
  // Like the community plugin: the bar stays fixed and transparent over the host canvas,
  // while only the list below it scrolls inside its own host.
  const scroll = el("div", "overview-scroll");
  scroll.id = "overview-scroll";
  // The segmented control stays put while its mark slides; only what is below it is drawn anew.
  const choose = (next: Filter, dir: "next" | "prev") => {
    if (listTools) searches.set(filter, listTools.query);
    else searches.delete(filter);
    filter = next;
    const query = searches.get(next);
    listTools = query === undefined || !plan.counts[next] ? undefined : { query, order: getOrder() };
    issue = null;
    notice = undefined;
    document.getElementById("completion-notice")?.remove();
    paint(dir);
    scroll.scrollTop = 0;
    listOffset = 0;
  };
  const order = Object.keys(plan.counts) as Filter[];
  const status = statusFilter(plan.counts, (next: Filter) => {
    choose(next, order.indexOf(next) >= order.indexOf(filter) ? "next" : "prev");
  });
  section.append(el("div", "overview-bar", status), scroll);
  function paint(dir?: "next" | "prev") {
    plan = overviewPlan(board, filter);
    const { counts, cards } = plan;
    status.querySelector("#goal-find")?.remove();
    if (counts[filter] >= searchThreshold || listTools) {
      const toggle = el("button", "overview-tool", icon(listTools ? "x" : "search"));
      toggle.id = "goal-find";
      toggle.title = listTools ? `${t.close} · ${t.findGoals}` : t.findGoals;
      toggle.setAttribute("aria-label", toggle.title);
      toggle.setAttribute("aria-expanded", String(!!listTools));
      if (listTools) toggle.setAttribute("aria-controls", "goal-tools");
      toggle.onclick = () => {
        listTools = listTools ? undefined : { query: "", order: getOrder() };
        draw();
        const target = document.getElementById(listTools ? "goal-search" : "goal-find") ?? selectedFilter();
        target?.focus();
        target?.scrollIntoView({ block: "nearest" });
      };
      status.querySelector("#open-history")!.before(toggle);
    }
    scroll.querySelectorAll(":scope > .goal-tools, :scope > .grid, :scope > nt-empty").forEach(node => node.remove());
    let list: Element | null = null;
    if (listTools) searchableList(scroll, cards, listTools);
    else if (cards.length) { list = el("div", "grid", ...visibleCards(cards).map(tile)); scroll.append(list); }
    else if (!counts[filter]) {
      const empty = { active: t.noActive, paused: t.noPaused, archived: t.noArchived, completed: t.noCompleted };
      list = el("nt-empty", "", empty[filter]);
      scroll.append(list);
    }
    if (dir) slideIn(list, dir);
    section.append(fab);
  }
  paint();
  return section;
}

function shortName(name: string) {
  const chars = Array.from(name);
  return chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : name;
}

async function linkDialog(goalId?: string, existing?: string) {
  const taskId = existing ?? await ui.pickTask().catch(error => {
    if (["missing", "forbidden"].includes(errorKey(error))) throw Object.assign(new Error(), { code: "unavailable" });
    throw error;
  });
  if (!taskId) return;
  const args: Record<string, string> = goalId ? { taskId, goalId } : { taskId };
  await ui.dialog("link", { title: existing ? t.manageLink : t.linkHere, args });
  await refresh();
}

function canCreate(goal: Goal) {
  return !goal.summary && goal.status === "active" && !board.readError && !board.incomplete.has(goal.id) &&
    !board.creates.some(p => p.link.goalId === goal.id);
}

async function newTask(goalId: string) {
  const saved = await ui.dialog("create-task", { title: t.createTask, args: { goalId } });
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
  const linked = current && samePosition(current, item.link);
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

// A refresh can arrive before apply resolves. Keep the row in its current filter
// just long enough to show feedback, never a cached title or a guessed score.
async function checkTask(link: Link, task: TaskView, button: HTMLElement, fromCard = false) {
  const { taskId, goalId } = link;
  const inPlace = () => fromCard ? !selected && !historyState : selected === goalId;
  if (fromCard) button.setAttribute("aria-busy", "true");
  const fresh = await loadBoard();
  if (!button.isConnected || !inPlace()) {
    if (fromCard) button.removeAttribute("aria-busy");
    return;
  }
  const goal = fresh.goals.find(g => g.id === goalId);
  const current = fresh.tasks.get(taskId);
  if (!goal || goal.summary || goal.archivedAt !== null || goal.status !== "active" || !current ||
      (fromCard && nextAction(goal, fresh)?.task.id !== taskId) ||
      !same(fresh.links.get(taskId), link) || !same(current, task) || !canCheck(current)) {
    await refresh();
    await ui.toast(t.taskChanged);
    return;
  }
  const filter = taskFilter;
  if (!fromCard) checking = { taskId, filter };
  try {
    try { await nt.apply([taskUpdate(current, fresh.clock.day)]); }
    finally { await refresh(); }
  } catch (error) {
    const key = errorKey(error);
    checking = undefined;
    // The refresh in `finally` may have rendered the row from the old filter
    // while feedback was held. Reconcile it with the current authorized data.
    if (selected === goalId && !loadIssue) draw();
    await ui.toast(key === "forbidden" ? t.taskDenied : key === "slowDown" ? t.slowDown : t.taskChanged);
    return;
  } finally {
    checking = undefined;
  }
  if (loadIssue || !inPlace() || (!fromCard && taskFilter !== filter)) return;
  const after = board.tasks.get(taskId);
  const completed = task.status !== "done" && after && (after.status === "done" ||
    (task.repeating && (after.completions ?? 0) > (task.completions ?? 0)));
  if (completed) void ui.sound("done").catch(() => {});
  if (fromCard) {
    if (!completed) await ui.toast(t.taskChanged);
    // Refresh replaces the button. Don't move focus if the user has navigated elsewhere.
    if (document.activeElement === main) {
      const tile = document.getElementById(`goal-${goalId}`);
      focusControl(tile?.parentElement?.querySelector<HTMLElement>(".next-check, .goal-confirm") ?? tile);
    }
    return;
  }
  const check = document.getElementById(`check-${taskId}`);
  const nextOccurrence = !!completed && task.repeating && after?.status !== "done";
  if (check && after) taskFeedback(check, !!completed, nextOccurrence, draw);
}

function command(key: TextKey, symbol: string, click?: () => void, id: string = key) {
  const button = el("button", "row-action", icon(symbol), t[key]);
  button.id = id;
  if (click) button.onclick = click;
  return button;
}

function heroGlyph(goal: Goal, size: number) {
  const glyph = el("nt-glyph");
  glyph.setAttribute("size", String(size));
  glyph.setAttribute("icon", goal.icon ?? "target");
  return glyph;
}

function detailHero(goal: Goal, status: string, score: Score, suppress: boolean, more: HTMLElement) {
  const hero = el("section", "detail-hero");
  const watermark = el("div", "detail-hero-wm", heroGlyph(goal, 160));
  watermark.setAttribute("aria-hidden", "true");
  const avatar = el("span", "detail-hero-avatar", heroGlyph(goal, 30));
  avatar.setAttribute("aria-hidden", "true");
  const title = el("h1", "detail-hero-name", goal.name);
  title.id = "goal-title";
  const badges = el("div", "detail-hero-badges", el("span", "detail-hero-badge", status));
  if (isPinned(goal)) badges.append(el("span", "detail-hero-badge", t.pinned));
  const heading = el("div", "detail-hero-title", title, badges);
  const top = el("div", "detail-hero-top", avatar, heading);
  const text = suppress ? t.incomplete : scoreText(t, score);
  const numeric = !suppress && score.percent !== null;
  const value = el("strong", `detail-hero-num percentage${numeric ? "" : " text"}`, text);
  const figure = el("div", "detail-hero-figure", value);
  const summary = numeric ? t.tasksDone(score.current!, score.total!) : caption(score);
  if (!suppress && summary && (numeric || summary !== text)) {
    figure.append(el("span", "detail-hero-unit", summary));
  }
  const fig = el("div", "detail-hero-fig", figure);
  if (numeric) fig.append(track(score.percent!));
  if (goal.due) {
    // Say which date this is: a lone date reads as either start or due.
    // Chinese puts the tag after the date, English reads naturally before it.
    const extra = el("div", "detail-hero-extra", icon("calendar"));
    const dueTag = el("span", "detail-hero-due", t.dueTag);
    const dueDay = day(goal.due);
    if (nt.context.language === "en") extra.append(dueTag, dueDay);
    else extra.append(dueDay, dueTag);
    const stillHeading = !goal.summary && goal.status !== "completed" && goal.archivedAt === null;
    if (stillHeading) {
      const left = Math.round((Date.parse(goal.due + "T00:00Z") - Date.parse(board.clock.day + "T00:00Z")) / 86_400_000);
      const note = left > 0 ? t.daysLeft(left) : left === 0 ? t.todayDue : t.overdueBy(-left);
      extra.append(el("span", "detail-hero-left", note));
    }
    fig.append(extra);
  }
  hero.append(watermark, top, fig, more);
  return hero;
}

function locate(id: string) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}

function goalActions({ goal, score }: OverviewCard, execute = run) {
  const archived = goal.archivedAt !== null;
  const links = board.byGoal.get(goal.id) ?? [];
  const pending = board.creates.filter(p => p.link.goalId === goal.id);
  const recovering = pending.length > 0;
  const invisible = links.some(l => !board.tasks.has(l.taskId) && !board.deleted.has(l.taskId));
  const restricted = invisible || board.incomplete.has(goal.id);
  const primary = detailAction(goal, score, { recovering, restricted });
  const blockedView = primary === "recover" || primary === "retry";
  // Don't archive a score based on changed links or a stale task snapshot.
  async function freeze() {
    const fresh = await loadBoard();
    if (!same(links, fresh.byGoal.get(goal.id) ?? []) || fresh.readError ||
        !same(score, viewOf(goal, fresh))) {
      throw Object.assign(new Error(), { code: "conflict" });
    }
    const inputs = inputsFor(goal.id, fresh);
    const next = transition(goal, "archive", Date.now(), inputs);
    await store.save(next, goal);
    await refresh();
  }
  function change(key: Transition, symbol: string, menu = true) {
    return (menu ? command : action)(key, symbol, () => void execute(async () => {
      if (key === "archive" && !goal.summary) return freeze();
      await store.save(transition(goal, key, Date.now()), goal);
      await refresh();
    }));
  }
  const commands: HTMLElement[] = [];
  if (!goal.summary) commands.push(command("edit", "pencil", () => void execute(() => edit(goal))));
  if (category(goal) === "active") {
    commands.push(command(goal.pinned ? "unpin" : "pin", goal.pinned ? "pin-off" : "pin", () => void execute(async () => {
      await store.save(togglePin(goal), goal);
      await refresh();
    })));
  }
  if (archived) {
    if (blockedView) commands.push(change("restore", "rotate-ccw"));
  } else {
    if (goal.status === "active") commands.push(change("pause", "pause"));
    if (goal.status === "paused" && blockedView) commands.push(change("resume", "play"));
    if (goal.status === "completed") commands.push(command("reopen", "rotate-ccw", () => void execute(async () => {
      if (!await ui.confirm(goal.summary?.reflection ? t.reopenReflection : t.reopenPrompt)) return;
      await store.save(reopenGoal(goal, Date.now()), goal);
      summaryExpanded = false;
      celebrateId = undefined;
      await refresh();
    })));
    if (!blockedView) commands.push(change("archive", "flag"));
  }
  commands.push(command("remove", "trash-2", () => void execute(async () => {
    if (!await ui.confirm(t.confirm(shortName(goal.name)))) return;
    try {
      await store.remove(goal);
      void forgetGoalPreferences(goal.id);
    } finally { await refresh(); }
  })));
  return { archived, links, pending, invisible, primary, blockedView, change, commands };
}

function details(goal: Goal) {
  const score = viewOf(goal, board);
  const { archived, links, pending, invisible, primary, blockedView, change, commands } = goalActions({ goal, score });
  const health = !blockedView ? healthOf(goal, score, board) : undefined;
  const status = archived ? `${t.archived} · ${t[goal.status]}` : t[goal.status];
  const suppress = !goal.summary && blockedView;
  const more = el("button", "detail-hero-more") as HTMLButtonElement;
  more.id = "more";
  more.type = "button";
  more.setAttribute("aria-label", t.more);
  more.title = t.more;
  const dots = icon("ellipsis");
  dots.setAttribute("size", "20");
  more.append(dots);
  const page = accentStyle(el("section", "detail"), goal);
  page.dataset.tone = suppress ? "error" : progressTone(goal, score, health && healthSummary(healthText, health)?.tone);
  page.append(detailHero(goal, status, score, suppress, more));
  const panel = el("section", "detail-card detail-action");

  const create = canCreate(goal) ? () => void run(() => newTask(goal.id)) : undefined;
  const link = () => void run(() => linkDialog(goal.id));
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
        void setSummaryExpanded(goal.id, summaryExpanded);
        draw();
        // Keep the reader's place: the summary grows below this button, so
        // redraw and return focus without scrolling the viewport to the card.
        focusControl(document.getElementById("viewSummary"));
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
        // Celebrate immediately, but don't overwrite a manually chosen state on later visits.
        summaryExpanded = true;
        celebrateId = goal.id;
        await refresh();
        celebrateId = undefined;
        focusControl(document.getElementById("viewSummary"));
      })));
      break;
    case "addTask": break; // Both actions live on the linked tasks card.
  }
  if (goal.summary) {
    const summary = el("div", "snapshot");
    summary.id = "snapshot";
    summary.tabIndex = -1;
    if (goal.status === "completed" && (summaryExpanded || archived)) {
      summary.append(memorialCard(goal, score), reflectionRow(goal, nt.context.language, () => writeReflection(goal)));
    }
    else summary.append(goal.status === "completed" ? t.completedOn : t.archivedOn, " · ", stamp(goal.summary.at));
    panel.append(summary);
  }
  if (archived) panel.append(el("p", "muted", t.archiveNote));
  if (!blockedView && !goal.summary && goal.status === "active" && !score.achieved) {
    if (!hasReadyTask(goal, board)) {
      const reason = blocked(goal, board, score);
      if (reason.key !== "notLinked") panel.append(el("p", "step-hint", reasonText(t, reason)));
    }
  }

  const guidance = health && healthGuidance(healthText, goal, health);
  if (guidance) panel.insertBefore(guidance, panel.querySelector(":scope > .primary"));
  if (!blockedView && !goal.summary && goal.status === "active" && score.state === "ready") {
    const recent = recentProgressRow(goal, board, nt.context.language);
    if (recent) page.append(recent);
  }
  if (panel.childElementCount) page.append(panel);
  if (goal.description) {
    const info = el("section", "detail-card detail-info",
      el("div", "notes", el("h3", "muted", t.description), el("p", "", goal.description)));
    info.id = "detail-info";
    info.tabIndex = -1;
    page.append(info);
  }

  attachMenu(page, more, commands);

  if (!goal.summary || links.length) {
    const order = board.orders.get(goal.id);
    page.append(taskList(nt.context.language, board, orderedLinks(links, order), taskFilter, {
      create, link: goal.summary ? undefined : link,
      reorder: goal.summary || board.readError || board.incomplete.has(goal.id) ? undefined : next => void run(async () => {
        await store.saveOrder(goal.id, next, order);
        await refresh();
      }),
      checking: checking?.filter === taskFilter ? checking.taskId : undefined,
      check: goal.summary || archived || goal.status !== "active" ? undefined :
        (link, task, button) => void run(() => checkTask(link, task, button)),
      filter: (key, focusId) => {
        if (key === taskFilter) return;
        taskListMotion = taskFilters.indexOf(key) > taskFilters.indexOf(taskFilter) ? "next" : "prev";
        taskFilter = key;
        void setTaskFilter(goal.id, key);
        draw();
        focusControl(document.getElementById(focusId));
      },
      open: id => void run(() => openTask(id)),
      manage: id => void run(() => linkDialog(undefined, id)),
    }));
  }
  return page;
}

function back() {
  closeDetailMenu();
  notice = undefined;
  celebrateId = undefined;
  pageMotion = "overview";
  const returnId = historyState ? "open-history" : `goal-${selected}`;
  selected = null;
  historyState = undefined;
  unregister?.();
  unregister = undefined;
  issue = null;
  draw();
  const scroller = main.querySelector<HTMLElement>(".overview-scroll");
  if (scroller) scroller.scrollTop = listOffset; else window.scrollTo(0, listOffset);
  const target = document.getElementById(returnId);
  (target ?? document.getElementById("goal-search") ?? main).focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
}

function registerBack() {
  unregister?.();
  unregister = ui.onBack(() => {
    unregister = undefined; // NextTodo already popped this level.
    back();
  }, { title: historyState ? t.history : t.details });
}

function enterPage() {
  const scroller = main.querySelector<HTMLElement>(".overview-scroll");
  if (scroller) listOffset = scroller.scrollTop;
  notice = undefined;
  celebrateId = undefined;
  pageMotion = "detail";
  registerBack();
  issue = null;
  draw();
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

function openHistory(goalId?: string) {
  selected = null;
  historyState = newHistory(goalId);
  enterPage();
}

function openGoal(goal: Goal, section?: string) {
  if (section === "history") return openHistory(goal.id);
  historyState = undefined;
  summaryExpanded = getSummaryExpanded(goal.id);
  taskFilter = getTaskFilter(goal.id);
  selected = goal.id;
  filter = category(goal);
  enterPage();
  // Recovery and access warnings take precedence over a requested section.
  if (!section || main.querySelector(".alert, .recovery")) return;
  if (section === "links") locate("linked-tasks");
  if (section === "info") locate(document.getElementById("detail-info") ? "detail-info" : "goal-title");
}

// API 1.13 is optional. Leave horizontal gestures to the task list and trend chart on subpages.
function setSidebarSwipe(on: boolean) {
  if (on === sidebarSwipeEnabled || !("sidebarSwipe" in ui) || typeof ui.sidebarSwipe !== "function") return;
  ui.sidebarSwipe(on);
  sidebarSwipeEnabled = on;
}

function draw() {
  closeDetailMenu();
  const focusId = document.activeElement?.id;
  const records = board?.goals;
  const active = records?.find((g) => g.id === selected);
  if (active && filter !== category(active)) {
    filter = category(active);
    listTools = undefined;
    listOffset = 0;
  }
  if (records && ((selected && !active) || (historyState && !records.length))) { back(); return; }
  const onOverview = !active && !historyState;
  setSidebarSwipe(onOverview && !pendingItem && nt.context.layout === "narrow");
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
    if (onOverview && board?.cleanup.length) body.append(el("div", "alert", t.cleanup, action("retryCleanup", "rotate-ccw", () => void run(async () => {
      const id = board.cleanup[0];
      await store.retryRemoval(id);
      void forgetGoalPreferences(id);
      await refresh();
    }))));
    if (onOverview) for (const item of board?.creates ?? []) body.append(recovery(item));
    if (!records) body.append(el("p", "muted", t.loading));
    else if (historyState) body.append(historyPage(board, historyState, nt.context.language, id => void run(() => openTask(id))));
    else body.append(active ? details(active) : overview());
  }
  const priorScroll = main.querySelector<HTMLElement>(".overview-scroll")?.scrollTop;
  main.replaceChildren(body);
  if (onOverview) fitStatusFilter();
  const nextScroll = main.querySelector<HTMLElement>(".overview-scroll");
  if (nextScroll && priorScroll !== undefined) nextScroll.scrollTop = priorScroll;
  if (pageMotion) {
    const motion = pageMotion;
    pageMotion = null;
    if (motion === "detail") main.querySelector(".detail")?.classList.add("enter");
    else slideIn(main.querySelector(".overview .grid:not([hidden]), .overview nt-empty:not([hidden])"), "prev");
  }
  if (taskListMotion) {
    const motion = taskListMotion;
    taskListMotion = null;
    slideIn(main.querySelector(".linked-tasks .task-list > :last-child"), motion);
  }
  const bar = onOverview && completionNotice();
  if (bar) {
    const preferred = notice?.neighbor;
    const wanted = notice?.goalId;
    const anchor = (preferred ? document.getElementById(`goal-${preferred}`) : null)?.closest(".regular") ??
      (wanted ? document.getElementById(`goal-${wanted}`)?.closest(".regular") : null) ??
      [...main.querySelectorAll(".regular")].at(-1);
    if (anchor) anchor.after(bar);
    else {
      const fallback = main.querySelector(".welcome .actions, .overview .overview-scroll");
      if (fallback?.matches(".overview-scroll")) fallback.prepend(bar);
      else if (fallback) fallback.after(bar);
      else main.prepend(bar);
    }
  }
  if (focusId && focusId !== main.id) {
    let target = document.getElementById(focusId);
    if (focusId.startsWith("goal-filter") && !target) target = selectedFilter();
    if (focusId.startsWith("check-") && !target) target = main.querySelector(".task-filter[aria-pressed=true]");
    focusControl(target ?? main);
  }
}

const refresh = boardReader((snapshot, error) => {
  if (snapshot) {
    if (board?.clock.day !== snapshot.clock.day) dates.clear();
    snapshot.goals.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    board = snapshot;
    if (notice && !snapshot.goals.some(g => g.id === notice!.goalId && category(g) === "completed")) notice = undefined;
    loadIssue = null;
    if (pendingItem) {
      const destination = detailDestination(pendingItem);
      const goal = board.goals.find(g => g.id === destination?.id);
      pendingItem = undefined;
      if (goal) return openGoal(goal, destination?.section);
      if (selected || historyState) back();
      // The host can keep a deleted goal in context and re-send it with any
      // later context event. Landing on the overview is the answer; a sticky
      // "goal not found" alert there would be both stale and unactionable.
    }
  } else {
    loadIssue = errorKey(error);
    notice = undefined;
  }
  draw();
  if (returnSpot && snapshot) {
    const target = document.getElementById(returnSpot.id) ?? main;
    window.scrollTo(0, returnSpot.offset);
    focusControl(target);
    if (target !== main) target.scrollIntoView({ block: "nearest" });
    returnSpot = undefined;
  }
});

async function edit(goal?: Goal) {
  const id = await ui.dialog("editor", { title: goal ? t.editTitle : t.create, args: goal?.id ?? null });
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
    if (!item && lastItem && (selected || historyState)) back();
  }
  lastItem = item;
  appearance = view;
  if ((selected || historyState) && (changed || !unregister)) registerBack();
  draw();
}, () => void loadPreferences().then(refresh));
window.addEventListener("pagehide", () => {
  setSidebarSwipe(false);
  closeDetailMenu();
  returnSpot = { id: document.activeElement?.id ?? "", offset: window.scrollY };
  unregister?.();
  unregister = undefined;
  // Never paint formerly authorized titles from the page cache on resume.
  board?.tasks.clear();
  board?.deleted.clear();
  main.replaceChildren();
});
