import { dailyHistory, historyWindow } from "./history.ts";
import { el } from "./dom.ts";
import { ui } from "./host.ts";
import type { Board } from "./host.ts";
import type { Goal } from "./goals.ts";
import type { Language } from "./history-ui.ts";

const copy = {
  zh: {
    recentPrefix: "最近 7 天完成",
    completedUnit: (_count: number) => "项",
    activePrefix: "活跃",
    activeUnit: (_count: number) => "天",
    recentOneOff: (count: number) => count ? `近 7 天暂无完成 · 可做的一次性任务 ${count} 项` : "近 7 天暂无完成 · 暂无可做的一次性任务",
    incomplete: "部分记录无法核实，未显示近期数量。",
    add: "写下感想",
    edit: "编辑感想",
    dialogTitle: "编辑感想",
    reflection: "感想",
    placeholder: "写下这次达成对你的意义……",
    cancel: "取消",
    save: "保存",
    failed: "保存失败，草稿仍保留。请重试。",
    conflict: "目标已在别处更新，请关闭后重新打开感想。",
    tooLong: "感想最多 280 个字符。",
  },
  en: {
    recentPrefix: "Last 7 days:",
    completedUnit: (count: number) => `${count === 1 ? "task" : "tasks"} completed`,
    activePrefix: "",
    activeUnit: (count: number) => `${count === 1 ? "active day" : "active days"}`,
    recentOneOff: (count: number) => count ? `No completion in the last 7 days · ${count} ${count === 1 ? "one-off task" : "one-off tasks"} available` : "No completion in the last 7 days · No one-off task available",
    incomplete: "Some records could not be verified; recent counts are hidden.",
    add: "Add a reflection",
    edit: "Edit reflection",
    dialogTitle: "Edit reflection",
    reflection: "Reflection",
    placeholder: "What did achieving this goal mean to you?",
    cancel: "Cancel",
    save: "Save",
    failed: "Could not save. Your draft is still here; try again.",
    conflict: "This goal changed elsewhere. Close and reopen the reflection.",
    tooLong: "A reflection can be at most 280 characters.",
  },
} as const;
type Copy = (typeof copy)[Language];

function text(language: Language): Copy {
  return copy[language];
}

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? error.code : undefined;
}

function availableOneOff(goal: Goal, board: Board): number {
  const ids = new Set<string>();
  for (const link of board.byGoal.get(goal.id) ?? []) {
    if (ids.has(link.taskId) || board.deleted.has(link.taskId)) continue;
    const task = board.tasks.get(link.taskId);
    if (!task || task.status !== "ready" || task.repeating || task.restricted) continue;
    ids.add(link.taskId);
  }
  return ids.size;
}

// Keep the recent signal to one line: it belongs beside the action guidance,
// not in a second card. dailyHistory supplies only attributable one-off rows;
// historyWindow then bounds those rows to local seven-day keys before any
// number is shown.
export function recentProgressRow(goal: Goal, board: Board, language: Language): HTMLElement | undefined {
  if (goal.summary) return;
  const t = text(language);
  const row = el("p", "insights-recent") as HTMLParagraphElement;
  row.id = "recent-progress";
  const history = dailyHistory(goal, board);
  if (history.incomplete) {
    const warning = el("span", "insights-warning", t.incomplete);
    warning.id = "recent-progress-warning";
    row.append(warning);
    return row;
  }
  const visible = historyWindow(history.points, board.clock.day, 7).visible;
  const completed = visible.reduce((sum, point) => sum + point.value, 0);
  if (completed) {
    const count = el("span", "insights-count", String(completed));
    count.id = "recent-progress-completed";
    const days = el("span", "insights-count", String(visible.length));
    days.id = "recent-progress-days";
    if (language === "zh") {
      row.append(t.recentPrefix, " ", count, " ", t.completedUnit(completed), " · ", t.activePrefix, " ", days, " ", t.activeUnit(visible.length));
    } else {
      row.append(t.recentPrefix, " ", count, " ", t.completedUnit(completed), " · ", days, " ", t.activeUnit(visible.length));
    }
  } else {
    const hint = el("span", "insights-hint", t.recentOneOff(availableOneOff(goal, board)));
    hint.id = "recent-progress-hint";
    row.append(hint);
  }
  return row;
}

// This is intentionally an inline row in the existing .snapshot. It has no
// card/background of its own, so the frozen memorial and optional note read as
// one completion record.
export function reflectionRow(goal: Goal, language: Language, open: () => void): HTMLElement {
  const t = text(language);
  const row = el("div", "insights-reflection");
  row.id = "goal-reflection";
  if (!goal.summary || goal.status !== "completed") {
    row.hidden = true;
    return row;
  }
  const body = el("span", goal.summary.reflection ? "insights-reflection-text" : "insights-reflection-empty");
  body.id = "reflection-text";
  if (goal.summary.reflection) body.textContent = goal.summary.reflection;
  const edit = el("button", "insights-edit", goal.summary.reflection ? t.edit : t.add) as HTMLButtonElement;
  edit.id = "edit-reflection";
  edit.type = "button";
  edit.setAttribute("aria-label", goal.summary.reflection ? t.edit : t.add);
  edit.onclick = open;
  row.append(body, edit);
  return row;
}

// Keep the native dialog outside the redraw tree. The textarea remains the
// source of truth after a failed write, while a successful parent refresh can
// replace the inline row without destroying an in-flight draft.
export function editReflection(goal: Goal, language: Language, save: (updated: Goal) => Promise<void>): HTMLDialogElement {
  const t = text(language);
  const active = document.activeElement as HTMLElement | null;
  const restoreId = active?.id || "edit-reflection";
  const dialog = el("dialog", "insights-reflection-dialog") as HTMLDialogElement;
  dialog.id = "reflection-dialog";
  dialog.setAttribute("aria-labelledby", "reflection-dialog-title");
  const form = el("form") as HTMLFormElement;
  const title = el("h2", "insights-dialog-title", t.dialogTitle);
  title.id = "reflection-dialog-title";
  const field = el("textarea", "insights-reflection-input") as HTMLTextAreaElement;
  field.id = "reflection-input";
  field.name = "reflection";
  field.maxLength = 280;
  field.rows = 5;
  field.placeholder = t.placeholder;
  field.value = goal.summary?.reflection ?? "";
  field.setAttribute("aria-label", t.reflection);
  const error = el("p", "insights-error");
  error.id = "reflection-error";
  error.hidden = true;
  error.setAttribute("role", "alert");
  const cancel = el("button", "insights-dialog-cancel", t.cancel) as HTMLButtonElement;
  cancel.type = "button";
  cancel.id = "reflection-cancel";
  const submit = el("button", "insights-dialog-save", t.save) as HTMLButtonElement;
  submit.type = "button";
  submit.id = "reflection-save";
  const actions = el("div", "insights-dialog-actions", cancel, submit);
  form.append(title, field, error, actions);
  dialog.append(form);
  document.body.append(dialog);

  let offBack: (() => void) | undefined;
  let closed = false;
  const restoreFocus = () => {
    const target = (restoreId && document.getElementById(restoreId)) || document.getElementById("edit-reflection");
    target?.focus({ preventScroll: true });
  };
  const close = (restore = true) => {
    if (closed) return;
    closed = true;
    offBack?.();
    offBack = undefined;
    if (dialog.open && typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
    dialog.remove();
    if (restore) restoreFocus();
  };
  offBack = ui.onBack(() => close());
  cancel.onclick = () => close();
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("click", event => {
    if (event.target === dialog) close();
  });
  form.onsubmit = event => event.preventDefault();
  submit.onclick = () => {
    if (!goal.summary || submit.disabled) return;
    const draft = field.value.replace(/\r\n?/g, "\n");
    const reflection = draft.trim();
    if (reflection.length > 280) {
      error.hidden = false;
      error.textContent = t.tooLong;
      field.focus();
      return;
    }
    const summary = { ...goal.summary };
    if (reflection) summary.reflection = reflection;
    else delete summary.reflection;
    const updated = { ...goal, summary };
    field.disabled = true;
    submit.disabled = true;
    error.hidden = true;
    void (async () => {
      try {
        await save(updated);
        close();
      } catch (reason) {
        field.disabled = false;
        submit.disabled = false;
        error.hidden = false;
        error.textContent = errorCode(reason) === "conflict" ? t.conflict : t.failed;
        field.focus();
      }
    })();
  };
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  field.focus();
  return dialog;
}
