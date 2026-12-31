import { boardReader, connect, errorKey } from "./host";
import { folderGoals } from "./folder";
import { el, icon } from "./dom";
import { bridgeHostFocus } from "./next-view";
import { strings } from "./strings";
import "./folder.css";

const main = document.querySelector("main")!;
let t = strings.zh;
let folder = nt.context.folder;
let rows: ReturnType<typeof folderGoals> = [];
let opening = false;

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
  for (const { goal, count, score, legacy } of rows) {
    const total = legacy ?? (score.state === "incomplete" ? t.incomplete : !goal.progress ? t.unconfigured :
      score.percent === null ? t.unset : `${score.percent}%`);
    const name = el("span", "folder-name", goal.name);
    name.title = goal.name;
    const info = el("span", "folder-info", el("span", "", t.localCount(count)),
      el("strong", "", `${t.overall} ${total}`));
    const heading = el("span", "folder-heading", name);
    if (goal.status !== "active") heading.append(el("span", "folder-status", t[goal.status]));
    info.setAttribute("slot", "sub");
    const row = el("nt-row", "folder-row", el("span", "folder-copy", heading), info);
    row.setAttribute("clickable", "");
    row.setAttribute("chevron", "");
    row.tabIndex = -1;
    row.id = `folder-goal-${goal.id}`;
    row.onclick = () => void open(from, goal.id);
    // Older test hosts do not register nt-row yet; the real component handles
    // Enter/Space itself, while this bridge also covers those plain hosts.
    bridgeHostFocus(row, ".folder-row", !customElements.get("nt-row"));
    list.append(row);
  }
  main.replaceChildren(el("nt-card", "", el("h1", "folder-panel-heading", icon("target"), el("span", "", t.folderGoals)), list));
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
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
