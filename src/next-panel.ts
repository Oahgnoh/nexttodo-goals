import { boardReader, connect, errorKey, openAction, type Board } from "./host";
import { topActions, type Action } from "./next";
import { actionButton } from "./next-view";
import { el, focusControl } from "./dom";
import { panels as strings } from "./shared-strings";
import "./surfaces.css";
import "./next.css";

const main = document.querySelector("main")!;
let board: Board | undefined;
let t = strings.zh;
let opening = false;
let entered = false;

async function open(action: Action) {
  if (opening) return;
  opening = true;
  try {
    await refresh();
    await openAction(action, board);
  } catch (error) {
    await refresh();
    await nt.ui.toast(t[errorKey(error)]).catch(() => {});
  } finally { opening = false; }
}

function draw() {
  const focus = document.activeElement?.id;
  const actions = board ? topActions(board) : [];
  if (!actions.length) {
    main.replaceChildren(); // No header, padding or minimum height when empty.
    return;
  }
  const list = el("div", "steps", ...actions.map(action => actionButton(t, action, () => void open(action), "panel")));
  const card = el("nt-card", "", el("h1", "", t.nextGoals), list);
  if (!entered) { card.classList.add("surface-enter"); entered = true; }
  main.replaceChildren(card);
  if (focus) focusControl(document.getElementById(focus));
}

const refresh = boardReader(snapshot => { board = snapshot; draw(); }, true);
connect(main, ({ language }) => {
  t = strings[language];
  document.title = t.nextGoals;
  main.setAttribute("aria-label", t.nextGoals);
  draw();
}, refresh);
window.addEventListener("pagehide", () => { board = undefined; main.replaceChildren(); });
