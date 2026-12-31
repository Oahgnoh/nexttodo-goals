import { el, icon } from "./dom";
import type { Action, blocked } from "./next";
import type { strings } from "./strings";

type Labels = typeof strings.zh;

export function reasonText(t: Labels, reason: ReturnType<typeof blocked>) {
  return "detail" in reason && reason.detail ? `${t[reason.key]} · ${reason.detail}` : t[reason.key];
}

/**
 * Keep programmatic focus restoration on a native control's host from turning
 * the next Tab into a second stop inside that same control. Normal Tab
 * navigation already enters each native control directly.
 */
export function bridgeHostFocus(host: HTMLElement, selector: string, activate = true) {
  host.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (!host.matches(":focus")) return;
    if (event.key === "Tab") {
      const hosts = Array.from(document.querySelectorAll<HTMLElement>(selector))
        .filter(node => node.getClientRects().length > 0);
      const index = hosts.indexOf(host);
      const next = hosts[index + (event.shiftKey ? -1 : 1)];
      if (index < 0 || !next) return;
      event.preventDefault();
      next.focus({ preventScroll: true });
      return;
    }
    if (activate && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      event.stopPropagation();
      host.click();
    }
  });
}

export function actionButton(t: Labels, action: Action, open: () => void, place: "panel" | "detail" | "overview" | "focus") {
  const { goal, task, band } = action;
  const owner = place === "panel" || place === "overview" ? goal.name : t.nextStep;
  const when = band === "noDue" && (place === "overview" || place === "focus") ? "" :
    [t[band], band === "today" ? null : task.due, task.dueTime].filter(Boolean).join(" ");
  const title = el("span", "step-title", task.title);
  const meta = el("span", "step-meta", el("span", "step-owner", owner));
  if (when) meta.append(el("span", "step-date", when));
  const button = el("nt-button", "step", el("span", "step-copy", meta, title), icon("chevron-right"));
  button.setAttribute("variant", "text");
  button.tabIndex = -1;
  button.id = `step-${task.id}`;
  button.title = `${t.openTask} · ${task.title}`;
  button.setAttribute("aria-label", [owner, task.title, when, t.openTask].filter(Boolean).join(" · "));
  button.onclick = open;
  bridgeHostFocus(button, ".step");
  return button;
}
