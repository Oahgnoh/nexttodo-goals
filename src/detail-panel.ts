import { progressOf } from "./goals";
import { canCount, inputsFor, samePosition, type Link } from "./links";
import { boardReader, connect, errorKey, loadBoard, showEntry, store, type Board } from "./host";
import { canAddEntry, entryAction, isNumeric, type Entry } from "./entries";
import { addedReceipt, verifyAdded, verifyFeedback, type FeedbackContext } from "./entry-feedback";
import { periodText } from "./period-view";
import type { Score } from "./progress";
import { strings } from "./strings";
import { el, icon } from "./dom";
import { bridgeHostFocus } from "./next-view";
import "./detail.css";

const main = document.querySelector("main")!;
let t = strings.zh;
let taskId = nt.context.task;
let board: Board | undefined;
let opening = false;
let feedback: FeedbackContext | undefined;
let feedbackTimer = 0;
let feedbackExpired = false;
const detailFocusGroup = ".detail-button, .feedback-action";

function clearFeedback() {
  window.clearTimeout(feedbackTimer);
  feedbackExpired = false;
  feedback = undefined;
}

function scheduleFeedbackExpiry() {
  window.clearTimeout(feedbackTimer);
  feedbackExpired = false;
  feedbackTimer = window.setTimeout(() => {
    if (document.getElementById("entry-feedback")?.contains(document.activeElement)) feedbackExpired = true;
    else { clearFeedback(); draw(); }
  }, 12000);
}

async function toggleFeedback() {
  const expected = feedback?.entry;
  if (!expected || opening) return;
  opening = true;
  try {
    const fresh = await loadBoard();
    const current = verifyFeedback(fresh, expected);
    if (!current) throw Object.assign(new Error(), { code: "conflict" });
    const next: Entry = { ...expected, revoked: !expected.revoked, updatedAt: Math.max(expected.updatedAt, Date.now()) };
    await store.saveEntry(next, expected);
    const updated = verifyFeedback(await loadBoard(), next);
    if (!updated) { clearFeedback(); throw Object.assign(new Error(), { code: "conflict" }); }
    feedback = updated;
    await refresh();
    if (feedback) scheduleFeedbackExpiry();
  } catch (error) {
    clearFeedback();
    await refresh();
    await nt.ui.toast(t[errorKey(error)]).catch(() => {});
  } finally { opening = false; }
}

function scoreText(score: Score) {
  if (score.state === "incomplete") return t.incomplete;
  return score.percent === null ? t.unset : `${score.percent}%`;
}

function position() {
  if (!taskId || !board) return;
  const task = board.tasks.get(taskId), link = board.links.get(taskId);
  if (!task || !link) return;
  const goal = board.goals.find(item => item.id === link.goalId);
  if (!goal) return;
  const { results, evaluation } = progressOf(goal, board.results.get(goal.id) ?? [], inputsFor(goal.id, board));
  const index = results.findIndex(item => item.id === link.resultId);
  const result = results[index];
  const mode = link.resultId === null ? goal.progress : result?.progress;
  const score = result ? evaluation.parts[index] : evaluation.score;
  const logLabel = canAddEntry(goal, mode, evaluation.score, board.creates) ? t[entryAction(mode, board.entries.get(goal.id), link.resultId)] : null;
  return { task, link, goal, result, mode, score, total: evaluation.score, logLabel };
}

async function open(link: Link, log: boolean) {
  if (opening) return;
  opening = true;
  try {
    // Never retarget a click after the task, link or scope changed.
    await refresh();
    const current = position();
    if (!current || !samePosition(current.link, link) || (log && !current.logLabel)) {
      await nt.ui.toast(t.unavailable);
      return;
    }
    if (log) {
      const result = await showEntry(current.logLabel!, link.goalId, link.resultId);
      await refresh();
      const after = position();
      if (after && after.task.id === link.taskId && samePosition(after.link, link)) {
        const receipt = addedReceipt(result);
        const added = receipt && board ? verifyAdded(board, receipt) : undefined;
        clearFeedback();
        if (added) {
          feedback = added;
          scheduleFeedbackExpiry();
          draw();
        }
      }
      if (after && after.task.id === link.taskId && samePosition(after.link, link)) {
        document.getElementById("detail-log-entry")?.focus({ preventScroll: true });
      }
    } else await nt.ui.go("page", { id: "goals", item: link.goalId });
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
  const { task, link, goal, result, mode, score, total, logLabel } = current;
  const state = goal.archivedAt !== null ? t.archived : t[goal.status];
  const progress = goal.summary?.legacy?.result ?? (goal.progress || total.state === "incomplete" ? scoreText(total) : t.unconfigured);
  const heading = el("div", "detail-heading", icon("target"), el("h1", "detail-goal", goal.name));
  const summary = el("div", "detail-progress", el("span", "", `${state} · ${t.progress}`), el("strong", "detail-value", progress));
  const body = el("section", "detail-card", heading, summary);
  if (link.resultId !== null) body.append(el("div", "detail-result", result ? `${t.results} · ${result.title}` : t.lostResult));
  const role = link.role === "count" && canCount(goal, result, task) && task.status !== "dropped" ? t.countRole : t.actionRole;
  const period = periodText(t, mode, score, !!goal.summary);
  const basis = mode?.kind === "frequency" && score.current !== null ? `${t.lifetime} ${score.current} / ${mode.target} ${t[mode.by]}` :
    isNumeric(mode) && score.current !== null ? `${period ? t.lifetime + " " : ""}${score.current} / ${mode.target} ${mode.unit}` : role;
  body.append(el("div", "detail-basis", result ? `${basis} · ${scoreText(score)}` : basis));
  if (period) body.append(el("div", "detail-period", period));

  const view = el("nt-button", "detail-button", t.viewGoal, icon("chevron-right"));
  view.setAttribute("variant", "tonal");
  view.tabIndex = -1;
  view.id = "view-goal";
  view.onclick = () => void open(link, false);
  bridgeHostFocus(view, detailFocusGroup);
  const actions = el("div", "detail-actions", view);
  if (logLabel) {
    const record = el("nt-button", "detail-button", icon("plus"), logLabel);
    record.tabIndex = -1;
    record.id = "detail-log-entry";
    record.onclick = () => void open(link, true);
    bridgeHostFocus(record, detailFocusGroup);
    actions.append(record);
  }
  body.append(actions);
  if (feedback) {
    const bar = el("div", "entry-feedback");
    bar.id = "entry-feedback";
    bar.setAttribute("role", "status");
    const { entry, mode, score } = feedback;
    const value = `${entry.value} ${mode.unit}`;
    const current = `${score.current} / ${score.total} ${mode.unit} · ${score.percent}%`;
    bar.append(icon(entry.revoked ? "rotate-ccw" : "check"),
      el("span", "feedback-text", entry.revoked ? t.feedbackUndone(current) : t.feedbackLogged(value, current)));
    const toggle = el("nt-button", "feedback-action", t[entry.revoked ? "restoreEntry" : "undoEntry"]);
    toggle.setAttribute("variant", "text");
    toggle.tabIndex = -1;
    toggle.id = "feedback-toggle";
    toggle.onclick = () => void toggleFeedback();
    bridgeHostFocus(toggle, detailFocusGroup);
    bar.append(toggle);
    body.append(bar);
  }
  main.replaceChildren(el("nt-card", "", body));
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
}

const refresh = boardReader(snapshot => {
  board = snapshot;
  if (feedback) {
    feedback = snapshot ? verifyFeedback(snapshot, feedback.entry) : undefined;
    if (!feedback) window.clearTimeout(feedbackTimer);
  }
  draw();
});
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
document.addEventListener("focusout", () => {
  if (!feedbackExpired) return;
  window.setTimeout(() => {
    if (document.getElementById("entry-feedback")?.contains(document.activeElement)) return;
    clearFeedback();
    draw();
  }, 0);
});
window.addEventListener("pagehide", () => { clearFeedback(); board = undefined; main.replaceChildren(); });
