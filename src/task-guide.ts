import { el } from "./dom";
import { strings } from "./strings";
import { editGoal, same, type Goal } from "./goals";
import { errorKey, loadBoard, store, type Board } from "./host";
import { eligible, type Link, type TaskView } from "./links";
import { candidates, estimate, taskSetup, type Candidate, type Incoming } from "./task-setup";
import "./task-guide.css";

const zh = {
  question: "是否根据事项完成情况计算进度？", action: strings.zh.actionRole, count: strings.zh.countRole,
  help: "选择更新进度会把目标设为「按事项完成」。已完成的事项立即计入，撤销完成也会更新进度。",
  later: "未选的事项仅关联，不影响进度。以后可在「关联事项 → 管理关联」更改。",
  existing: (n: number, done: number) => n ? `已有事项中可计入 ${n} 项，已完成 ${done} 项。请选择要一起计入的事项。` : "暂无可计入的已有事项。",
  estimate: "预计进度", none: "未选计入项，进度仍为待设置", incomplete: "数据不完整，无法估算总进度",
  all: "全部计入", clear: "全部保持仅关联", done: "已完成", open: "未完成", untitled: "未命名事项",
  dropped: "已放弃，不计入", repeat: "重复事项不计入一次性进度", hidden: "事项不可见，保留原关联", deleted: "事项已删除，不计入",
  retry: "仅重试未完成项", created: "事项已创建并关联，不会重复创建。", saved: "已设为「按事项完成」。", pending: "进度设置尚未确认。",
  partial: (n: number, total: number) => `已确认计入 ${n} 项，剩余 ${total - n} 项待核对。`,
  slow: "操作太频繁，请稍后重试。", check: "请检查权限和同步状态。如有冲突，请关闭后核对目标和关联。",
  changed: "事项或权限已变化，请重新核对选择。",
  linking: "事项已创建，关联或清理待核对。重试后继续设置进度，不会重复创建。",
};
const en: typeof zh = {
  question: "Use task completion to calculate progress?", action: strings.en.actionRole, count: strings.en.countRole,
  help: "Counting this task switches the goal to Task completion. Completed tasks count immediately. Undoing completion updates progress too.",
  later: "Unselected tasks stay linked without affecting progress. Change this later under Linked tasks → Manage link.",
  existing: (n, done) => n ? `Already linked: ${n} eligible, ${done} completed. Choose which to include.` : "No existing links are eligible.",
  estimate: "Expected progress", none: "No tasks selected. Progress will still need setup", incomplete: "Incomplete data. Total progress unavailable",
  all: "Include all", clear: "Keep all as links only", done: "Completed", open: "Not done", untitled: "Untitled task",
  dropped: "Dropped, excluded", repeat: "Repeating tasks cannot count as one-time tasks", hidden: "Not visible. Link kept", deleted: "Deleted, excluded",
  retry: "Retry remaining only", created: "Task created and linked. It won't be created again.", saved: "Task tracking saved.", pending: "Task tracking not yet confirmed.",
  partial: (n, total) => `${n} confirmed, ${total - n} left to check.`, slow: "Too many changes. Try again later.", check: "Check access and sync. If there is a conflict, close and review the goal and links.", changed: "Tasks or access changed. Review your choices.",
  linking: "Task created. Linking or cleanup still needs checking. Retry to finish tracking without creating another task.",
};
const copy = () => document.documentElement.lang === "en" ? en : zh;

// Inline in all three existing forms. Picks belong to one goal and one preview;
// native task names live only in the authorized, visible view.
export class TaskGuide {
  private box = el("section", "task-guide");
  private notice = el("p", "setup-notice");
  private goal?: Goal;
  private rows: Candidate[] = [];
  private picks = new Set<string>();
  private batch?: ReturnType<typeof taskSetup>;
  private created = false;
  private finishLink?: () => Promise<void>;
  private reason?: string;
  private changed = false;
  private redraw: () => void;
  choice?: Link["role"];

  constructor(anchor: HTMLElement, redraw: () => void) {
    this.redraw = redraw;
    this.box.hidden = this.notice.hidden = true;
    anchor.after(this.box);
    this.notice.setAttribute("role", "alert");
    document.querySelector("footer")!.before(this.notice);
  }

  get partial() { return !!this.batch; }
  get retryLabel() { return copy().retry; }
  focus() { this.box.querySelector<HTMLElement>("nt-button, button, [role=checkbox]")?.focus({ preventScroll: true }); }
  hide() { this.box.hidden = true; this.box.replaceChildren(); }
  reset() {
    this.hide();
    this.goal = this.choice = undefined;
    this.rows = [];
    this.picks.clear();
    this.changed = false;
  }

  show(owner: Goal, board: Board, locked: boolean, incoming?: TaskView | "new") {
    if (!same(owner, this.goal)) this.reset();
    this.goal = owner;
    const t = copy();
    const rows = candidates(board, owner.id, incoming && incoming !== "new" ? incoming.id : undefined);
    if (this.picks.size && !same(rows, this.rows)) {
      this.picks.clear();
      this.changed = true;
    }
    this.rows = rows;
    this.box.replaceChildren();
    this.box.hidden = !incoming && !rows.length;
    const button = (label: string, id: string, click: () => void) => {
      const b = el("nt-button", "setup-button", label);
      b.setAttribute("variant", "tonal");
      b.setAttribute("tabindex", "-1");
      b.id = id;
      b.toggleAttribute("disabled", locked);
      b.onclick = click;
      b.onkeydown = event => {
        if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        b.click();
      };
      return b;
    };
    if (incoming) {
      const choices = el("div", "setup-choices");
      for (const role of ["action", "count"] as const) {
        const item = button(t[role], `setup-${role}`, () => {
          this.choice = role;
          this.redraw();
          document.getElementById(`setup-${role}`)?.focus({ preventScroll: true });
        });
        item.setAttribute("aria-pressed", String(this.choice === role));
        if (this.choice === role) item.removeAttribute("variant");
        choices.append(item);
      }
      const decision = el("nt-card", "setup-decision",
        el("h2", "", t.question), choices, el("p", "muted", t.help));
      this.box.append(decision);
      if (this.choice !== "count") return;
    }
    const available = rows.filter(r => eligible(r.task));
    const notice = el("p", "setup-notice", t.changed);
    if (rows.length) {
      const intro = el("div", "setup-intro",
        el("h2", "", t.existing(available.length, available.filter(r => r.task?.status === "done").length)),
        this.changed ? notice : "",
        el("p", "muted", t.later));
      this.box.append(el("nt-card", "setup-intro-card", intro));
    }
    const summary = el("p", "setup-estimate");
    summary.setAttribute("aria-live", "polite");
    summary.setAttribute("aria-atomic", "true");
    const summaryLabel = el("span", "setup-estimate-label", `${t.estimate} ·`);
    const summaryValue = el("strong", "setup-estimate-value", "");
    summary.append(summaryLabel, summaryValue);
    const progress = el("nt-progress", "setup-progress");
    progress.setAttribute("max", "100");
    progress.setAttribute("aria-hidden", "true");
    const summaryCard = el("nt-card", "setup-summary", summary, progress);
    const options = new Map<string, HTMLElement>();
    const toggle = button("", "setup-all", () => {
      this.picks = new Set(this.picks.size === available.length ? [] : options.keys());
      update();
    });
    // Update in place: replacing the list here would lose both keyboard focus
    // and scroll position when a user selects the last of many links.
    const update = () => {
      this.changed = false;
      notice.remove();
      for (const [id, option] of options) {
        const picked = this.picks.has(id);
        option.setAttribute("aria-checked", String(picked));
        option.toggleAttribute("selected", picked);
      }
      toggle.textContent = this.picks.size === available.length ? t.clear : t.all;
      if (this.picks.size === available.length) toggle.removeAttribute("variant");
      else toggle.setAttribute("variant", "tonal");
      preview();
    };
    const preview = () => {
      const score = estimate(rows, this.picks, incoming);
      const incomplete = board.incomplete.has(owner.id) || score.state === "incomplete";
      const result = incomplete ? t.incomplete : score.percent === null ? t.none :
        `${score.current}/${score.total} · ${score.percent}%`;
      summaryValue.textContent = result;
      const percent = !incomplete && score.percent !== null ? Math.max(0, Math.min(100, score.percent)) : null;
      progress.hidden = percent === null;
      if (percent !== null) progress.setAttribute("value", String(percent));
    };
    preview();
    this.box.append(summaryCard);
    if (available.length > 1) {
      toggle.textContent = this.picks.size === available.length ? t.clear : t.all;
      if (this.picks.size === available.length) toggle.removeAttribute("variant");
      else toggle.setAttribute("variant", "tonal");
      this.box.append(el("div", "setup-actions", toggle));
    }
    const list = el("div", "setup-list");
    for (const { task, deleted } of rows) {
      if (!task) list.append(el("nt-row", "setup-item setup-unavailable", el("p", "muted", deleted ? t.deleted : t.hidden)));
      else if (task.repeating || task.status === "dropped") list.append(el("nt-row", "setup-item setup-unavailable", el("p", "muted",
        `${task.title.trim() || t.untitled} · ${task.repeating ? t.repeat : t.dropped}`)));
      else {
        const item = el("nt-chip", "setup-pick", el("span", "setup-pick-label", task.title.trim() || t.untitled));
        item.id = `include-${task.id}`;
        item.setAttribute("role", "checkbox");
        item.setAttribute("tabindex", "0");
        item.setAttribute("aria-checked", String(this.picks.has(task.id)));
        item.toggleAttribute("selected", this.picks.has(task.id));
        const activate = () => {
          if (this.picks.has(task.id)) this.picks.delete(task.id); else this.picks.add(task.id);
          update();
        };
        item.onclick = activate;
        item.onkeydown = event => {
          if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          activate();
        };
        options.set(task.id, item);
        const state = el("nt-badge", "setup-state", task.status === "done" ? t.done : t.open);
        state.setAttribute("color", task.status === "done" ? "primary" : "neutral");
        list.append(el("nt-row", "setup-item", item, state));
      }
    }
    if (rows.length) this.box.append(list);
  }

  // Capture before confirmation/creation; a data event cannot revise the request.
  prepare(next?: Goal) {
    const { goal, rows } = this;
    if (!goal) throw Object.assign(new Error(), { code: "conflict" });
    const picks = new Set(this.picks);
    const target = next ?? editGoal(goal, { ...goal, progress: { kind: "tasks" } }, Date.now());
    return (incoming?: Incoming) => taskSetup(store, () => loadBoard(incoming?.task.id), goal, target, rows, picks, incoming);
  }

  async commit(batch: ReturnType<typeof taskSetup>, finishLink?: () => Promise<void>) {
    if (finishLink) {
      this.created = true;
      this.finishLink = finishLink;
    }
    try {
      if (this.finishLink) {
        await this.finishLink();
        this.finishLink = undefined;
      }
      await batch.run();
      this.batch = undefined;
      this.notice.hidden = true;
    } catch (error) {
      const { parentSaved, uncertain } = batch.state;
      if (this.created || parentSaved || uncertain) {
        this.batch = batch;
        this.reason = errorKey(error);
        this.reset();
      }
      throw error;
    }
  }
  retry() { return this.commit(this.batch!); }
  explain() {
    const t = copy();
    const { parentSaved, done, total } = this.batch!.state;
    this.notice.hidden = false;
    this.notice.textContent = [this.finishLink ? t.linking : this.created ? t.created : "", parentSaved ? t.saved : t.pending,
      t.partial(done, total), this.reason === "slowDown" ? t.slow : t.check].filter(Boolean).join(" ");
    this.notice.scrollIntoView({ block: "nearest" });
  }
}
