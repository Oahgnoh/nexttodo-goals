import { el, icon } from "./dom";
import type { Action, blocked } from "./next";
import type { steps } from "./shared-strings";

type Labels = typeof steps.zh;

export function reasonText(t: Labels, reason: ReturnType<typeof blocked>) {
  return "detail" in reason && reason.detail ? `${t[reason.key]} · ${reason.detail}` : t[reason.key];
}

export function actionButton(t: Labels, action: Action, open: () => void, place: "panel" | "detail" | "overview" | "focus") {
  const { goal, task, band } = action;
  const owner = place === "panel" || place === "overview" ? goal.name : t.nextStep;
  const when = band === "noDue" && (place === "overview" || place === "focus") ? "" :
    [t[band], band === "today" ? null : task.due, task.dueTime].filter(Boolean).join(" ");
  const title = el("span", "step-title", task.title);
  const meta = el("span", "step-meta", el("span", "step-owner", owner));
  if (when) meta.append(el("span", "step-date", when));
  const copy = el("span", "step-copy", meta, title);
  const button = place === "panel" ? el("nt-row", "step", copy) : el("button", "step", copy, icon("chevron-right"));
  if (place === "panel") {
    button.setAttribute("clickable", "");
    button.setAttribute("chevron", "");
  }
  button.dataset.band = band;
  button.id = `step-${task.id}`;
  button.title = `${t.openTask} · ${task.title}`;
  button.setAttribute("aria-label", [owner, task.title, when, t.openTask].filter(Boolean).join(" · "));
  button.onclick = open;
  return button;
}
