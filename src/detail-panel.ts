import { viewOf } from "./goals";
import { samePosition, type Link } from "./links";
import { boardReader, connect, errorKey, type Board } from "./host";
import { progressTone, scoreText } from "./health-view";
import { goalAccent } from "./accent";
import { panels as strings } from "./shared-strings";
import { el, focusControl, icon, ntButton, progressBar } from "./dom";
import "./detail.css";

const main = document.querySelector("main")!;
let t = strings.zh;
let taskId = nt.context.task;
let board: Board | undefined;
let opening = false;
let entered = false;

function position() {
  if (!taskId || !board) return;
  const task = board.tasks.get(taskId), link = board.links.get(taskId);
  if (!task || !link) return;
  const goal = board.goals.find(item => item.id === link.goalId);
  if (!goal) return;
  return { task, link, goal, score: viewOf(goal, board) };
}

async function open(link: Link) {
  if (opening) return;
  opening = true;
  try {
    // Never retarget a click after the task, link or scope changed.
    await refresh();
    const current = position();
    if (!current || !samePosition(current.link, link)) {
      await nt.ui.toast(t.unavailable);
      return;
    }
    await nt.ui.go("page", { id: "goals", item: link.goalId });
  } catch (error) {
    await nt.ui.toast(t[errorKey(error)]).catch(() => {});
  } finally { opening = false; }
}

function draw() {
  const focus = document.activeElement?.id;
  const current = position();
  if (!current) {
    main.replaceChildren();
    return;
  }
  const { link, goal, score } = current;
  const state = goal.archivedAt !== null ? t.archived : t[goal.status];
  const progress = scoreText(t, score);
  const heading = el("div", "detail-heading", icon("target"), el("h1", "detail-goal", goal.name));
  const summary = el("div", "detail-progress", el("span", "", `${state} · ${t.progress}`), el("strong", "detail-value", progress));
  const body = el("section", "detail-card", heading, summary);
  summary.dataset.tone = progressTone(goal, score);
  const accent = goalAccent(goal);
  if (accent) body.style.setProperty("--goal-accent", accent);
  if (score.percent !== null) {
    body.dataset.tone = summary.dataset.tone;
    body.append(progressBar(score.percent));
  }
  const view = ntButton("tonal", t.viewGoal, icon("chevron-right"));
  view.id = "view-goal";
  view.onclick = () => void open(link);
  body.append(el("div", "detail-actions", view));
  const card = el("nt-card", "", body);
  if (!entered) { card.classList.add("surface-enter"); entered = true; }
  main.replaceChildren(card);
  if (focus) focusControl(document.getElementById(focus));
}

const refresh = boardReader(snapshot => { board = snapshot; draw(); });
connect(main, ({ language }) => {
  t = strings[language];
  document.title = t.taskGoal;
  main.setAttribute("aria-label", t.taskGoal);
  if (taskId !== nt.context.task) {
    taskId = nt.context.task;
    board = undefined;
    void refresh();
  }
  draw();
}, refresh);
window.addEventListener("pagehide", () => { board = undefined; main.replaceChildren(); });
