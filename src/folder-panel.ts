import { boardReader, connect, errorKey } from "./host";
import { folderGoals } from "./folder";
import { progressTone, scoreText } from "./health-view";
import { el, focusControl, icon } from "./dom";
import { panels as strings } from "./shared-strings";
import "./folder.css";

const main = document.querySelector("main")!;
let t = strings.zh;
let folder = nt.context.folder;
let rows: ReturnType<typeof folderGoals> = [];
let opening = false;
let entered = false;

async function open(from: string, goalId: string) {
  if (opening) return;
  opening = true;
  try {
    await refresh();
    if (folder !== from || !rows.some(row => row.goal.id === goalId)) {
      await nt.ui.toast(t.unavailable);
      return;
    }
    await nt.ui.go("page", { id: "goals", item: goalId });
  } catch (error) {
    await nt.ui.toast(t[errorKey(error)]).catch(() => {});
  } finally { opening = false; }
}

function draw() {
  const from = folder;
  if (!from || !rows.length) {
    main.replaceChildren();
    return;
  }
  const focus = document.activeElement?.id;
  const list = el("div", "folder-list");
  for (const { goal, count, score } of rows) {
    const name = el("span", "folder-name", goal.name);
    name.title = goal.name;
    const info = el("span", "folder-info", el("span", "", t.localCount(count)),
      el("strong", "", `${t.overall} ${scoreText(t, score)}`));
    const heading = el("span", "folder-heading", name);
    if (goal.status !== "active") {
      const badge = el("nt-badge", "folder-status", t[goal.status]);
      badge.setAttribute("color", "neutral");
      heading.append(badge);
    }
    info.slot = "sub";
    const button = el("nt-row", "folder-row", heading, info);
    button.setAttribute("clickable", "");
    button.setAttribute("chevron", "");
    button.dataset.tone = progressTone(goal, score);
    button.id = `folder-goal-${goal.id}`;
    button.onclick = () => void open(from, goal.id);
    // Keep each nt-row first of its type so the host doesn't add list dividers to grid cells.
    list.append(el("div", "folder-cell", button));
  }
  const card = el("nt-card", "", el("h1", "", icon("target"), t.folderGoals), list);
  if (!entered) { card.classList.add("surface-enter"); entered = true; }
  main.replaceChildren(card);
  if (focus) focusControl(document.getElementById(focus));
}

const refresh = boardReader(snapshot => { rows = folderGoals(folder, snapshot); draw(); });
connect(main, ({ language }) => {
  t = strings[language];
  document.title = t.folderGoals;
  main.setAttribute("aria-label", t.folderGoals);
  if (folder !== nt.context.folder) {
    folder = nt.context.folder;
    rows = [];
    void refresh();
  }
  draw();
}, refresh);
window.addEventListener("pagehide", () => { rows = []; main.replaceChildren(); });
