import { el, icon } from "./dom";
import type { nextAction } from "./next-action";
import { strings } from "./strings";

export function nextActionRow(item: NonNullable<ReturnType<typeof nextAction>>, language: "zh" | "en",
  check: (button: HTMLElement) => void, open: () => void): HTMLElement {
  const { task } = item;
  const t = strings[language];
  const label = language === "zh" ? "下一步" : "Next";
  const title = task.title.trim() || t.untitledTask;
  const mark = icon("check");
  mark.setAttribute("size", "14");
  const button = el("button", "next-check", el("span", "next-box", mark)) as HTMLButtonElement;
  button.type = "button";
  button.id = `next-check-${task.id}`;
  button.title = `${t.checkTask} · ${title}`;
  button.setAttribute("role", "checkbox");
  button.setAttribute("aria-checked", "false");
  button.setAttribute("aria-label", button.title);
  button.onclick = () => {
    if (button.isConnected && !button.disabled && !button.hasAttribute("aria-busy")) check(button);
  };

  const detail = el("button", "next-open", el("span", "next-label", label),
    el("span", "next-title", title), icon("chevron-right")) as HTMLButtonElement;
  detail.type = "button";
  detail.id = `next-open-${task.id}`;
  detail.title = `${t.openTask} · ${title}`;
  detail.setAttribute("aria-label", `${label} · ${title} · ${t.openTask}`);
  detail.onclick = () => { if (detail.isConnected) open(); };
  return el("div", "next-action", button, detail);
}
