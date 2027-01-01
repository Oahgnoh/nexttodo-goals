import { viewOf } from "./goals";
import { samePosition, type Link } from "./links";
import { boardReader, connect, errorKey, type Board } from "./host";
import { scoreText } from "./health-view";
import { cardColors, hostAccent, miniInk } from "./card-colors";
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
  const state = goal.archivedAt !== null ? t.archived : goal.status === "paused" ? t.paused : null;
  const value = state ?? scoreText(t, score);
  const { hue, bar } = cardColors(goal, hostAccent(), nt.context.theme.dark);
  const accent = miniInk(hue, nt.context.theme.dark);
  const glyph = el("nt-glyph");
  glyph.setAttribute("icon", goal.icon ?? "target");
  glyph.setAttribute("color", accent);
  glyph.setAttribute("size", "17");
  glyph.setAttribute("aria-hidden", "true");
  const card = el("button", "mini", el("span", "mini-icon", glyph), el("span", "detail-goal", goal.name));
  card.id = "view-goal";
  card.title = goal.name;
  card.setAttribute("aria-label", `${t.viewGoal} · ${goal.name} · ${value}`);
  card.style.setProperty("--goal-accent", hue);
  card.style.setProperty("--signal", bar);
  card.style.setProperty("--mini-ink", accent);
  if (!state && score.percent !== null) {
    card.append(progressBar(score.percent), el("span", "detail-value", value));
  } else {
    const label = el("span", "mini-label", value);
    if (!state && score.state === "incomplete") label.classList.add("problem");
    card.append(label);
  }
  const arrow = icon("chevron-right");
  arrow.setAttribute("size", "15");
  card.append(arrow);
  card.onclick = () => void open(link);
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
