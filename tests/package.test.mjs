import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { createGoal, transition } from "../src/goals.ts";
import { makePlan, structureOf } from "../src/templates.ts";
import { launch } from "./harness.mjs";

const files = unzipSync(readFileSync("dist/plugin.zip"));
const manifest = JSON.parse(strFromU8(files["plugin.json"]));
const page = id => strFromU8(files[manifest.pages.find(row => row.id === id)?.file ?? ""]);
const dialog = id => strFromU8(files[manifest.dialogs.find(row => row.id === id)?.file ?? ""]);
const panel = id => strFromU8(files[manifest.panels.find(row => row.id === id)?.file ?? ""]);
const html = page("goals");
const editorHtml = dialog("editor");
const linkHtml = strFromU8(files[manifest.menus[0].file]);
const createHtml = dialog("create-task");
const templateHtml = dialog("template");
const reviewHtml = dialog("review");
const panelHtml = panel("goal-next");
const detailHtml = panel("task-goal");
const folderHtml = panel("folder-goals");
const doneHtml = panel("goal-review");
const backgroundHtml = strFromU8(files[manifest.background]);
const cardCss = strFromU8(files[manifest.cards.css]);

const normal = createGoal("g", { name: "阅读计划", description: "周末留一小时", start: null,
  due: "2028-02-29", icon: "book", color: "purple", progress: { kind: "tasks" } }, 100);
const longName = "读完三百页并在周五前提交书评".repeat(22) + "LongTitle".repeat(24);
const task = (id, status = "ready", due = null) => ({ id, status, folder_id: "library", due,
  title: `原生-${id}`, description: "不应复制的正文", tags: ["不应复制的标签"] });
const a = task("a", "done"), b = task("b", "waiting", { date: "2028-02-28" });
const link = (taskId, goalId = "g", role = "count") => ({ version: 1, taskId, goalId, resultId: null, linkedAt: 120, role });
const snapshot = frame => frame.evaluate(() => mockNt.snapshot());
const writes = frame => frame.evaluate(() => mockNt.writes);
const focus = frame => frame.evaluate(() => document.activeElement.id);
const idle = frame => frame.waitForSelector("#goals:not([aria-busy])");
const waitText = (frame, selector, text) => frame.waitForFunction(([selector, text]) =>
  document.querySelector(selector)?.textContent.includes(text), [selector, text]);
const waitScore = (frame, text) => waitText(frame, ".score-panel .percentage", text);

async function click(frame, id) {
  const target = frame.locator(`#${id}`);
  if (["edit", "pause", "archive", "remove", "reopen", "focus-card", "copyGoal", "saveTemplate", "restore", "resume",
    "createTask", "linkTask"].includes(id)) {
    const trigger = await target.evaluate(node => node.closest("[hidden] [role=menu]")?.getAttribute("aria-labelledby"));
    if (trigger) await frame.locator(`#${trigger}`).click();
  }
  await target.click();
}
async function start(t) {
  const host = await launch(t, html, editorHtml, linkHtml, createHtml, panelHtml, detailHtml, backgroundHtml,
    templateHtml, folderHtml, doneHtml, reviewHtml);
  host.page.setDefaultTimeout(5000);
  await host.frame.waitForSelector(".welcome");
  t.after(() => assert.deepEqual(host.errors, []));
  return host;
}
async function open(host, id = "create") {
  await click(host.frame, id);
  const form = await host.openEditor();
  await form.waitForSelector("#fields");
  return form;
}
async function saveForm(host, form) {
  await click(form, "save");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
}
async function seed(frame, values, clear = true) {
  await frame.evaluate(([values, clear]) => mockNt.seed(values, clear), [values, clear]);
}
async function native(frame, rows, denied = false) {
  await frame.evaluate(([rows, denied]) => mockNt.native(rows, denied), [rows, denied]);
}
async function act(frame, id, confirm = false) {
  if (confirm) await frame.evaluate(() => mockNt.confirm(true));
  await click(frame, id);
  await idle(frame);
}
async function openLink(host, taskId, goalId = "g") {
  await host.frame.evaluate(id => mockNt.pickTask(id), taskId);
  await click(host.frame, "linkTask");
  const form = await host.openLink();
  await form.waitForSelector("#current-link");
  if (goalId) await form.selectOption("#link-goal", goalId);
  return form;
}
async function closeLink(host, form, button = "link-save", confirm = false) {
  if (confirm) await form.evaluate(() => mockNt.confirm(true));
  await click(form, button);
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
}
async function editorContract(form, language = "zh") {
  assert.equal(await form.innerText("#mode"), language === "zh" ? "完成事项" : "Complete tasks");
  assert.equal(await form.locator("#advanced,#change-mode,#reselect-mode,input[type=radio],#measurement,#period,#count-by").count(), 0);
  assert.doesNotMatch(await form.innerText("#fields"), /更多设置|累计数量|更新数值|重复打卡|拆分子目标|稍后设置|More settings|Add amounts|Update current value|Repeated check-ins|Break into subgoals|Decide later/i);
  for (const id of ["name", "start", "due", "description", "pace", "save", "cancel"]) assert.ok(await form.locator(`#${id}`).count(), id);
}

test("ZIP manifest removes retired progress dialogs and packaged pages have no retired choices", () => {
  assert.deepEqual(manifest.name, { zh: "目标管理", en: "Goals" });
  assert.deepEqual(manifest.permissions, ["read", "write"]);
  assert.deepEqual(manifest.dialogs.map(row => row.id), ["editor", "link", "create-task", "template", "review"]);
  assert.equal(manifest.background, "background.html");
  assert.deepEqual(manifest.cards, { css: "cards.css" });
  assert.ok(Buffer.byteLength(cardCss) <= 8192);
  assert.match(cardCss, /@container/);
  assert.doesNotMatch(cardCss, /:host|@import|url\s*\(/i);
  assert.equal(manifest.badges, undefined);
  assert.equal(manifest.network, undefined);
  assert.equal(files["entry.html"], undefined);
  assert.equal(files["weights.html"], undefined);
  for (const source of [html, editorHtml, linkHtml, createHtml, templateHtml, reviewHtml, panelHtml, detailHtml, folderHtml, doneHtml, backgroundHtml]) {
    const text = source;
    assert.doesNotMatch(text, /累计数量|更新数值|重复打卡|拆分子目标|稍后设置|Add amounts|Update current value|Repeated check-ins|Break into subgoals|Decide later/);
  }
  for (const [path, bytes] of Object.entries(files)) {
    if (manifest.screenshots.includes(path) || ["README.md", "README.en.md"].includes(path)) continue;
    const text = strFromU8(bytes);
    assert.doesNotMatch(text, /method-(?:sum|latest|frequency|results|milestone|later)|#(?:measurement|period-target|count-by|link-result)/);
  }
});

test("empty state is plain, bilingual and has one create action", async t => {
  const host = await start(t);
  for (const [width, height, layout, language, title, hint] of [[1280, 800, "wide", "zh", "还没有目标", "新建时只需填写目标名称。"],
    [320, 568, "narrow", "zh", "还没有目标", "新建时只需填写目标名称。"],
    [320, 568, "narrow", "en", "No goals yet", "All you need is a name."]]) {
    await host.page.setViewportSize({ width, height });
    await host.frame.evaluate(context => mockNt.setContext(context), { layout, language });
    await waitText(host.frame, ".empty-title", title);
    assert.equal(await host.frame.innerText(".welcome .hint"), hint);
    assert.equal(await host.frame.locator(".welcome .actions button").count(), 1);
    assert.equal(await host.frame.locator(".welcome .landscape,.welcome nt-empty,.welcome img,.welcome svg").count(), 0);
  }
});

test("new and edit goal forms show direct fields and always persist completed tasks", async t => {
  const host = await start(t);
  const form = await open(host);
  await editorContract(form);
  await form.fill("#name", "  读完一本书  ");
  await form.fill("#description", "每周五");
  await form.fill("#start", "2027-02-29");
  await click(form, "save");
  assert.equal(await focus(form), "start");
  assert.match(await form.innerText("#error"), /YYYY-MM-DD/);
  await form.fill("#start", "2027-01-01");
  await form.fill("#due", "2027-01-06");
  await form.selectOption("#pace select", "even");
  await form.press("#name", "Enter");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
  const [created] = Object.values(await snapshot(host.frame));
  assert.equal(created.name, "读完一本书");
  assert.deepEqual(created.progress, { kind: "tasks" });
  assert.deepEqual([created.start, created.due, created.description, created.evenPace], ["2027-01-01", "2027-01-06", "每周五", true]);
  const edit = await open(host, "edit");
  await editorContract(edit, "zh");
  assert.equal(await edit.inputValue("#description"), "每周五");
  await edit.fill("#name", longName);
  await edit.fill("#description", "改后的说明");
  await saveForm(host, edit);
  assert.equal(await host.frame.innerText("h1"), longName);
  assert.equal(await host.frame.textContent(".notes p"), "改后的说明");
  assert.equal(await writes(host.frame), 2);
});

test("date pace selection survives a failed save and retry without hidden settings", async t => {
  const host = await start(t);
  const form = await open(host);
  await editorContract(form);
  await form.fill("#name", "按期完成");
  await form.fill("#start", "2027-01-01");
  await form.fill("#due", "2027-01-31");
  await form.selectOption("#pace select", "even");
  await form.evaluate(() => mockNt.failNext("set", "invalid"));
  await click(form, "save");
  assert.equal(await form.inputValue("#pace select"), "even");
  assert.equal(await form.inputValue("#start"), "2027-01-01");
  assert.match(await form.innerText("#error"), /存储/);
  await saveForm(host, form);
  const [goal] = Object.values(await snapshot(host.frame));
  assert.deepEqual([goal.start, goal.due, goal.evenPace, goal.progress], ["2027-01-01", "2027-01-31", true, { kind: "tasks" }]);
});

test("template cancel returns the complete draft to the direct editor", async t => {
  const host = await start(t);
  const template = makePlan(structureOf(normal, []), "个人模板", () => "tpl", 100);
  await seed(host.frame, { "template:tpl": template });
  const form = await open(host);
  await form.fill("#name", "未完成草稿");
  await form.fill("#description", "保留说明");
  await form.fill("#start", "2027-01-01");
  await form.fill("#due", "2027-01-06");
  assert.equal(await form.isVisible("#templates"), true);
  await click(form, "templates");
  const restored = await host.openEditor();
  assert.equal(await restored.inputValue("#name"), "未完成草稿");
  assert.equal(await restored.inputValue("#description"), "保留说明");
  assert.deepEqual([await restored.inputValue("#start"), await restored.inputValue("#due")], ["2027-01-01", "2027-01-06"]);
  await click(restored, "cancel");
  assert.equal(await writes(host.frame), 0);
});

test("link form has no result selector and defaults to count; task creation receives only goalId", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal });
  await native(host.frame, [task("a")]);
  await click(host.frame, "goal-g");
  const linkForm = await openLink(host, "a");
  assert.equal(await linkForm.locator("#link-result").count(), 0);
  assert.equal(await linkForm.inputValue("#link-role select"), "count");
  assert.deepEqual(await linkForm.evaluate(() => nt.context.args), { goalId: "g", taskId: "a" });
  await closeLink(host, linkForm);
  await waitScore(host.frame, "0%");
  await click(host.frame, "createTask");
  const create = await host.openCreate();
  assert.deepEqual(await create.evaluate(() => nt.context.args), { goalId: "g" });
  assert.equal(await create.locator("#task-role select").inputValue(), "count");
  assert.equal(await create.locator("#link-result").count(), 0);
  await click(create, "create-cancel");
});

test("link, complete, archive and reopen a task goal without writing any obsolete records", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal, "link:a": link("a") });
  await native(host.frame, [task("a")]);
  await host.frame.waitForSelector("#goal-g");
  await click(host.frame, "goal-g");
  await waitScore(host.frame, "0%");
  await native(host.frame, [task("a", "done")]);
  await waitScore(host.frame, "100%");
  await act(host.frame, "complete", true);
  const done = (await snapshot(host.frame))["goal:g"];
  assert.equal(done.status, "completed");
  assert.equal(done.progress.kind, "tasks");
  assert.equal(done.summary.evaluation.score.achieved, true);
  assert.equal(done.summary.evaluation.score.percent, 100);
  assert.equal(Object.keys(await snapshot(host.frame)).some(key => key.startsWith("entry:") || key.startsWith("result:")), false);
  await click(host.frame, "viewSummary");
  await host.frame.waitForSelector("#snapshot");
  await act(host.frame, "archive");
  assert.equal((await snapshot(host.frame))["goal:g"].archivedAt !== null, true);
  await act(host.frame, "restore");
  assert.equal((await snapshot(host.frame))["goal:g"].status, "completed");
  await act(host.frame, "reopen", true);
  assert.equal((await snapshot(host.frame))["goal:g"].summary, null);
  assert.equal((await snapshot(host.frame))["goal:g"].progress.kind, "tasks");
  await act(host.frame, "archive");
  assert.equal((await snapshot(host.frame))["goal:g"].archivedAt !== null, true);
  await act(host.frame, "restore");
  assert.equal((await snapshot(host.frame))["goal:g"].archivedAt, null);
});

test("task progress follows current authorized status, handles deletion and scope recovery without writes", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal, "link:a": link("a"), "link:b": link("b") });
  await native(host.frame, [task("a", "done"), task("b", "waiting")]);
  await click(host.frame, "goal-g");
  await waitScore(host.frame, "50%");
  await host.frame.evaluate(() => mockNt.deleted("b"));
  await waitScore(host.frame, "100%");
  await native(host.frame, [], true);
  await waitScore(host.frame, "数据不完整");
  await host.frame.waitForSelector("#retry");
  await native(host.frame, [task("a", "done"), task("b", "waiting")]);
  await waitScore(host.frame, "50%");
  assert.equal(await writes(host.frame), 0);
});

test("task history deduplicates same-day completion points and paginates dense sources", async t => {
  const host = await start(t);
  await host.page.clock.setFixedTime(new Date("2028-03-01T05:30:00Z"));
  const rows = Array.from({ length: 200 }, (_, i) => {
    const day = `2028-02-${String(10 + (i % 20)).padStart(2, "0")}`;
    return { ...task(`history-${i}`, "done"), done_at: Date.parse(`${day}T03:00:00Z`) };
  });
  const records = { "goal:g": normal, ...Object.fromEntries(rows.map(row => [`link:${row.id}`, link(row.id)])) };
  await seed(host.frame, records);
  await native(host.frame, rows);
  await click(host.frame, "goal-g");
  await click(host.frame, "history-toggle");
  await click(host.frame, "history-range-all");
  assert.equal(await host.frame.locator("#history-days .history-day").count(), 7);
  assert.equal(await host.frame.locator("#history-next").count(), 1);
  await click(host.frame, "history-days-toggle");
  await click(host.frame, "history-next");
  await click(host.frame, "history-next");
  await click(host.frame, "history-2028-02-10");
  assert.equal(await host.frame.locator(".history-source").count(), 8);
  assert.equal(await host.frame.locator("#sources-next").count(), 1);
  assert.match(await host.frame.locator(".history-value").innerText(), /200 项/);
});

test("details, Next and folder panels expose only task links and preserve stale-click protection", async t => {
  const host = await start(t);
  const records = { "goal:g": normal, "link:a": link("a"), "link:b": link("b") };
  await seed(host.frame, records);
  await native(host.frame, [task("a"), task("b", "waiting")]);
  const detail = await host.openDetail("a");
  await waitText(detail, ".detail-goal", normal.name);
  assert.equal(await detail.locator(".detail-result,#detail-log-entry").count(), 0);
  assert.equal(await detail.innerText(".detail-basis"), "完成后更新进度");
  await detail.evaluate(() => { window.old = document.querySelector("#view-goal"); });
  await seed(host.frame, { ...records, "link:a": { ...link("a"), goalId: "missing" } });
  await detail.evaluate(() => window.old.click());
  await detail.waitForFunction(() => mockNt.toasts.length === 1);
  const next = await host.openPanel();
  assert.equal(await next.locator("h3").count(), 0);
  await host.closeEditor();
  assert.equal(await writes(host.frame), 0);
});

test("templates copy one task goal definition and never create results", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal });
  await click(host.frame, "goal-g");
  await click(host.frame, "saveTemplate");
  const form = await host.openTemplate();
  await form.waitForSelector("#template-save");
  await form.fill("#copy-name", "读书模板");
  await click(form, "template-save");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  const saved = Object.values(await snapshot(host.frame)).find(value => value?.fields);
  assert.ok(saved);
  assert.deepEqual(saved.fields.progress, { kind: "tasks" });
  assert.equal(saved.results, undefined);
  await click(host.frame, "copyGoal");
  const copy = await host.openTemplate();
  await copy.fill("#copy-name", "模板副本");
  await click(copy, "template-save");
  await idle(host.frame);
  const goals = Object.values(await snapshot(host.frame)).filter(value => value?.version === 2);
  assert.equal(goals.filter(value => value.name === "模板副本").length, 1);
  assert.ok(goals.every(value => value.progress?.kind === "tasks"));
  assert.equal(Object.keys(await snapshot(host.frame)).some(key => key.startsWith("result:")), false);
});

test("history and review export use task completion series only", async t => {
  const host = await start(t);
  await host.page.clock.setFixedTime(new Date("2028-03-01T05:30:00Z"));
  const rows = [task("a", "done"), task("b", "done")];
  rows[0].done_at = Date.parse("2028-02-27T03:00:00Z");
  rows[1].done_at = Date.parse("2028-02-28T03:00:00Z");
  await seed(host.frame, { "goal:g": normal, "link:a": link("a"), "link:b": link("b") });
  await native(host.frame, rows);
  await click(host.frame, "goal-g");
  await click(host.frame, "history-toggle");
  assert.equal(await host.frame.locator("#history-series,.trend-preview,.history-title,.history-note").count(), 0);
  assert.ok(await host.frame.locator("#history-info,#history-days").count());
  const done = await host.openDone();
  await click(done, "open-review");
  const review = await host.openReview();
  await review.locator("#review-export-details > summary").click();
  await review.selectOption("#review-export-scope", "all");
  await review.evaluate(() => mockNt.confirm(true));
  await click(review, "review-export");
  await review.waitForSelector("#review-download button:enabled");
  await click(review, "review-download");
  const saved = await host.page.evaluate(async () => {
    const item = mockHost.saves.at(-1);
    return item && JSON.parse(await item.file.text());
  });
  assert.ok(saved);
  assert.ok(saved.goals.every(goal => goal.series.every(series => series.kind === "tasks")));
  assert.doesNotMatch(JSON.stringify(saved), /"(?:result|results|entry|entries|reading|weight|weights)(?:Id)?"\s*:/i);
});

test("short editor supports direct date validation, bilingual labels and Enter save", async t => {
  const host = await start(t);
  await host.page.setViewportSize({ width: 320, height: 180 });
  const form = await open(host);
  await editorContract(form);
  await form.fill("#name", "短屏目标");
  await form.fill("#start", "2027-02-29");
  await click(form, "save");
  assert.equal(await focus(form), "start");
  await form.fill("#start", "2027-01-01");
  await form.fill("#due", "2027-01-06");
  await form.evaluate(() => mockNt.setContext({ language: "en" }));
  await editorContract(form, "en");
  await form.press("#name", "Enter");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
  assert.deepEqual(Object.values(await snapshot(host.frame))[0].progress, { kind: "tasks" });
  assert.equal(await host.frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("background deadline marks and focus card remain read-only for task goals", async t => {
  const host = await start(t);
  const due = task("a", "ready", { date: "2028-02-29" });
  await seed(host.frame, { "goal:g": { ...normal, due: "2028-02-29" }, "link:a": link("a"),
    "focus:card": { version: 1, goalId: "g", language: "zh" } });
  await native(host.frame, [due]);
  await host.openBackground();
  await host.page.waitForFunction(() => mockHost.marks.size >= 1);
  const card = await host.page.evaluate(() => mockHost.cards.get("focus"));
  assert.ok(card);
  assert.equal(card.progress, 0);
  assert.equal(await writes(host.frame), 0);
});
