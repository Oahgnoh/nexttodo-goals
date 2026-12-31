import { el } from "./dom";
import { isResult, same, type Goal, type RosterEdit } from "./goals";
import { boardReader, connect, dialogArgs, errorKey, loadBoard, store, ui, type Board } from "./host";
import { inputsFor, validId } from "./links";
import { evaluate, type Result, type Score } from "./progress";
import { strings } from "./strings";
import { contributionLabel, fullWeight, share, weightUnits, type ResultsMode } from "./weights";
import "./style.css";
import "./weights.css";

const zh = {
  ...strings.zh, equalMode: "平均分配（默认）", customMode: "自定义占比", total: "占比合计", preview: "预计进度",
  help: "每项须大于 0，最多两位小数，合计 100%。未开始的子目标保留占比，超额贡献按该项占比封顶。",
  positive: "请填写大于 0 且不超过 100 的百分比，最多两位小数。", sumError: "请将占比合计调整为 100%。", subtotal: "有效占比小计",
  add: "待添加", removeItem: "待删除", addSave: "确认添加并保存", removeSave: "确认删除并保存",
  review: "请重新确认分配。取消不会更改子目标或进度。", last: "删除后将没有子目标，占比恢复平均分配，进度为待设置。",
  changed: "预览数据已变化，请核对后再保存。",
};
const en: typeof zh = {
  ...strings.en, equalMode: "Equal (default)", customMode: "Custom percentages", total: "Total weight", preview: "Preview",
  help: "Enter positive percentages with up to two decimals, totaling 100%. Subgoals not yet started keep their share. Each contribution is capped at its weight.",
  positive: "Enter a percentage above 0 and up to 100, with at most two decimals.", sumError: "Adjust the weights to total 100%.", subtotal: "Valid weights so far",
  add: "Adding", removeItem: "Removing", addSave: "Add and save", removeSave: "Delete and save",
  review: "Review the new allocation. Cancel keeps the current subgoals and progress.", last: "No subgoals will remain. Weights will reset to equal and progress to Setup needed.",
  changed: "The preview changed. Review it before saving again.",
};
type Message = { [K in keyof typeof zh]: typeof zh[K] extends string ? K : never }[keyof typeof zh];
const main = document.querySelector("main")!;
const node = (id: string) => document.getElementById(id)!;
type NtSelect = HTMLElement & { value: string };
const selector = document.querySelector<NtSelect>("#weight-mode")!;
const save = node("weight-save"), cancel = node("weight-cancel"), error = node("weight-error");
const previewBar = node("weight-preview");
const raw = dialogArgs();
const args = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
const goalId = validId(args.goalId) ? args.goalId : "";
let t = zh;
let board: Board | undefined, owner: Goal | undefined, edit: RosterEdit | undefined;
let before: Result[] = [], after: Result[] = [];
let issue: Message | undefined, unavailable: Message | undefined;
let pending = false, saved = false;
const fields: { input: HTMLInputElement; points: HTMLElement; equal: HTMLElement }[] = [];

function setup(goal: Goal, items: Result[], value: Board) {
  if (goal.progress?.kind !== "results" || goal.summary) return false;
  const { weights } = goal.progress;
  if (args.add !== undefined) {
    const row = args.add;
    if (!weights || args.removeId !== undefined || !row || typeof row !== "object" || Array.isArray(row) ||
        !validId(row.id) || !isResult(row, goalId, row.id) || items.some(r => r.id === row.id)) return false;
    edit = { add: row };
    after = [...items, row];
  } else if (args.removeId !== undefined) {
    const item = items.find(r => r.id === args.removeId);
    if (!weights || !item) return false;
    edit = { remove: item, entries: (value.entries.get(goalId) ?? []).filter(e => e.resultId === item.id) };
    after = items.filter(r => r.id !== item.id);
  } else after = items;
  before = items;
  owner = goal;
  selector.value = weights && after.length ? "custom" : "equal";
  after.forEach((result, index) => {
    const input = document.createElement("input");
    input.id = `weight-${index}`;
    input.autocomplete = "off";
    input.inputMode = "decimal";
    input.setAttribute("aria-describedby", `points-${index} weight-help weight-error`);
    // A suggested split for the first switch only. Never silently rescale an
    // existing custom allocation when adding or removing a result.
    const suggested = Math.floor(fullWeight / after.length) + Number(index < fullWeight % after.length);
    input.value = weights ? (Object.hasOwn(weights, result.id) ? String(weights[result.id]) : "") : String(suggested / 100);
    const label = el("label", "", result.title);
    label.setAttribute("for", input.id);
    const points = el("p", "weight-points");
    points.id = `points-${index}`;
    const equal = el("span", "", `1 / ${after.length}`);
    const entry = el("div", "weight-entry", input, "%");
    node("weight-rows").append(el("div", "weight-row", label, entry, equal, points));
    fields.push({ input, points, equal });
    input.oninput = () => { issue = undefined; draw(); };
  });
  return true;
}

function draft() {
  const custom = selector.value === "custom";
  const units = fields.map(({ input }) => weightUnits(input.value));
  const invalid = custom ? units.indexOf(undefined) : -1;
  const sum = custom ? units.reduce<number>((n, value) => n + (value ?? 0), 0) : fullWeight;
  const problem = invalid >= 0 ? "positive" : sum !== fullWeight ? "sumError" : undefined;
  const mode: ResultsMode = { kind: "results" };
  if (custom && !problem) mode.weights = Object.fromEntries(after.map((row, i) => [row.id, units[i]! / 100]));
  return { mode, units, sum, custom, invalid, problem } as const;
}

function usable(value: Board) {
  const removing = edit && "remove" in edit ? edit : undefined;
  if (removing && value.resultCleanup.some(row => row.goalId === goalId && row.id === removing.remove.id)) return "resultCleanup";
  if (!same(value.goals.find(g => g.id === goalId), owner) || !same(value.results.get(goalId) ?? [], before)) return "conflict";
  if (removing) {
    const id = removing.remove.id;
    if (value.byGoal.get(goalId)?.some(link => link.resultId === id)) return "linked";
    if (!same(removing.entries, (value.entries.get(goalId) ?? []).filter(e => e.resultId === id))) return "conflict";
  }
  if (value.incomplete.has(goalId)) return "incomplete";
}

function format(score: Score) {
  return score.percent === null ? score.state === "incomplete" ? t.incomplete : t.unset : `${score.percent}%`;
}

function draw() {
  document.title = t.weights;
  node("weight-goal").textContent = owner?.name ?? (unavailable ? "" : t.loading);
  node("weight-label").textContent = t.weights;
  selector.setAttribute("aria-label", t.weights);
  const options = selector.querySelectorAll("option");
  options[0].text = t.equalMode;
  options[1].text = t.customMode;
  selector.toggleAttribute("disabled", pending || saved);
  cancel.textContent = saved || unavailable ? t.close : t.cancel;
  cancel.toggleAttribute("disabled", pending);
  save.textContent = pending ? t.saving : !edit ? t.save : "add" in edit ? t.addSave : t.removeSave;
  save.hidden = !board || !!unavailable || saved;
  save.toggleAttribute("disabled", pending);
  node("weight-fields").hidden = !after.length || !!unavailable;
  previewBar.hidden = !board || !!unavailable || !after.length;
  node("weight-change").hidden = !!unavailable || saved;
  // Keep a submitted error beside its field even on a short screen where
  // the preview footer is offscreen. Other warnings belong in the footer.
  if (error.parentElement !== previewBar.parentElement) previewBar.after(error);
  let warning = unavailable ?? issue;
  if (board && owner && !unavailable) {
    const { mode, units, sum, custom, invalid, problem } = draft();
    const view = evaluate(mode, after, inputsFor(goalId, board));
    node("weight-change").textContent = !edit ? "" : `${"add" in edit ? `${t.add} · ${edit.add.title}` :
      `${t.removeItem} · ${edit.remove.title}${t.entryWarning(edit.entries.length)}`}\n${after.length ? t.review : t.last}`;
    node("weight-help").textContent = custom ? t.help : t.equal;
    fields.forEach(({ input, points, equal }, i) => {
      const part = view.parts[i];
      input.parentElement!.hidden = !custom;
      input.readOnly = pending || saved;
      equal.hidden = custom;
      if (custom && units[i] === undefined) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
      const amount = custom ? units[i] === undefined ? undefined : units[i]! / 100 : share(mode, after[i], after.length);
      const label = amount === undefined || part.state === "incomplete" ? "—" : `${contributionLabel(part, amount)} ${t.points}`;
      points.textContent = `${t.progress} ${format(part)} · ${t.contribution} ${label}`;
    });
    node("weight-total").textContent = `${problem === "positive" ? t.subtotal : t.total} ${sum / 100}%`;
    node("weight-score").textContent = problem ? "" : `${t.preview} ${format(view.score)}`;
    warning ??= view.score.state === "incomplete" ? "incomplete" : problem;
    if (issue && issue === problem) fields[Math.max(0, invalid)].points.after(error);
  }
  error.textContent = warning ? t[warning] : "";
  error.hidden = !warning;
}

const refresh = boardReader((value, failure) => {
  if (saved || pending) return;
  board = value;
  const goal = value?.goals.find(g => g.id === goalId);
  if (!value) unavailable = errorKey(failure);
  else if (!goal || (!owner && !setup(goal, value.results.get(goalId) ?? [], value))) unavailable = "conflict";
  else unavailable = usable(value);
  draw();
});

async function submit() {
  if (!owner || !board || pending || saved || unavailable) return;
  const { mode, invalid, problem } = draft();
  if (problem) {
    issue = problem;
    draw();
    const input = fields[Math.max(0, invalid)].input;
    input.focus();
    input.scrollIntoView({ block: "center" });
    return;
  }
  const preview = evaluate(mode, after, inputsFor(goalId, board));
  if (preview.score.state === "incomplete") return;
  pending = true;
  issue = undefined;
  draw();
  try {
    if (edit && "remove" in edit && !await ui.confirm(t.deletePrompt(Array.from(edit.remove.title).slice(0, 80).join("")) + t.entryWarning(edit.entries.length))) return;
    const latest = await loadBoard();
    unavailable = usable(latest);
    if (unavailable) return;
    if (!same(preview, evaluate(mode, after, inputsFor(goalId, latest)))) {
      issue = "changed";
      return;
    }
    await store.saveWeights(owner, before, mode, Date.now(), edit);
    saved = true;
    await ui.close(true);
  } catch (e) {
    const key = errorKey(e);
    issue = saved ? "saved" : key === "failed" ? "saveFailed" : key;
  } finally {
    pending = false;
    if (!saved) await refresh();
    draw();
    if (!error.hidden) error.scrollIntoView({ block: "nearest" });
  }
}

selector.onchange = () => { issue = undefined; draw(); };
main.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && event.target instanceof HTMLInputElement) {
    event.preventDefault();
    void submit();
  }
});
save.onclick = () => void submit();
cancel.onclick = () => { if (!pending) void ui.close(saved || null).catch(e => { issue = errorKey(e); draw(); }); };
connect(main, ({ language }) => { t = language === "zh" ? zh : en; draw(); }, refresh);
