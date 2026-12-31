import { el } from "./dom";
import { editorStrings } from "./editor-strings";
import { same } from "./goals";
import { connect, dialogArgs, errorKey, newId, ui } from "./host";
import { validId } from "./links";
import type { Mode, ResultMode } from "./progress";
import { dateAnchor, makePlan, previewDates, templateStore, type Plan, type Structure } from "./templates";
import "./style.css";
import "./template.css";

const zh = {
  ...editorStrings.zh, suffix: "（副本）", templateName: "模板名称", confirmCreate: "确认创建",
  emptyLibrary: "还没有个人模板。打开任一目标，在详情中选择「更多 → 存为模板」。",
  hintCopy: "新目标从头开始，不复制事项、关联、进度记录、复盘或完成状态。请核对下方结构和日期。",
  hintSave: "仅保存目标和子目标的设置，不含事项、关联、进度或历史。使用模板时可以平移或清空日期。",
  hintResume: "将按上次确认的结构补齐缺少的子目标，不会重复创建。",
  dates: "目标和子目标的日期", shift: "整体平移", clearAll: "清空全部日期", anchorStart: "新开始日期", anchorDue: "新截止日期",
  anchorResult: "新的最早子目标截止日期", noDates: "无日期", badShift: "请输入有效日期（YYYY-MM-DD），平移后的年份须在 0001–9999 之间。",
  requiredName: "名称不能为空。", deleteTemplate: "删除模板", discard: "放弃副本", preview: "结构预览",
  confirmRemove: (name: string) => `删除个人模板「${name}」？原目标和已创建的副本不受影响。`,
  confirmDiscard: (name: string) => `放弃「${name}」？仅清理本次尚未创建完毕的副本及其子目标。`,
  interrupted: "尚未创建完毕。请在此重试，或返回目标页点「继续创建」。", later: "写入较多，请在一分钟后继续创建。",
  stale: "来源已更改或不可用。请关闭后重新打开核对。", whole: "整单位", savedTemplate: "模板已保存，请关闭此窗口。",
};
const en: typeof zh = {
  ...editorStrings.en, suffix: " (copy)", templateName: "Template name", confirmCreate: "Create goal",
  emptyLibrary: "No templates yet. Open a goal and choose More → Save as template in its details.",
  hintCopy: "Review the structure and dates. The new goal starts fresh, without tasks, links, entries, reviews or completion history.",
  hintSave: "Only goal and subgoal settings are saved. Tasks, links and history are excluded. Shift or clear dates when using the template.",
  hintResume: "Continue the confirmed copy. Only missing subgoals will be added.",
  dates: "Goal and subgoal dates", shift: "Shift dates together", clearAll: "Clear all dates", anchorStart: "New start date", anchorDue: "New due date",
  anchorResult: "New earliest subgoal due date", noDates: "No dates", badShift: "Enter a valid date (YYYY-MM-DD). All shifted years must be between 0001 and 9999.",
  requiredName: "Enter a name.", deleteTemplate: "Delete template", discard: "Discard copy", preview: "Structure preview",
  confirmRemove: name => `Delete the template “${name}”? Existing goals and copies won't change.`,
  confirmDiscard: name => `Discard “${name}”? This removes only the unfinished copy and its subgoals.`,
  interrupted: "Creation is unfinished. Retry here or choose Resume creation on the Goals page.", later: "Many writes. Wait one minute, then resume creation.",
  stale: "The source changed or is unavailable. Close and reopen to check it.", whole: "Whole units", savedTemplate: "Template saved. You can close this window.",
};
type Message = { [K in keyof typeof zh]: typeof zh[K] extends string ? K : never }[keyof typeof zh];
type Action = "copyGoal" | "saveTemplate" | "templates" | "resumeCopy";
function requestFor(raw: ReturnType<typeof dialogArgs>): { action: Action; id: string } | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const { action, id } = raw;
  if (action === "templates" && id === null) return { action, id: "" };
  if ((action === "copyGoal" || action === "saveTemplate" || action === "resumeCopy") && validId(id)) return { action, id };
}

const request = requestFor(dialogArgs());
const savingTemplate = request?.action === "saveTemplate", library = request?.action === "templates", resume = request?.action === "resumeCopy";
const repository = templateStore(nt.storage);
const main = document.querySelector("main")!;
const node = (id: string) => document.getElementById(id)!;
type NtSelect = HTMLElement & { value: string };
const name = document.querySelector<HTMLInputElement>("#copy-name")!, date = document.querySelector<HTMLInputElement>("#copy-date")!;
const list = document.querySelector<NtSelect>("#template-list")!, dates = document.querySelector<NtSelect>("#copy-dates")!;
const cancel = node("template-cancel"), submit = node("template-save"), error = node("template-error"), preview = node("copy-preview");
const discard = node("copy-discard"), remove = node("template-delete"), pick = node("template-pick");
let t = zh;
let source: Structure | undefined, attempt: Plan | undefined;
let templates: Plan[] = [], invalid = 0;
let issue: Message | undefined, busy = false, loaded = false, saved = false;
let lastField = name;

function select(value: Structure | undefined) {
  source = value;
  issue = undefined;
  dates.value = "shift";
  date.value = value && dateAnchor(value) || "";
  name.value = value ? value.fields.name + (request?.action === "copyGoal" ? t.suffix : "") : "";
  lastField = name;
}

function modeText(mode: Mode | ResultMode | null) {
  if (!mode) return t.unconfigured;
  if (mode.kind === "results") return mode.weights ? t.weighted : t.equal;
  if (mode.kind === "tasks" || mode.kind === "milestone") return t[mode.kind];
  const unit = mode.kind === "frequency" ? t[mode.by] : mode.unit;
  const from = mode.kind === "frequency" ? "" : `${mode.start} → `;
  const parts = [t[mode.kind], `${from}${mode.target} ${unit}`];
  if (mode.period) parts.push(`${{ day: t.perDay, week: t.perWeek, month: t.perMonth }[mode.period.unit]} ${mode.period.target} ${unit}`);
  if ("wholeUnits" in mode && mode.wholeUnits) parts.push(t.whole);
  return parts.join(" · ");
}

function showPreview(before: Structure, after: Structure) {
  const { fields, results } = after;
  const glyph = el("nt-glyph");
  glyph.setAttribute("icon", fields.icon ?? "target");
  if (fields.color) glyph.setAttribute("color", fields.color);
  const top = el("div", "preview-top", el("span", "crest", glyph), el("h2", "", name.value.trim() || t.preview));
  const panel = el("div", "preview-panel", top);
  if (fields.description) panel.append(el("p", "basis", fields.description));
  panel.append(el("p", "basis", `${modeText(fields.progress)} · ${fields.evenPace ? t.evenPace : t.deadlines}`));
  function showDate(label: string, from: string | null, to: string | null) {
    const change = from && from !== to ? `${from} → ` : "";
    return el("p", "preview-dates", `${label} · ${change}${to ?? t.none}`);
  }
  if (!dateAnchor(before)) panel.append(el("p", "basis", t.noDates));
  else panel.append(showDate(t.start, before.fields.start, fields.start), showDate(t.due, before.fields.due, fields.due));
  if (fields.progress?.kind === "results") panel.append(el("p", "basis", `${t.results} · ${results.length}`));
  const card = el("nt-card", "preview-goal", panel);
  preview.replaceChildren(card);
  results.forEach((row, i) => {
    const weight = fields.progress?.kind === "results" && fields.progress.weights?.[row.id];
    const text = modeText(row.progress) + (weight ? ` · ${t.weight} ${weight}%` : "");
    const panel = el("div", "preview-panel", el("b", "", row.title), el("p", "basis", text), showDate(t.due, before.results[i].due, row.due));
    preview.append(el("nt-card", "preview-result", panel));
  });
}

function draft() {
  if (!source || resume || savingTemplate || !dateAnchor(source)) return source;
  return previewDates(source, dates.value === "clear" ? null : date.value.trim());
}

function draw() {
  const locked = !!attempt || busy || saved;
  document.title = request ? t[request.action] : t.templates;
  node("template-title").textContent = library && source ? t.fromTemplate : document.title;
  node("template-hint").textContent = !loaded ? busy ? t.loading : "" : !source ? t.emptyLibrary :
    savingTemplate ? t.hintSave : resume ? t.hintResume : t.hintCopy;
  node("template-invalid").hidden = !invalid;
  node("template-invalid").textContent = invalid ? t.invalid(invalid) : "";
  node("template-library").hidden = !library || !source;
  node("library-label").textContent = t.templates;
  remove.textContent = t.deleteTemplate;
  node("template-fields").hidden = !source;
  node("copy-label").textContent = savingTemplate ? t.templateName : t.name;
  node("date-policy").hidden = !source || savingTemplate || resume || !dateAnchor(source);
  node("dates-label").textContent = t.dates;
  list.setAttribute("aria-label", t.templates);
  dates.setAttribute("aria-label", t.dates);
  const dateOptions = dates.querySelectorAll("option");
  dateOptions[0].text = t.shift;
  dateOptions[1].text = t.clearAll;
  node("date-shift").hidden = dates.value === "clear";
  const label = source?.fields.start ? t.anchorStart : source?.fields.due ? t.anchorDue : t.anchorResult;
  node("date-label").textContent = label;
  pick.setAttribute("aria-label", t.pick + label);
  name.readOnly = date.readOnly = locked;
  for (const control of [list, dates, pick, remove]) control.toggleAttribute("disabled", locked);
  for (const control of [cancel, submit, discard]) control.toggleAttribute("disabled", busy);
  discard.hidden = !resume || !source || saved;
  discard.textContent = t.discard;
  cancel.textContent = saved || attempt || !source ? t.close : t.cancel;
  submit.hidden = saved || (!source && (loaded || !issue));
  submit.textContent = busy ? t.saving : !loaded || attempt && !resume ? t.retry : resume ? t.resumeCopy : savingTemplate ? t.saveTemplate : t.confirmCreate;
  let warning = issue;
  let view: Structure | undefined;
  try { view = draft(); } catch { warning = "badShift"; }
  if (source && view) showPreview(source, view);
  else preview.replaceChildren();
  const field = warning === "badShift" ? date : warning === "requiredName" ? name : undefined;
  for (const item of [date, name]) {
    if (field === item) item.setAttribute("aria-invalid", "true");
    else item.removeAttribute("aria-invalid");
  }
  if (field) (field.closest(".input-line") ?? field).after(error);
  else submit.parentElement!.before(error);
  error.textContent = warning ? t[warning] : "";
  error.hidden = !warning;
}

async function load() {
  if (busy) return;
  busy = true;
  issue = undefined;
  draw();
  try {
    if (!request) { issue = "stale"; return; }
    if (library) {
      ({ templates, invalid } = await repository.list());
      list.replaceChildren(...templates.map(row => new Option(row.fields.name, row.id)));
      list.value = templates[0]?.id ?? "";
      select(templates[0]);
    } else if (resume) {
      attempt = await repository.pending(request.id);
      select(attempt);
    } else select(await repository.source(request.id));
    loaded = true;
  } catch (e) { issue = errorKey(e); }
  finally { busy = false; draw(); }
}

async function save() {
  if (busy || saved || !request) return;
  if (!loaded) return load();
  if (!source) return;
  let view: Structure | undefined;
  try { view = draft(); } catch { issue = "badShift"; }
  if (!view || !name.value.trim()) {
    issue = view ? "requiredName" : "badShift";
    draw();
    const input = view ? name : date;
    input.focus();
    input.scrollIntoView({ block: "center" });
    return;
  }
  busy = true;
  issue = undefined;
  draw();
  try {
    if (!attempt) {
      const selected = templates.find(row => row.id === list.value);
      if (library) {
        if (!selected) { issue = "stale"; return; }
        await repository.checkTemplate(selected);
      }
      else if (!same(source, await repository.source(request.id))) { issue = "stale"; return; }
      attempt = makePlan(view, name.value, newId, Date.now());
    }
    if (savingTemplate) await repository.saveTemplate(attempt);
    else await repository.create(attempt, resume);
    saved = true;
    await ui.close(savingTemplate ? true : attempt.id);
  } catch (e) {
    const key = errorKey(e);
    if (saved) issue = savingTemplate ? "savedTemplate" : "saved";
    else if (key === "conflict" || key === "missing") issue = "stale";
    else if (key === "slowDown") issue = "later";
    else issue = key === "failed" ? "saveFailed" : key;
    if (!saved && attempt && !savingTemplate && !resume) {
      // Only unlock a draft if we know the first write didn't happen.
      try {
        const record = await nt.storage.get(`goal:${attempt.id}`);
        if (record === undefined) attempt = undefined;
        else if (issue === "saveFailed") issue = "interrupted";
      } catch { /* unknown outcome: retain IDs for the retry */ }
    }
  } finally {
    busy = false;
    draw();
    if (issue && !saved) {
      lastField.focus({ preventScroll: true });
      error.scrollIntoView({ block: "nearest" });
    }
  }
}

async function destroy() {
  if (busy || saved || !source) return;
  const item = resume ? attempt : templates.find(row => row.id === list.value);
  if (!item) return;
  busy = true;
  issue = undefined;
  draw();
  try {
    const label = Array.from(item.fields.name).slice(0, 80).join("");
    if (!await ui.confirm(resume ? t.confirmDiscard(label) : t.confirmRemove(label))) return;
    if (resume) await repository.discard(item);
    else await repository.removeTemplate(item);
    saved = true;
    await ui.close(true);
  } catch (e) { issue = saved ? "saved" : errorKey(e); }
  finally { busy = false; draw(); }
}

list.onchange = () => { select(templates.find(row => row.id === list.value)); draw(); };
dates.onchange = name.oninput = date.oninput = () => { issue = undefined; draw(); };
for (const input of [name, date]) input.onfocus = () => { lastField = input; };
pick.onclick = async () => {
  try {
    const value = await ui.pickDate();
    if (value && !busy && !attempt) { date.value = value; issue = undefined; draw(); date.focus(); }
  } catch (e) { issue = errorKey(e); draw(); }
};
main.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && event.target instanceof HTMLInputElement) {
    event.preventDefault();
    void save();
  }
});
submit.onclick = () => void save();
remove.onclick = discard.onclick = () => void destroy();
cancel.onclick = () => { if (!busy) void ui.close(null).catch(e => { issue = errorKey(e); draw(); }); };
connect(main, ({ language }) => { t = language === "zh" ? zh : en; draw(); });
void load();
