import { viewOf } from "./goals";
import { samePosition, type Link } from "./links";
import { boardReader, connect, errorKey, type Board } from "./host";
import { progressTone, scoreText } from "./health-view";
import { goalAccent } from "./accent";
import { panels as strings } from "./shared-strings";
import { el, focusControl, icon, progressBar } from "./dom";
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
  const name = el("span", "detail-goal", goal.name);
  name.title = goal.name;
  const summary = el("span", "detail-progress", el("span", "", state));
  if (score.percent !== null) summary.append(progressBar(score.percent));
  summary.append(el("strong", "detail-value", progress));
  const view = el("button", "detail-card", icon("target"), el("span", "detail-copy", name, summary), icon("chevron-right"));
  view.id = "view-goal";
  view.setAttribute("type", "button");
  view.setAttribute("aria-label", `${t.viewGoal}: ${goal.name}, ${state}, ${t.progress} ${progress}`);
  view.dataset.tone = progressTone(goal, score);
  const accent = goalAccent(goal);
  if (accent) view.style.setProperty("--goal-accent", accent);
  view.onclick = () => void open(link);
  const card = el("nt-card", "", view);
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
