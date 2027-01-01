import { el } from "./dom";
import { ui } from "./host";

let dismiss: (() => void) | undefined;
export function closeDetailMenu() { dismiss?.(); }

// Outside the card: nt-card clips its slot and glass themes create a containing
// block. The overlay is clear, like the community plugin's action menu, and
// consumes outside taps rather than activating a control below.
function createMenu(page: HTMLElement, trigger: HTMLElement, items: HTMLElement[], transient = false) {
  const content: HTMLElement[] = [];
  for (const item of items) {
    if (item.id === "remove") {
      const sep = el("div", "menu-sep");
      sep.setAttribute("aria-hidden", "true");
      content.push(sep);
    }
    content.push(item);
  }
  const panel = el("div", "detail-menu", ...content);
  const shield = el("div", "menu-shield", panel);
  panel.id = "more-menu";
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-labelledby", trigger.id);
  panel.tabIndex = -1;
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-controls", panel.id);
  trigger.setAttribute("aria-expanded", "false");
  for (const item of items) {
    item.setAttribute("role", item.hasAttribute("aria-checked") ? "menuitemcheckbox" : "menuitem");
    item.tabIndex = -1;
  }
  shield.hidden = true;
  page.append(shield);
  // Anchor to the trigger's trailing edge, flip above if the menu would leave the
  // viewport and keep a small margin on every side.
  function position() {
    const rect = trigger.getBoundingClientRect();
    const margin = 8, gap = 6;
    const width = panel.offsetWidth, height = panel.offsetHeight;
    const maxLeft = Math.max(margin, innerWidth - width - margin);
    const left = Math.min(Math.max(margin, rect.right - width), maxLeft);
    let top = rect.bottom + gap;
    const below = top + height <= innerHeight - margin;
    if (!below) top = rect.top - gap - height;
    top = Math.min(Math.max(margin, top), Math.max(margin, innerHeight - height - margin));
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.style.transformOrigin = `right ${below ? "top" : "bottom"}`;
  }
  function show(index: number) {
    closeDetailMenu();
    const off = ui.onBack(() => close(true));
    function close(popped = false) {
      if (!popped) off();
      dismiss = undefined;
      window.removeEventListener("resize", position);
      shield.hidden = true;
      if (transient) {
        shield.remove();
        trigger.removeAttribute("aria-controls");
      }
      trigger.setAttribute("aria-expanded", "false");
      trigger.focus({ preventScroll: true });
    }
    dismiss = close;
    trigger.setAttribute("aria-expanded", "true");
    shield.hidden = false;
    position();
    window.addEventListener("resize", position);
    items[index].focus({ preventScroll: true });
  }
  // Close before a command opens a dialog or starts a redraw.
  shield.addEventListener("click", event => {
    if (!panel.contains(event.target as Node)) closeDetailMenu();
  }, true);
  panel.addEventListener("click", event => {
    if ((event.target as Element).closest("button")) closeDetailMenu();
  });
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
    if (items[next]) items[next].focus({ preventScroll: true });
    else closeDetailMenu();
  };
  return show;
}

export function attachMenu(page: HTMLElement, trigger: HTMLElement, items: HTMLElement[]) {
  const show = createMenu(page, trigger, items);
  trigger.onclick = () => show(0);
  trigger.onkeydown = event => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    show(event.key === "ArrowUp" ? items.length - 1 : 0);
  };
}

// Keep the card's normal click and the separate confirmation button intact.
// Only the pressed card needs a menu; don't duplicate command IDs across the grid.
export function attachCardMenu(trigger: HTMLElement, commands: () => HTMLElement[]) {
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-keyshortcuts", "Shift+F10");
  const show = () => {
    if (!trigger.isConnected || dismiss || trigger.closest('[aria-busy="true"]')) return;
    const page = trigger.closest<HTMLElement>(".overview")!;
    createMenu(page, trigger, commands(), true)(0);
  };
  trigger.onkeydown = event => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    show();
  };
  let spent = false;
  trigger.onpointerdown = down => {
    if (!down.isPrimary || down.button !== 0 || down.ctrlKey) return;
    spent = false;
    const controller = new AbortController();
    const capture = { signal: controller.signal, capture: true };
    const cancel = () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    const timer = window.setTimeout(() => {
      cancel();
      spent = true;
      show();
    }, 450);
    window.addEventListener("pointermove", event => {
      if (event.pointerId === down.pointerId && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 8) {
        spent = true;
        cancel();
      }
    }, capture);
    for (const type of ["pointerup", "pointercancel", "pointerdown", "scroll", "pagehide"]) {
      window.addEventListener(type, cancel, capture);
    }
    trigger.addEventListener("pointerleave", cancel, { signal: controller.signal });
    window.addEventListener("blur", cancel, { signal: controller.signal });
  };
  trigger.oncontextmenu = event => {
    event.preventDefault();
    // Touch already uses the hold timer. Older desktop WebViews send a MouseEvent.
    if (!event.pointerType || event.pointerType === "mouse") show();
  };
  // A touch release can synthesize a click on the newly visible overlay.
  trigger.addEventListener("touchend", event => {
    if (spent && dismiss && event.cancelable) event.preventDefault();
  }, { passive: false });
  trigger.addEventListener("click", event => {
    if (spent && event.detail) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
}
