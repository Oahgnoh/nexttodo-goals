import { el } from "./dom";
import { ui } from "./host";

let dismiss: (() => void) | undefined;
export function closeDetailMenu() { dismiss?.(); }

// Outside the card: nt-card clips its slot and glass themes create a containing
// block. The shield consumes outside taps rather than activating a control below.
export function attachMenu(page: HTMLElement, trigger: HTMLElement, items: HTMLElement[]) {
  const panel = el("div", "detail-menu", ...items);
  const shield = el("div", "menu-shield", panel);
  panel.id = `${trigger.id}-menu`;
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-labelledby", trigger.id);
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-controls", panel.id);
  trigger.setAttribute("aria-expanded", "false");
  for (const item of items) {
    item.setAttribute("role", item.hasAttribute("aria-checked") ? "menuitemcheckbox" : "menuitem");
    item.tabIndex = -1;
  }
  shield.hidden = true;
  page.append(shield);
  function position() {
    const { right, bottom } = trigger.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(right, innerWidth - 8) - panel.offsetWidth)}px`;
    panel.style.top = `${Math.max(8, Math.min(bottom + 4, innerHeight - panel.offsetHeight - 8))}px`;
  }
  function show(index: number) {
    closeDetailMenu();
    const off = ui.onBack(() => close(true));
    function close(popped = false) {
      if (!popped) off();
      dismiss = undefined;
      window.removeEventListener("resize", position);
      shield.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      trigger.focus({ preventScroll: true });
    }
    dismiss = close;
    trigger.setAttribute("aria-expanded", "true");
    shield.hidden = false;
    position();
    window.addEventListener("resize", position);
    items[index].focus();
  }
  trigger.onclick = () => show(0);
  trigger.onkeydown = event => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    show(event.key === "ArrowUp" ? items.length - 1 : 0);
  };
  // Close before a command opens a dialog or starts a redraw.
  shield.addEventListener("click", event => {
    if (event.target !== panel) closeDetailMenu();
  }, true);
  panel.onkeydown = event => {
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    switch (event.key) {
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      case "ArrowDown": next = (current + 1) % items.length; break;
      case "ArrowUp": next = (current + items.length - 1) % items.length; break;
      case "Tab": next = current + (event.shiftKey ? -1 : 1); break;
      case "Escape": next = -1; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (items[next]) items[next].focus();
    else closeDetailMenu();
  };
}
