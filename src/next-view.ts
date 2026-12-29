import { el, icon } from "./dom";
import type { Action, blocked } from "./next";
import type { strings } from "./strings";

type Labels = typeof strings.zh;

export function reasonText(t: Labels, reason: ReturnType<typeof blocked>) {
  return "detail" in reason && reason.detail ? `${t[reason.key]} · ${reason.detail}` : t[reason.key];
}

export function actionButton(t: Labels, action: Action, open: () => void, panel = false) {
  const { goal, task, band } = action;
  const when = [t[band], band === "today" ? null : task.due, task.dueTime].filter(Boolean).join(" ");
  const title = el("span", "step-title", task.title);
  const meta = el("span", "step-meta", el("span", "step-owner", panel ? goal.name : t.nextStep),
    el("span", "step-date", when));
  const button = el("button", "step", el("span", "step-copy", meta, title), icon("chevron-right"));
  button.id = `step-${task.id}`;
  button.title = `${t.openTask} · ${task.title}`;
  button.setAttribute("aria-label", `${panel ? goal.name : t.nextStep} · ${task.title} · ${when} · ${t.openTask}`);
  button.onclick = open;
  return button;
}
