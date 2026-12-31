import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { completeGoal, createGoal, transition } from "../src/goals.ts";
import { makePlan, structureOf } from "../src/templates.ts";
import { launch } from "./harness.mjs";

const files = unzipSync(readFileSync("dist/plugin.zip"));
const manifest = JSON.parse(strFromU8(files["plugin.json"]));
const html = strFromU8(files[manifest.pages[0].file]);
const editorHtml = strFromU8(files[manifest.dialogs[0].file]);
const linkHtml = strFromU8(files[manifest.menus[0].file]);
const createHtml = strFromU8(files[manifest.dialogs[2].file]);
const entryHtml = strFromU8(files[manifest.dialogs[3].file]);
const weightsHtml = strFromU8(files[manifest.dialogs[4].file]);
const templateHtml = strFromU8(files[manifest.dialogs[5].file]);
const reviewHtml = strFromU8(files[manifest.dialogs[6].file]);
const panelHtml = strFromU8(files[manifest.panels[0].file]);
const detailHtml = strFromU8(files[manifest.panels[1].file]);
const folderHtml = strFromU8(files[manifest.panels[2].file]);
const doneHtml = strFromU8(files[manifest.panels[3].file]);
const backgroundHtml = strFromU8(files[manifest.background]);
const cardCss = strFromU8(files[manifest.cards.css]);
const normal = createGoal("a", { name: "读完一本书", description: "周末留一小时", start: null,
  due: "2028-02-29", icon: "book", color: "purple" }, 100);
const longName = "读完三百页并在周五前提交书评".repeat(22) + "LongTitle".repeat(24);
const long = createGoal("b", { ...normal, name: longName, description: "一段很长的说明\n".repeat(40), due: null }, 200);
const seed = (frame, records) => frame.evaluate(values => mockNt.seed(values, true),
  Object.fromEntries(records.map(goal => [`goal:${goal.id}`, goal])));
const snapshot = frame => frame.evaluate(() => mockNt.snapshot());
async function click(frame, id) {
  const target = frame.locator(`#${id}`);
  // Exercise the user-visible menu path even when an older scenario names the command directly.
  if (["edit", "pause", "archive", "remove", "reopen", "focus-card", "copyGoal", "saveTemplate", "restore", "resume",
    "weights", "addResult", "createTask", "linkTask"].includes(id)) {
    if (["createTask", "linkTask"].includes(id) && await target.evaluate(node => !!node.closest("#linked-tasks[hidden]"))) {
      await frame.locator("#links-toggle").click();
    }
    const trigger = await target.evaluate(node => node.closest("[hidden] [role=menu]")?.getAttribute("aria-labelledby"));
    if (trigger) await frame.locator(`#${trigger}`).click();
  }
  await target.click();
}
const focus = frame => frame.evaluate(() => document.activeElement.id);
async function chooseStatus(frame, status) {
  await frame.locator("#goal-filter:visible, .status-radio").first().waitFor();
  if (await frame.locator("#goal-filter").isVisible()) await frame.selectOption("#goal-filter select", status);
  else await frame.check(`#goal-filter-${status}`);
}
const idle = frame => frame.waitForSelector("#goals:not([aria-busy])");
async function open(host, id = "create") {
  await click(host.frame, id);
  const dialog = await host.openEditor();
  await dialog.waitForSelector("#fields");
  return dialog;
}
async function expandEditorSettings(form) {
  if (!await form.locator("#advanced").evaluate(details => details.open)) await form.click("#advanced > summary");
}
async function chooseMethod(form, kind) {
  if (await form.isVisible("#reselect-mode")) await click(form, "reselect-mode");
  const id = `method-${kind || "later"}`;
  await click(form, id); // also exercise explicit selection of the checked default
  assert.ok(await form.isChecked(`#${id}`));
}
const selectedMethod = form => form.inputValue("#mode input:checked");
async function start(t) {
  const host = await launch(t, html, editorHtml, linkHtml, createHtml, entryHtml, panelHtml, detailHtml, backgroundHtml, weightsHtml, templateHtml, folderHtml, doneHtml, reviewHtml);
  host.page.setDefaultTimeout(5000);
  await host.frame.waitForSelector(".welcome");
  t.after(() => assert.deepEqual(host.errors, []));
  return host;
}

test("ZIP has the Done panel and review dialog; only the review dialog can request a local save", () => {
  assert.deepEqual(Object.keys(files).sort(), ["README.en.md", "README.md", "background.html", "cards.css", "create-task.html", "detail.html", "done.html", "editor.html", "entry.html", "folder.html", "icon.svg", "index.html", "link.html", "next.html", "overview.png", "plugin.json", "review.html", "template.html", "weights.html"]);
  assert.deepEqual(manifest, JSON.parse(readFileSync("plugin.json", "utf8")));
  assert.deepEqual(manifest.name, { zh: "目标管理", en: "Goals" });
  assert.deepEqual(manifest.screens, ["phone", "computer"]);
  assert.deepEqual(manifest.screenshots, ["overview.png"]);
  for (const path of [manifest.icon, ...manifest.screenshots, "README.md", "README.en.md"]) {
    assert.deepEqual(Buffer.from(files[path]), readFileSync(path), `${path} in the ZIP must match the reviewed file`);
  }
  assert.match(strFromU8(files[manifest.icon]), /<svg\b[^>]*stroke="currentColor"/);
  assert.match(strFromU8(files["README.md"]), /## 权限[\s\S]*读取事项[\s\S]*修改事项和文件夹/);
  assert.match(strFromU8(files["README.en.md"]), /## Permissions[\s\S]*Read tasks[\s\S]*Modify tasks and folders/);
  assert.equal(manifest.api, "1.6");
  assert.deepEqual(manifest.permissions, ["read", "write"]);
  assert.equal(manifest.background, "background.html");
  assert.deepEqual(manifest.cards, { css: "cards.css" });
  assert.ok(Buffer.byteLength(cardCss) <= 8192);
  assert.match(cardCss, /@container/);
  assert.doesNotMatch(cardCss, /:host|@import|url\s*\(/i);
  assert.equal(manifest.badges, undefined); // No custom HTML, filtering or sorting.
  assert.equal(manifest.network, undefined);
  assert.deepEqual(manifest.pages, [{ id: "goals", title: manifest.name, icon: "icon.svg", file: "index.html" }]);
  assert.deepEqual(manifest.dialogs, [{ id: "editor", file: "editor.html" }, { id: "link", file: "link.html" },
    { id: "create-task", file: "create-task.html" }, { id: "entry", file: "entry.html" }, { id: "weights", file: "weights.html" },
    { id: "template", file: "template.html" }, { id: "review", file: "review.html" }]);
  assert.deepEqual(manifest.menus, [{ id: "link-menu", on: "task", title: { zh: "关联目标", en: "Link to goal" }, file: "link.html" }]);
  assert.deepEqual(manifest.panels, [{ id: "goal-next", at: "next", file: "next.html" },
    { id: "task-goal", at: "detail", file: "detail.html" }, { id: "folder-goals", at: "folder", file: "folder.html" },
    { id: "goal-review", at: "done", file: "done.html" }]);
  const views = [html, editorHtml, linkHtml, createHtml, entryHtml, panelHtml, detailHtml, weightsHtml, templateHtml, folderHtml, doneHtml, reviewHtml];
  for (const page of views) {
    assert.doesNotMatch(page, /\.(badges|marks)\b|\.cards\.set\(/);
    assert.match(page, /<script type="module">/);
    assert.match(page, /<style>/);
    assert.doesNotMatch(page, /\b(?:src|href)=|mockNt|\/src\/|\bnt\.(?:undo|ai|fetch|badges|marks|history)\b|\b(?:quickAdd|swipe)\(|\btask\.(?:delete|update|drop)\b/i);
    if (page === createHtml) assert.equal(page.match(/\.apply\(\[\{op:[`"']task\.create/g)?.length, 1);
    else assert.doesNotMatch(page, /\.apply\(\[|\btask\.create\b/);
  }
  assert.match(backgroundHtml, /<script type="module">/);
  assert.match(backgroundHtml, /\.badges/);
  assert.match(backgroundHtml, /\.marks/);
  assert.match(backgroundHtml, /\.cards\.set\(/);
  assert.equal(backgroundHtml.match(/setInterval\(/g)?.length, 1);
  assert.doesNotMatch(backgroundHtml, /setTimeout\(|\.on\([`'"]data[`'"]/);
  assert.doesNotMatch(backgroundHtml, /nt\.ui\.dialog|task\.create|\.apply\(\[/);
  for (const page of [...views, backgroundHtml]) {
    assert.doesNotMatch(page, /\bnt\.filter\b|\.filter\.set\(/);
    assert.doesNotMatch(page, /\bnt\.(?:notify|ai|backup|fetch)\b|\.files\.(?:attach|open|read)\b/);
    if (page === reviewHtml) assert.match(page, /\.files\.save\(/);
    else assert.doesNotMatch(page, /\.files\.save\(/);
    assert.doesNotMatch(page, /["'`]completion\.(?:update|delete|restore|undo)["'`]/);
  }
  for (const [path, bytes] of Object.entries(files)) {
    if (manifest.screenshots.includes(path)) continue; // Binary PNG, checked byte-for-byte above.
    // The focus deadline now legitimately matches the sample plugin's name.
    // Allow only its two localized `today` values, only on the goals page.
    const text = strFromU8(bytes);
    const checked = path === "index.html" ? text.replace(/\btoday:["'`]今天截止["'`]/, "").replace(/\btoday:["'`]Due today["'`]/, "") : text;
    assert.doesNotMatch(checked, /今天截止|Due today|事序|task-order|nexttodo-plugin-template|开发进度|会话提示词|开发文档/i);
  }
});

test("create from empty, validate dates and IME, edit long text, reload and isolate lifecycle changes", async t => {
  const host = await start(t);
  let frame = host.frame;
  assert.equal(await focus(frame), "");
  assert.equal(await frame.getByRole("status").locator(".empty-title").innerText(), "还没有目标");
  const form = await open(host);
  // The sandbox can block autofocus before the first interaction inside the dialog.
  await form.fill("#name", "　 ");
  await click(form, "save");
  assert.match(await form.innerText("#error"), /名称/);
  assert.equal(await focus(form), "name");
  await form.fill("#name", "  阅读  ");
  await form.dispatchEvent("#name", "keydown", { key: "Enter", isComposing: true });
  await form.dispatchEvent("#name", "keydown", { key: "Enter", keyCode: 229 });
  await expandEditorSettings(form);
  await form.fill("#start", "2026-02-29");
  await click(form, "save");
  assert.equal(await focus(form), "start");
  assert.match(await form.innerText("#error"), /YYYY-MM-DD/);
  await form.evaluate(() => mockNt.pickDate("2028-02-29"));
  await click(form, "pick-start");
  await click(form, "pick-start"); // picker cancelled
  assert.equal(await form.inputValue("#start"), "2028-02-29");
  await form.fill("#due", "2028-02-28");
  await form.press("#due", "Enter");
  assert.equal(await focus(form), "due");
  assert.match(await form.innerText("#error"), /不能早于/);
  assert.deepEqual(await snapshot(frame), {});
  await click(form, "clear-start");
  await click(form, "clear-due");
  await form.evaluate(() => mockNt.pickLook({ color: "#ee9911", icon: "book" }));
  await click(form, "look");
  await click(form, "look");
  assert.deepEqual(await form.evaluate(() => mockNt.unexpected), []);
  await form.press("#name", "Enter");
  await frame.waitForSelector(".detail");
  const [goal] = Object.values(await snapshot(frame));
  assert.equal(goal.name, "阅读");
  assert.equal(goal.start, null);
  assert.equal(goal.due, null);
  assert.equal(goal.icon, "book");
  assert.equal(goal.color, "#ee9911");
  assert.equal(await frame.locator(".facts, .fact, time").count(), 0);
  assert.match(await frame.innerText(".setup-panel"), /未设置进度.*设置进度/s);
  assert.doesNotMatch(await frame.innerText("main"), /%|确认达成/);
  frame = await host.reload();
  await frame.waitForSelector(".tile");
  assert.equal(await frame.innerText(".goal-name"), "阅读");
  assert.equal(await frame.getAttribute(".tile nt-glyph", "color"), "#ee9911");
  await frame.evaluate(record => mockNt.seed({ "goal:a": record }), normal);
  await frame.waitForSelector("#goal-a");
  await click(frame, `goal-${goal.id}`);
  const edit = await open(host, "edit");
  assert.equal(await edit.inputValue("#name"), goal.name);
  await edit.fill("#name", longName);
  const notes = "<img src=not-a-url>\n第二行";
  await expandEditorSettings(edit);
  await edit.fill("#description", notes);
  await edit.fill("#start", "2027-01-01");
  await edit.fill("#due", "2027-01-01");
  await click(edit, "save");
  await idle(frame);
  await frame.waitForSelector(".notes", { state: "attached" });
  await click(frame, "info-toggle");
  await frame.waitForSelector(".notes");
  assert.equal(await frame.textContent("h1"), longName);
  assert.equal(await frame.textContent(".notes p"), notes);
  assert.equal(await frame.locator("img").count(), 0);
  assert.equal(await frame.locator("time").count(), 2);
  await click(frame, "pause");
  await idle(frame);
  await frame.waitForSelector("#resume");
  await click(frame, "archive");
  await idle(frame);
  assert.match(await frame.innerText(".status"), /已归档.*已暂停/);
  assert.equal(await frame.locator("#edit, #pause, #resume").count(), 0);
  frame = await host.reload();
  await frame.waitForSelector("#goal-a");
  assert.equal(await frame.locator(".tile").count(), 1);
  await chooseStatus(frame, "archived");
  await click(frame, `goal-${goal.id}`);
  await click(frame, "restore");
  await idle(frame);
  assert.equal(await frame.innerText(".status"), "已暂停");
  await click(frame, "resume");
  await idle(frame);
  assert.equal(await frame.innerText(".status"), "进行中");
  const before = await snapshot(frame);
  await click(frame, "remove"); // default is cancel
  await idle(frame);
  assert.match(await frame.evaluate(() => mockNt.confirms[0]), /无法撤销.*不会删除 NextTodo/);
  assert.deepEqual(await snapshot(frame), before);
  await frame.evaluate(() => mockNt.confirm(true));
  await click(frame, "remove");
  await idle(frame);
  await frame.waitForSelector("#goal-a");
  assert.deepEqual(await snapshot(frame), { "goal:a": normal });
  assert.deepEqual(await frame.evaluate(() => mockNt.unexpected), []);
});

test("recover from read, quota, save and delete errors; prevent duplicate submissions and lost edits", async t => {
  const host = await start(t);
  const { frame } = host;
  await frame.evaluate(async () => { await mockNt.failNext("keys", "forbidden"); await mockNt.notify(); });
  await frame.waitForSelector("#retry");
  assert.match(await frame.innerText("[role=alert]"), /权限/);
  assert.equal(await frame.locator("#create").count(), 0);
  await click(frame, "retry");
  const form = await open(host);
  await form.fill("#name", "保存测试");
  await expandEditorSettings(form);
  await form.fill("#description", "不能丢失");
  for (const [code, hint] of [["invalid", /存储/], ["failed", /输入已保留/]]) {
    await form.evaluate(code => mockNt.failNext("set", code), code);
    await click(form, "save");
    await form.waitForSelector("#error");
    assert.match(await form.innerText("#error"), hint);
    assert.equal(await form.inputValue("#description"), "不能丢失");
    assert.equal(await focus(form), "description");
    assert.deepEqual(await snapshot(frame), {});
  }
  await form.evaluate(() => { const save = document.getElementById("save"); save.click(); save.click(); });
  await frame.waitForSelector(".detail");
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
  const [item] = Object.values(await snapshot(frame));
  const edit = await open(host, "edit");
  await edit.fill("#name", "我的草稿");
  const remote = { ...item, name: "另一设备的内容" };
  await seed(frame, [remote]);
  await click(edit, "save");
  await edit.waitForSelector("#error");
  assert.match(await edit.innerText("#error"), /目标已更改/);
  assert.equal(await edit.inputValue("#name"), "我的草稿");
  assert.deepEqual(Object.values(await snapshot(frame)), [remote]);
  await host.closeEditor();
  await idle(frame);
  assert.equal(await frame.innerText("h1"), remote.name);
  await frame.evaluate(async () => { await mockNt.failNext("remove"); mockNt.confirm(true); });
  await click(frame, "remove");
  await idle(frame);
  assert.match(await frame.innerText(".alert"), /失败/);
  assert.deepEqual(Object.values(await snapshot(frame)), [remote]);
  await frame.evaluate(() => mockNt.confirm(true));
  await click(frame, "remove");
  await frame.waitForSelector(".welcome");
  assert.deepEqual(await snapshot(frame), {});
  assert.equal(await frame.evaluate(() => mockNt.writes), 2);
});

test("keyboard navigation, context changes, back, focus and cached-page subscriptions", async t => {
  const host = await start(t);
  const { frame } = host;
  await seed(frame, [normal]);
  await frame.waitForSelector("#goal-a");
  await frame.focus("#goal-filter");
  await host.page.keyboard.press("Tab");
  assert.equal(await focus(frame), "goal-a");
  await host.page.keyboard.press("Enter");
  await frame.waitForSelector(".detail");
  const state = await frame.evaluate(() => {
    mockNt.setContext({ layout: "wide", language: "en" });
    const padding = getComputedStyle(document.querySelector("main")).paddingLeft;
    const keys = ["Tab", "Escape"].map(key => document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    const before = mockNt.listeners;
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    const hidden = mockNt.listeners;
    mockNt.setContext({ language: "zh", layout: "narrow" });
    const title = document.title;
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    return { padding, keys, title, restored: document.title, before, hidden, after: mockNt.listeners };
  });
  const live = { context: 1, data: 1, back: 1 };
  assert.deepEqual(state, { padding: "32px", keys: [true, true], title: "Goals", restored: "目标管理",
    before: live, hidden: { context: 0, data: 0, back: 0 }, after: live });
  const dialog = await open(host, "edit");
  await dialog.fill("#name", "未保存");
  await dialog.evaluate(() => mockNt.setContext({ language: "en", theme: { dark: true } }));
  assert.equal(await dialog.inputValue("#name"), "未保存");
  assert.equal(await focus(dialog), "name");
  await dialog.evaluate(() => mockNt.back());
  await idle(frame);
  assert.equal(await frame.innerText("h1"), normal.name);
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await focus(frame), "goal-a");
  assert.equal(await frame.evaluate(() => mockNt.back()), false);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
});

async function saveForm(host, form) {
  await click(form, "save");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
}

async function act(frame, id, confirm = false) {
  if (confirm) await frame.evaluate(() => mockNt.confirm(true));
  await click(frame, id);
  await idle(frame);
}

test("a result goal goes from unset through manual milestones to a frozen snapshot and a live reopen", async t => {
  const host = await start(t);
  let frame = host.frame;
  const form = await open(host);
  await form.fill("#name", "完成阅读计划");
  assert.deepEqual(await form.getByRole("radio").evaluateAll(opts => opts.map(o => o.value)),
    ["tasks", "sum", "latest", "frequency", "results", ""]);
  await chooseMethod(form, "results");
  await saveForm(host, form);
  const score = () => frame.innerText(".score-panel .percentage");
  assert.equal(await score(), "待设置");
  assert.doesNotMatch(await frame.innerText("main"), /0\/0|确认达成/);
  const owner = Object.values(await snapshot(frame))[0];
  for (const title of ["读完本书", "提交书评"]) {
    const add = await open(host, "addResult");
    assert.deepEqual(await add.getByRole("radio").evaluateAll(opts => opts.map(o => o.value)),
      ["milestone", "tasks", "sum", "latest", "frequency"]);
    assert.equal(await selectedMethod(add), "milestone");
    await add.fill("#name", title);
    await add.fill("#due", "2028-02-29");
    await saveForm(host, add);
  }
  const rows = Object.values(await snapshot(frame)).filter(v => v.goalId === owner.id);
  assert.equal(rows.length, 2);
  const [a, b] = rows.map(r => r.id);
  assert.equal(await score(), "0%");
  await act(frame, `toggle-${a}`);
  assert.equal(await score(), "50%");
  await click(frame, `manage-${b}`);
  await act(frame, `moveUp-${b}`);
  assert.deepEqual(await frame.locator(".result h3").allTextContents(), ["提交书评", "读完本书"]);
  const edit = await open(host, `edit-${b}`);
  assert.equal(await edit.isDisabled("#method-milestone"), true);
  await edit.fill("#name", "交稿");
  await saveForm(host, edit);
  await click(frame, "back");
  assert.equal(await frame.innerText(".tile .percentage"), "50%");
  frame = await host.reload();
  await click(frame, `goal-${owner.id}`);
  assert.deepEqual(await frame.locator(".result h3").allTextContents(), ["交稿", "读完本书"]);
  await act(frame, "pause");
  assert.equal(await frame.locator("[id^=toggle-]").count(), 0);
  await act(frame, "resume");
  await act(frame, `toggle-${b}`);
  assert.equal(await score(), "100%");
  assert.equal(await frame.innerText(".status"), "进行中");
  await act(frame, "complete"); // cancel
  await act(frame, `toggle-${b}`);
  assert.equal(await frame.locator("#complete").count(), 0);
  await act(frame, `toggle-${b}`);
  await act(frame, "complete", true);
  assert.match(await frame.innerText(".snapshot"), /达成摘要/);
  assert.equal(await frame.locator("#addResult, #edit, .result-actions, #complete").count(), 0);
  const finished = (await snapshot(frame))[`goal:${owner.id}`];
  assert.equal(finished.summary.results.length, 2);
  assert.equal(finished.summary.evaluation.score.percent, 100);
  await act(frame, "archive");
  await act(frame, "restore");
  assert.equal(await frame.innerText(".status"), "已完成");
  await click(frame, "back");
  assert.equal(await frame.inputValue("#goal-filter select"), "completed");
  // A synchronized child update must not rewrite the historical result or the aggregate.
  await frame.evaluate(row => mockNt.seed({ [`result:${row.goalId}:${row.id}`]: row }), rows[0]);
  frame = await host.reload();
  await chooseStatus(frame, "completed");
  assert.equal(await frame.innerText(".tile .percentage"), "100%");
  await click(frame, `goal-${owner.id}`);
  assert.equal(await frame.innerText(`#result-${a} .percentage`), "100%");
  await act(frame, "reopen", true);
  assert.equal(await score(), "50%");
  assert.equal(await frame.locator(".snapshot").count(), 0);
  await click(frame, `manage-${a}`);
  await act(frame, `deleteResult-${a}`);
  assert.equal(await score(), "50%");
  await act(frame, `deleteResult-${a}`, true);
  assert.equal(await score(), "100%");
  await frame.evaluate(() => mockNt.failNext("remove"));
  await act(frame, "remove", true);
  frame = await host.reload();
  await act(frame, "retryCleanup");
  assert.deepEqual(await snapshot(frame), {});
  assert.deepEqual(await frame.evaluate(() => mockNt.unexpected), []);
});

test("configure each mode, reject invalid measurements, preview and cancel or confirm a target change", async t => {
  const host = await start(t);
  const { frame } = host;
  await seed(frame, [{ ...normal, version: 1 }]);
  await click(frame, "goal-a");
  const form = await open(host, "edit");
  await chooseMethod(form, "sum");
  await form.fill("#baseline", "80");
  for (const bad of ["", "Infinity", "1e999", "80", "70"]) {
    await form.fill("#target", bad);
    await click(form, "save");
    assert.equal(await focus(form), "target");
  }
  await chooseMethod(form, "latest");
  assert.equal(await form.inputValue("#baseline"), "");
  assert.equal(await form.inputValue("#target"), "");
  await form.fill("#baseline", "80");
  await form.fill("#target", "70");
  await click(form, "save");
  assert.equal(await focus(form), "unit");
  await form.fill("#unit", "kg");
  await saveForm(host, form);
  assert.match(await frame.innerText(".score-panel"), /80 \/ 70 kg/);
  assert.equal(await frame.innerText(".percentage"), "0%");
  const change = await open(host, "edit");
  assert.equal(await change.isDisabled("#method-latest"), true);
  for (const id of ["unit", "baseline"]) assert.equal(await change.isEditable(`#${id}`), false);
  await change.fill("#target", "65");
  assert.match(await change.innerText("#preview"), /70 kg → 65 kg[\s\S]*0% → 0%/);
  await click(change, "save");
  assert.equal((await snapshot(frame))["goal:a"].progress.target, 70);
  assert.equal(await change.inputValue("#target"), "65");
  await change.evaluate(() => mockNt.confirm(true));
  await saveForm(host, change);
  assert.equal((await snapshot(frame))["goal:a"].progress.target, 65);
  await click(frame, "back");
  const tasks = await open(host);
  await tasks.fill("#name", "等待关联");
  await chooseMethod(tasks, "tasks");
  await saveForm(host, tasks);
  assert.equal(await frame.innerText(".percentage"), "待设置");
  assert.equal(await frame.locator("#complete").count(), 0);
  await click(frame, "back");
  const combo = await open(host);
  await combo.fill("#name", "定量结果");
  await chooseMethod(combo, "results");
  await saveForm(host, combo);
  const result = await open(host, "addResult");
  await result.fill("#name", "每周阅读");
  await chooseMethod(result, "sum");
  await result.fill("#baseline", "0");
  await result.fill("#target", "300");
  await result.fill("#unit", "页");
  await result.evaluate(() => mockNt.failNext("set"));
  await click(result, "save");
  await result.waitForSelector("#error");
  assert.equal(await focus(result), "unit");
  assert.equal(await result.inputValue("#target"), "300");
  await saveForm(host, result);
  assert.equal(await frame.locator(".result").count(), 1);
  assert.match(await frame.innerText(".result .basis"), /0 \/ 300 页/);
  assert.equal((await snapshot(frame))["goal:a"].progress.target, 65);
  assert.deepEqual(await frame.evaluate(() => mockNt.unexpected), []);
});

async function matrix(host, frame, scene, check, sizes = [[320, 568, "narrow"], [360, 800, "narrow"], [1280, 800, "wide"]]) {
  for (const [width, height, layout] of sizes) {
    await host.page.setViewportSize({ width, height });
    await frame.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
    for (const base of ["default", "plain", "paper", "glass"]) {
      for (const dark of [false, true]) {
        for (const language of ["zh", "en"]) {
          const context = { layout, language, theme: { base, dark } };
          const where = `${scene} ${width} ${base} ${dark ? "dark" : "light"} ${language}`;
          const state = await frame.evaluate(async ({ context, scene }) => {
            mockNt.setContext(context);
            await Promise.resolve(); // let cached calendar labels render
            const root = document.documentElement;
            const main = document.querySelector("main");
            const controls = [...main.querySelectorAll("button, nt-button, nt-chip, nt-select, nt-switch, nt-row[clickable], input, textarea, select, #advanced > summary, #entry-fields summary")];
            let moreMenu;
            if (scene.startsWith("UX02 ·")) {
              const more = document.getElementById("more");
              more.click();
              const menu = document.getElementById("more-menu");
              const box = menu.getBoundingClientRect();
              const fits = box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth &&
                menu.scrollWidth <= menu.clientWidth && [...menu.children].every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44);
              const back = mockNt.back();
              moreMenu = { label: more.textContent, fits, closed: back && !menu.getClientRects().length && document.activeElement === more };
            }
            const tooSmall = controls.filter(node => {
              const { width, height } = node.getBoundingClientRect();
              return (width || height) && (width < 44 || height < 44);
            }).map(node => node.id);
            const clipped = [...main.querySelectorAll(".step")].filter(node => {
              const card = node.closest("nt-card").getBoundingClientRect();
              const step = node.getBoundingClientRect();
              return step.bottom > card.bottom + 1 || step.right > card.right + 1;
            }).map(node => node.id);
            const text = main.querySelector(".empty-title, h1, label")?.textContent ?? "";
            const columns = document.querySelector(".grid");
            const end = controls.filter(node => node.getClientRects().length).at(-1);
            scrollTo(0, root.scrollHeight);
            const reachable = end ? end.getBoundingClientRect().bottom <= innerHeight + 1 : ["goal-next", "task-goal", "folder-goals"].includes(main.id);
            const scrolled = scrollY > 0;
            scrollTo(0, 0);
            let quick;
            if (scene.startsWith("UX05 ")) {
              const buttons = [...main.querySelectorAll(".quick-entry")];
              const targets = [...main.querySelectorAll(".focus-goal .tile,.focus-goal .step,#entry-fields :is(input,button,nt-button,summary,textarea),#entry-save,#entry-cancel")];
              if (buttons.length) targets.push(buttons[0], buttons.at(-1));
              const missed = targets.filter(node => {
                if (!node.matches("summary") && node.closest("details:not([open])")) return false;
                node.scrollIntoView({ block: "center" });
                const b = node.getBoundingClientRect();
                return !node.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
              }).map(node => node.id || node.parentElement.id);
              scrollTo(0, 0);
              const preview = main.querySelector("#entry-preview:not([hidden])");
              const presetBoxes = [...main.querySelectorAll("#entry-increments nt-button")].map(b => b.getBoundingClientRect());
              quick = { missed, count: buttons.length, label: buttons[0]?.innerText, open: main.querySelectorAll("details[open]").length,
                current: main.querySelector("#entry-current")?.innerText, preview: preview?.innerText.split(/\s*\n\s*/).filter(Boolean),
                equal: presetBoxes.every(b => b.width >= 44 && b.height >= 44 && Math.abs(b.width - presetBoxes[0].width) < 1),
                when: main.querySelector("#entry-when summary")?.innerText, memo: main.querySelector("#entry-memo summary")?.innerText,
                save: main.querySelector("#entry-save")?.innerText, control: main.querySelector("#entry-value")?.value };
            }
            let ui01;
            if (scene.startsWith("UI01 ")) {
              const visible = node => node.getClientRects().length;
              const targets = controls.filter(node => visible(node) && node.matches(
                "#create,#retry,.focus-goal :is(button,nt-button),.up-next button,#goal-filter,.grid nt-card:first-child button"));
              const missed = targets.filter(node => {
                node.scrollIntoView({ block: "center" });
                const r = node.getBoundingClientRect();
                return !node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
              }).map(node => node.id);
              scrollTo(0, 0);
              const card = main.querySelector(".focus-goal");
              const next = main.querySelector(".up-next");
              ui01 = { missed, width: innerWidth, copy: card?.innerText, toggle: next?.querySelector("#toggle-steps:not([hidden])")?.innerText,
                visible: [...main.querySelectorAll(".up-next .step")].filter(visible).length,
                advice: card?.querySelector(".focus-advice")?.innerText, denied: !!main.querySelector("#retry"),
                quick: card?.querySelector(".quick-entry")?.getAttribute("aria-label"),
                step: next?.querySelector(".step")?.getAttribute("aria-label") };
            }
            let ui02;
            if (scene.startsWith("UI02 ")) {
              const cards = [...main.querySelectorAll(".grid .regular")];
              const missed = [], invalid = [];
              const hit = button => {
                button.scrollIntoView({ block: "center" });
                const b = button.getBoundingClientRect();
                if (!button.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))) missed.push(button.id);
              };
              for (const button of main.querySelectorAll("#create,#retry")) hit(button);
              for (const [index, card] of cards.entries()) {
                const face = card.querySelector("button.tile"), quick = card.querySelector(".quick-entry");
                const name = face.querySelector(".goal-name"), box = name.getBoundingClientRect();
                if (box.height > 2 * parseFloat(getComputedStyle(name).lineHeight) + 1 ||
                    face.scrollWidth > face.clientWidth || face.querySelectorAll(".tile-notice").length > 1 ||
                    [...face.querySelectorAll(".tile-value,.percentage,.meta,.period-tile")].some(el =>
                      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) invalid.push(face.id);
                if (quick) {
                  const b = quick.getBoundingClientRect();
                  if (quick.previousElementSibling !== face || b.left < box.right || b.bottom > face.querySelector(".tile-value").getBoundingClientRect().top ||
                      !quick.getAttribute("aria-label")?.endsWith(` · ${name.textContent}`) || quick.scrollWidth > quick.clientWidth + 1) invalid.push(quick.id);
                }
                if (cards.length <= 10 || [0, 59, cards.length - 1].includes(index)) {
                  hit(face);
                  if (quick) hit(quick);
                }
              }
              scrollTo(0, 0);
              const run = main.querySelector("#goal-run"), weight = main.querySelector("#goal-w");
              const aligned = context.layout !== "wide" || !weight || [".tile-heading", ".tile-progress", ".track"].every(sel =>
                run.querySelector(sel)?.getBoundingClientRect().top === weight.querySelector(sel)?.getBoundingClientRect().top);
              ui02 = { missed, invalid, aligned, run: run?.innerText, weight: weight?.innerText,
                quick: main.querySelector("#quick-run")?.getAttribute("aria-label"),
                label: main.querySelector("#quick-w")?.getAttribute("aria-label"), denied: !!main.querySelector("#retry") };
            }
            let ui03;
            if (scene.startsWith("UI03 ")) {
              const missed = [], invalid = [];
              for (const button of main.querySelectorAll(".primary,.fold-toggle,#history-toggle,#linkTask,#createTask,#tasks-waiting,#editEntry-y")) {
                if (!button.getClientRects().length) continue;
                button.scrollIntoView({ block: "center" });
                const box = button.getBoundingClientRect();
                if (!button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) missed.push(button.id);
                const controlled = button.getAttribute("aria-controls");
                if (controlled && button.getAttribute("aria-expanded") !== String(!!document.getElementById(controlled)?.getClientRects().length)) invalid.push(button.id);
                if (!(button.getAttribute("aria-label") || button.innerText.trim())) invalid.push(button.id);
              }
              scrollTo(0, 0);
              ui03 = { missed, invalid, info: main.querySelector("#info-toggle")?.innerText,
                links: main.querySelector("#links-toggle")?.innerText, preview: main.querySelector(".trend-preview")?.innerText,
                title: main.querySelector("#goal-title").textContent, note: main.querySelector(".notes p")?.innerText,
                history: main.querySelector("#history-toggle")?.innerText, exposed: main.textContent.includes("Restricted task") };
            }
            let ui04;
            if (scene.startsWith("UI04 ")) {
              const group = main.querySelector("#mode");
              const radios = [...group.querySelectorAll("input")].filter(r => r.getClientRects().length);
              const missed = [], invalid = [];
              for (const node of [...radios, main.querySelector("#save")]) {
                node.scrollIntoView({ block: "center" });
                const box = node.getBoundingClientRect();
                if (!node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) missed.push(node.id);
              }
              for (const radio of radios) {
                const face = radio.nextElementSibling;
                if (!face.querySelector('nt-icon[aria-hidden=true][name]') || !face.querySelector("strong").innerText ||
                  (!radio.disabled && !face.querySelector(".example").innerText) || face.scrollWidth > face.clientWidth ||
                  (radio.checked && !getComputedStyle(face, "::after").content.includes("✓"))) invalid.push(radio.id);
              }
              scrollTo(0, 0);
              ui04 = { missed, invalid, count: radios.length, checked: radios.filter(r => r.checked).map(r => r.value),
                columns: new Set(radios.map(r => r.getBoundingClientRect().left)).size, width: innerWidth,
                heading: main.querySelector("#mode-label").innerText, lock: main.querySelector("#mode-lock:not([hidden])")?.innerText,
                expanded: main.querySelector("#advanced").open, save: main.querySelector("#save").innerText };
            }
            let ux06;
            if (scene.startsWith("UX06 ")) {
              const direct = main.querySelector("#goalReview,#goalReview-wide");
              const hit = node => {
                node.scrollIntoView({ block: "center" });
                const box = node.getBoundingClientRect();
                return box.width >= 44 && box.height >= 44 && box.right <= innerWidth + 1 &&
                  node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
              };
              const missed = controls.filter(node => node.getClientRects().length &&
                node.matches("#create,#goalReview,#goalReview-wide,#templates,#save,#template-save,#template-cancel,#review-save,#review-close") && !hit(node)).map(node => node.id);
              if (direct) {
                (direct.shadowRoot?.querySelector("button") ?? direct).focus();
                if (!hit(direct) || document.activeElement !== direct || direct.hasAttribute("aria-haspopup") ||
                    main.querySelector("#overview-more,.overview .menu-shield")) missed.push("goalReview");
              }
              const reviewText = direct?.getAttribute("aria-label");
              ux06 = { missed, review: reviewText, template: main.querySelector("#templates:not([hidden])")?.textContent,
                copy: main.querySelector("#copy-preview")?.innerText, body: main.innerText };
              scrollTo(0, 0);
            }
            return {
              ui01, ui02, ui03, ui04, ux06, title: document.title, text, lang: root.lang, layout: main.dataset.layout, theme: main.dataset.theme,
              scheme: getComputedStyle(main).colorScheme, tooSmall, clipped, reachable, scrolled,
              overflow: root.scrollWidth - innerWidth,
              transparent: [root, document.body, main].every(node => getComputedStyle(node).backgroundColor === "rgba(0, 0, 0, 0)"),
              columns: columns && getComputedStyle(columns).gridTemplateColumns.split(" ").length,
              rows: main.querySelectorAll(".tile").length,
              subscriptions: mockNt.subscriptions, unexpected: mockNt.unexpected,
              draft: document.getElementById("name")?.value ?? null,
              editingGoal: main.id === "editor" && (typeof nt.context.args === "string" || nt.context.args?.setup === true),
              guide: main.querySelector(".task-guide")?.innerText, choices: main.querySelectorAll(".task-guide [role=checkbox]").length,
              percentage: document.querySelector(".percentage")?.textContent,
              parts: main.querySelectorAll(".result").length,
              taskRows: main.querySelectorAll(".task-row").length, linking: main.id === "link-form", creating: main.id === "create-task",
              logging: main.id === "entry-form", entries: main.querySelectorAll(".entry").length,
              weighting: main.id === "weights-form", weights: main.querySelectorAll(".weight-row").length,
              copying: main.id === "template-form", previewRows: main.querySelectorAll(".preview-result").length,
              panel: main.id === "goal-next", taskGoal: main.id === "task-goal", steps: main.querySelectorAll(".step").length,
              folderPanel: main.id === "folder-goals", folderRows: main.querySelectorAll(".folder-row").length,
              donePanel: main.id === "goal-review", reviewing: main.id === "review",
              folderInfo: main.querySelector(".folder-info")?.innerText,
              overview: scene.startsWith("UX04 ") && {
                headings: [...main.querySelectorAll(".overview h2")].map(h => h.textContent),
                status: main.querySelector("#goal-filter")?.shadowRoot.querySelector("option:checked")?.textContent,
                focus: main.querySelector(".focus-tag")?.textContent,
                count: main.querySelectorAll(".grid .tile").length,
                copy: main.querySelector(".tile-copy")?.innerText,
                collisions: [...main.querySelectorAll(".tile,.step:not([hidden]),#goal-filter,.status-radio")].filter(node => {
                  if (!node.getClientRects().length) return false;
                  const box = node.getBoundingClientRect();
                  const y = box.top + box.height / 2;
                  return y < innerHeight && !node.contains(document.elementFromPoint(box.left + box.width / 2, y));
                }).map(node => node.id),
              },
              hints: main.querySelectorAll(".step-hint").length, height: root.getBoundingClientRect().height, viewport: innerHeight,
              moreMenu, quick,
              primary: [...main.querySelectorAll(".detail .primary")].map(node => ({ id: node.id, text: node.textContent,
                bottom: node.getBoundingClientRect().bottom })),
              feedback: main.querySelector("#entry-feedback")?.innerText,
              confirmation: main.querySelector(".goal-confirm")?.innerText,
              memorial: main.querySelector(".memorial")?.innerText,
            };
          }, { context, scene });
          assert.deepEqual(state.tooSmall, [], where);
          assert.deepEqual(state.clipped, [], where);
          assert.deepEqual(state.unexpected, [], where);
          assert.equal(state.reachable, true, where);
          assert.equal(state.overflow, 0, where);
          assert.equal(state.lang, language, where);
          assert.equal(state.layout, layout, where);
          assert.equal(state.theme, base, where);
          assert.equal(state.scheme, dark ? "dark" : "light", where);
          assert.equal(state.transparent, true, where);
          // The log form now keeps its preview current via the same read-only data subscription as the board.
          assert.equal(state.subscriptions, state.editingGoal || (state.draft === null && !state.copying && !state.donePanel) ? 2 : 1, where);
          if (state.panel) assert.equal(state.title, language === "zh" ? "目标下一步" : "Next steps for goals", where);
          else if (state.taskGoal) assert.equal(state.title, language === "zh" ? "事项目标" : "Task goal", where);
          else if (state.folderPanel) assert.equal(state.title, language === "zh" ? "关联目标" : "Linked goals", where);
          else if (state.donePanel || state.reviewing) assert.equal(state.title, language === "zh" ? "目标复盘" : "Goal review", where);
          else if (state.creating) assert.equal(state.title, language === "zh" ? "新建事项" : "New task", where);
          else if (state.weighting) assert.equal(state.title, language === "zh" ? "进度占比" : "Progress weights", where);
          else if (state.copying) assert.match(state.title, language === "zh" ? /目标|模板|继续创建/ : /goal|template|Resume/, where);
          else if (state.logging) assert.equal(state.title, state.text, where);
          else if (state.draft === null) assert.equal(state.title, state.linking ? manifest.menus[0].title[language] : manifest.name[language], where);
          if (state.columns) assert.equal(state.columns, layout === "narrow" ? 1 : 2, where);
          check(state, language, where);
        }
      }
    }
  }
}

test("visual matrix: empty, cards, details, long text, editor and 120 goals across 48 contexts each", async t => {
  const host = await start(t);
  const { frame } = host;
  await matrix(host, frame, "empty", (state, lang, where) => {
    assert.equal(state.text, lang === "zh" ? "还没有目标" : "No goals yet", where);
    assert.equal(state.scrolled, false, where);
  });
  const paused = transition(createGoal("c", normal, 300), "pause", 350);
  const archived = transition(createGoal("d", normal, 400), "archive", 450);
  await seed(frame, [normal, long, paused, archived]);
  await frame.waitForSelector("#goal-a");
  await matrix(host, frame, "overview", (state, lang, where) => {
    assert.equal(state.text, lang === "zh" ? "目标管理" : "Goals", where);
    assert.equal(state.rows, 2, where);
  });
  await click(frame, "goal-a");
  await matrix(host, frame, "details", (state, _, where) => assert.equal(state.text, normal.name, where));
  await click(frame, "back");
  await click(frame, "goal-b");
  await click(frame, "info-toggle");
  await matrix(host, frame, "long", (state, _, where) => {
    assert.equal(state.text, longName, where);
    assert.equal(state.scrolled, true, where);
  });
  const form = await open(host, "edit");
  await expandEditorSettings(form);
  await matrix(host, form, "editor", (state, lang, where) => {
    assert.equal(state.draft, longName, where);
    assert.equal(state.text, lang === "zh" ? "目标名称" : "Goal name", where);
  });
  await host.page.setViewportSize({ width: 320, height: 360 });
  await form.fill("#due", "2026-04-31");
  await click(form, "save");
  assert.equal(await focus(form), "due");
  assert.equal(await form.evaluate(() => document.getElementById("error").getBoundingClientRect().bottom <=
    document.querySelector("footer").getBoundingClientRect().top), true);
  await click(form, "cancel");
  await idle(frame);
  await click(frame, "back");
  await seed(frame, Array.from({ length: 120 }, (_, i) => createGoal(String(i), { ...normal, name: `目标 ${i}` }, i)));
  await frame.waitForSelector("#goal-0");
  await matrix(host, frame, "many", (state, _, where) => {
    assert.equal(state.rows, 120, where);
    assert.equal(state.scrolled, true, where);
  });
  await host.page.setViewportSize({ width: 320, height: 568 });
  await frame.evaluate(() => {
    document.documentElement.style.setProperty("--nt-font-size", "24px");
    mockNt.setContext({ layout: "narrow" });
  });
  await click(frame, "goal-0");
  await click(frame, "back");
  assert.equal(await focus(frame), "goal-0");
  assert.deepEqual(await frame.evaluate(() => ({ horizontal: document.documentElement.scrollWidth > innerWidth,
    scrolled: scrollY > 0, writes: mockNt.writes })), { horizontal: false, scrolled: true, writes: 0 });
  t.diagnostic(`Edge/Chromium ${host.page.context().browser().version()} · 6 scenes × 48 contexts`);
});

test("S03 visual matrix: unset, mixed results, measurement, snapshots and goal tiles in 48 contexts", async t => {
  const host = await start(t);
  const { frame } = host;
  const group = createGoal("g", { ...normal, progress: { kind: "results" } }, 10);
  await seed(frame, [group]);
  await click(frame, "goal-g");
  await matrix(host, frame, "empty results", (state, language, where) => {
    assert.equal(state.percentage, language === "zh" ? "待设置" : "Setup needed", where);
    assert.equal(state.parts, 0, where);
  });
  const rows = Array.from({ length: 40 }, (_, i) => {
    const progress = [
      { kind: "milestone", doneAt: 1_789_000_000_000 }, { kind: "tasks" },
      { kind: "sum", start: 0, target: 300, unit: i === 2 ? "Unit".repeat(35) : "页" },
      { kind: "latest", start: 80, target: 70, unit: "kg" },
    ][i % 4];
    return { version: 1, goalId: group.id, id: `r${i}`, title: i === 1 ? longName : `结果 ${i}`, order: i,
      due: "2028-02-29", progress };
  });
  await frame.evaluate(items => mockNt.seed(Object.fromEntries(items.map(r => [`result:g:${r.id}`, r]))), rows);
  await click(frame, "manage-r2");
  await matrix(host, frame, "mixed", (state, _, where) => {
    assert.equal(state.percentage, "25%", where);
    assert.equal(state.scrolled, true, where);
    assert.equal(state.parts, 40, where);
  });
  const form = await open(host, "edit-r2");
  await form.fill("#target", "458.3");
  await expandEditorSettings(form);
  await matrix(host, form, "measurement", (state, language, where) => {
    assert.equal(state.text, language === "zh" ? "子目标名称" : "Subgoal name", where);
    assert.equal(state.draft, "结果 2", where);
  });
  assert.equal(await form.inputValue("#target"), "458.3");
  await click(form, "save");
  assert.ok(await form.evaluate(() => mockNt.confirms[0].length <= 500));
  await click(form, "cancel");
  await idle(frame);
  await click(frame, "back");
  await matrix(host, frame, "scored tiles", (state, _, where) => assert.equal(state.percentage, "25%", where));
  await click(frame, "goal-g");
  await act(frame, "archive");
  await matrix(host, frame, "snapshot", (state, _, where) => {
    assert.equal(state.percentage, "25%", where);
    assert.equal(state.parts, 40, where);
  });
  await frame.evaluate(() => mockNt.seed({ "result:g:r1": { version: 4 } }));
  await frame.waitForSelector(".alert");
  assert.equal(await frame.innerText(".score-panel .percentage"), "25%");
  await act(frame, "restore");
  assert.equal(await frame.innerText(".score-panel .percentage"), "Incomplete data");
  assert.equal(await frame.locator("#complete").count(), 0);
  await frame.evaluate(item => mockNt.seed({ "result:g:r1": item }), rows[1]);
  await frame.waitForSelector("#result-r1");
  assert.equal(await frame.innerText(".score-panel .percentage"), "25%");
  assert.equal(await frame.evaluate(() => mockNt.writes), 2);
  t.diagnostic("5 additional S03 scenes × 48 contexts, 40 mixed key results");
});

const simple = createGoal("g", { ...normal, name: "阅读计划", progress: { kind: "tasks" } }, 100);
const combo = createGoal("h", { ...normal, name: "出版计划", progress: { kind: "results" } }, 110);
const submission = { version: 1, id: "submit", goalId: "h", title: "交书评", order: 0, due: null, progress: { kind: "tasks" } };
const goals = { "goal:g": simple, "goal:h": combo, "result:h:submit": submission };
const nativeRow = (id, status, folder_id = "library", due = null) => ({ id, status, folder_id, due,
  title: `原生-${id}`, description: "不应复制的正文", tags: ["不应复制的标签"] });
const a = nativeRow("a", "done"), b = nativeRow("b", "waiting", "work");
const repeated = nativeRow("r", "ready", "health", { date: "2026-12-29", repeat: { every: 1, unit: "day" } });
const rowLink = (taskId, role = "count") => ({ version: 1, taskId, goalId: "g", resultId: null, linkedAt: 120, role });
const native = (frame, tasks, denied = false) => frame.evaluate(([rows, denied]) => mockNt.native(rows, denied), [tasks, denied]);
const seedData = (frame, values) => frame.evaluate(values => mockNt.seed(values, true), values);
const waitText = (frame, selector, text) => frame.waitForFunction(([selector, text]) =>
  document.querySelector(selector)?.textContent.includes(text), [selector, text]);
const waitScore = (frame, text) => waitText(frame, ".score-panel .percentage", text);
async function pick(host, taskId, button = "linkTask") {
  await host.frame.evaluate(id => mockNt.pickTask(id), taskId);
  await click(host.frame, button);
  const form = await host.openLink();
  await form.waitForSelector("#current-link");
  return form;
}
async function closeLink(host, form, button = "link-save", confirm = false) {
  assert.deepEqual(await form.evaluate(() => mockNt.unexpected), []);
  if (confirm) await form.evaluate(() => mockNt.confirm(true));
  await click(form, button);
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
}

test("S04 link from either end, move between folders and goals, change role, retry, unlink and clean up", async t => {
  const host = await start(t);
  const { frame } = host;
  const source = [a, b, repeated, nativeRow("unrelated", "done")];
  await native(frame, source);
  const empty = await host.openMenu("a");
  await waitText(empty, "#link-notice", "没有可选目标");
  await closeLink(host, empty, "link-cancel");
  await seedData(frame, goals);
  await click(frame, "goal-g");
  await act(frame, "linkTask"); // cancelled native picker
  assert.deepEqual(await snapshot(frame), goals);
  const firstLink = await pick(host, "a");
  assert.equal(await firstLink.inputValue("#link-goal"), "g");
  assert.equal(await firstLink.inputValue("#link-role select"), "count");
  await closeLink(host, firstLink);
  await waitScore(frame, "100%");
  const once = await snapshot(frame);
  assert.deepEqual(once["link:a"], { ...rowLink("a"), linkedAt: once["link:a"].linkedAt });
  await closeLink(host, await pick(host, "a"));
  assert.deepEqual(await snapshot(frame), once);
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
  const menu = await host.openMenu("b");
  await waitText(menu, "#current-link", "尚未关联");
  await menu.selectOption("#link-goal", "g");
  await menu.focus("#link-role");
  await menu.evaluate(() => mockNt.failNext("set"));
  await click(menu, "link-save");
  await waitText(menu, "#link-error", "保留");
  assert.equal(await focus(menu), "link-role");
  assert.equal(await menu.inputValue("#link-goal"), "g");
  await closeLink(host, menu);
  await waitScore(frame, "50%");
  await act(frame, "open-b");
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["b"]);
  await frame.evaluate(() => mockNt.failNext("open", "not_found"));
  await act(frame, "open-b");
  assert.match(await frame.innerText(".alert"), /重新选择/);
  const move = await host.openMenu("a");
  await waitText(move, "#current-link", "阅读计划");
  await move.selectOption("#link-goal", "h");
  assert.equal(await move.inputValue("#link-role select"), "action");
  assert.equal(await move.isDisabled("#link-role select"), true);
  assert.equal(await move.isVisible("#link-role"), false);
  assert.match(await move.innerText("#link-help"), /组合目标按子目标汇总/);
  await move.selectOption("#link-result", "submit");
  assert.equal(await move.inputValue("#link-role select"), "count");
  await click(move, "link-save"); // cancel move
  assert.match(await move.evaluate(() => mockNt.confirms[0]), /阅读计划[\s\S]*出版计划.*交书评/);
  assert.equal((await snapshot(frame))["link:a"].goalId, "g");
  await closeLink(host, move, "link-save", true);
  await waitScore(frame, "0%");
  assert.equal(await frame.locator("#open-a").count(), 0);
  await click(frame, "back");
  assert.equal(await frame.innerText("#goal-h .percentage"), "100%");
  await click(frame, "goal-h");
  await waitText(frame, ".task-group h3", "交书评");
  await click(frame, "manage-submit");
  await act(frame, "deleteResult-submit");
  assert.match(await frame.innerText(".alert"), /先.*改绑或解绑/);
  const repeat = await pick(host, "r", "linkHere-submit");
  assert.equal(await repeat.inputValue("#link-result"), "submit");
  assert.equal(await repeat.isDisabled("#link-role select"), true);
  assert.equal(await repeat.isVisible("#link-role"), false);
  assert.equal(await repeat.inputValue("#link-role select"), "action");
  await closeLink(host, repeat);
  await waitScore(frame, "100%");
  await click(frame, "manage-link-a");
  const change = await host.openLink();
  await change.selectOption("#link-role select", "action");
  await closeLink(host, change, "link-save", true);
  assert.equal(await frame.innerText("#result-submit .percentage"), "待设置");
  await waitScore(frame, "0%");
  const remove = await host.openMenu("a");
  await waitText(remove, "#current-link", "仅关联，不影响进度");
  await click(remove, "unlink");
  assert.match(await remove.evaluate(() => mockNt.confirms[0]), /不会删除原生事项/);
  assert.ok((await snapshot(frame))["link:a"]);
  await closeLink(host, remove, "unlink", true);
  await frame.waitForSelector("#manage-link-a", { state: "detached" });
  await act(frame, "remove", true);
  const remaining = await snapshot(frame);
  assert.deepEqual(Object.keys(remaining).sort(), ["goal:g", "link:b"]);
  assert.doesNotMatch(JSON.stringify(remaining), /原生-|不应复制|folder_id/);
  assert.deepEqual(await frame.evaluate(async () => (await nt.data()).tasks), source);
  assert.deepEqual(await frame.evaluate(() => mockNt.unexpected), []);
});

test("S04 data events derive task progress and group filters, including repeats and explicit deletion, without writes", async t => {
  const host = await start(t);
  const { frame } = host;
  const rows = [a, b, nativeRow("c", "paused"), nativeRow("d", "dropped"), repeated];
  const records = { ...goals, ...Object.fromEntries(rows.map(r => [`link:${r.id}`, rowLink(r.id, r.id === "r" ? "action" : "count")])) };
  await native(frame, rows);
  await seedData(frame, records);
  await waitText(frame, "#goal-g .percentage", "33%");
  await click(frame, "goal-g");
  assert.match(await frame.innerText(".score-panel"), /1 \/ 3/);
  for (const [filter, ids] of [["doable", ["r"]], ["waiting", ["b"]], ["unscheduled", ["b", "c"]],
    ["paused", ["c"]], ["ended", ["a", "d"]], ["allTasks", ["a", "b", "c", "d", "r"]]]) {
    await click(frame, `tasks-${filter}`);
    assert.deepEqual(await frame.locator(".task-open").evaluateAll(nodes => nodes.map(n => n.id.slice(5))), ids);
  }
  rows[1] = { ...b, title: "重命名 <img src=x>", status: "done" };
  await native(frame, rows);
  await waitScore(frame, "67%");
  assert.equal(await frame.innerText("#open-b .task-title"), rows[1].title);
  assert.equal(await frame.locator("img").count(), 0);
  rows[1].status = "ready";
  await native(frame, rows);
  await waitScore(frame, "33%");
  rows[3].status = "ready";
  await native(frame, rows);
  await waitScore(frame, "25%");
  for (const [day, count] of [["2026-12-30", 1], ["2026-12-31", 1], ["2027-01-01", 2]]) {
    rows[4] = { ...repeated, due: { ...repeated.due, date: day }, completions: { count } };
    await native(frame, rows);
    await waitText(frame, "#open-r", day);
    assert.equal(await frame.innerText(".percentage"), "25%");
  }
  rows[4] = { ...repeated, due: null, status: "done" };
  await native(frame, rows);
  await waitText(frame, "#open-r", "已完成");
  assert.equal(await frame.innerText(".percentage"), "25%");
  await frame.evaluate(() => mockNt.deleted("c"));
  await waitScore(frame, "33%");
  await waitText(frame, ".task-list", "事项已删除");
  assert.equal(await frame.locator("#open-c").count(), 0);
  await native(frame, rows);
  await waitScore(frame, "25%");
  await frame.evaluate(async () => { await Promise.all(Array.from({ length: 15 }, () => mockNt.notify())); });
  await click(frame, "back");
  await waitText(frame, "#goal-g .percentage", "25%");
  assert.deepEqual(await snapshot(frame), records);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  assert.deepEqual(await frame.evaluate(() => {
    const initial = mockNt.deletionListeners;
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    const hidden = mockNt.deletionListeners;
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    return [initial, hidden, mockNt.deletionListeners];
  }), [1, 0, 1]);
});

test("S04 scope loss redacts all frames, blocks stale completion and recovers without unlinking", async t => {
  const host = await start(t);
  const { frame } = host;
  const records = { ...goals, "link:a": rowLink("a"), "link:b": rowLink("b") };
  await native(frame, [a, b]);
  await seedData(frame, records);
  await click(frame, "goal-g");
  const form = await host.openMenu("b");
  await waitText(form, "#link-task", b.title);
  await native(frame, [a]);
  await waitText(form, "#link-notice", "读取权限");
  await waitScore(frame, "数据不完整");
  for (const view of [frame, form]) assert.doesNotMatch(await view.content(), /原生-b/);
  assert.equal(await form.isVisible("#link-save"), false);
  assert.equal(await frame.locator("#open-b, #complete").count(), 0);
  await native(frame, [a, b]);
  await waitText(form, "#link-task", b.title);
  await waitScore(frame, "50%");
  await closeLink(host, form, "link-cancel");
  await native(frame, [], true);
  await waitScore(frame, "数据不完整");
  await frame.waitForSelector("#retry");
  assert.doesNotMatch(await frame.innerText("main"), /原生-a|原生-b/);
  await click(frame, "back");
  assert.match(await frame.innerText("#goal-g"), /数据不完整/);
  assert.equal(await frame.innerText("#goal-h .percentage"), "0%");
  await native(frame, [a, { ...b, status: "done" }]);
  await waitText(frame, "#goal-g .percentage", "100%");
  await click(frame, "goal-g");
  await frame.evaluate(() => mockNt.failNext("data", "forbidden"));
  await act(frame, "complete", true);
  assert.equal(await frame.innerText(".status"), "进行中");
  assert.deepEqual(await snapshot(frame), records);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await act(frame, "pause");
  await native(frame, [a, b]);
  await waitScore(frame, "50%");
  assert.equal(await frame.innerText(".status"), "已暂停");
  await act(frame, "archive");
  await native(frame, [a, { ...b, status: "done" }]);
  await waitText(frame, "#open-b", "已完成");
  assert.equal(await frame.innerText(".percentage"), "50%");
  await act(frame, "restore");
  await act(frame, "resume");
  await act(frame, "complete", true);
  await native(frame, [a, b]);
  await waitText(frame, "#open-b", "等待中");
  assert.equal(await frame.innerText(".percentage"), "100%");
  const frozen = (await snapshot(frame))["goal:g"].summary;
  assert.equal(frozen.evaluation.score.total, 2);
  assert.doesNotMatch(JSON.stringify(frozen), /原生-|不应复制|taskId/);
  await act(frame, "reopen", true);
  await waitScore(frame, "50%");
  assert.equal(await frame.evaluate(() => mockNt.writes), 6);
});

test("S04 write-time permission checks, concurrent menu changes and stale references require an explicit decision", async t => {
  const host = await start(t);
  const { frame } = host;
  await native(frame, [a]);
  await seedData(frame, goals);
  const form = await host.openMenu("a");
  await form.selectOption("#link-goal", "g");
  await form.evaluate(() => mockNt.failNext("data", "forbidden"));
  await click(form, "link-save");
  await waitText(form, "#link-notice", "读取权限");
  assert.equal(await form.textContent("#link-task"), "");
  assert.deepEqual(await snapshot(frame), goals);
  await click(form, "link-retry");
  await waitText(form, "#link-task", a.title);
  assert.equal(await form.inputValue("#link-goal"), "g");
  const remote = { ...rowLink("a"), goalId: "h", resultId: "submit" };
  await frame.evaluate(link => mockNt.seed({ "link:a": link }), remote);
  await waitText(form, "#link-error", "重新读取");
  assert.equal(await form.locator("#link-save").getAttribute("disabled"), "");
  await click(form, "link-retry");
  await waitText(form, "#current-link", "交书评");
  await form.waitForFunction(() => document.querySelector("#link-result").value === "submit");
  await closeLink(host, form, "link-cancel");
  await click(frame, "goal-h");
  await waitScore(frame, "100%");
  await native(frame, []);
  await waitScore(frame, "数据不完整");
  assert.equal(await frame.innerText("#result-submit .percentage"), "数据不完整");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await click(frame, "manage-link-a");
  const hidden = await host.openLink();
  await waitText(hidden, "#link-notice", "读取权限");
  await click(hidden, "unlink");
  assert.deepEqual((await snapshot(frame))["link:a"], remote);
  await closeLink(host, hidden, "unlink", true);
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
  assert.deepEqual(await snapshot(frame), goals);
  assert.equal(await frame.innerText("#result-submit .percentage"), "待设置");
});

test("S04 visual matrix: scoped menu, long link preview, many linked tasks and invisible references", async t => {
  const host = await start(t);
  const { frame } = host;
  const many = Array.from({ length: 80 }, (_, i) => nativeRow(`t${i}`, i % 2 ? "done" : "ready"));
  many[0].title = longName;
  await native(frame, many);
  const menu = await host.openMenu("t1");
  await waitText(menu, "#link-notice", "没有可选目标");
  await matrix(host, menu, "empty menu", (s, _, where) => assert.equal(s.text, many[1].title, where));
  await closeLink(host, menu, "link-cancel");
  const records = Object.fromEntries(many.map(r => [`link:${r.id}`, rowLink(r.id)]));
  await seedData(frame, { ...goals, ...records, "goal:h": { ...combo, name: longName }, "result:h:submit": { ...submission, title: longName } });
  await click(frame, "goal-g");
  await matrix(host, frame, "many linked tasks", (s, _, where) => {
    assert.equal(s.taskRows, 80, where);
    assert.equal(s.percentage, "50%", where);
    assert.equal(s.scrolled, true, where);
  });
  const form = await pick(host, "t0");
  await form.selectOption("#link-goal", "h");
  await form.selectOption("#link-result", "submit");
  await matrix(host, form, "long link preview", (s, _, where) => {
    assert.equal(s.text, longName, where);
    assert.equal(s.scrolled, true, where);
  });
  await click(form, "link-save");
  assert.ok(await form.evaluate(() => mockNt.confirms[0].length <= 500));
  await host.page.setViewportSize({ width: 320, height: 360 });
  await form.focus("#link-goal");
  await host.page.keyboard.press("Tab");
  assert.equal(await focus(form), "link-result");
  await form.evaluate(() => mockNt.back());
  await idle(frame);
  await native(frame, many.slice(1));
  await waitScore(frame, "Incomplete data");
  await matrix(host, frame, "scope", (s, lang, where) => {
    assert.equal(s.taskRows, 80, where);
    assert.equal(s.percentage, lang === "zh" ? "数据不完整" : "Incomplete data", where);
  });
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  t.diagnostic("4 additional S04 scenes × 48 contexts, 80 linked tasks");
});

const library = { id: "library", name: "阅读资料", parent_id: null };
const shelf = { id: "shelf", name: "书评", parent_id: "library" };
const folders = (frame, rows = [library, shelf], shares = []) =>
  frame.evaluate(([rows, shares]) => mockNt.folders(rows, shares), [rows, shares]);
async function prepareCreate(t, goal = "g", seed = goals) {
  const host = await start(t);
  await seedData(host.frame, seed);
  await folders(host.frame);
  await click(host.frame, `goal-${goal}`);
  return host;
}
async function openCreate(host, button = "createTask") {
  await click(host.frame, button);
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  return form;
}
async function choose(form, folder = shelf) {
  await form.evaluate(id => mockNt.pickFolder(id), folder?.id ?? null);
  await click(form, "pick-folder");
}
async function fillTask(form, title = "  提交读书报告  ") {
  await form.fill("#task-title", title);
  await choose(form);
  await waitText(form, "#task-folder", shelf.name);
}
const stateOf = frame => frame.evaluate(async () => {
  const rows = Object.entries(await mockNt.snapshot());
  const group = prefix => rows.filter(([key]) => key.startsWith(prefix)).map(([, value]) => value);
  return { tasks: (await nt.data()).tasks, attempts: await mockNt.applied(), creates: group("create:"), links: group("link:") };
});
async function doubleSubmit(form) {
  await form.evaluate(() => {
    const button = document.getElementById("create-submit");
    button.click(); button.click();
  });
}
async function assertOne(frame, resultId = null) {
  const { tasks, attempts, creates, links } = await stateOf(frame);
  assert.deepEqual([tasks.length, attempts.length, creates.length, links.length], [1, 1, 0, 1]);
  const [task] = tasks;
  assert.equal(task.folder_id, shelf.id);
  assert.match(task.id, /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-8[\da-f]{3}-[\da-f]{12}$/);
  assert.equal(links[0].taskId, task.id);
  assert.equal(links[0].goalId, resultId ? "h" : "g");
  assert.equal(links[0].resultId, resultId);
  assert.equal(links[0].role, "count");
  assert.deepEqual(attempts, [[{ op: "task.create", id: task.id, folder_id: shelf.id, title: "提交读书报告",
    ...(task.due ? { due: task.due } : {}) }]]);
  return task;
}

test("S05 create under a result once, open NextTodo, undo completion and undo creation without recreating", async t => {
  const host = await prepareCreate(t, "h");
  const { frame } = host;
  const form = await openCreate(host, "createTask-submit");
  assert.match(await form.textContent("#create-destination"), /出版计划 · 交书评/);
  await fillTask(form);
  await form.fill("#task-due", "2026-02-29");
  await click(form, "create-submit");
  assert.equal(await focus(form), "task-due");
  assert.match(await form.innerText("#create-error"), /YYYY-MM-DD/);
  await form.evaluate(() => mockNt.pickDate("2028-02-29"));
  await click(form, "pick-due");
  await click(form, "pick-due");
  assert.equal(await form.inputValue("#task-due"), "2028-02-29");
  await doubleSubmit(form);
  await idle(frame);
  await waitText(frame, ".task-row", "提交读书报告");
  const task = await assertOne(frame, "submit");
  assert.deepEqual(task.due, { date: "2028-02-29" });
  await waitScore(frame, "0%");
  await click(frame, `open-${task.id}`);
  await idle(frame);
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), [task.id]);
  const writes = await frame.evaluate(() => mockNt.writes);
  await native(frame, [{ ...task, status: "done" }]);
  await waitScore(frame, "100%");
  await native(frame, [task]);
  await waitScore(frame, "0%");
  await frame.evaluate(id => mockNt.deleted(id), task.id);
  await waitText(frame, ".task-title", "已删除");
  assert.equal((await stateOf(frame)).tasks.length, 0);
  await native(frame, [task]);
  await waitText(frame, ".task-title", task.title);
  assert.equal(await frame.evaluate(() => mockNt.writes), writes);
  await assertOne(frame, "submit");
  await act(frame, "archive");
  assert.equal(await frame.locator("#createTask, #createTask-submit").count(), 0);
  assert.deepEqual((await stateOf(frame)).tasks, [task]);
});

test("S05 cancellation, keyboard, folder redaction, scope, archive, write refusal and retry", async t => {
  const host = await prepareCreate(t);
  const { frame } = host;
  await host.page.setViewportSize({ width: 320, height: 360 });
  let form = await openCreate(host);
  await form.fill("#task-title", "  ");
  await click(form, "create-submit");
  assert.equal(await focus(form), "task-title");
  await form.fill("#task-title", "草稿");
  await form.dispatchEvent("#task-title", "keydown", { key: "Enter", isComposing: true });
  assert.equal(await form.isHidden("#create-error"), true);
  await form.press("#task-title", "Tab");
  assert.equal(await focus(form), "pick-folder");
  await choose(form, null);
  await click(form, "create-submit");
  assert.equal(await focus(form), "pick-folder");
  await fillTask(form);
  await click(form, "create-cancel");
  await idle(frame);
  form = await openCreate(host);
  await form.evaluate(() => mockNt.back());
  await idle(frame);
  form = await openCreate(host);
  await fillTask(form);
  await folders(frame, []);
  await waitText(form, "#create-error", "不可见");
  assert.doesNotMatch(await form.innerText("#task-folder"), /书评/);
  await folders(frame, [{ ...library, archived_at: 1 }, shelf]);
  await choose(form);
  await waitText(form, "#create-error", "归档");
  await folders(frame, [library, shelf], [{ folder_id: library.id, owner: "other", members: ["me"], viewers: ["me"] }]);
  await choose(form);
  await waitText(form, "#create-error", "不可写");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
  await folders(frame);
  await frame.evaluate(() => mockNt.writable(false));
  await fillTask(form);
  await click(form, "create-submit");
  await waitText(form, "#create-error", "权限");
  const denied = await stateOf(frame);
  assert.deepEqual([denied.tasks, denied.links, denied.creates], [[], [], []]);
  assert.equal(denied.attempts.length, 1);
  assert.equal(await form.inputValue("#task-title"), "  提交读书报告  ");
  await frame.evaluate(() => mockNt.writable(true));
  await choose(form);
  await waitText(form, "#task-folder", shelf.name);
  await form.selectOption("#task-role select", "action");
  await form.press("#task-title", "Enter");
  await idle(frame);
  await waitText(frame, ".task-row", "仅关联，不影响进度");
  const after = await stateOf(frame);
  assert.deepEqual([after.tasks.length, after.links.length, after.creates.length], [1, 1, 0]);
  assert.notEqual(after.tasks[0].id, denied.attempts[0][0].id);
  assert.equal(after.links[0].role, "action");
});

for (const fault of ["linkWrite", "exitAfterApply", "pendingRemove", "afterApply"]) {
  test(`S05 ${fault}: double submit, reload and recover to one native task and one link`, async t => {
    const host = await prepareCreate(t);
    const form = await openCreate(host);
    await fillTask(form);
    await form.evaluate(fault => mockNt.failNext(fault), fault);
    await doubleSubmit(form);
    if (fault === "linkWrite" || fault === "pendingRemove") {
      await waitText(form, "#create-error", fault === "linkWrite" ? "补关联" : "清理");
      assert.equal(await form.isHidden("#create-submit"), true);
      await click(form, "create-cancel");
    }
    await idle(host.frame);
    const before = await stateOf(host.frame);
    assert.equal(before.tasks.length, 1);
    assert.equal(before.attempts.length, 1);
    assert.equal(before.links.length, ["pendingRemove", "afterApply"].includes(fault) ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(await snapshot(host.frame)), /提交读书报告/);
    const writes = await host.frame.evaluate(() => mockNt.writes);
    const frame = await host.reload();
    await click(frame, "goal-g");
    if (fault !== "afterApply") {
      const [item] = before.creates;
      assert.equal(item.step, fault === "exitAfterApply" ? "verify" : "link");
      assert.equal(item.link.taskId, before.tasks[0].id);
      assert.equal(await frame.locator("#createTask").count(), 0);
      await native(frame, [], true);
      await waitText(frame, ".alert", "权限");
      assert.doesNotMatch(await frame.innerText("main"), /提交读书报告/);
      await native(frame, [{ ...before.tasks[0], title: "重命名后" }]);
      await waitText(frame, ".recovery", "重命名后");
      assert.equal(await frame.evaluate(() => mockNt.writes), writes);
      const action = fault === "pendingRemove" ? "finishCreate" : "retryLink";
      await frame.evaluate(id => { const button = document.getElementById(id); button.click(); button.click(); }, `${action}-${item.operationId}`);
      await idle(frame);
      await waitText(frame, ".task-title", "重命名后");
      assert.equal(await frame.evaluate(() => mockNt.writes), writes + (fault === "pendingRemove" ? 1 : 2));
    }
    await frame.waitForSelector(".task-row");
    await assertOne(frame);
    assert.equal(await frame.locator(".recovery").count(), 0);
    t.diagnostic(`${fault}: native=1, apply=1, link=1, pending=0`);
  });
}

test("S05 unknown native result and host undo stay unresolved until an explicit check or dismissal", async t => {
  const host = await prepareCreate(t);
  const { frame } = host;
  const form = await openCreate(host);
  await fillTask(form);
  await form.evaluate(() => mockNt.failNext("apply"));
  await click(form, "create-submit");
  await waitText(form, "#create-error", "无法确认");
  await click(form, "create-cancel");
  await idle(frame);
  const { creates: [item], tasks } = await stateOf(frame);
  assert.equal(tasks.length, 0);
  const id = item.link.taskId;
  await native(frame, [{ ...a, title: "提交读书报告" }]);
  await act(frame, `checkAgain-${item.operationId}`);
  await waitText(frame, ".alert", "不可用");
  assert.equal((await stateOf(frame)).links.length, 0);
  await native(frame, [a, nativeRow(id, "ready")]);
  await frame.waitForSelector(`#retryLink-${item.operationId}`);
  await frame.evaluate(id => mockNt.deleted(id), id);
  await waitText(frame, ".recovery", "撤销");
  await act(frame, `dismissCreate-${item.operationId}`);
  assert.deepEqual((await stateOf(frame)).creates, [item]);
  await act(frame, `dismissCreate-${item.operationId}`, true);
  const after = await stateOf(frame);
  assert.deepEqual([after.tasks, after.links, after.creates, after.attempts.length], [[a], [], [], 1]);
  await frame.waitForSelector("#addTask");
  await click(frame, "addTask");
  await frame.waitForSelector("#createTask");
  await frame.press("#createTask", "Escape");
});

test("S05 visual matrix: blank form, long destination, scope error and recovery in 48 contexts", async t => {
  const host = await prepareCreate(t, "h", { ...goals, "goal:h": { ...combo, name: longName } });
  const { frame } = host;
  const form = await openCreate(host);
  assert.equal(await form.isDisabled("#task-role select"), true);
  assert.equal(await form.isVisible("#task-role"), false);
  assert.match(await form.innerText("#role-help"), /组合目标按子目标汇总/);
  assert.equal(await form.inputValue("#task-role select"), "action");
  const check = (s, lang, where) => assert.equal(s.text, lang === "zh" ? "新建事项" : "New task", where);
  await matrix(host, form, "empty creation form", check);
  const longFolder = { ...shelf, name: longName };
  await folders(frame, [library, longFolder]);
  await form.fill("#task-title", longName);
  await choose(form, longFolder);
  await waitText(form, "#task-folder", longName);
  await matrix(host, form, "long creation form", (s, lang, where) => {
    check(s, lang, where);
    assert.equal(s.scrolled, true, where);
  });
  await folders(frame, []);
  await form.waitForSelector("#create-error");
  await matrix(host, form, "folder access lost", check);
  assert.equal(await form.inputValue("#task-title"), longName);
  await folders(frame);
  await choose(form);
  await waitText(form, "#task-folder", shelf.name);
  await form.evaluate(() => mockNt.failNext("linkWrite"));
  await click(form, "create-submit");
  await waitText(form, "#create-error", "linking is incomplete");
  await click(form, "create-cancel");
  await idle(frame);
  await frame.waitForSelector(".recovery");
  await matrix(host, frame, "long pending recovery", (s, _, where) => assert.equal(s.taskRows, 0, where));
  t.diagnostic("4 additional S05 scenes × 48 contexts");
});

const pageMode = { kind: "sum", start: 0, target: 300, unit: "页" };
const scale = { kind: "latest", start: 80, target: 70, unit: "kg" };
const reading = createGoal("q", { ...normal, name: "读完 300 页", due: null, progress: pageMode }, 100);
const weigh = { ...submission, id: "weigh", title: "体重", progress: scale };
const metrics = { "goal:q": reading, "goal:h": combo, "result:h:weigh": weigh };
const entryRows = async frame => Object.entries(await snapshot(frame)).filter(([key]) => key.startsWith("entry:"))
  .map(([, entry]) => entry);
async function logForm(host, id = "logEntry") {
  await click(host.frame, id);
  const form = await host.openEntry();
  await form.waitForSelector("#entry-fields");
  return form;
}
// The preview now separates target, actual values, percentages and the bar.
async function assertForecast(form, mode, from, to, oldPercent, percent, language = "zh") {
  const zh = language === "zh";
  assert.ok(await form.isVisible("#entry-forecast"));
  assert.deepEqual(await form.locator("#entry-forecast").evaluate(node => [
    ...[...node.querySelectorAll("b, #entry-target, #entry-quantity, #entry-percent")].map(n => n.innerText),
    node.querySelector("nt-progress").shadowRoot.querySelector(".fill").style.width,
  ]), [zh ? "保存后预览" : "Preview after saving",
    (mode.period ? (zh ? "长期 · " : "Lifetime · ") : "") + `${zh ? "目标" : "Target"} ${mode.target} ${mode.unit}`,
    `${from} → ${to} ${mode.unit}`, `${oldPercent}% → ${percent}%`, `${percent}%`]);
}
async function fillEntry(form, value, day, time, note = "") {
  await form.fill("#entry-value", String(value));
  if (!await form.isVisible("#entry-day")) await form.click("#entry-when summary");
  await form.fill("#entry-day", day);
  await form.fill("#entry-time", time);
  if (!await form.isVisible("#entry-note")) await form.click("#entry-memo summary");
  await form.fill("#entry-note", note);
}
async function saveEntry(host, form) {
  assert.deepEqual(await form.evaluate(() => mockNt.unexpected), []);
  await form.evaluate(() => {
    const save = document.getElementById("entry-save");
    save.click(); save.click();
  });
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
}
async function numericHost(t, id = "q", records = metrics) {
  const host = await start(t);
  await host.frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  await seedData(host.frame, records);
  await click(host.frame, `goal-${id}`);
  return host;
}

test("S06 sum: same day 60+90, double submit, undo/restore, preview, reload and correction without touching tasks", async t => {
  const host = await numericHost(t);
  let frame = host.frame;
  await native(frame, [a]);
  await frame.evaluate(link => mockNt.seed({ "link:a": link }), { ...rowLink("a", "action"), goalId: "q" });
  await waitText(frame, ".task-row", "仅关联，不影响进度");
  await waitScore(frame, "0%");
  await waitText(frame, ".score-panel", "暂无记录");
  assert.equal(await frame.locator(".entries").count(), 0);
  const first = await logForm(host);
  assert.equal(await first.getByRole("textbox", { name: "本次增加 页", exact: true }).getAttribute("id"), "entry-value");
  await first.fill("#entry-value", "60");
  await first.evaluate(() => { mockNt.pickDate("2026-12-20"); mockNt.pickTime("00:15"); });
  await first.click("#entry-when summary");
  await click(first, "pick-day");
  await click(first, "pick-time");
  await click(first, "pick-time"); // cancel keeps the previous selection
  assert.equal(await first.inputValue("#entry-time"), "00:15");
  await first.click("#entry-memo summary");
  await first.fill("#entry-note", "<img src=private>\n第一章");
  await saveEntry(host, first);
  await waitScore(frame, "20%");
  const second = await logForm(host);
  await fillEntry(second, 90, "2026-12-20", "12:30");
  await assertForecast(second, pageMode, 60, 150, 20, 50);
  await saveEntry(host, second);
  await waitScore(frame, "50%");
  assert.equal(await focus(frame), "logEntry");
  assert.match(await frame.innerText(".score-panel"), /150 \/ 300 页/);
  assert.equal(await frame.locator(".entry img").count(), 0);
  assert.deepEqual(await frame.locator(".entry-value").allTextContents(), ["+90 页", "+60 页"]);
  const rows = await entryRows(frame);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].at, Date.parse("2026-12-19T16:15:00Z"));
  assert.equal(rows[0].day, "2026-12-20");
  const id = rows[1].id;
  await act(frame, `undoEntry-${id}`);
  await waitScore(frame, "20%");
  await waitText(frame, ".entry.revoked", "已撤销");
  await act(frame, `restoreEntry-${id}`);
  await waitScore(frame, "50%");
  const change = await open(host, "edit");
  await change.fill("#target", "600");
  assert.match(await change.textContent("#preview"), /150 页[\s\S]*50% → 25%/);
  await click(change, "cancel");
  await idle(frame);
  frame = await host.reload();
  await waitText(frame, "#goal-q", "50%");
  await click(frame, "goal-q");
  await act(frame, "pause");
  assert.equal(await frame.locator("#logEntry").count(), 0);
  const edit = await logForm(host, `editEntry-${id}`);
  await edit.fill("#entry-value", "120");
  await saveEntry(host, edit);
  await waitScore(frame, "60%");
  const corrected = await entryRows(frame);
  assert.equal(corrected.length, 2);
  assert.equal(corrected[1].at, rows[1].at);
  assert.equal(corrected[1].createdAt, rows[1].createdAt);
  assert.equal(corrected[1].id, id);
  const state = await stateOf(frame);
  assert.deepEqual(state.tasks, [a]);
  assert.deepEqual(state.attempts, []);
  await act(frame, "archive");
  assert.equal(await frame.locator(".entry button, #logEntry").count(), 0);
  assert.doesNotMatch(JSON.stringify((await snapshot(frame))["goal:q"].summary), /第一章|entry:|private/);
  await act(frame, "restore");
  await act(frame, "resume");
  await frame.waitForSelector("#logEntry");
});

test("S06 key result: 80 to 70 kg, older reading, edit time, revoke, restore and resume interrupted removal", async t => {
  const host = await numericHost(t, "h");
  let frame = host.frame;
  const latest = await logForm(host, "logEntry-weigh");
  assert.equal(await latest.getByRole("textbox", { name: "当前读数 kg", exact: true }).getAttribute("id"), "entry-value");
  assert.equal(await latest.locator("#entry-increments").isHidden(), true);
  await fillEntry(latest, 75, "2026-12-22", "09:00");
  await assertForecast(latest, scale, 80, 75, 0, 50);
  await saveEntry(host, latest);
  await waitScore(frame, "50%");
  const backfill = await logForm(host, "logEntry-weigh");
  await fillEntry(backfill, 78, "2026-12-19", "10:00", "原始读数");
  await assertForecast(backfill, scale, 75, 75, 50, 50);
  assert.match(await backfill.innerText("#entry-hint"), /最新值不会改变/);
  await saveEntry(host, backfill);
  await waitText(frame, "#result-weigh .basis", "75 / 70 kg");
  assert.equal(await focus(frame), "logEntry-weigh");
  assert.deepEqual(await frame.locator(".entry-value").allInnerTexts(), ["75 kg", "78 kg"]);
  const [newer, older] = await entryRows(frame);
  await act(frame, `undoEntry-${newer.id}`);
  await waitScore(frame, "20%");
  await act(frame, `restoreEntry-${newer.id}`);
  await waitScore(frame, "50%");
  const edit = await logForm(host, `editEntry-${older.id}`);
  assert.equal(await edit.locator("details[open]").count(), 2);
  assert.deepEqual(await edit.locator("#entry-day,#entry-time,#entry-note").evaluateAll(nodes => nodes.map(n => n.value)),
    ["2026-12-19", "10:00", "原始读数"]);
  await edit.fill("#entry-day", "2026-12-22");
  await assertForecast(edit, scale, 75, 78, 50, 20);
  await saveEntry(host, edit);
  await waitScore(frame, "20%");
  assert.equal(await focus(frame), `editEntry-${older.id}`);
  const changed = (await entryRows(frame)).find(e => e.id === older.id);
  assert.deepEqual([changed.at, changed.note, changed.createdAt], [Date.parse("2026-12-22T02:00Z"), older.note, older.createdAt]);
  await click(frame, "manage-weigh");
  const target = await open(host, "edit-weigh");
  await target.fill("#target", "60");
  assert.match(await target.textContent("#preview"), /78 kg[\s\S]*20% → 10%/);
  await click(target, "cancel");
  await idle(frame);
  await act(frame, "deleteResult-weigh");
  assert.match(await frame.evaluate(() => mockNt.confirms.at(-1)), /永久删除 2 条数值记录/);
  assert.equal((await entryRows(frame)).length, 2);
  await frame.evaluate(() => mockNt.failNext("remove"));
  await act(frame, "deleteResult-weigh", true);
  await frame.waitForSelector("#retryResult");
  frame = await host.reload();
  await act(frame, "retryResult");
  assert.deepEqual(await entryRows(frame), []);
  assert.deepEqual(await snapshot(frame), { "goal:q": reading, "goal:h": combo });
});

test("S06 invalid inputs, IME, local fallback, decimals, storage failure, lost reply and remote additions", async t => {
  const decimal = { ...reading, progress: { ...pageMode, target: 0.3, unit: "km" } };
  const host = await numericHost(t, "q", { "goal:q": decimal });
  const { frame } = host;
  await host.page.setViewportSize({ width: 320, height: 360 });
  await native(frame, [], true);
  const form = await logForm(host);
  await form.fill("#entry-value", "1");
  await form.dispatchEvent("#entry-value", "keydown", { key: "Enter", isComposing: true });
  await form.dispatchEvent("#entry-value", "keydown", { key: "Enter", keyCode: 229 });
  await form.press("#entry-when summary", "Enter");
  await form.press("#entry-when summary", "Tab");
  assert.equal(await focus(form), "entry-day");
  for (const bad of ["", "abc", "1e999", "0", "-0.3"]) {
    await form.fill("#entry-value", bad);
    assert.equal(await form.isVisible("#entry-preview"), false);
    await click(form, "entry-save");
    assert.equal(await focus(form), "entry-value");
    assert.equal(await form.isVisible("#entry-error"), true);
  }
  await fillEntry(form, 0.1, "2026-02-29", "25:61", "不丢草稿");
  await form.click("#entry-when summary");
  assert.equal(await form.isVisible("#entry-day"), false);
  await click(form, "entry-save");
  assert.equal(await focus(form), "entry-day");
  await form.fill("#entry-day", "2026-12-21");
  await click(form, "entry-save");
  assert.equal(await focus(form), "entry-time");
  await form.fill("#entry-time", "08:30");
  for (const [code, hint] of [["forbidden", "权限"], ["invalid", "空间"], ["failed", "输入已保留"]]) {
    await form.evaluate(code => mockNt.failNext("set", code), code);
    await click(form, "entry-save");
    await waitText(form, "#entry-error", hint);
    assert.equal(await form.inputValue("#entry-note"), "不丢草稿");
    assert.equal(await focus(form), "entry-time");
    assert.deepEqual(await entryRows(frame), []);
  }
  await form.evaluate(() => mockNt.failNext("entryReply"));
  await form.press("#entry-value", "Enter");
  await waitText(form, "#entry-error", "输入已保留");
  const [original] = await entryRows(frame);
  await saveEntry(host, form);
  assert.deepEqual(await entryRows(frame), [original]);
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
  await waitScore(frame, "33%");
  const remote = { ...original, id: "remote", value: 0.2, note: "另一台设备" };
  await frame.evaluate(entry => mockNt.seed({ "entry:q:remote": entry }), remote);
  await waitScore(frame, "100%");
  assert.match(await frame.innerText(".score-panel"), /0\.3 \/ 0\.3 km/);
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
  const stale = await logForm(host, "editEntry-remote");
  await stale.fill("#entry-value", "1");
  await frame.evaluate(entry => mockNt.seed({ "entry:q:remote": { ...entry, value: 0.05 } }), remote);
  await click(stale, "entry-save");
  await waitText(stale, "#entry-error", "未覆盖");
  assert.equal(await stale.inputValue("#entry-value"), "1");
  await stale.evaluate(() => mockNt.back());
  await idle(frame);
  await waitScore(frame, "50%");
  assert.equal(await frame.locator("#complete").count(), 0);
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
});

test("S06 visual matrix: numeric detail, blank and long forms, many entries and permission error", async t => {
  const host = await numericHost(t);
  const { frame } = host;
  await matrix(host, frame, "no logs", (s, _, where) => assert.equal(s.entries, 0, where));
  const form = await logForm(host);
  await matrix(host, form, "empty log", (s, lang, where) => assert.equal(s.text, lang === "zh" ? "记录一次进度" : "Add a first entry", where));
  await click(form, "entry-cancel");
  await idle(frame);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`entry:q:e${i}`, {
    version: 1, id: `e${i}`, goalId: "q", resultId: null, kind: "sum", value: 1.25, day: "2026-12-19", time: "09:00",
    at: 1797642000000 + i, createdAt: 1797642000000 + i, updatedAt: 1797642000000 + i,
    revoked: i % 3 === 0, note: "abcdefghijklmnopqrst".repeat(6),
  }]));
  await seedData(frame, { ...many, "goal:q": { ...reading, name: longName, progress: { ...pageMode, unit: "单位".repeat(70) } } });
  await frame.waitForSelector("#moreEntries");
  await click(frame, "moreEntries");
  await matrix(host, frame, "many entries", (s, _, where) => {
    assert.equal(s.entries, 10, where);
    assert.equal(s.scrolled, true, where);
  });
  const edit = await logForm(host, "editEntry-e79");
  await matrix(host, edit, "long edit", (s, lang, where) => assert.equal(s.title, lang === "zh" ? "编辑记录" : "Edit entry", where));
  await edit.fill("#entry-value", "1.5");
  await edit.evaluate(() => mockNt.failNext("set", "forbidden"));
  await click(edit, "entry-save");
  await edit.waitForSelector("#entry-error");
  await matrix(host, edit, "entry save denied", (s, _, where) => assert.equal(s.scrolled, true, where));
  assert.equal(await edit.inputValue("#entry-value"), "1.5");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  t.diagnostic("5 additional S06 scenes × 48 contexts, 80 numeric entries");
});

test("UX05 overview measures three clicks with a preset and two with typing, then verifies undo and restore", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const clicks = [];
  await page.exposeFunction("countEntryClick", (id, confirmed) => clicks.push([id, confirmed]));
  const count = surface => surface.evaluate(() => document.addEventListener("click", e => {
    if (!e.isTrusted) return;
    const button = e.target.closest("button, nt-button, summary, input");
    window.countEntryClick(button?.id || button?.textContent, mockNt.confirms.length);
  }, true));
  const latestGoal = createGoal("w", { ...normal, name: "体重", progress: scale }, 100);
  const base = logRow("base", "2026-12-30", 120);
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  await seedData(frame, { "goal:q": reading, "goal:w": latestGoal, "goal:h": combo, "result:h:weigh": weigh, "entry:q:base": base });
  await frame.waitForSelector("#quick-q");
  assert.deepEqual(await frame.locator(".quick-entry").evaluateAll(nodes => nodes.map(node => node.id).sort()), ["quick-q", "quick-w"]);
  assert.equal(await frame.locator(".tile .quick-entry").count(), 0);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await count(frame);
  const form = await logForm(host, "quick-q");
  await count(form);
  assert.equal(await frame.locator(".detail").count(), 0);
  assert.equal(await focus(form), "entry-value");
  assert.equal(await form.locator("details[open]").count(), 0);
  assert.match(await form.innerText("#entry-current"), /120 \/ 300 页 · 40%/);
  // The labels are slotted into the native control, not text children of its shadow button.
  assert.deepEqual(await form.locator("#entry-increments nt-button").allInnerTexts(), ["+10", "+20", "+50"]);
  assert.equal(await form.locator("#entry-increments").getByRole("button").count(), 3);
  await form.getByRole("button", { name: "+20 页" }).click();
  assert.equal(await form.inputValue("#entry-value"), "20");
  await assertForecast(form, pageMode, 120, 140, 40, 47);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await click(form, "entry-save");
  await idle(frame);
  assert.deepEqual(clicks.splice(0), [["quick-q", 0], ["+20", 0], ["entry-save", 0]]);
  await waitText(frame, "#goal-q", "140 / 300 页");
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
  assert.equal(await focus(frame), "quick-q");
  assert.deepEqual((await snapshot(frame))["entry:q:base"], base);
  const latest = await logForm(host, "quick-w");
  await count(latest);
  assert.equal(await focus(latest), "entry-value");
  assert.equal(await latest.locator("#entry-increments button").count(), 0);
  assert.match(await latest.getAttribute("#entry-value", "placeholder"), /现在是多少/);
  await page.keyboard.type("75");
  await assertForecast(latest, scale, 80, 75, 0, 50);
  await click(latest, "entry-save");
  await idle(frame);
  assert.deepEqual(clicks, [["quick-w", 0], ["entry-save", 0]]);
  assert.equal(await focus(frame), "quick-w");
  await waitText(frame, "#goal-w", "75 kg");
  assert.deepEqual(await frame.evaluate(() => mockNt.confirms), []);
  t.diagnostic("Trusted clicks: quick-q → +20 → save = 3; quick-w → type 75 → save = 2 (typing excluded); no confirmations");
  await click(frame, "goal-q");
  await waitScore(frame, "47%");
  const rows = (await entryRows(frame)).filter(e => e.goalId === "q");
  assert.equal(rows.length, 2);
  const added = rows.find(row => row.id !== "base");
  assert.equal(added.value, 20);
  await act(frame, `undoEntry-${added.id}`);
  await waitScore(frame, "40%");
  await waitText(frame, ".score-panel", "120 / 300 页");
  assert.equal((await entryRows(frame)).filter(row => row.goalId === "q" && !row.revoked).length, 1);
  await act(frame, `restoreEntry-${added.id}`);
  await waitScore(frame, "47%");
  assert.equal((await entryRows(frame)).filter(row => row.goalId === "q").length, 2);
});

test("UI31–33 and UI37: numeric-only suffix, wrapping presets, long units, errors and reduced motion", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 320, height: 568 });
  const mode = { ...pageMode, unit: "kilowatt-hours-per-square-metre-per-year" };
  await seedData(frame, { "goal:q": reading, "goal:u": { ...reading, id: "u", progress: mode } });
  const form = await logForm(host, "quick-q");
  await form.press("#entry-value", "Tab");
  assert.ok(await form.locator("#entry-increments button").first().evaluate(b => b.matches(":focus-visible") && getComputedStyle(b).outlineStyle !== "none"));
  await page.keyboard.press("Enter");
  assert.equal(await form.inputValue("#entry-value"), "10");
  assert.ok(await form.evaluate(() => {
    const rect = id => document.getElementById(id).getBoundingClientRect();
    const input = rect("entry-value"), unit = rect("entry-unit");
    const fill = getComputedStyle(document.querySelector("#entry-forecast nt-progress").shadowRoot.querySelector(".fill"));
    return input.right <= unit.left && input.top <= unit.top && input.bottom >= unit.bottom &&
      fill.transitionProperty === "width" && parseFloat(fill.transitionDuration) > 0;
  }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await form.evaluate(() => { document.documentElement.style.fontSize = "28px"; });
  await form.fill("#entry-value", "25");
  await assertForecast(form, pageMode, 0, 25, 0, 8);
  assert.ok(await form.evaluate(() => {
    const boxes = [...document.querySelectorAll("#entry-increments nt-button")].map(n => n.getBoundingClientRect());
    const still = [document.querySelector("#entry-forecast nt-progress").shadowRoot.querySelector(".fill"),
      ...document.querySelectorAll("#entry-increments nt-button, .entry-amount")];
    return boxes.at(-1).top > boxes[0].top && boxes.every(b => b.height >= 44 && b.width >= 44 && Math.abs(b.width - boxes[0].width) < 1) &&
      still.every(n => getComputedStyle(n).transitionDuration === "0s") && document.documentElement.scrollWidth <= innerWidth;
  }));
  await click(form, "entry-cancel");
  await idle(frame);
  assert.equal(await focus(frame), "quick-q");
  await frame.evaluate(() => mockNt.setContext({ language: "en", theme: { base: "paper", dark: true } }));
  const large = await logForm(host, "quick-u");
  await large.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await large.fill("#entry-value", "12.5");
  assert.equal(await large.inputValue("#entry-value"), "12.5");
  assert.equal(await large.innerText("#entry-unit"), mode.unit);
  await assertForecast(large, mode, 0, 12.5, 0, 4, "en");
  assert.ok(await large.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await large.fill("#entry-value", "-1");
  await large.press("#entry-value", "Enter");
  await large.waitForSelector("#entry-error");
  assert.equal(await large.isVisible("#entry-preview"), false);
  assert.ok(await large.evaluate(() => {
    const rect = id => document.getElementById(id).getBoundingClientRect();
    return rect("entry-value").bottom <= rect("entry-unit").top && rect("entry-unit").bottom <= rect("entry-error").top &&
      document.documentElement.scrollWidth <= innerWidth && document.activeElement.id === "entry-value";
  }));
  await click(large, "entry-cancel");
  await idle(frame);
  assert.equal(await writes(frame), 0);
  assert.equal(await focus(frame), "quick-u");
});

test("UX05 default timestamp follows the account zone across midnight without manual fields", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install({ time: new Date("2026-12-31T15:59:00Z") });
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  const daily = { ...pageMode, period: { unit: "day", target: 30 } };
  await seedData(frame, { "goal:q": { ...reading, progress: daily }, "entry:q:y": logRow("y", "2026-12-31", 10) });
  await frame.waitForSelector("#quick-q");
  await click(frame, "quick-q");
  const form = await host.openEntry();
  await form.fill("#entry-value", "20");
  assert.equal(await form.inputValue("#entry-day"), "2026-12-31");
  await assertForecast(form, daily, 10, 30, 3, 10);
  assert.match(await form.innerText("#entry-period"), /今日 30 \/ 30 页/);
  await page.clock.fastForward(70_000);
  await form.waitForFunction(() => document.querySelector("#entry-day").value === "2027-01-01");
  await assertForecast(form, daily, 10, 30, 3, 10);
  assert.match(await form.innerText("#entry-period"), /今日 20 \/ 30 页/);
  await saveEntry(host, form);
  const entries = (await entryRows(frame)).filter(e => e.id !== "y");
  assert.equal(entries.length, 1);
  assert.deepEqual([entries[0].day, entries[0].time], ["2027-01-01", "00:00"]);
  await waitText(frame, "#goal-q", "今日 20 / 30 页");
  assert.equal(await writes(frame), 1);
});

test("UX05 keyboard, back, editable increments, double save and lost reply across midnight never replay an entry", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install({ time: new Date("2026-12-31T15:59:00Z") });
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  await seedData(frame, { "goal:q": reading, "entry:q:y": logRow("y", "2026-12-31", 280), "focus:card": { ...pin, goalId: "q" } });
  await frame.press(".focus-goal #goal-q", "Tab");
  assert.equal(await focus(frame), "quick-q");
  await page.keyboard.press("Enter");
  const cancel = await host.openEntry();
  await cancel.press("#entry-value", "Tab");
  await page.keyboard.press("Space");
  assert.equal(await cancel.inputValue("#entry-value"), "10");
  await cancel.evaluate(() => mockNt.back());
  await idle(frame);
  assert.equal(await focus(frame), "quick-q");
  assert.equal(await writes(frame), 0);
  const form = await logForm(host, "quick-q");
  await form.getByRole("button", { name: "+50 页" }).click();
  await assertForecast(form, pageMode, 280, 330, 93, 100);
  assert.doesNotMatch(await form.innerText("#entry-preview"), /已达标|已记录|已保存/);
  assert.equal(await writes(frame), 0);
  await form.fill("#entry-value", "20");
  await assertForecast(form, pageMode, 280, 300, 93, 100);
  assert.match(await form.innerText("#entry-hint"), /预计达标.*等待确认/);
  await form.evaluate(() => mockNt.failNext("entryReply"));
  await form.evaluate(() => { const save = document.getElementById("entry-save"); save.click(); save.click(); });
  await waitText(form, "#entry-error", "输入已保留");
  const [saved] = (await entryRows(frame)).filter(e => e.id !== "y");
  assert.deepEqual([saved.value, saved.day, saved.time], [20, "2026-12-31", "23:59"]);
  await page.clock.fastForward(70_000);
  await form.evaluate(() => mockNt.notify());
  await waitText(form, "#entry-current", "300 / 300 页");
  await assertForecast(form, pageMode, 300, 300, 100, 100);
  await saveEntry(host, form);
  assert.equal(await writes(frame), 1);
  assert.deepEqual((await entryRows(frame)).filter(e => e.id !== "y"), [saved]);
  await waitText(frame, "#goal-q .met", "已达标，待确认");
  assert.deepEqual((await snapshot(frame))["goal:q"], reading);
});

test("UX05 no quick log for tasks, unconfigured, composite, frozen, paused, invalid or scoped-out goals", async t => {
  const host = await start(t);
  const { frame } = host;
  const done = completeGoal({ ...reading, id: "done" }, [], 200, { root: { entries: [{ id: "u", value: 300, at: 150 }] } });
  const records = { ...metrics, "goal:a": normal, "goal:g": simple, "goal:paused": transition({ ...reading, id: "paused" }, "pause", 200),
    "goal:done": done, "goal:old": transition({ ...reading, id: "old" }, "archive", 300), "link:a": actionLink("a", "q"),
    "goal:bad": { ...reading, id: "bad" }, "entry:bad:k": { version: 999 } };
  await seedData(frame, records);
  await waitText(frame, "#goal-q", "数据不完整");
  assert.equal(await frame.locator(".quick-entry").count(), 0);
  for (const [status, id] of [["paused", "paused"], ["completed", "done"], ["archived", "old"]]) {
    await chooseStatus(frame, status);
    await click(frame, `goal-${id}`);
    assert.equal(await frame.locator("#logEntry").count(), 0);
    await click(frame, "back");
    assert.equal(await frame.locator(".quick-entry").count(), 0);
  }
  await chooseStatus(frame, "active");
  await native(frame, [a]);
  const form = await logForm(host, "quick-q");
  await form.fill("#entry-value", "20");
  await native(frame, [], true);
  await waitText(frame, "#goal-q", "数据不完整");
  await click(form, "entry-save");
  await waitText(form, "#entry-error", "读取范围");
  assert.equal(await form.inputValue("#entry-value"), "20");
  await click(form, "entry-cancel");
  await idle(frame);
  assert.equal(await frame.locator(".quick-entry").count(), 0);
  await native(frame, [a]);
  await frame.waitForSelector("#quick-q");
  await seedData(frame, { ...metrics, "link:a": actionLink("a", "h", "weigh"), "entry:h:bad": { version: 999 } });
  await waitText(frame, "#goal-h", "数据不完整");
  await click(frame, "goal-h");
  await frame.waitForSelector("#retry");
  assert.equal(await frame.locator("#logEntry-weigh").count(), 0);
  const detail = await host.openDetail("a");
  await waitText(detail, ".detail-value", "数据不完整");
  assert.equal(await detail.locator("#detail-log-entry").count(), 0);
  assert.equal(await writes(frame), 0);
});

test("UX05 manual backfill and editing the note preserve the original instant across midnight and retries", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install({ time: new Date("2026-12-31T15:59:00Z") });
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  const recent = logRow("recent", "2026-12-30", 75, { kind: "latest", note: "原备注", at: Date.parse("2026-12-30T01:00:45.123Z") });
  await seedData(frame, { "goal:q": { ...reading, name: "体重", progress: scale }, "entry:q:recent": recent });
  const form = await logForm(host, "quick-q");
  await fillEntry(form, 78, "2026-12-10", "07:30", "补记");
  await page.clock.fastForward(70_000);
  await form.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await form.evaluate(() => mockNt.failNext("set"));
  await click(form, "entry-save");
  await waitText(form, "#entry-error", "输入已保留");
  await assertForecast(form, scale, 75, 75, 50, 50);
  assert.match(await form.innerText("#entry-hint"), /最新值不会改变/);
  assert.equal(await writes(frame), 0);
  await saveEntry(host, form);
  const old = (await entryRows(frame)).find(e => e.id !== "recent");
  assert.deepEqual([old.at, old.day, old.time, old.note], [Date.parse("2026-12-09T23:30Z"), "2026-12-10", "07:30", "补记"]);
  await click(frame, "goal-q");
  await waitScore(frame, "50%");
  const edit = await logForm(host, "editEntry-recent");
  assert.equal(await edit.inputValue("#entry-note"), "原备注");
  await edit.fill("#entry-note", "更正备注");
  await saveEntry(host, edit);
  const rows = await entryRows(frame);
  assert.equal(rows.length, 2);
  const corrected = rows.find(e => e.id === "recent");
  assert.ok(corrected.updatedAt >= Date.parse("2026-12-31T16:00Z"));
  assert.deepEqual(corrected, { ...recent, note: "更正备注", updatedAt: corrected.updatedAt });
  assert.equal(await writes(frame), 2);
});

test("UX05 hides every numeric entry path while the same goal has an unfinished native recovery", async t => {
  const host = await start(t);
  const { frame } = host;
  const pending = { version: 1, operationId: "op", folderId: "library", step: "verify",
    link: { version: 1, taskId: "a", goalId: "q", resultId: null, role: "action", linkedAt: 120 } };
  await native(frame, [a]);
  await seedData(frame, { "goal:q": reading, "link:a": { ...rowLink("a", "action"), goalId: "q" }, "create:op": pending });
  await frame.waitForSelector("#goal-q");
  assert.equal(await frame.locator("#quick-q").count(), 0);
  await click(frame, "goal-q");
  await frame.waitForSelector(".recovery");
  assert.equal(await frame.locator("#logEntry").count(), 0);
  const detail = await host.openDetail("a");
  await detail.waitForSelector(".detail-goal");
  assert.equal(await detail.locator("#detail-log-entry").count(), 0);
});

test("UX05 packaged card and form: empty, preset, long edit, many goals, denial and keyboard-height save", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const scene = (surface, name, check) => matrix(host, surface, `UX05 ${name}`, (s, lang, where) => {
    const zh = lang === "zh";
    assert.deepEqual(s.quick.missed, [], where);
    if (s.logging) {
      assert.equal(s.quick.equal, true, where);
      assert.equal(s.quick.when, zh ? "修改时间" : "Change time", where);
      assert.equal(s.quick.save, zh ? "保存" : "Save", where);
    }
    check(s.quick, zh, where);
  });
  await native(frame, [nativeRow("a", "ready")]);
  const records = { "goal:q": reading, "link:a": actionLink("a", "q"), "focus:card": { ...pin, goalId: "q" },
    "entry:q:base": logRow("base", "2026-12-29", 120) };
  await seedData(frame, records);
  await frame.waitForSelector(".focus-goal #quick-q");
  await frame.waitForSelector(".focus-goal .step");
  await scene(frame, "focus with native action", ({ count, label }, zh, where) => {
    assert.equal(count, 1, where);
    assert.equal(label.trim(), zh ? "记录进度" : "Log progress", where);
  });
  const form = await logForm(host, "quick-q");
  await scene(form, "empty input", (q, zh, where) => {
    assert.deepEqual([q.control, q.preview, q.open, q.memo], ["", undefined, 0, zh ? "添加备注" : "Add note"], where);
    assert.match(q.current, /120 \/ 300 页 · 40%/, where);
  });
  await form.getByRole("button", { name: "+20 页" }).click();
  await scene(form, "preset preview", (q, zh, where) => {
    assert.deepEqual(q.preview, [zh ? "保存后预览" : "Preview after saving", `${zh ? "目标" : "Target"} 300 页`, "120 → 140 页", "40% → 47%"], where);
    assert.equal(q.control, "20", where);
  });
  await click(form, "entry-cancel");
  await idle(frame);
  await native(frame, [], true);
  await frame.waitForSelector("#retry");
  await scene(frame, "denied", (q, _, where) => assert.equal(q.count, 0, where));
  await native(frame, []);
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`goal:m${i}`, { ...reading, id: `m${i}`, name: `${i} ${longName}` }]));
  for (let i = 0; i < 100; i++) many[`entry:m50:x${i}`] = logRow(`x${i}`, "2026-12-29", 1, { goalId: "m50", note: "a".repeat(120) });
  await seedData(frame, many);
  await frame.waitForSelector("#quick-m50");
  await scene(frame, "100 long titles", (q, _, where) => assert.equal(q.count, 100, where));
  await page.setViewportSize({ width: 320, height: 568 });
  await frame.evaluate(() => mockNt.setContext({ layout: "narrow" }));
  const y = await frame.evaluate(() => { document.getElementById("quick-m50").scrollIntoView({ block: "center" }); return scrollY; });
  assert.ok(y > 1000);
  const cancel = await logForm(host, "quick-m50");
  await cancel.evaluate(() => mockNt.back());
  await idle(frame);
  assert.equal(await focus(frame), "quick-m50");
  assert.equal(await frame.evaluate(() => scrollY), y);
  const short = await logForm(host, "quick-m50");
  // Keeping the keyboard up shrinks both frames. The same opener now needs
  // precisely the extra scroll required to bring its bottom into view.
  const bottom = await frame.locator("#quick-m50").evaluate(n => n.getBoundingClientRect().bottom);
  await page.setViewportSize({ width: 320, height: 180 });
  await short.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await short.fill("#entry-value", "20");
  await assertForecast(short, pageMode, 100, 120, 33, 40, "en");
  await short.locator("#entry-save").scrollIntoViewIfNeeded();
  assert.ok(await short.evaluate(() => {
    const node = document.getElementById("entry-save");
    const box = node.getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
      node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  }));
  await click(short, "entry-save");
  await idle(frame);
  assert.equal(await focus(frame), "quick-m50");
  assert.equal(await frame.evaluate(() => scrollY), y + Math.round(bottom - 180));
  await waitText(frame, "#goal-m50", "120 / 300 页");
  await page.setViewportSize({ width: 320, height: 568 });
  await click(frame, "goal-m50");
  const edit = await logForm(host, "editEntry-x99");
  await scene(edit, "long title and note", (q, zh, where) => {
    assert.deepEqual([q.open, q.memo, q.control], [2, zh ? "修改备注" : "Edit note", "1"], where);
    assert.deepEqual(q.preview, [zh ? "保存后预览" : "Preview after saving", `${zh ? "目标" : "Target"} 300 页`, "120 → 120 页", "40% → 40%"], where);
  });
  await edit.fill("#entry-day", "2026-01-01");
  await saveEntry(host, edit);
  assert.equal(await focus(frame), "editEntry-x99");
  assert.equal((await entryRows(frame)).length, 101);
  assert.equal(await writes(frame), 2);
  t.diagnostic(`6 UX05 scenes × 48 contexts; 320 × 180 at 24px; Edge ${page.context().browser().version()}`);
});

const nextIds = frame => frame.locator(".step").evaluateAll(nodes => nodes.map(n => n.id.slice(5)));
const waitSteps = (frame, ids) => frame.waitForFunction(ids =>
  JSON.stringify([...document.querySelectorAll(".step")].map(n => n.id.slice(5))) === JSON.stringify(ids), ids);
const edge = (before, after) => ({ before, after, created_at: 100 });
const actionLink = (taskId, goalId, resultId = null) => ({ ...rowLink(taskId, "action"), goalId, resultId });

test("S07 story: A unlocks B across folders and undo restores A on cards, details and Next without changing 25%", async t => {
  const host = await start(t);
  const { frame } = host;
  const read = { ...submission, id: "read", title: "阅读", order: 1, progress: pageMode };
  const log = { version: 1, id: "log", goalId: "h", resultId: "read", kind: "sum", value: 150, day: "2026-12-19", time: "09:00",
    at: 1797642000000, createdAt: 1797642000000, updatedAt: 1797642000000, revoked: false, note: "" };
  const records = { "goal:h": combo, "result:h:read": read, "result:h:submit": submission, "entry:h:log": log,
    "link:a": actionLink("a", "h"), "link:b": { ...rowLink("b"), goalId: "h", resultId: "submit" } };
  const first = { ...a, status: "ready", title: "读完本书" };
  const second = { ...b, title: "提交书评" };
  const undo = () => native(frame, [first, second]);
  await frame.evaluate(edges => mockNt.dependencies(edges), [edge("a", "b")]);
  await undo();
  await seedData(frame, records);
  await waitSteps(frame, ["a"]);
  assert.equal(await frame.innerText("#goal-h .percentage"), "25%");
  await click(frame, "step-a");
  await idle(frame);
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["a"]);
  await click(frame, "goal-h");
  await waitText(frame, "#open-b", "等前置 · 读完本书");
  const panel = await host.openPanel();
  await waitSteps(panel, ["a"]);
  await native(frame, [{ ...first, status: "done" }, { ...second, status: "ready" }]);
  await Promise.all([waitSteps(frame, ["b"]), waitSteps(panel, ["b"])]);
  assert.equal(await frame.innerText(".score-panel .percentage"), "25%");
  await panel.locator("#step-b").press("Enter");
  await panel.waitForFunction(() => mockNt.opened.length === 1);
  assert.deepEqual(await panel.evaluate(() => mockNt.opened), ["b"]);
  await undo();
  await Promise.all([waitSteps(frame, ["a"]), waitSteps(panel, ["a"])]);
  await host.closeEditor();
  await click(frame, "step-a");
  await idle(frame);
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["a", "a"]);
  await click(frame, "back");
  assert.deepEqual(await nextIds(frame), ["a"]);
  assert.deepEqual(await snapshot(frame), records);
  assert.deepEqual(await frame.evaluate(() => [mockNt.writes, mockNt.unexpected]), [0, []]);
});

test("S07 waits, parallel prerequisites, scoped names, time, pause, permission failure and native open failure", async t => {
  const host = await start(t);
  const { frame } = host;
  await frame.evaluate(edges => mockNt.dependencies(edges), [edge("pre", "b"), edge("other", "b")]);
  const pre = { ...nativeRow("pre", "ready"), title: "前置甲 <img src=x>" };
  const other = { ...nativeRow("other", "paused"), title: "前置乙" };
  await native(frame, [b, pre, other]);
  await seedData(frame, { "goal:g": simple, "link:b": rowLink("b"), "goal:q": reading, "goal:h": combo });
  await waitText(frame, "#goal-g .step-hint", "前置甲 <img src=x> / 前置乙");
  assert.equal(await frame.locator("#goal-q .step-hint, #goal-h .step-hint").count(), 0);
  assert.equal(await frame.isVisible("#quick-q"), true);
  assert.equal(await frame.innerText("#goal-h .tile-value"), "待设置");
  await click(frame, "goal-g");
  await waitText(frame, ".detail .step-hint", "前置乙");
  assert.equal(await frame.locator("img").count(), 0);
  const panel = await host.openPanel();
  await native(frame, [b, { ...other, status: "done" }]);
  await waitText(frame, ".step-hint", "等待中");
  assert.doesNotMatch(await frame.innerText("main"), /前置甲|前置乙/);
  await native(frame, [{ ...b, start: "2099-01-01", start_time: "09:30" }]);
  await waitText(frame, ".step-hint", "未到可做时间 · 2099-01-01 09:30");
  assert.deepEqual(await nextIds(panel), []);
  for (const [row, hint] of [[{ ...b, status: "paused" }, "事项已暂停"],
    [{ ...b, status: "ready", assignees: ["someone"] }, "由他人负责"]]) {
    await native(frame, [row]);
    await waitText(frame, ".step-hint", hint);
    assert.deepEqual(await nextIds(frame), []);
  }
  const ready = { ...b, status: "ready" };
  await native(frame, [ready]);
  await waitSteps(panel, ["b"]);
  await panel.evaluate(() => mockNt.failNext("open", "not_found"));
  await click(panel, "step-b");
  await panel.waitForFunction(() => mockNt.toasts.length === 1);
  assert.match(await panel.evaluate(() => mockNt.toasts[0]), /事项不可用/);
  await native(frame, [ready], true);
  await waitText(frame, ".step-hint", "事项不可见");
  await waitSteps(panel, []);
  assert.equal(await panel.evaluate(() => document.documentElement.getBoundingClientRect().height), 0);
  assert.doesNotMatch(await frame.innerText("main"), /原生-b/);
  await native(frame, [ready]);
  await waitSteps(panel, ["b"]);
  // The simulated Next panel covers the main iframe while both stay mounted.
  await frame.evaluate(() => {
    document.querySelector("#more").click();
    const pause = document.querySelector("#pause");
    if (!pause.getClientRects().length) throw new Error("Pause missing from More");
    pause.click();
  });
  await frame.waitForSelector("#resume");
  await waitSteps(panel, []);
  assert.deepEqual(await nextIds(frame), []);
  await frame.evaluate(() => document.querySelector("#resume").click());
  await waitSteps(panel, ["b"]);
  assert.deepEqual(await frame.evaluate(() => [mockNt.writes, mockNt.unexpected]), [2, []]);
});

function actionSet(longText = false) {
  const records = {}, rows = [];
  for (const id of ["z", "f", "d", "b", "a", "c"]) {
    const owner = id === "b" ? "a" : id;
    records[`goal:${owner}`] = { ...simple, id: owner, name: longText ? longName : `Goal ${owner}` };
    records[`link:${id}`] = actionLink(id, owner);
    const due = id === "z" ? null : id === "f" ? { date: "2027-01-01" } :
      { date: "2026-12-29", time: ({ a: "10:30", b: "10:31", c: "11:00", d: "09:00" })[id] };
    rows.push({ ...nativeRow(id, "ready", null, due), title: longText ? `${id}${"veryLongTask".repeat(30)}` : `Next ${id}` });
  }
  return { records, rows };
}

test("S07 global order, one per active goal, fixed-zone changes, stale clicks, hidden frames and undated fallback", async t => {
  const host = await start(t);
  const { frame } = host;
  const { records, rows } = actionSet();
  await host.page.clock.setFixedTime(new Date("2026-12-29T02:30:00Z"));
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  await native(frame, rows);
  await seedData(frame, records);
  const panel = await host.openPanel();
  await waitSteps(panel, ["d", "a", "c"]);
  assert.match(await panel.innerText("#step-a"), /已逾期/);
  assert.match(await panel.innerText("#step-c"), /今天/);
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "America/Los_Angeles" }));
  await waitText(panel, "#step-d", "截止 2026-12-29 09:00");
  await panel.evaluate(() => { window.oldStep = document.querySelector("#step-a"); });
  await native(frame, rows.map(r => r.id === "a" ? { ...r, status: "waiting" } : r));
  await waitSteps(panel, ["d", "b", "c"]);
  await panel.evaluate(() => window.oldStep.click());
  await panel.waitForFunction(() => mockNt.toasts.length === 1);
  assert.deepEqual(await panel.evaluate(() => mockNt.opened), []);
  await panel.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  assert.deepEqual(await panel.evaluate(() => [mockNt.subscriptions, document.body.innerText.trim()]), [0, ""]);
  await native(frame, rows.filter(r => ["f", "z"].includes(r.id)));
  await panel.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await waitSteps(panel, ["f", "z"]);
  assert.match(await panel.innerText("#step-z"), /无截止日期/);
  await native(frame, []);
  await waitSteps(panel, []);
  assert.deepEqual(await panel.evaluate(() => [mockNt.subscriptions, mockNt.writes, mockNt.unexpected]), [2, 0, []]);
  assert.deepEqual(await snapshot(frame), records);
});

test("S07 visual matrix: empty, normal and long panel, goal cards, details and long waits", async t => {
  const host = await start(t);
  const { frame } = host;
  const panel = await host.openPanel();
  await matrix(host, panel, "collapsed panel", (s, _, where) => {
    assert.equal(s.steps, 0, where);
    assert.equal(s.height, 0, where);
  });
  for (const longText of [false, true]) {
    const { records, rows } = actionSet(longText);
    await seedData(frame, records);
    await native(frame, rows);
    await waitSteps(panel, ["d", "a", "c"]);
    await waitText(panel, "#step-d", longText ? "veryLongTask" : "Next d");
    await matrix(host, panel, longText ? "long panel" : "panel", (s, lang, where) => {
      assert.equal(s.steps, 3, where);
      assert.equal(s.text, lang === "zh" ? "目标下一步" : "Next steps for goals", where);
      assert.ok(s.height > 0 && s.height <= s.viewport / 2, `${where} ${s.height}`);
    });
  }
  await host.page.setViewportSize({ width: 320, height: 180 });
  await panel.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await panel.locator("#step-c [role=button]").focus();
  await panel.locator("#step-c").scrollIntoViewIfNeeded();
  assert.equal(await focus(panel), "step-c");
  assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    document.querySelector("#step-c").getBoundingClientRect().bottom <= innerHeight + 1), true);
  await host.closeEditor();
  await matrix(host, frame, "long next tiles", (s, _, where) => assert.deepEqual([s.rows, s.steps], [5, 3], where));
  assert.deepEqual(await nextIds(frame), ["d", "a", "c"]);
  await click(frame, "goal-d");
  await matrix(host, frame, "long detail action", (s, _, where) => assert.equal(s.steps, 1, where));
  await frame.evaluate(edges => mockNt.dependencies(edges), [edge("pre", "d")]);
  await native(frame, [nativeRow("d", "waiting"), { ...a, id: "pre", status: "ready", title: longName }]);
  await waitText(frame, ".step-hint", longName);
  await matrix(host, frame, "long prerequisite", (s, _, where) => assert.equal(s.hints, 1, where));
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  t.diagnostic("6 additional S07 scenes × 48 contexts; also 320 × 180 at 24px");
});

const detailRecords = { ...metrics, "result:h:submit": submission,
  "link:a": actionLink("a", "q"), "link:b": actionLink("b", "h", "weigh") };
const waitBadge = (host, id, name) => host.page.waitForFunction(([key, expected]) =>
  (mockHost.badges.get(key)?.text ?? null) === expected, [id, name]);
const resumeBackground = frame => frame.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test("S08 detail reuses both numeric modes, opens the exact goal, handles back, failed go and repeated item", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await native(frame, [a, b]);
  await seedData(frame, detailRecords);
  const detail = await host.openDetail("a");
  await waitText(detail, ".detail-goal", reading.name);
  assert.equal(await detail.textContent(".detail-value"), "0%");
  await detail.press("#view-goal button", "Tab");
  assert.equal(await focus(detail), "detail-log-entry");
  await detail.press("#detail-log-entry button", "Enter");
  const sum = await host.openEntry();
  await waitText(sum, "#entry-destination", reading.name);
  await fillEntry(sum, 60, "2026-12-21", "09:00");
  await assertForecast(sum, pageMode, 0, 60, 0, 20);
  await saveEntry(host, sum);
  await waitText(detail, ".detail-basis", "60 / 300 页");
  await detail.waitForFunction(() => document.activeElement.id === "detail-log-entry");
  await waitText(frame, "#goal-q", "60 / 300 页");
  assert.equal(await detail.textContent(".detail-value"), "20%");
  assert.equal(await detail.getAttribute("nt-progress", "value"), "20");
  await detail.evaluate(() => mockNt.setContext({ task: "b" }));
  await waitText(detail, ".detail-result", weigh.title);
  await click(detail, "detail-log-entry");
  const latest = await host.openEntry();
  await waitText(latest, "#entry-destination", `${combo.name} · ${weigh.title}`);
  await fillEntry(latest, 75, "2026-12-21", "09:30");
  await assertForecast(latest, scale, 80, 75, 0, 50);
  assert.equal(await latest.locator("#entry-increments button").count(), 0);
  await saveEntry(host, latest);
  await waitText(detail, ".detail-basis", "75 / 70 kg · 50%");
  await detail.waitForFunction(() => document.activeElement.id === "detail-log-entry");
  assert.equal(await detail.textContent(".detail-value"), "25%");
  assert.deepEqual((await entryRows(frame)).map(e => [e.goalId, e.resultId, e.kind, e.value]),
    [["q", null, "sum", 60], ["h", "weigh", "latest", 75]]);
  assert.deepEqual(await frame.evaluate(async () => [(await nt.data()).tasks, await mockNt.applied(), mockNt.writes]), [[a, b], [], 2]);
  await detail.evaluate(() => mockNt.failNext("go", "not_found"));
  await click(detail, "view-goal");
  await detail.waitForFunction(() => mockNt.toasts.length === 1);
  assert.equal(await focus(detail), "view-goal");
  await click(detail, "view-goal");
  await waitScore(frame, "25%");
  assert.equal(await frame.textContent("h1"), combo.name);
  assert.deepEqual(await page.evaluate(() => mockHost.goes), [["page", { id: "goals", item: "h" }]]);
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  await frame.evaluate(() => mockNt.setContext({ theme: { base: "paper" }, language: "en" }));
  await frame.waitForSelector("#goal-h");
  await click(detail, "view-goal");
  await waitScore(frame, "25%");
  assert.equal(await frame.evaluate(() => mockNt.listeners.back), 1);
  const reloaded = await host.reload();
  await waitScore(reloaded, "25%");
  await reloaded.evaluate(() => mockNt.setContext({ item: "nonexistent" }));
  await reloaded.waitForSelector(".alert");
  assert.equal(await reloaded.locator(".detail").count(), 0);
});

test("S08 stale clicks, in-form rebind and permission loss cannot redirect a value or expose a title", async t => {
  const host = await start(t);
  const { frame } = host;
  await native(frame, [a, b]);
  await seedData(frame, detailRecords);
  const detail = await host.openDetail("a");
  await detail.waitForSelector("#detail-log-entry");
  await detail.evaluate(() => { window.stale = document.getElementById("view-goal"); });
  await click(detail, "detail-log-entry");
  const form = await host.openEntry();
  await fillEntry(form, 30, "2026-12-21", "10:00");
  await form.focus("#entry-value");
  await native(frame, [b]);
  await detail.waitForSelector("main:empty", { state: "attached" });
  await click(form, "entry-save");
  await waitText(form, "#entry-error", "读取范围");
  await native(frame, [a, b]);
  await seedData(frame, { ...detailRecords, "link:a": actionLink("a", "h", "weigh") });
  await waitText(detail, ".detail-result", weigh.title);
  await click(form, "entry-save");
  await waitText(form, "#entry-error", "未覆盖");
  assert.equal(await form.inputValue("#entry-value"), "30");
  assert.equal(await focus(form), "entry-value");
  const beforeClose = await detail.locator("#view-goal").elementHandle();
  await host.closeEditor();
  await detail.waitForFunction(button => !button.isConnected, beforeClose);
  await beforeClose.dispose();
  await detail.evaluate(() => window.stale.click());
  await detail.waitForFunction(() => mockNt.toasts.length > 0);
  assert.deepEqual(await host.page.evaluate(() => mockHost.goes), []);
  await native(frame, [], true);
  await detail.waitForSelector("main:empty", { state: "attached" });
  assert.equal(await detail.textContent("main"), "");
  await native(frame, [a, b]);
  await waitText(detail, ".detail-goal", combo.name);
  await detail.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  assert.equal(await detail.evaluate(() => mockNt.subscriptions), 0);
  await seedData(frame, { ...detailRecords, "goal:q": transition(reading, "pause", 200) });
  await detail.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await waitText(detail, ".detail-progress", "已暂停");
  assert.equal(await detail.locator("#detail-log-entry").count(), 0);
  await seedData(frame, { ...detailRecords, "goal:q": transition(reading, "archive", 300) });
  await waitText(detail, ".detail-progress", "已归档");
  assert.equal(await detail.locator("#detail-log-entry").count(), 0);
  await seedData(frame, { ...detailRecords, "link:a": actionLink("a", "q", "missing") });
  await waitText(detail, ".detail-result", "原来的子目标不可用");
  assert.equal(await detail.locator("#detail-log-entry").count(), 0);
  await seedData(frame, { ...goals, "link:a": rowLink("a") });
  await waitText(detail, ".detail-basis", "完成后更新进度");
  assert.equal(await detail.textContent(".detail-value"), "100%");
  await native(frame, [{ ...a, status: "ready" }]);
  await waitText(detail, ".detail-value", "0%");
  await frame.evaluate(() => mockNt.deleted("a"));
  await detail.waitForSelector("main:empty", { state: "attached" });
  assert.deepEqual(await detail.evaluate(() => [mockNt.subscriptions, mockNt.writes, mockNt.unexpected]), [2, 0, []]);
  assert.deepEqual(await entryRows(frame), []);
});

test("S08 only background writes: real rename, move, unlink, archive, restore and delete; data never drives a write", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install();
  await native(frame, [a, b]);
  await seedData(frame, { ...goals, "link:a": rowLink("a"), "link:b": rowLink("b") });
  const bg = await host.openBackground();
  await waitBadge(host, "a", simple.name);
  assert.equal(await bg.evaluate(() => mockNt.listeners.data), 0);
  await click(frame, "goal-g");
  const edit = await open(host, "edit");
  await edit.fill("#name", longName);
  await click(edit, "save");
  await idle(frame);
  await waitText(frame, "h1", longName);
  await frame.evaluate(() => Promise.all(Array.from({ length: 200 }, () => mockNt.notify())));
  assert.equal(await page.evaluate(() => mockHost.badgeBatches.length), 1);
  await page.clock.fastForward(60_000);
  await waitBadge(host, "a", "读完三百页并在…");
  const move = await host.openMenu("a");
  await move.selectOption("#link-goal", "h");
  await move.selectOption("#link-result", "submit");
  await closeLink(host, move, "link-save", true);
  await resumeBackground(bg);
  await waitBadge(host, "a", combo.name);
  const remove = await host.openMenu("a");
  await waitText(remove, "#current-link", combo.name);
  await closeLink(host, remove, "unlink", true);
  await resumeBackground(bg);
  await waitBadge(host, "a", null);
  await act(frame, "archive");
  await resumeBackground(bg);
  await waitBadge(host, "b", null);
  await page.clock.fastForward(60_000); // archive also updates the merged calendar mark
  await act(frame, "restore");
  await resumeBackground(bg);
  await waitBadge(host, "b", "读完三百页并在…");
  await act(frame, "remove", true);
  await resumeBackground(bg);
  await waitBadge(host, "b", null);
  const batches = await page.evaluate(() => mockHost.badgeBatches);
  assert.deepEqual(batches.map(Object.keys), [["a", "b"], ["a", "b"], ["a"], ["a"], ["b"], ["b"], ["b"]]);
  assert.deepEqual(batches[3], { a: null });
  assert.deepEqual(batches.at(-1), { b: null });
  assert.deepEqual(await frame.evaluate(async () => [(await nt.data()).tasks, await mockNt.applied()]), [[a, b], []]);
  assert.deepEqual(await snapshot(frame), { "goal:h": combo, "result:h:submit": submission });
  assert.deepEqual(await page.evaluate(() => [...new Set(mockHost.backgroundCalls)].sort()), ["badges.list", "badges.set", "cards.list", "data", "get", "keys", "marks.list", "marks.set"]);
});

test("S08 scope recovery, suspended background and 1,201 changes converge without a data loop", async t => {
  const host = await start(t);
  const { page, frame } = host;
  await page.clock.install();
  const rows = Array.from({ length: 1201 }, (_, i) => nativeRow(`n${i}`, "ready"));
  const records = { "goal:g": simple, ...Object.fromEntries(rows.map(({ id }) => [`link:${id}`, rowLink(id)])) };
  await native(frame, rows);
  await seedData(frame, records);
  const bg = await host.openBackground();
  await waitBadge(host, "n1200", simple.name);
  await native(frame, rows.slice(0, -1));
  await resumeBackground(bg);
  await waitBadge(host, "n1200", null);
  await native(frame, [], true);
  await resumeBackground(bg);
  await page.waitForFunction(() => mockHost.backgroundCalls.filter(x => x === "data").length === 3);
  assert.equal(await page.evaluate(() => mockHost.badges.size), 1200);
  await native(frame, rows);
  await resumeBackground(bg);
  await waitBadge(host, "n1200", simple.name);
  await bg.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  await frame.evaluate(goal => mockNt.seed({ "goal:g": goal }), { ...simple, name: "恢复后再核对" });
  await page.clock.fastForward(60_000);
  assert.equal(await page.evaluate(() => mockHost.badges.get("n0").text), simple.name);
  await bg.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await waitBadge(host, "n1200", "恢复后再核对");
  await page.clock.fastForward(60_000);
  await page.waitForFunction(() => mockHost.backgroundCalls.filter(x => x === "badges.list").length === 6);
  const restarted = await host.openBackground();
  await page.waitForFunction(() => mockHost.backgroundCalls.filter(x => x === "data").length === 6);
  assert.deepEqual(await page.evaluate(() => mockHost.badgeBatches.map(batch => Object.keys(batch).length)), [1000, 201, 1, 1, 1000, 201]);
  assert.deepEqual(await restarted.evaluate(() => [mockNt.listeners, mockNt.unexpected]), [{ context: 1, data: 0, back: 0 }, []]);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  assert.deepEqual((await snapshot(frame))["link:n1200"], records["link:n1200"]);
});

test("S08 visual matrix: unlinked, ordinary, long result with 120 links, denied and restored", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await native(frame, [a, b]);
  const detail = await host.openDetail("a");
  const collapsed = (s, _, where) => assert.equal(s.height, 0, where);
  await matrix(host, detail, "unlinked task", collapsed);
  await seedData(frame, detailRecords);
  await waitText(detail, ".detail-goal", reading.name);
  await matrix(host, detail, "numeric task", (s, _, where) => {
    assert.equal(s.text, reading.name, where);
    assert.ok(s.height <= s.viewport / 2, where);
  });
  const rows = Array.from({ length: 119 }, (_, i) => nativeRow(`x${i}`, "ready"));
  await native(frame, [a, ...rows]);
  const title = "KeyResult".repeat(52);
  await seedData(frame, { "goal:h": { ...combo, name: longName }, "result:h:weigh": { ...weigh, title },
    ...Object.fromEntries([a, ...rows].map(({ id }) => [`link:${id}`, actionLink(id, "h", "weigh")])) });
  await waitText(detail, ".detail-result", title);
  await matrix(host, detail, "long task position", (s, _, where) => assert.equal(s.text, longName, where));
  await native(frame, [], true);
  await detail.waitForSelector("main:empty", { state: "attached" });
  await matrix(host, detail, "denied task", collapsed);
  await native(frame, [a, ...rows]);
  await waitText(detail, ".detail-result", title);
  await matrix(host, detail, "restored task", (s, _, where) => assert.equal(s.text, longName, where));
  await page.setViewportSize({ width: 320, height: 180 });
  await detail.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await detail.focus("#detail-log-entry button");
  await detail.locator("#detail-log-entry").scrollIntoViewIfNeeded();
  assert.equal(await detail.evaluate(() => document.documentElement.scrollWidth <= innerWidth && scrollY > 0 &&
    document.activeElement.getBoundingClientRect().bottom <= innerHeight + 1), true);
  assert.match(await detail.innerText(".detail-basis"), /80 \/ 70 kg/);
  t.diagnostic("5 S08 scenes × 48 contexts; also 320 × 180 at 24px");
});

test("S09 from empty: 300 pages and a review through Goals, Next, task details, undo and archive", async t => {
  const host = await start(t);
  let frame = host.frame;
  await host.page.clock.setFixedTime(new Date("2026-12-29T08:00:00Z"));
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  const title = "读完 300 页并交书评";
  const first = { ...nativeRow("a", "ready"), title: "读完本书" };
  const second = { ...nativeRow("b", "waiting"), title: "提交书评" };
  const groceries = { ...nativeRow("groceries", "ready", "home"), title: "买菜" };
  const dependencies = [edge("a", "b")];
  await folders(frame, [{ ...library, name: "阅读" }, { ...library, id: "home", name: "生活" }]);
  await frame.evaluate(edges => mockNt.dependencies(edges), dependencies);
  await native(frame, [first, second, groceries]);
  assert.deepEqual(await snapshot(frame), {});

  // No plugin-side goal, result, link, log or summary is seeded in this story.
  const create = await open(host);
  await create.fill("#name", title);
  await chooseMethod(create, "results");
  await saveForm(host, create);
  const [goal] = Object.values(await snapshot(frame));
  const key = `goal:${goal.id}`;
  for (const [label, kind] of [["累计阅读 300 页", "sum"], ["完成提交书评", "tasks"]]) {
    const add = await open(host, "addResult");
    await add.fill("#name", label);
    await chooseMethod(add, kind);
    if (kind === "sum") {
      await add.fill("#baseline", "0");
      await add.fill("#target", "300");
      await add.fill("#unit", "页");
    }
    await saveForm(host, add);
  }
  const parts = Object.values(await snapshot(frame)).filter(r => r.goalId === goal.id);
  const read = parts.find(r => r.progress.kind === "sum"), submit = parts.find(r => r.progress.kind === "tasks");
  const menu = await host.openMenu("a");
  await menu.selectOption("#link-goal", goal.id);
  await menu.selectOption("#link-result", read.id);
  assert.equal(await menu.inputValue("#link-role select"), "action");
  await closeLink(host, menu);
  const linkB = await pick(host, "b", `linkHere-${submit.id}`);
  assert.equal(await linkB.inputValue("#link-role select"), "count");
  await closeLink(host, linkB);
  await waitText(frame, "#open-b", "等前置 · 读完本书");
  const bg = await host.openBackground();
  await waitBadge(host, "b", "读完 300…");
  assert.deepEqual(await host.page.evaluate(() => [...mockHost.badges.keys()].sort()), ["a", "b"]);

  const addPages = async (value, time) => {
    const form = await logForm(host, `logEntry-${read.id}`);
    await fillEntry(form, value, "2026-12-29", time);
    await saveEntry(host, form);
  };
  const verifyProgress = async (pages, review, total, next, confirm = false) => {
    await waitScore(frame, total);
    await waitSteps(frame, next);
    assert.deepEqual(await frame.locator(".score-panel .percentage, .result .percentage").allTextContents(), [total, pages, review]);
    assert.equal(await frame.locator("#complete").count(), Number(confirm));
  };
  const visual = async (scene, total, steps) => {
    await matrix(host, frame, scene, (s, _, where) => {
      assert.deepEqual([s.text, s.percentage, s.parts, s.taskRows, s.steps], [title, total, 2, 2, steps], where);
    });
    await frame.evaluate(() => mockNt.setContext({ language: "zh", theme: { base: "default", dark: false } }));
  };
  await addPages(60, "08:00");
  await verifyProgress("20%", "0%", "10%", ["a"]);
  await click(frame, "back");
  const home = await host.openPanel();
  await waitSteps(home, ["a"]);
  await home.press("#step-a", "Enter");
  await home.waitForFunction(() => mockNt.opened[0] === "a");
  await host.closeEditor();
  const detail = await host.openDetail("a");
  await waitText(detail, ".detail-basis", "60 / 300 页 · 20%");
  await click(detail, "detail-log-entry");
  const log = await host.openEntry();
  await fillEntry(log, 90, "2026-12-29", "10:00");
  await log.evaluate(() => mockNt.failNext("entryReply"));
  await click(log, "entry-save");
  await waitText(log, "#entry-error", "输入已保留");
  await saveEntry(host, log);
  await waitText(detail, ".detail-basis", "150 / 300 页 · 50%");
  await waitText(frame, ".tile .percentage", "25%");
  assert.equal(await detail.textContent(".detail-value"), "25%");
  await click(detail, "view-goal");
  await verifyProgress("50%", "0%", "25%", ["a"]);
  await host.closeDetail();
  await visual("reading 150/300, review waiting", "25%", 1);
  const entries = await entryRows(frame);
  assert.deepEqual(entries.map(e => [e.resultId, e.value]), [[read.id, 60], [read.id, 90]]);

  // Native status is supplied by the host, not inferred by the plugin. A
  // repeated completion and undo must never manufacture a numeric record.
  const doneA = { ...first, status: "done", done_at: 1798530000000 };
  const readyB = { ...second, status: "ready" };
  const doneB = { ...second, status: "done", done_at: 1798530300000 };
  const panel = await host.openPanel();
  await waitSteps(panel, ["a"]);
  for (const [rows, next] of [[[doneA, readyB], "b"], [[first, second], "a"], [[doneA, readyB], "b"]]) {
    await native(frame, [...rows, groceries]);
    await waitSteps(panel, [next]);
    await verifyProgress("50%", "0%", "25%", [next]);
  }
  await host.closeEditor();
  assert.deepEqual(await entryRows(frame), entries);
  await native(frame, [doneA, groceries]);
  await waitScore(frame, "数据不完整");
  assert.deepEqual(await frame.locator(".task-title").allTextContents(), [first.title, "事项不可见"]);
  assert.equal(await frame.locator("#open-b, #step-b, #complete").count(), 0);
  assert.equal((await snapshot(frame))["link:b"].resultId, submit.id);
  await native(frame, [doneA, readyB, groceries]);
  await verifyProgress("50%", "0%", "25%", ["b"]);
  await addPages(150, "14:00");
  await verifyProgress("100%", "0%", "50%", ["b"]);
  const review = await host.openDetail("b");
  await waitText(review, ".detail-basis", "完成后更新进度 · 0%");
  const finalTasks = [doneA, doneB, groceries];
  await native(frame, finalTasks);
  await verifyProgress("100%", "100%", "100%", [], true);
  await waitText(review, ".detail-value", "100%");
  assert.equal((await snapshot(frame))[key].summary, null);
  await native(frame, [doneA, readyB, groceries]);
  await verifyProgress("100%", "0%", "50%", ["b"]);
  await waitText(review, ".detail-value", "50%");
  await host.closeDetail();
  await native(frame, finalTasks);
  await verifyProgress("100%", "100%", "100%", [], true);
  await visual("ready to confirm", "100%", 0);
  await act(frame, "complete", true);
  const summary = (await snapshot(frame))[key].summary;
  assert.deepEqual(summary.evaluation.parts.map(p => [p.current, p.percent]), [[300, 100], [1, 100]]);
  assert.equal(summary.evaluation.score.percent, 100);
  assert.equal((await entryRows(frame)).length, 3);
  await act(frame, "archive");
  await resumeBackground(bg);
  await waitBadge(host, "a", null);
  assert.equal(await host.page.evaluate(() => mockHost.badges.size), 0);
  await visual("archived reading summary", "100%", 0);
  const unlinkA = await host.openMenu("a");
  await waitText(unlinkA, "#current-link", title);
  await closeLink(host, unlinkA, "unlink", true);
  await click(frame, "back");
  const scratch = await open(host);
  await scratch.fill("#name", "独立测试目标");
  await saveForm(host, scratch);
  assert.equal(await frame.innerText("h1"), "独立测试目标");
  await act(frame, "remove", true);
  await frame.evaluate(() => mockNt.setContext({ item: undefined }));
  // The host must have received the page selection before its iframe goes
  // away. A storage round trip also verifies the original goal survived.
  assert.deepEqual((await snapshot(frame))[key].summary, summary);
  frame = await host.reload();
  assert.equal(await frame.evaluate(() => nt.context.item), undefined);
  await chooseStatus(frame, "archived");
  await click(frame, `goal-${goal.id}`);
  await waitText(frame, ".snapshot", "达成摘要");
  await verifyProgress("100%", "100%", "100%", []);
  const kept = await snapshot(frame);
  assert.deepEqual(kept[key].summary, summary);
  assert.deepEqual(Object.keys(kept).filter(k => k.startsWith("goal:")), [key]);
  assert.deepEqual(Object.keys(kept).filter(k => k.startsWith("link:")), ["link:b"]);
  const original = await frame.evaluate(() => nt.data());
  assert.deepEqual(original.tasks, finalTasks);
  assert.deepEqual(original.dependencies, dependencies);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
  t.diagnostic("A → B → A → B at 25%; 300 pages + B 100% → undo B 50% → confirmed 100%; 3 scenes × 48 contexts");
});

const paceDates = { start: "2027-01-26", due: "2027-02-04" };
const paceTime = new Date("2027-02-01T02:00:00Z");
async function paceHost(t, midnight = false) {
  const host = await start(t);
  if (midnight) await host.page.clock.install({ time: new Date("2027-01-31T15:59:00Z") });
  else await host.page.clock.setFixedTime(paceTime);
  await host.frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  return host;
}

test("S10 explicit pace, save retry, 40% vs 60%, 36 km over 9 days, pause, reload and remote corrections", async t => {
  const host = await paceHost(t);
  let frame = host.frame;
  const form = await open(host);
  assert.equal(await form.inputValue("#pace select"), "deadlines");
  await form.fill("#name", "跑步");
  await chooseMethod(form, "sum");
  await expandEditorSettings(form);
  for (const [id, value] of Object.entries({ ...paceDates, baseline: "0", target: "100", unit: "公里" })) {
    await form.fill(`#${id}`, value);
  }
  await saveForm(host, form);
  const log = await logForm(host);
  await fillEntry(log, 40, "2027-01-31", "08:00");
  await saveEntry(host, log);
  await waitScore(frame, "40%");
  assert.equal(await frame.locator(".health").count(), 0);
  const change = await open(host, "edit");
  await expandEditorSettings(change);
  await change.focus("#pace");
  await change.selectOption("#pace select", "even");
  await change.evaluate(() => mockNt.failNext("set"));
  await click(change, "save");
  await change.waitForSelector("#error");
  assert.equal(await focus(change), "pace");
  assert.equal(await change.inputValue("#pace select"), "even");
  await saveForm(host, change);
  await waitText(frame, ".pace-status", "进度落后");
  assert.doesNotMatch(await frame.innerText(".detail"), /百分点/);
  assert.equal(await frame.isVisible(".time-percent"), false);
  await click(frame, "info-toggle");
  assert.match(await frame.innerText(".detail-info"), /已过 6 \/ 10 天.*60%.*落后 20 个百分点.*不超过 10 个百分点/s);
  assert.deepEqual(await frame.locator(".detail-body .fill").evaluateAll(rows => rows.map(r => r.style.width)), ["40%", "60%"]);
  const data = await snapshot(frame);
  const key = Object.keys(data).find(k => k.startsWith("goal:"));
  const entryKey = Object.keys(data).find(k => k.startsWith("entry:"));
  const goal = data[key];
  assert.equal(goal.evenPace, true);
  assert.equal(goal.health, undefined);
  frame = await host.reload();
  await waitText(frame, ".health-summary", "进度落后");
  assert.doesNotMatch(await frame.innerText(".health-summary"), /百分点/);
  await click(frame, `goal-${goal.id}`);
  const remote = { ...goal, due: "2027-02-09" };
  await seedData(frame, { [key]: remote, [entryKey]: { ...data[entryKey], value: 64 } });
  await waitScore(frame, "64%");
  assert.match(await frame.innerText(".remaining"), /还剩 36 公里 · 含今天还剩 9 天[\s\S]*建议每天 4 公里/);
  await act(frame, "pause");
  assert.equal(await frame.locator(".health,.remaining").count(), 0);
  await act(frame, "resume");
  await waitText(frame, ".daily", "4 公里");
  await act(frame, "archive");
  assert.equal(await frame.locator(".health,.remaining").count(), 0);
  await act(frame, "restore");
  const edit = await open(host, "edit");
  await expandEditorSettings(edit);
  assert.equal(await edit.inputValue("#pace select"), "even");
  await edit.selectOption("#pace select", "deadlines");
  await click(edit, "clear-due");
  await saveForm(host, edit);
  await idle(frame);
  await click(frame, "info-toggle");
  assert.equal(await frame.locator(".facts .fact").count(), 1);
  assert.doesNotMatch(await frame.innerText(".facts"), /截止日期/);
  assert.equal(await frame.locator(".health,.daily").count(), 0);
  assert.equal(await frame.innerText(".remaining"), "还剩 36 公里");
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("S10 deadline-only milestones, remaining per result, scoped task activity, wait, undo and recovery", async t => {
  const host = await paceHost(t);
  const { frame } = host;
  const stage = (id, due) => ({ ...submission, id, title: id, due, progress: { kind: "milestone", doneAt: null } });
  const done = { ...a, done_at: Date.parse("2027-01-24T15:59:00Z") };
  const records = { "goal:h": { ...combo, start: "2027-01-10", due: "2027-02-03" }, "result:h:submit": submission,
    "result:h:late": stage("late", "2027-01-31"), "result:h:now": stage("now", "2027-02-01"),
    "result:h:future": stage("future", "2027-02-02"), "result:h:open": stage("open", null),
    "link:a": { ...rowLink("a"), goalId: "h", resultId: "submit" },
    "link:b": { ...rowLink("b"), goalId: "h", resultId: "submit" } };
  await native(frame, [done, b]);
  await seedData(frame, records);
  await waitText(frame, ".health-summary", "2 个子目标到期未完成");
  await click(frame, "goal-h");
  assert.match(await frame.innerText(".health"), /临近截止 · 含今天还剩 3 天[\s\S]*停滞.*7 个完整自然日/);
  assert.equal(await frame.locator(".result .health-flag").count(), 2);
  assert.match(await frame.innerText("#result-late"), /已逾期/);
  assert.match(await frame.innerText("#result-now"), /今日到期/);
  assert.match(await frame.innerText("#result-submit .daily"), /1 项.*向上取整/);
  assert.match(await frame.innerText(".step-hint"), /等待中/);
  assert.equal(await frame.locator(".time-percent,.pace-status").count(), 0);
  await native(frame, [b]);
  await waitScore(frame, "数据不完整");
  assert.equal(await frame.locator(".health,.remaining,.health-flag").count(), 0);
  await native(frame, [done, b]);
  await waitText(frame, ".health", "停滞");
  await native(frame, [{ ...a, status: "waiting" }, b]);
  await waitText(frame, "#result-submit .remaining", "还剩 2 项");
  assert.doesNotMatch(await frame.innerText(".health"), /停滞/);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await act(frame, "toggle-late");
  await waitText(frame, ".health", "1 个子目标到期未完成");
  await act(frame, "toggle-late");
  await waitText(frame, ".health", "2 个子目标到期未完成");
  assert.deepEqual(await snapshot(frame), records);
});

test("S10 unlinked goal crosses local midnight, changes time zone and refreshes on resume", async t => {
  const { page, frame } = await paceHost(t, true);
  const goal = { ...reading, ...paceDates, evenPace: true };
  await seedData(frame, { "goal:q": goal });
  await click(frame, "goal-q");
  await click(frame, "info-toggle");
  await waitText(frame, ".time-percent", "50%");
  await page.clock.fastForward(70_000);
  await waitText(frame, ".time-percent", "60%");
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "America/Los_Angeles" }));
  await waitText(frame, ".time-percent", "50%");
  await page.clock.setSystemTime(new Date("2027-02-04T20:00:00Z"));
  await resumeBackground(frame);
  await waitText(frame, ".health-flag", "今天截止");
  assert.match(await frame.innerText(".remaining"), /含今天还剩 1 天/);
  await page.clock.fastForward(24 * 3_600_000);
  await waitText(frame, ".pace-status", "已逾期");
  assert.equal(await frame.innerText(".time-percent"), "100%");
  assert.equal(await frame.locator(".daily").count(), 0);
  assert.deepEqual(await snapshot(frame), { "goal:q": goal });
});

test("S10 visual matrix: dual progress, long quantities, pace controls, and 120 goal summaries", async t => {
  const host = await paceHost(t);
  const { frame } = host;
  const goal = { ...reading, ...paceDates, evenPace: true };
  const many = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`goal:q${i}`, {
    ...goal, id: `q${i}`, name: i % 2 ? longName : `计划 ${i}`, due: "2027-02-02",
  }]));
  await seedData(frame, many);
  await frame.waitForSelector("#goal-q119");
  await matrix(host, frame, "health summaries", (s, _, where) => assert.equal(s.rows, 120, where));
  assert.equal(await frame.locator(".health-summary").count(), 120);
  await seedData(frame, { "goal:q": goal });
  await click(frame, "goal-q");
  await click(frame, "info-toggle");
  await matrix(host, frame, "pace detail", (s, _, where) => assert.equal(s.percentage, "0%", where));
  assert.match(await frame.innerText(".detail-info"), /Time elapsed/);
  assert.equal(await frame.innerText(".pace-status"), "Behind schedule");
  assert.match(await frame.innerText(".detail-info"), /Behind 60 percentage points/);
  const form = await open(host, "edit");
  await expandEditorSettings(form);
  await form.focus("#whole [role=switch]");
  await form.press("#whole [role=switch]", "Space");
  assert.equal(await form.isChecked("#whole [role=switch]"), true);
  await matrix(host, form, "pace editor", (s, _, where) => assert.equal(s.draft, goal.name, where));
  await saveForm(host, form);
  assert.equal((await snapshot(frame))["goal:q"].progress.wholeUnits, true);
  await seedData(frame, { "goal:q": { ...goal, name: longName, progress: { ...pageMode, unit: "VeryLongUnit".repeat(40) } } });
  await waitText(frame, ".daily", "VeryLongUnit");
  await matrix(host, frame, "long quantity", (s, _, where) => assert.equal(s.scrolled, true, where));
  await host.page.setViewportSize({ width: 320, height: 360 });
  assert.equal(await frame.evaluate(() => {
    document.documentElement.style.fontSize = "24px";
    return document.documentElement.scrollWidth <= innerWidth;
  }), true);
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await focus(frame), "goal-q");
});

const weekKm = { kind: "sum", start: 0, target: 100, unit: "公里", period: { unit: "week", target: 20 } };
const weekCount = { kind: "frequency", by: "times", target: 30, period: { unit: "week", target: 3 } };
const completedOn = (done, again = 0, task_id = "r", due = "2026-12-06") => ({ task_id, due, done, again });
const completions = (frame, records) => frame.evaluate(rows => mockNt.completions(rows), records);
async function periodHost(t) {
  const host = await start(t);
  await host.page.clock.setFixedTime(new Date("2027-01-03T05:30:00Z"));
  await host.frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  return host;
}

test("S11 manual 18 + 12 on opposite weeks; backfill, undo, restore, switch period, archive and reopen", async t => {
  const host = await periodHost(t);
  let frame = host.frame;
  const form = await open(host);
  await form.fill("#name", "每周跑步");
  await chooseMethod(form, "latest");
  await expandEditorSettings(form);
  assert.equal(await form.isVisible("#period"), false);
  await chooseMethod(form, "sum");
  await expandEditorSettings(form);
  assert.equal(await form.inputValue("#period"), "");
  await form.fill("#baseline", "0");
  await form.fill("#target", "100");
  await form.fill("#unit", "公里");
  await form.selectOption("#period", "week");
  await form.fill("#period-target", "0");
  await click(form, "save");
  await waitText(form, "#error", "大于 0");
  assert.equal(await focus(form), "period-target");
  await form.fill("#period-target", "20");
  await saveForm(host, form);
  await waitText(frame, ".period-value", "本周 0 / 20 公里");
  for (const [amount, date] of [[12, "2027-01-03"], [18, "2026-12-27"]]) {
    const log = await logForm(host);
    await fillEntry(log, amount, date, "08:00");
    await saveEntry(host, log);
  }
  await waitScore(frame, "30%");
  assert.match(await frame.innerText(".score-panel .basis"), /长期 30 \/ 100 公里/);
  assert.equal(await frame.innerText(".period-value"), "本周 12 / 20 公里");
  assert.match(await frame.innerText(".period-range"), /2026-12-28 – 2027-01-03/);
  const storage = await snapshot(frame);
  const goal = Object.values(storage).find(v => v.version === 2);
  const old = Object.values(storage).find(v => v.value === 18);
  await act(frame, `undoEntry-${old.id}`);
  await waitScore(frame, "12%");
  assert.equal(await frame.innerText(".period-value"), "本周 12 / 20 公里");
  await act(frame, `restoreEntry-${old.id}`);
  const correction = await logForm(host, `editEntry-${old.id}`);
  await correction.fill("#entry-day", "2026-12-31");
  await saveEntry(host, correction);
  await waitText(frame, ".period-value", "本周 30 / 20 公里 · 本期达标");
  assert.equal(await frame.locator("#complete").count(), 0);
  const edit = await open(host, "edit");
  await expandEditorSettings(edit);
  assert.equal(await edit.inputValue("#period"), "week");
  await edit.selectOption("#period", "month");
  await waitText(edit, "#preview", "每月 20");
  await edit.evaluate(() => mockNt.confirm(true));
  await saveForm(host, edit);
  await waitText(frame, ".period-value", "本月 12 / 20 公里");
  assert.equal((await entryRows(frame)).length, 2);
  await act(frame, "archive");
  await waitText(frame, ".period-value", "当期 12 / 20 公里");
  await host.page.clock.setFixedTime(new Date("2027-02-01T05:00:00Z"));
  frame = await host.reload();
  await chooseStatus(frame, "archived");
  await waitText(frame, ".period-tile", "当期 12 / 20 公里");
  assert.match(await frame.innerText(".tile-value"), /长期 30 \/ 100 公里.*还剩 70 公里/s);
  await click(frame, `goal-${goal.id}`);
  assert.equal(await frame.innerText(".period-value"), "当期 12 / 20 公里");
  await act(frame, "restore");
  await waitText(frame, ".period-value", "本月 0 / 20 公里");
  await waitScore(frame, "30%");
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("S11 count records from an explicitly linked repeat; corrections, loss of access and undo update all surfaces", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const records = [completedOn("2027-01-03"), completedOn("2027-01-03", 1), completedOn("2026-12-29", 2)];
  await native(frame, [{ ...repeated, completions: { count: 999 } }]);
  await completions(frame, [...records, records[0], { ...records[1], again: 3, deleted: true }]);
  const form = await open(host);
  await form.fill("#name", "每周练习三次");
  await chooseMethod(form, "frequency");
  assert.equal(await form.inputValue("#count-by select"), "times");
  assert.equal(await form.inputValue("#period"), "week");
  assert.equal(await form.isVisible("#unit"), false);
  await form.fill("#target", "30");
  await form.fill("#period-target", "3");
  await form.evaluate(() => mockNt.failNext("set"));
  await click(form, "save");
  await form.waitForSelector("#error");
  assert.equal(await form.inputValue("#period-target"), "3");
  assert.equal(await focus(form), "period-target");
  await saveForm(host, form);
  await waitScore(frame, "待设置");
  assert.match(await frame.innerText(".score-panel"), /暂无计入进度的重复事项/);
  assert.equal(await frame.innerText(".score-panel #linkRepeat"), "关联重复事项");
  const link = await pick(host, "r");
  assert.equal(await link.inputValue("#link-role select"), "count");
  assert.match(await link.innerText("#link-help"), /出现日.*有效完成记录/);
  await closeLink(host, link);
  await waitScore(frame, "10%");
  await waitText(frame, ".period-value", "本周 3 / 3 次 · 本期达标");
  assert.equal(await frame.locator("#logEntry,#complete").count(), 0);
  assert.match(await frame.innerText(".task-row"), /按完成记录计入/);
  await waitSteps(frame, ["r"]);
  const data = await snapshot(frame);
  assert.equal(Object.keys(data).length, 2);
  assert.doesNotMatch(JSON.stringify(data), /task_id|again|completionDays|999/);
  const edit = await open(host, "edit");
  assert.equal(await edit.isDisabled("#count-by select"), true);
  await edit.fill("#target", "60");
  await waitText(edit, "#preview", "10% → 5%");
  await click(edit, "cancel");
  await idle(frame);
  const panel = await host.openDetail("r");
  await waitText(panel, ".detail-period", "本周 3 / 3 次");
  assert.equal(await panel.locator("#detail-log-entry").count(), 0);
  const writes = await frame.evaluate(() => mockNt.writes);
  records[0].done = "2026-12-27";
  await completions(frame, records);
  await waitText(panel, ".detail-period", "本周 2 / 3 次");
  await waitText(frame, ".score-panel .basis", "长期 3 / 30 次");
  await native(frame, [], true);
  await waitScore(frame, "数据不完整");
  await panel.waitForSelector(".detail-goal", { state: "detached" });
  assert.equal(await frame.locator(".period-value").count(), 0);
  await native(frame, [repeated]);
  await waitText(panel, ".detail-period", "本周 2 / 3 次");
  records[1].deleted = true;
  await completions(frame, records);
  await waitText(frame, ".period-value", "本周 1 / 3 次");
  await waitText(panel, ".detail-basis", "长期 2 / 30 次");
  records[1].deleted = false;
  await completions(frame, records);
  await waitText(frame, ".period-value", "本周 2 / 3 次");
  await completions(frame, records.slice(0, 2));
  await native(frame, [{ ...repeated, due: null, status: "done", done_at: Date.parse("2027-01-03T05:20Z") }]);
  await waitText(panel, ".detail-period", "本周 1 / 3 次");
  await waitText(frame, ".task-row", "已完成");
  assert.match(await frame.innerText(".score-panel .basis"), /长期 2 \/ 30 次/);
  assert.equal(await frame.evaluate(() => mockNt.writes), writes);
  assert.deepEqual(await snapshot(frame), data);
  await host.closeDetail();
  const ended = await pick(host, "r");
  assert.equal(await ended.inputValue("#link-role select"), "count");
  assert.match(await ended.innerText("#link-help"), /仍计入统计/);
  await closeLink(host, ended);
  assert.deepEqual(await snapshot(frame), data);
  await act(frame, "back");
  await waitText(frame, ".period-tile", "本周 1 / 3 次");
  assert.match(await frame.innerText(".tile .tile-progress"), /长期 2 \/ 30 次.*7%/s);
});

test("S11 add a period to an old sum without rewriting entries, then resume across a week and month", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 320, height: 360 });
  const row = { version: 1, id: "prior", goalId: "q", resultId: null, kind: "sum", value: 60, day: "2027-01-03",
    time: "09:00", at: Date.parse("2027-01-03T01:00Z"), createdAt: 101, updatedAt: 101, note: "", revoked: false };
  await seedData(frame, { "goal:q": reading, "entry:q:prior": row });
  await click(frame, "goal-q");
  await waitScore(frame, "20%");
  const edit = await open(host, "edit");
  await expandEditorSettings(edit);
  await edit.selectOption("#period", "week");
  await edit.fill("#period-target", "50");
  await waitText(edit, "#preview", "仅长期 → 每周 50");
  await edit.press("#period-target", "Enter"); // Cancel confirmation, keep the input.
  assert.equal(await focus(edit), "period-target");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await edit.evaluate(() => mockNt.confirm(true));
  await saveForm(host, edit);
  await waitText(frame, ".period-value", "本周 60 / 50 页 · 本期达标");
  await page.clock.setFixedTime(new Date("2027-02-01T01:00Z"));
  await resumeBackground(frame);
  await waitText(frame, ".period-range", "2027-02-01 – 2027-02-07");
  assert.equal(await frame.innerText(".period-value"), "本周 0 / 50 页");
  assert.match(await frame.innerText(".score-panel .basis"), /长期 60 \/ 300 页/);
  const disable = await open(host, "edit");
  await expandEditorSettings(disable);
  await disable.selectOption("#period", "");
  await disable.evaluate(() => mockNt.confirm(true));
  await saveForm(host, disable);
  await frame.waitForSelector(".period-value", { state: "detached" });
  assert.deepEqual((await snapshot(frame))["goal:q"].progress, reading.progress);
  assert.deepEqual(await entryRows(frame), [row]);
  assert.equal(await frame.evaluate(() => mockNt.writes), 2);
});

test("S11 stale frequency preview cannot overwrite a host undo; lifetime can finish below this period's quota", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const history = [completedOn("2026-12-27"), completedOn("2026-12-27", 1), completedOn("2027-01-03", 2)];
  await native(frame, [repeated]);
  await completions(frame, history);
  await seedData(frame, { "goal:g": { ...simple, progress: weekCount }, "link:r": rowLink("r") });
  await click(frame, "goal-g");
  const stale = await open(host, "edit");
  await stale.fill("#target", "3");
  await waitText(stale, "#preview", "10% → 100%");
  await completions(frame, history.slice(0, 2));
  await stale.evaluate(() => mockNt.confirm(true));
  await click(stale, "save");
  await waitText(stale, "#error", "未覆盖");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await stale.evaluate(() => mockNt.back());
  await idle(frame);
  const edit = await open(host, "edit");
  await edit.fill("#target", "3");
  await waitText(edit, "#preview", "7% → 67%");
  await edit.evaluate(() => mockNt.confirm(true));
  await saveForm(host, edit);
  await waitScore(frame, "67%");
  await completions(frame, history);
  await waitScore(frame, "100%");
  assert.equal(await frame.innerText(".period-value"), "本周 1 / 3 次");
  await act(frame, "complete", true);
  await completions(frame, []);
  await waitText(frame, ".period-value", "当期 1 / 3 次");
  await act(frame, "reopen", true);
  await waitScore(frame, "0%");
  await waitText(frame, ".period-value", "本周 0 / 3 次");
});

test("S11 distinct days on a result combine tasks; Sunday start, day correction and source isolation", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const second = { ...repeated, id: "s", title: "第二个重复任务" };
  const records = [completedOn("2027-01-03"), completedOn("2027-01-03", 1), completedOn("2027-01-03", 0, "s"),
    completedOn("2026-12-31", 1, "s"), completedOn("2027-01-02", 2, "s")];
  await native(frame, [repeated, second, a]);
  await completions(frame, records);
  await seedData(frame, { "goal:h": combo });
  await click(frame, "goal-h");
  const form = await open(host, "addResult");
  await form.fill("#name", "每周三天");
  await chooseMethod(form, "frequency");
  await form.selectOption("#count-by select", "days");
  await form.fill("#target", "30");
  await form.fill("#period-target", "8");
  await click(form, "save");
  await waitText(form, "#error", "每周最多 7 天");
  await form.fill("#period-target", "3");
  await saveForm(host, form);
  const result = Object.values(await snapshot(frame)).find(v => v.goalId === "h");
  for (const id of ["r", "s", "a"]) {
    const link = await pick(host, id, `linkRepeat-${result.id}`);
    assert.equal(await link.inputValue("#link-role select"), id === "a" ? "action" : "count");
    await closeLink(host, link);
  }
  await waitText(frame, ".period-value", "本周 3 / 3 天 · 本期达标");
  assert.equal(await frame.locator(".logEntry,#complete").count(), 0);
  await waitScore(frame, "10%");
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai", week_start: "sunday" }));
  await waitText(frame, ".period-value", "本周 1 / 3 天");
  assert.match(await frame.innerText(".period-range"), /2027-01-03 – 2027-01-09/);
  await waitScore(frame, "10%");
  records[3].done = "2027-01-02";
  await completions(frame, records);
  await waitText(frame, ".result .basis", "长期 2 / 30 天");
  await waitScore(frame, "7%");
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("S11 calendar day rolls over on both visible surfaces at New Year with no reset write", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install({ time: new Date("2026-12-31T15:59:00Z") });
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  const goal = { ...simple, due: null, progress: { ...weekCount, period: { unit: "day", target: 2 } } };
  await native(frame, [repeated]);
  await completions(frame, [completedOn("2026-12-31"), completedOn("2026-12-31", 1)]);
  await seedData(frame, { "goal:g": goal, "link:r": rowLink("r") });
  await click(frame, "goal-g");
  const panel = await host.openDetail("r");
  await waitText(panel, ".detail-period", "今日 2 / 2 次");
  await page.clock.fastForward(70_000);
  await waitText(panel, ".detail-period", "今日 0 / 2 次");
  await waitText(frame, ".period-range", "2027-01-01");
  await waitText(frame, ".score-panel .basis", "长期 2 / 30 次");
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "America/Los_Angeles" }));
  await waitText(frame, ".period-value", "今日 2 / 2 次");
  await waitText(panel, ".detail-period", "今日 2 / 2 次");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
});

test("S11 visual matrix: empty period, selector, long units, large repeat history and scoped detail", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const goal = { ...reading, progress: weekKm };
  await seedData(frame, { "goal:q": goal });
  await click(frame, "goal-q");
  await matrix(host, frame, "empty weekly amount", (s, _, where) => assert.equal(s.entries, 0, where));
  assert.equal(await frame.innerText(".period-value"), "This week 0 / 20 公里");
  const edit = await open(host, "edit");
  await expandEditorSettings(edit);
  await matrix(host, edit, "period selector", (s, _, where) => assert.equal(s.draft, goal.name, where));
  await click(edit, "cancel");
  await idle(frame);
  await seedData(frame, { "goal:q": { ...goal, name: longName, progress: { ...weekKm, unit: "km公里".repeat(90) } } });
  await waitText(frame, ".period-value", "km公里");
  await matrix(host, frame, "long period unit", (s, _, where) => assert.equal(s.scrolled, true, where));
  await native(frame, [repeated]);
  await completions(frame, Array.from({ length: 2000 }, (_, i) => completedOn("2027-01-02", i)));
  await seedData(frame, { "goal:q": { ...goal, progress: { ...weekCount, target: 5000 } }, "link:r": { ...rowLink("r"), goalId: "q" } });
  await waitText(frame, ".period-value", "2000 / 3");
  await matrix(host, frame, "many repeat records", (s, _, where) => assert.equal(s.percentage, "40%", where));
  const panel = await host.openDetail("r");
  await waitText(panel, ".detail-period", "2000 / 3");
  await matrix(host, panel, "completion detail", (s, _, where) => assert.ok(s.height <= s.viewport / 2, where));
  await native(frame, []);
  await panel.waitForSelector(".detail-period", { state: "detached" });
  await waitScore(frame, "Incomplete data");
  await matrix(host, frame, "hidden frequency source", (s, lang, where) => assert.equal(s.percentage, lang === "zh" ? "数据不完整" : "Incomplete data", where));
});

const assigned = { a: 40, b: 20, c: 40 };
function weightData(weights, values = [50, 80, 60]) {
  const progress = weights ? { kind: "results", weights } : { kind: "results" };
  const data = { "goal:h": { ...combo, progress } };
  for (const [index, value] of values.entries()) {
    const id = String.fromCharCode(97 + index);
    data[`result:h:${id}`] = { ...submission, id, order: index, title: `章节 ${id}`, progress: { ...pageMode, target: 100 } };
    data[`entry:h:${id}`] = { version: 1, id, goalId: "h", resultId: id, kind: "sum", value, day: "2027-01-02",
      time: "09:00", at: Date.parse("2027-01-02T01:00Z"), createdAt: 120, updatedAt: 120, note: "", revoked: false };
  }
  return data;
}
async function weightedHost(t, data) {
  const host = await periodHost(t);
  await seedData(host.frame, data);
  await click(host.frame, "goal-h");
  await host.frame.waitForSelector(".score-panel");
  return host;
}
async function weightWindow(host, button = "weights") {
  if (button) await click(host.frame, button);
  const dialog = await host.openWeights();
  await dialog.waitForSelector("#weight-save");
  return dialog;
}
async function fillWeights(dialog, percentages) {
  await dialog.selectOption("#weight-mode select", "custom");
  for (const [i, n] of percentages.entries()) await dialog.fill(`#weight-${i}`, String(n));
}
async function closeWeights(host, form, button = "weight-save") {
  assert.deepEqual(await form.evaluate(() => mockNt.unexpected), []);
  await click(form, button);
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
}

test("S12 default equal, live contributions, invalid drafts, cancel, failure retry and revert to equal", async t => {
  const data = weightData();
  const host = await weightedHost(t, data);
  let { frame } = host;
  await waitScore(frame, "63%");
  const form = await weightWindow(host);
  assert.equal(await form.inputValue("#weight-mode select"), "equal");
  await fillWeights(form, [40, 20, 40]);
  assert.equal(await form.innerText("#weight-total"), "占比合计 100%");
  assert.equal(await form.innerText("#weight-score"), "预计进度 60%");
  assert.deepEqual(await form.locator(".weight-points").allTextContents(), ["进度 50% · 贡献 20 个百分点", "进度 80% · 贡献 16 个百分点", "进度 60% · 贡献 24 个百分点"]);
  await waitScore(frame, "63%");
  await closeWeights(host, form, "weight-cancel");
  assert.deepEqual(await snapshot(frame), data);
  await host.page.setViewportSize({ width: 320, height: 360 });
  const edit = await weightWindow(host);
  await fillWeights(edit, [40, 20, 40]);
  for (const bad of ["", "-5", "0", "20.001", "NaN", "19.99", "20.01"]) {
    await edit.fill("#weight-1", bad);
    await click(edit, "weight-save");
    await edit.waitForSelector("#weight-error");
    assert.equal(await edit.innerText("#weight-score"), "");
    assert.equal(await focus(edit), ["19.99", "20.01"].includes(bad) ? "weight-0" : "weight-1");
    assert.equal(await edit.evaluate(() => {
      const field = document.activeElement.getBoundingClientRect();
      const warning = document.querySelector("#weight-error").getBoundingClientRect();
      return field.top >= 0 && warning.bottom <= innerHeight;
    }), true, `show the error beside the focused input: ${bad}`);
  }
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await edit.fill("#weight-1", "20");
  await edit.evaluate(() => mockNt.failNext("set"));
  await edit.press("#weight-1", "Enter");
  await waitText(edit, "#weight-error", "已保留");
  assert.equal(await edit.inputValue("#weight-1"), "20");
  assert.deepEqual(await snapshot(frame), data);
  await closeWeights(host, edit);
  await waitScore(frame, "60%");
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
  assert.deepEqual((await snapshot(frame))["goal:h"].progress.weights, assigned);
  assert.equal(await frame.innerText("#result-b .result-weight"), "占比 20% · 贡献 16 个百分点");
  await act(frame, "manage-b");
  await act(frame, "moveUp-b");
  assert.equal(await frame.locator(".result").first().getAttribute("id"), "result-b");
  await waitScore(frame, "60%");
  frame = await host.reload();
  await waitText(frame, "#goal-h .percentage", "60%");
  await click(frame, "goal-h");
  const reset = await weightWindow(host);
  assert.equal(await reset.inputValue("#weight-0"), "20");
  await reset.selectOption("#weight-mode select", "equal");
  await waitText(reset, "#weight-score", "63%");
  await closeWeights(host, reset);
  await waitScore(frame, "63%");
  assert.deepEqual((await snapshot(frame))["goal:h"].progress, { kind: "results" });
});

test("S12 adding and deleting custom results first require reviewing a full new assignment; back cancels both", async t => {
  const data = weightData(assigned);
  const host = await weightedHost(t, data);
  const { frame } = host;
  async function add() {
    const child = await open(host, "addResult");
    await child.fill("#name", "提交验收");
    assert.match(await child.innerText("#save"), /分配占比/);
    await click(child, "save");
    return weightWindow(host, null);
  }
  const first = await add();
  assert.equal(await first.inputValue("#weight-3"), "");
  assert.equal(await first.innerText("#weight-total"), "有效占比小计 100%");
  assert.equal(await first.innerText("#weight-score"), "");
  assert.match(await first.innerText("#weight-change"), /待添加.*提交验收/);
  await first.evaluate(() => mockNt.back());
  await idle(frame);
  assert.deepEqual(await snapshot(frame), data);
  const second = await add();
  await second.fill("#weight-3", "20");
  await click(second, "weight-save");
  await waitText(second, "#weight-total", "120%");
  assert.deepEqual(await snapshot(frame), data);
  await second.fill("#weight-2", "20");
  await waitText(second, "#weight-score", "48%");
  await closeWeights(host, second);
  await waitScore(frame, "48%");
  const added = await snapshot(frame);
  const result = Object.values(added).find(r => r.title === "提交验收");
  assert.deepEqual(added["goal:h"].progress.weights, { a: 40, b: 20, c: 20, [result.id]: 20 });
  assert.equal(added["goal:h"].allocationChange, undefined);
  await act(frame, "manage-b");
  const cancel = await weightWindow(host, "deleteResult-b");
  await waitText(cancel, "#weight-total", "80%");
  await closeWeights(host, cancel, "weight-cancel");
  assert.deepEqual(await snapshot(frame), added);
  const remove = await weightWindow(host, "deleteResult-b");
  await waitText(remove, "#weight-change", "永久删除 1 条");
  await fillWeights(remove, [40, 40, 20]);
  await waitText(remove, "#weight-score", "44%");
  await click(remove, "weight-save"); // Reject the destructive confirmation.
  await remove.waitForSelector("#weight-save:not([disabled])");
  assert.deepEqual(await snapshot(frame), added);
  await remove.evaluate(() => mockNt.confirm(true));
  await closeWeights(host, remove);
  await waitScore(frame, "44%");
  const removed = await snapshot(frame);
  assert.equal(removed["result:h:b"], undefined);
  assert.equal(removed["entry:h:b"], undefined);
  assert.deepEqual(removed["entry:h:a"], data["entry:h:a"]);
  assert.deepEqual(removed["goal:h"].progress.weights, { a: 40, c: 40, [result.id]: 20 });
});

test("S12 partial deletion preserves the reviewed allocation for explicit cleanup after restart", async t => {
  const data = weightData(assigned);
  const host = await weightedHost(t, data);
  await act(host.frame, "manage-b");
  const form = await weightWindow(host, "deleteResult-b");
  await fillWeights(form, [37.25, 62.75]);
  await waitText(form, "#weight-score", "56%");
  await form.evaluate(async () => { await mockNt.failNext("remove"); mockNt.confirm(true); });
  await click(form, "weight-save");
  await waitText(form, "#weight-error", "尚未删除完毕");
  assert.equal(await form.isVisible("#weight-save"), false);
  assert.equal(await form.innerText("#weight-cancel"), "关闭");
  await closeWeights(host, form, "weight-cancel");
  const before = await snapshot(host.frame);
  assert.equal(before["result:h:b"].deleting, true);
  assert.deepEqual(before["entry:h:b"], data["entry:h:b"]);
  const frame = await host.reload();
  await frame.waitForSelector("#retryResult");
  assert.deepEqual(await snapshot(frame), before);
  await act(frame, "retryResult");
  await click(frame, "goal-h");
  await waitScore(frame, "56%");
  assert.match(await frame.innerText("#result-a .result-weight"), /37\.25%/);
  assert.equal((await snapshot(frame))["entry:h:b"], undefined);
  const editor = await open(host, "edit");
  await editor.fill("#name", "重新命名");
  await saveForm(host, editor);
  const saved = (await snapshot(frame))["goal:h"];
  assert.equal(saved.allocationChange, undefined);
  assert.deepEqual(saved.progress.weights, { a: 37.25, c: 62.75 });
});

test("S12 deleting the last result resets to empty equal shares only after confirmation", async t => {
  const data = weightData({ a: 100 }, [50]);
  const host = await weightedHost(t, data);
  const { frame } = host;
  await act(frame, "manage-a");
  const form = await weightWindow(host, "deleteResult-a");
  await waitText(form, "#weight-change", "恢复平均分配");
  assert.equal(await form.isVisible("#weight-preview"), false);
  await form.evaluate(() => mockNt.confirm(true));
  await closeWeights(host, form);
  await waitScore(frame, "待设置");
  assert.deepEqual((await snapshot(frame))["goal:h"].progress, { kind: "results" });
  assert.equal(await frame.locator("#weights,.result,#complete").count(), 0);
});

test("S12 host undo, scope and recovery update both surfaces; snapshots survive reload and reopen uses saved weights", async t => {
  const data = weightData({ a: 40, b: 60 }, [100]);
  data["result:h:b"] = { ...submission, id: "b", order: 1 };
  data["link:a"] = { ...rowLink("a"), goalId: "h", resultId: "b" };
  const host = await weightedHost(t, data);
  let frame = host.frame;
  await native(frame, [a]);
  await waitScore(frame, "100%");
  const panel = await host.openDetail("a");
  await waitText(panel, ".detail-value", "100%");
  const undo = [{ ...a, status: "ready" }];
  await native(frame, undo);
  await waitScore(frame, "40%");
  await waitText(panel, ".detail-value", "40%");
  await host.closeDetail();
  const draft = await weightWindow(host);
  await fillWeights(draft, [25, 75]);
  await waitText(draft, "#weight-score", "25%");
  await native(frame, [], true);
  await waitScore(frame, "数据不完整");
  await waitText(draft, "#weight-score", "数据不完整");
  await click(draft, "weight-save");
  assert.deepEqual(await snapshot(frame), data);
  await native(frame, [a]);
  await waitText(draft, "#weight-score", "100%");
  assert.equal(await draft.inputValue("#weight-0"), "25");
  await closeWeights(host, draft, "weight-cancel");
  await waitScore(frame, "100%");
  await act(frame, "complete", true);
  const saved = await snapshot(frame);
  await native(frame, undo);
  frame = await host.reload();
  await chooseStatus(frame, "completed");
  await click(frame, "goal-h");
  await waitScore(frame, "100%");
  assert.match(await frame.innerText("#result-b .result-weight"), /贡献 60/);
  assert.equal(await frame.locator("#weights,#addResult").count(), 0);
  assert.deepEqual(await snapshot(frame), saved);
  await act(frame, "reopen", true);
  await waitScore(frame, "40%");
  assert.match(await frame.innerText("#result-b .result-weight"), /贡献 0/);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("S12 pre-weight archived summary stays frozen and unchanged when another goal is reweighted", async t => {
  const data = weightData();
  const old = { ...combo, id: "old", archivedAt: 200, updatedAt: 200, summary: {
    at: 200, results: ["a", "b"].map((id, order) => ({ ...submission, id, order, goalId: "old" })),
    evaluation: {
      score: { state: "ready", ratio: 0.25, percent: 25, achieved: false, current: 0, total: 2 },
      parts: [{ state: "ready", ratio: 0.5, percent: 50, achieved: false, current: 1, total: 2 },
        { state: "unset", ratio: null, percent: null, achieved: false, current: null, total: null }],
    },
  } };
  data["goal:old"] = old;
  const host = await weightedHost(t, data);
  const form = await weightWindow(host);
  await fillWeights(form, [40, 20, 40]);
  await closeWeights(host, form);
  await waitScore(host.frame, "60%");
  const frame = await host.reload();
  await chooseStatus(frame, "archived");
  await click(frame, "goal-old");
  await waitScore(frame, "25%");
  assert.match(await frame.innerText(".score-panel .basis"), /占比相同/);
  assert.equal(await frame.locator("#weights,.result-weight").count(), 0);
  assert.deepEqual((await snapshot(frame))["goal:old"], old);
});

test("S12 stale roster cannot overwrite remote changes and mismatched IDs require explicit repair", async t => {
  const data = weightData(assigned);
  const host = await weightedHost(t, data);
  const { frame } = host;
  const stale = await weightWindow(host);
  await fillWeights(stale, [30, 20, 50]);
  const more = { ...submission, id: "d", order: 3, title: "远端加入" };
  await frame.evaluate(row => mockNt.seed({ "result:h:d": row }), more);
  await waitText(stale, "#weight-error", "已更改");
  assert.equal(await stale.isVisible("#weight-save"), false);
  await closeWeights(host, stale, "weight-cancel");
  await waitScore(frame, "数据不完整");
  assert.equal(await frame.locator("#archive,#complete").count(), 0);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  const repair = await weightWindow(host);
  await fillWeights(repair, [20, 20, 20, 40]);
  await closeWeights(host, repair);
  await waitScore(frame, "38%");
});

test("S12 visual matrix: empty, weighted, custom form, errors and long titles across 40 results", async t => {
  const host = await weightedHost(t, { "goal:h": combo });
  const { frame } = host;
  await matrix(host, frame, "empty results without weights", (s, _, where) => assert.equal(s.parts, 0, where));
  await seedData(frame, weightData(assigned));
  await waitScore(frame, "60%");
  await matrix(host, frame, "weighted breakdown", (s, _, where) => assert.equal(s.percentage, "60%", where));
  const form = await weightWindow(host);
  await matrix(host, form, "custom weights", (s, _, where) => assert.equal(s.weights, 3, where));
  await form.fill("#weight-1", "-1");
  await matrix(host, form, "invalid weight", (s, _, where) => assert.equal(s.weights, 3, where));
  assert.equal(await form.inputValue("#weight-1"), "-1");
  await closeWeights(host, form, "weight-cancel");
  const weights = {}, many = { "goal:h": { ...combo, name: longName, progress: { kind: "results", weights } } };
  for (let i = 0; i < 40; i++) {
    const id = `r${i}`;
    weights[id] = 2.5;
    many[`result:h:${id}`] = { ...submission, id, order: i, title: `${i} · ${longName}` };
  }
  await seedData(frame, many);
  await frame.waitForSelector("#result-r39");
  const large = await weightWindow(host);
  await matrix(host, large, "long allocations", (s, _, where) => assert.deepEqual([s.weights, s.scrolled], [40, true], where));
  await host.page.setViewportSize({ width: 320, height: 360 });
  await large.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await large.focus("#weight-38");
  await host.page.keyboard.press("Tab");
  assert.equal(await focus(large), "weight-39");
  assert.equal(await large.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await large.evaluate(() => mockNt.back());
  await idle(frame);
  assert.deepEqual(await snapshot(frame), many);
});

function copyData() {
  const data = weightData(assigned);
  Object.assign(data["goal:h"], { start: "2024-02-28", due: "2024-03-04", evenPace: true, review: "不带入复盘" });
  Object.assign(data["result:h:a"], { due: "2024-02-29", progress: { ...weekKm, wholeUnits: true } });
  data["entry:h:a"].note = "不带入历史备注";
  data["result:h:b"].progress = { kind: "tasks" };
  data["result:h:c"].progress = { kind: "milestone", doneAt: 125 };
  delete data["entry:h:b"];
  delete data["entry:h:c"];
  data["link:a"] = { ...rowLink("a"), goalId: "h", resultId: "b" };
  return data;
}

function libraryData(name = "读书模板") {
  let i = 0;
  const source = copyData();
  const plan = makePlan(structureOf(source["goal:h"], copiesOf(source, "result:")), name, () => `tpl${++i}`, 150);
  return { [`template:${plan.id}`]: plan };
}

async function templateWindow(host, action, ready = "#template-save", editor) {
  if (action === "templates") await click(editor ?? await open(host), action);
  else await click(host.frame, action);
  const form = await host.openTemplate();
  await form.waitForSelector(ready);
  return form;
}
async function finishTemplate(host, form, button = "template-save") {
  assert.deepEqual(await form.evaluate(() => mockNt.unexpected), []);
  const returning = button !== "template-save" && await form.evaluate(() => nt.context.args.action === "templates");
  await click(form, button);
  if (returning) {
    const draft = await host.openEditor();
    await draft.waitForSelector("#fields");
    await click(draft, "cancel");
  }
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
}
function copiesOf(db, prefix) {
  return Object.entries(db).filter(([key]) => key.startsWith(prefix)).map(([, value]) => value);
}

test("S13 copy under narrowed scope, shift across year, cancel, keyboard, independent edit and delete", async t => {
  const data = copyData();
  const host = await weightedHost(t, data);
  const { frame } = host;
  await native(frame, [a]);
  await waitScore(frame, "80%");
  await native(frame, [], true);
  await waitScore(frame, "数据不完整");
  const first = await templateWindow(host, "copyGoal");
  await first.fill("#copy-name", "只预览");
  await first.selectOption("#copy-dates select", "clear");
  await finishTemplate(host, first, "template-cancel");
  assert.deepEqual(await snapshot(frame), data);
  const form = await templateWindow(host, "copyGoal");
  await host.page.setViewportSize({ width: 320, height: 360 });
  await form.fill("#copy-name", "  ");
  await click(form, "template-save");
  assert.equal(await focus(form), "copy-name");
  await form.fill("#copy-name", "  第二轮  ");
  await form.dispatchEvent("#copy-name", "keydown", { key: "Enter", isComposing: true });
  await form.fill("#copy-date", "2025-02-29");
  await form.press("#copy-date", "Enter");
  await waitText(form, "#template-error", "有效日期");
  assert.equal(await focus(form), "copy-date");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await form.evaluate(() => mockNt.pickDate("2026-12-30"));
  await click(form, "template-pick");
  await waitText(form, "#copy-preview", "2024-03-04 → 2027-01-04");
  assert.match(await form.innerText(".preview-result:first-of-type"), /2024-02-29 → 2026-12-31/);
  assert.doesNotMatch(await form.innerText("main"), /原生-a|不带入|已达成|已完成/);
  await finishTemplate(host, form);
  await waitText(frame, "h1", "第二轮");
  await waitScore(frame, "0%");
  const db = await snapshot(frame);
  const goal = copiesOf(db, "goal:").find(g => g.id !== "h");
  const rows = copiesOf(db, `result:${goal.id}:`).sort((x, y) => x.order - y.order);
  assert.equal(new Set([goal.id, ...rows.map(r => r.id), "h", "a", "b", "c"]).size, 8);
  assert.deepEqual([goal.name, goal.start, goal.due, goal.status, goal.summary, goal.archivedAt, goal.evenPace],
    ["第二轮", "2026-12-30", "2027-01-04", "active", null, null, true]);
  assert.deepEqual(rows.map(r => goal.progress.weights[r.id]), [40, 20, 40]);
  assert.deepEqual(rows.map(r => r.due), ["2026-12-31", null, null]);
  assert.deepEqual(rows[0].progress, data["result:h:a"].progress);
  assert.equal(rows[2].progress.doneAt, null);
  assert.equal(Object.keys(db).length, Object.keys(data).length + 4);
  assert.doesNotMatch(JSON.stringify([goal, ...rows]), /不带入|原生-a|taskId|linkedAt/);
  const editor = await open(host, "edit");
  await editor.fill("#name", "只改副本");
  await saveForm(host, editor);
  await act(frame, `toggle-${rows[2].id}`);
  await waitScore(frame, "40%");
  await act(frame, "remove", true);
  assert.deepEqual(await snapshot(frame), data);
  await native(frame, [a]);
  await waitText(frame, "#goal-h .percentage", "80%");
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("S13 personal template survives deletion of the source, clears dates and can be removed independently", async t => {
  const data = copyData();
  const host = await weightedHost(t, data);
  let { frame } = host;
  await native(frame, [a]);
  await waitScore(frame, "80%");
  await act(frame, "archive");
  const first = await templateWindow(host, "saveTemplate");
  await first.evaluate(() => mockNt.back());
  await idle(frame);
  const original = await snapshot(frame);
  assert.equal(copiesOf(original, "template:").length, 0);
  const form = await templateWindow(host, "saveTemplate");
  await form.fill("#copy-name", "个人读书模板");
  await form.evaluate(() => mockNt.failNext("templateReply"));
  await finishTemplate(host, form);
  const after = await snapshot(frame);
  const [tpl] = copiesOf(after, "template:");
  assert.deepEqual(after, { ...original, [`template:${tpl.id}`]: tpl });
  assert.doesNotMatch(JSON.stringify(tpl), /不带入|原生-a|taskId|linkedAt|archivedAt|summary|"doneAt":125/);
  await act(frame, "remove", true);
  frame = await host.reload();
  await frame.waitForSelector(".welcome #create");
  assert.equal(await frame.locator("#templates").count(), 0);
  const use = await templateWindow(host, "templates");
  assert.equal(await use.inputValue("#copy-name"), "个人读书模板");
  await use.fill("#copy-name", "新一轮");
  await use.selectOption("#copy-dates select", "clear");
  assert.equal(await use.isVisible("#copy-date"), false);
  assert.match(await use.innerText("#copy-preview"), /2024-02-29 → 未设置/);
  await finishTemplate(host, use);
  await waitScore(frame, "0%");
  const final = await snapshot(frame);
  const [goal] = copiesOf(final, "goal:");
  const rows = copiesOf(final, "result:");
  assert.equal(goal.name, "新一轮");
  assert.equal(new Set([goal.id, tpl.id, ...tpl.results.map(r => r.id), ...rows.map(r => r.id)]).size, 8);
  assert.deepEqual([goal.start, goal.due, ...rows.map(r => r.due)], Array(5).fill(null));
  assert.deepEqual(final[`template:${tpl.id}`], tpl);
  await act(frame, "back");
  const removing = await templateWindow(host, "templates");
  await click(removing, "template-delete");
  await removing.waitForSelector("#template-delete:not([disabled])");
  assert.deepEqual(await snapshot(frame), final);
  await removing.evaluate(() => mockNt.confirm(true));
  await finishTemplate(host, removing, "template-delete");
  delete final[`template:${tpl.id}`];
  assert.deepEqual(await snapshot(frame), final);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("S13 denied save, lost acknowledgement, double submit and a remotely changed source", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  await seedData(frame, { "goal:h": { ...combo, progress: null } });
  await click(frame, "goal-h");
  const stale = await templateWindow(host, "copyGoal");
  const changed = { "goal:h": { ...combo, name: "远端修改", progress: null } };
  await seedData(frame, changed);
  await click(stale, "template-save");
  await waitText(stale, "#template-error", "来源已更改");
  await finishTemplate(host, stale, "template-cancel");
  assert.deepEqual(await snapshot(frame), changed);
  const form = await templateWindow(host, "copyGoal");
  await form.fill("#copy-name", "重试不重复");
  await form.evaluate(() => mockNt.failNext("set", "forbidden"));
  await click(form, "template-save");
  await waitText(form, "#template-error", "权限");
  assert.equal(await form.inputValue("#copy-name"), "重试不重复");
  assert.equal(await focus(form), "copy-name");
  assert.deepEqual(await snapshot(frame), changed);
  await form.evaluate(async () => {
    await mockNt.failNext("copyReply");
    const save = document.getElementById("template-save");
    save.click(); save.click();
  });
  await idle(frame);
  await waitText(frame, "h1", "重试不重复");
  assert.equal(copiesOf(await snapshot(frame), "goal:").length, 2);
  assert.equal(await frame.evaluate(() => mockNt.writes), 1);
});

for (const fault of ["copyChild", "copyCommit"]) {
  test(`S13 ${fault}: reload interrupted creation and resume just the missing writes`, async t => {
    const data = weightData(assigned);
    const host = await weightedHost(t, data);
    const form = await templateWindow(host, "copyGoal");
    await form.fill("#copy-name", "同一个副本");
    await form.evaluate(fault => mockNt.failNext(fault), fault);
    await click(form, "template-save");
    await waitText(form, "#template-error", "继续创建");
    await finishTemplate(host, form, "template-cancel");
    const partial = await snapshot(host.frame);
    const pending = copiesOf(partial, "goal:").find(g => g.copying);
    const frame = await host.reload();
    await frame.waitForSelector("#resumeCopy");
    assert.equal(await frame.locator(".tile").count(), 1);
    assert.deepEqual(await snapshot(frame), partial);
    const retry = await templateWindow(host, "resumeCopy");
    assert.equal(await retry.inputValue("#copy-name"), "同一个副本");
    await retry.evaluate(() => mockNt.failNext("copyReply"));
    await finishTemplate(host, retry);
    await waitScore(frame, "0%");
    const db = await snapshot(frame);
    assert.equal(copiesOf(db, "goal:").length, 2);
    assert.deepEqual(copiesOf(db, `result:${pending.id}:`), pending.results);
    assert.equal(db[`goal:${pending.id}`].copying, undefined);
    assert.equal(await frame.evaluate(() => mockNt.writes), 5);
    assert.equal(await frame.locator("#resumeCopy").count(), 0);
    for (const [key, value] of Object.entries(data)) assert.deepEqual(db[key], value);
  });
}

test("S13 visual matrix: empty templates, preview, saved template, many long results and date error", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  await seedData(frame, { "goal:h": combo, ...libraryData() });
  await frame.waitForSelector("#goal-h");
  const editor = await open(host);
  await editor.waitForSelector("#templates");
  await seed(frame, [combo]); // Last template removed elsewhere after we opened the form.
  const empty = await templateWindow(host, "templates", "#template-hint", editor);
  await waitText(empty, "#template-hint", "还没有个人模板");
  await matrix(host, empty, "empty templates", (s, _, where) => assert.equal(s.previewRows, 0, where));
  await finishTemplate(host, empty, "template-cancel");
  await seedData(frame, weightData(assigned));
  await click(frame, "goal-h");
  const save = await templateWindow(host, "saveTemplate");
  await matrix(host, save, "template definition", (s, _, where) => assert.equal(s.previewRows, 3, where));
  await finishTemplate(host, save);
  await act(frame, "back");
  const use = await templateWindow(host, "templates");
  await matrix(host, use, "from template", (s, _, where) => assert.equal(s.previewRows, 3, where));
  await finishTemplate(host, use, "template-cancel");
  const data = { "goal:h": { ...combo, name: longName, description: longName } };
  for (let i = 0; i < 60; i++) data[`result:h:r${i}`] = { ...submission, id: `r${i}`, order: i, title: `${i} ${longName}`, due: "2028-02-01" };
  await seedData(frame, data);
  await click(frame, "goal-h");
  const large = await templateWindow(host, "copyGoal");
  await matrix(host, large, "large copy", (s, _, where) => assert.deepEqual([s.previewRows, s.scrolled], [60, true], where));
  await large.fill("#copy-date", "2026-02-29");
  await matrix(host, large, "bad date", (s, _, where) => assert.equal(s.previewRows, 0, where));
  await host.page.setViewportSize({ width: 320, height: 360 });
  await large.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await large.focus("#copy-name");
  await host.page.keyboard.press("Tab");
  assert.equal(await focus(large), "copy-dates");
  assert.equal(await large.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await large.evaluate(() => mockNt.back());
  await idle(frame);
  assert.deepEqual(await snapshot(frame), data);
});

const folderData = { "goal:g": simple, "link:a": rowLink("a"), "link:b": rowLink("b"), "link:c": rowLink("c", "action") };
const folderTasks = [a, b, nativeRow("c", "ready"), nativeRow("unlinked", "ready", "empty")];
const switchFolder = (panel, folder) => panel.evaluate(folder => mockNt.setContext({ folder }), folder);
const collapsedFolder = panel => panel.waitForSelector("#folder-goals:empty", { state: "attached" });

test("S14 count here, score everywhere: switch folders, move, complete, undo and open the exact goal", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await folders(frame, [library, { ...library, id: "work", parent_id: "library" }, { ...library, id: "empty" }]);
  await native(frame, folderTasks);
  await seedData(frame, folderData);
  const panel = await host.openFolder("library");
  await waitText(panel, ".folder-info", "本文件夹关联 2 项");
  assert.equal(await panel.locator(".folder-row").count(), 1);
  assert.equal(await panel.innerText(".folder-info strong"), "整体进度 50%");
  assert.doesNotMatch(await panel.innerText("main"), /原生-|正文|标签/);
  await switchFolder(panel, "empty");
  await collapsedFolder(panel);
  await switchFolder(panel, "work");
  await waitText(panel, ".folder-info", "本文件夹关联 1 项");
  assert.equal(await panel.innerText(".folder-info strong"), "整体进度 50%");
  await panel.focus("#folder-goal-g [role=button]");
  await native(frame, folderTasks.map(row => row.id === "b" ? { ...row, status: "done" } : row));
  await waitText(panel, ".folder-info strong", "100%");
  assert.equal(await focus(panel), "folder-goal-g");
  await native(frame, folderTasks);
  await waitText(panel, ".folder-info strong", "50%");
  await native(frame, folderTasks.map(row => row.id === "a" ? { ...row, folder_id: "work" } : row));
  await waitText(panel, ".folder-info", "本文件夹关联 2 项");
  await panel.press("#folder-goal-g [role=button]", "Enter");
  await waitScore(frame, "50%");
  assert.equal(await frame.innerText("h1"), simple.name);
  assert.deepEqual(await page.evaluate(() => mockHost.goes), [["page", { id: "goals", item: "g" }]]);
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  await frame.waitForSelector("#goal-g");
  await switchFolder(panel, undefined);
  await collapsedFolder(panel);
  assert.deepEqual(await snapshot(frame), folderData);
  assert.deepEqual(await panel.evaluate(async () => [mockNt.unexpected, mockNt.writes, await mockNt.applied()]), [[], 0, []]);
});

test("S14 scope shrink and stale clicks hide live totals, preserve links and never redirect after a folder switch", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await native(frame, folderTasks);
  await seedData(frame, folderData);
  const panel = await host.openFolder("work");
  await waitText(panel, ".folder-info", "50%");
  await panel.evaluate(() => { window.stale = document.querySelector(".folder-row"); });
  await switchFolder(panel, "library");
  await waitText(panel, ".folder-info", "本文件夹关联 2 项");
  await panel.evaluate(() => window.stale.click());
  await panel.waitForFunction(() => mockNt.toasts.length === 1);
  await native(frame, [a]);
  await waitText(panel, ".folder-info", "数据不完整");
  assert.match(await panel.innerText(".folder-info"), /本文件夹关联 1 项/);
  assert.doesNotMatch(await panel.innerText("main"), /%|原生-/);
  await panel.evaluate(() => { window.stale = document.querySelector(".folder-row"); });
  await native(frame, [b]);
  await collapsedFolder(panel);
  await panel.evaluate(() => window.stale.click());
  await panel.waitForFunction(() => mockNt.toasts.length === 2);
  assert.deepEqual(await page.evaluate(() => mockHost.goes), []);
  await native(frame, folderTasks);
  await waitText(panel, ".folder-info", "50%");
  await panel.evaluate(() => mockNt.failNext("go", "not_found"));
  await click(panel, "folder-goal-g");
  await panel.waitForFunction(() => mockNt.toasts.length === 3);
  await panel.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  await collapsedFolder(panel);
  assert.equal(await panel.evaluate(() => mockNt.subscriptions), 0);
  await native(frame, [], true);
  await panel.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await collapsedFolder(panel);
  await native(frame, folderTasks);
  await waitText(panel, ".folder-info", "50%");
  assert.equal(await panel.evaluate(() => mockNt.subscriptions), 2);
  await frame.evaluate(() => mockNt.deleted("b"));
  await waitText(panel, ".folder-info", "100%");
  await native(frame, folderTasks);
  await waitText(panel, ".folder-info", "50%");
  assert.deepEqual(await snapshot(frame), folderData);
  assert.equal(await panel.evaluate(() => mockNt.writes), 0);
});

const deadline = "2028-02-29", movedDate = "2028-03-01", secondDate = "2028-03-02";
const flag = { ...submission, id: "flag", title: "定稿", due: deadline, progress: { kind: "milestone", doneAt: null } };
const waitMarks = (page, expected) => page.waitForFunction(expected => mockHost.marks.size === Object.keys(expected).length &&
  Object.entries(expected).every(([day, text]) => mockHost.marks.get(day)?.text === text), expected);

test("S14 edit actual deadlines, toggle milestones, archive, restore and delete without changing any native date", async t => {
  const host = await start(t);
  const { page, frame } = host;
  await page.clock.install();
  const original = [nativeRow("a", "ready", "library", { date: deadline, time: "19:00" }), repeated];
  await native(frame, original);
  await seedData(frame, { ...goals, "result:h:flag": flag, "result:h:submit": { ...submission, due: secondDate } });
  const bg = await host.openBackground();
  await waitMarks(page, { [deadline]: "🎯🚩3" });
  const tick = async expected => {
    await page.clock.fastForward(61_000);
    await waitMarks(page, expected);
  };
  await click(frame, "goal-h");
  const edit = await open(host, "edit");
  await edit.fill("#due", movedDate);
  await saveForm(host, edit);
  await tick({ [deadline]: "🎯🚩2", [movedDate]: "🎯" });
  await click(frame, "manage-flag");
  const change = await open(host, "edit-flag");
  await change.fill("#due", secondDate);
  await saveForm(host, change);
  await tick({ [deadline]: "🎯", [movedDate]: "🎯", [secondDate]: "🚩" });
  await act(frame, "toggle-flag");
  await tick({ [deadline]: "🎯", [movedDate]: "🎯" });
  await act(frame, "toggle-flag");
  await tick({ [deadline]: "🎯", [movedDate]: "🎯", [secondDate]: "🚩" });
  await act(frame, "archive");
  await tick({ [deadline]: "🎯" });
  await act(frame, "restore");
  await tick({ [deadline]: "🎯", [movedDate]: "🎯", [secondDate]: "🚩" });
  if (!await frame.locator("#deleteResult-flag").count()) await click(frame, "manage-flag");
  await act(frame, "deleteResult-flag", true);
  await tick({ [deadline]: "🎯", [movedDate]: "🎯" });
  await act(frame, "remove", true);
  await tick({ [deadline]: "🎯" });
  await click(frame, "goal-g");
  await act(frame, "remove", true);
  await tick({});
  const batches = await page.evaluate(() => mockHost.markBatches);
  assert.deepEqual(batches.map(batch => Object.keys(batch).length), [1, 2, 2, 1, 1, 2, 2, 1, 1, 1]);
  assert.deepEqual(batches.slice(-3), [{ [secondDate]: null }, { [movedDate]: null }, { [deadline]: null }]);
  assert.deepEqual(await frame.evaluate(async () => [(await nt.data()).tasks, await mockNt.applied()]), [original, []]);
  assert.deepEqual(await bg.evaluate(() => [mockNt.listeners.data, mockNt.unexpected]), [0, []]);
  assert.deepEqual(await snapshot(frame), {});
});

test("S14 200 data events, visibility, narrowed permissions, restart and rate limit do not churn marks or filters", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install();
  await native(frame, folderTasks);
  await seedData(frame, folderData);
  const panel = await host.openFolder("work");
  await waitText(panel, ".folder-info", "50%");
  let bg = await host.openBackground();
  await waitBadge(host, "b", simple.name);
  await waitMarks(page, { [deadline]: "🎯" });
  await native(frame, [a]);
  await collapsedFolder(panel);
  await resumeBackground(bg);
  await waitBadge(host, "b", null);
  await native(frame, folderTasks);
  await resumeBackground(bg);
  await waitBadge(host, "b", simple.name);
  await waitText(panel, ".folder-info", "50%");
  await frame.evaluate(() => Promise.all(Array.from({ length: 200 }, () => mockNt.notify())));
  await page.clock.fastForward(61_000);
  await page.waitForFunction(() => mockHost.backgroundCalls.filter(x => x === "badges.list").length === 4);
  bg = await host.openBackground();
  await page.waitForFunction(() => mockHost.backgroundCalls.filter(x => x === "badges.list").length === 5);
  assert.equal(await page.evaluate(() => mockHost.markBatches.length), 1);
  await frame.evaluate(() => mockNt.failNext("marks.set", "too_fast"));
  await frame.evaluate(goal => mockNt.seed({ "goal:g": goal }), { ...simple, due: movedDate });
  await resumeBackground(bg);
  await page.waitForFunction(() => mockHost.backgroundCalls.filter(x => x === "marks.set").length === 2);
  await bg.evaluate(() => { for (let i = 0; i < 50; i++) window.dispatchEvent(new Event("online")); });
  await page.clock.fastForward(50_000);
  await waitMarks(page, { [deadline]: "🎯" });
  assert.equal(await page.evaluate(() => mockHost.backgroundCalls.filter(x => x === "marks.set").length), 2);
  await page.clock.fastForward(12_000);
  await resumeBackground(bg);
  await waitMarks(page, { [movedDate]: "🎯" });
  assert.deepEqual(await page.evaluate(() => mockHost.markBatches.map(Object.keys)), [[deadline], [deadline, movedDate]]);
  assert.deepEqual(await panel.evaluate(async () => [mockNt.writes, await mockNt.applied(), mockNt.unexpected]), [0, [], []]);
  assert.deepEqual(await bg.evaluate(() => mockNt.unexpected), []);
});

test("S14 folder layouts: zero height, ordinary, incomplete, denied and 80 long goals", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await native(frame, folderTasks);
  await seedData(frame, folderData);
  const panel = await host.openFolder("empty");
  const empty = (s, _, where) => assert.deepEqual([s.height, s.folderRows], [0, 0], where);
  await matrix(host, panel, "unlinked folder", empty);
  await switchFolder(panel, "library");
  await waitText(panel, ".folder-info", "50%");
  await matrix(host, panel, "linked folder", (s, lang, where) => {
    assert.equal(s.folderRows, 1, where);
    assert.ok(s.height <= s.viewport / 2, where);
    assert.match(s.folderInfo, lang === "zh" ? /本文件夹关联 2 项\s*整体进度 50%/ : /2 linked in this folder\s*Overall progress 50%/, where);
  });
  await native(frame, [a]);
  await waitText(panel, ".folder-info", "Incomplete data");
  await matrix(host, panel, "partial scope", (s, lang, where) => {
    assert.match(s.folderInfo, lang === "zh" ? /数据不完整/ : /Incomplete data/, where);
    assert.doesNotMatch(s.folderInfo, /%/, where);
  });
  await native(frame, [], true);
  await collapsedFolder(panel);
  await matrix(host, panel, "folder denied", empty);
  const records = {};
  const tasks = Array.from({ length: 80 }, (_, i) => {
    const id = `p${i}`;
    records[`goal:${id}`] = { ...simple, id, status: "paused", name: `${i} ${longName}` };
    records[`link:${id}`] = { ...rowLink(id), goalId: id };
    return nativeRow(id, "ready");
  });
  await seedData(frame, records);
  await native(frame, tasks);
  await panel.waitForSelector("#folder-goal-p0");
  await matrix(host, panel, "large folder", (s, _, where) => assert.deepEqual([s.folderRows, s.scrolled], [80, true], where));
  await page.setViewportSize({ width: 320, height: 180 });
  await panel.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await panel.focus("#folder-goal-p0 [role=button]");
  await page.keyboard.press("Tab");
  assert.equal(await focus(panel), "folder-goal-p1");
  const last = panel.locator(".folder-row").last();
  await last.focus();
  await last.scrollIntoViewIfNeeded();
  assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth && scrollY > 0 &&
    document.activeElement.getBoundingClientRect().bottom <= innerHeight + 1), true);
  t.diagnostic("5 S14 folder scenes × 48 contexts and 320 × 180 at 24px");
});

const pin = { version: 1, goalId: "g", language: "zh" };
const focusRecords = { "goal:g": { ...simple, due: null }, "link:a": rowLink("a"), "link:b": rowLink("b"), "focus:card": pin };
const focusTasks = [a, { ...b, status: "ready" }];
const published = page => page.evaluate(() => mockHost.cards.get("focus"));
const cardWrites = page => page.evaluate(() => mockHost.cardWrites);
const waitPass = (page, count) => page.waitForFunction(n => mockHost.backgroundCalls.filter(x => x === "badges.list").length >= n, count);
async function minute(page) {
  const count = await page.evaluate(() => mockHost.backgroundCalls.filter(x => x === "badges.list").length);
  await page.clock.fastForward(61_000);
  await waitPass(page, count + 1);
  return published(page);
}

test("S15 off by default, cancel, save failure, keyboard selection, replacement, archive, restore, opt-out and deletion", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install();
  await host.openBackground();
  await waitPass(page, 1);
  assert.deepEqual(await cardWrites(page), []);
  await seed(frame, [normal, simple]);
  await click(frame, "goal-g");
  await act(frame, "focus-card");
  assert.match(await frame.evaluate(() => mockNt.confirms.at(-1)), /事项标题.*同步/);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await frame.evaluate(() => mockNt.failNext("set"));
  await act(frame, "focus-card", true);
  assert.equal((await snapshot(frame))["focus:card"], undefined);
  assert.equal(await minute(page), undefined);
  await frame.evaluate(() => mockNt.confirm(true));
  await click(frame, "more");
  await frame.press("#focus-card", "Enter");
  await frame.waitForSelector('#focus-card[aria-checked="true"]', { state: "attached" });
  assert.equal(await focus(frame), "more");
  assert.deepEqual((await snapshot(frame))["focus:card"], pin);
  assert.deepEqual(await cardWrites(page), []); // user action writes only the selection
  const unset = await minute(page);
  assert.equal(unset.title, simple.name);
  assert.equal(unset.text, "待设置 · 尚未关联事项");
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await focus(frame), "goal-g");
  assert.equal(await frame.innerText("#goal-g .focus-tag"), "重点目标");
  await click(frame, "goal-a");
  await frame.evaluate(() => mockNt.setContext({ language: "en" }));
  await act(frame, "focus-card", true);
  await frame.evaluate(() => mockNt.setContext({ language: "zh" }));
  const other = await minute(page);
  assert.equal(other.text, "Progress not set · No tasks linked");
  assert.equal(await page.evaluate(() => mockHost.cards.size), 1);
  await act(frame, "archive");
  assert.equal(await minute(page), undefined);
  assert.equal((await snapshot(frame))["focus:card"].goalId, "a");
  await act(frame, "restore");
  assert.deepEqual(await minute(page), other);
  await act(frame, "focus-card");
  assert.equal(await minute(page), undefined);
  await act(frame, "focus-card", true);
  const again = await minute(page);
  await act(frame, "remove", true);
  assert.equal(await minute(page), undefined);
  assert.deepEqual(await snapshot(frame), { "goal:g": simple });
  assert.deepEqual(await cardWrites(page), [unset, other, null, other, null, again, null]);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("S15 native bursts and undo use the last state, data is read-only, no changes on quiet minutes or restart", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install();
  await native(frame, focusTasks);
  await seedData(frame, focusRecords);
  const bg = await host.openBackground();
  await waitBadge(host, "a", simple.name);
  const first = await published(page);
  assert.deepEqual([first.text, first.value, first.progress], ["下一步 · 原生-b", "50%", .5]);
  const reads = () => page.evaluate(() => mockHost.backgroundCalls.filter(x => x === "data").length);
  assert.equal(await reads(), 1);
  await frame.evaluate(() => Promise.all(Array.from({ length: 200 }, () => mockNt.notify())));
  await minute(page);
  assert.equal(await reads(), 1);
  await native(frame, [a, { ...b, status: "done" }]);
  await page.evaluate(() => { for (let i = 0; i < 200; i++) mockHost.signal(i % 2 ? "changed" : "task.completed"); });
  await native(frame, [{ ...a, status: "ready" }, b]);
  await page.evaluate(() => mockHost.signal("task.updated"));
  assert.deepEqual(await cardWrites(page), [first]);
  const second = await minute(page);
  assert.deepEqual([second.value, second.text, await reads()], ["0%", "下一步 · 原生-a", 2]);
  await native(frame, focusTasks);
  await page.evaluate(() => mockHost.signal("changed"));
  assert.deepEqual(await minute(page), first);
  await bg.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  assert.equal(await bg.evaluate(() => mockNt.nativeListeners), 0);
  await native(frame, [a]);
  await page.clock.fastForward(61_000);
  assert.deepEqual(await published(page), first);
  await bg.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await waitBadge(host, "b", null);
  assert.equal(await published(page), undefined);
  await native(frame, focusTasks);
  await resumeBackground(bg);
  await waitBadge(host, "b", simple.name);
  assert.deepEqual(await bg.evaluate(() => [mockNt.nativeListeners, mockNt.listeners.data, mockNt.unexpected]), [4, 0, []]);
  await host.openBackground();
  await waitPass(page, 7);
  assert.deepEqual(await cardWrites(page), [first, second, first, null, first]);
  assert.deepEqual(await snapshot(frame), focusRecords);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
});

test("S15 rich tap hands the exact id to Goals; a text-only host opens the overview and a missing API hides opt-in", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install();
  await native(frame, focusTasks);
  await seedData(frame, { ...focusRecords, "goal:a": normal });
  await host.openBackground();
  await waitPass(page, 1);
  const card = await published(page);
  const target = await page.evaluate(html => {
    const dom = new DOMParser().parseFromString(html, "text/html");
    return { ...dom.querySelector(".step").closest("[data-open]").dataset };
  }, card.html);
  assert.deepEqual(target, { open: manifest.pages[0].id, item: simple.id });
  await frame.evaluate(item => mockNt.setContext({ item }), target.item);
  await waitScore(frame, "50%");
  assert.equal(await frame.innerText("h1"), simple.name);
  await frame.evaluate(() => mockNt.back());
  await frame.waitForSelector(".focus-tag");
  await page.evaluate(() => mockHost.cards.clear());
  await frame.evaluate(() => mockNt.failNext("cards.set", "unsupported"));
  const plain = await minute(page);
  assert.deepEqual(plain, { title: simple.name, value: "50%", progress: .5, text: "下一步 · 原生-b" });
  assert.deepEqual(await minute(page), plain);
  assert.equal((await cardWrites(page)).length, 2);
  // A legacy whole-card link has no item. The overview still identifies the chosen goal.
  await frame.evaluate(() => mockNt.setContext({ item: undefined }));
  const main = await host.reload();
  await main.waitForSelector("#goal-g .focus-tag");
  assert.equal(await main.locator(".detail").count(), 0);
  await main.evaluate(() => mockNt.cardsEnabled(false));
  await click(main, "goal-a");
  assert.equal(await main.locator("#focus-card").count(), 0);
  await click(main, "back");
  await click(main, "goal-g");
  await act(main, "focus-card"); // turning it off is always allowed
  assert.equal(await minute(page), undefined);
  await act(main, "remove", true);
  await main.evaluate(item => mockNt.setContext({ item }), target.item);
  await waitText(main, ".alert", "找不到这个目标");
  assert.equal(await main.locator(".detail").count(), 0);
});

test("S15 selection UI: long focus, large overview, lost access and short keyboard viewport", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await seedData(frame, { ...Object.fromEntries(Array.from({ length: 119 }, (_, i) => [`goal:z${i}`, { ...normal, id: `z${i}` }])),
    "goal:b": long, "focus:card": { ...pin, goalId: "b" } });
  await frame.waitForSelector(".focus-tag");
  await matrix(host, frame, "120 goals, one focus", (s, _, where) => assert.equal(s.rows, 120, where));
  assert.equal(await frame.locator(".focus-tag").count(), 1);
  await click(frame, "goal-b");
  await matrix(host, frame, "long pinned detail", (s, _, where) => assert.equal(s.text, longName, where));
  await page.setViewportSize({ width: 320, height: 180 });
  await frame.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await click(frame, "more");
  await frame.focus("#focus-card");
  await frame.locator("#focus-card").scrollIntoViewIfNeeded();
  assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector("#more-menu").scrollHeight > innerHeight &&
    document.activeElement.getBoundingClientRect().bottom <= innerHeight + 1), true);
  await page.keyboard.press("Tab");
  assert.equal(await focus(frame), "copyGoal");
  await page.keyboard.press("Escape");
  assert.equal(await focus(frame), "more");
  await frame.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await click(frame, "back");
  await native(frame, [], true);
  await seedData(frame, focusRecords);
  await click(frame, "goal-g");
  await frame.waitForSelector(".focus-hint");
  await matrix(host, frame, "pinned and denied", (s, lang, where) => assert.equal(s.percentage, lang === "zh" ? "数据不完整" : "Incomplete data", where));
  await act(frame, "focus-card");
  assert.equal(await frame.locator("#focus-card").count(), 0);
  t.diagnostic("3 S15 page scenes × 48 contexts and 320 × 180 at 24px");
});

test("S15 render published HTML with packaged CSS: compact, narrow, regular and wide cards, two languages and light/dark themes", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.install();
  await host.openBackground();
  await waitPass(page, 1);
  const injection = "<img src=x> & <b>文字</b>";
  for (const language of ["zh", "en"]) for (const kind of ["normal", "long", "unset"]) {
    const name = kind === "long" ? injection + longName : simple.name;
    const title = kind === "long" ? injection + "ContinuousText".repeat(100) : "撰写书评";
    await native(frame, [a, { ...focusTasks[1], title }]);
    const records = kind === "unset" ? { "goal:g": { ...normal, id: "g" } } : { ...focusRecords, "goal:g": { ...simple, name } };
    await seedData(frame, { ...records, "focus:card": { ...pin, language } });
    const card = await minute(page);
    assert.equal(card.value, kind === "unset" ? undefined : "50%");
    assert.ok(card.text.includes(kind === "unset" ? (language === "zh" ? "未设置进度" : "Progress not set") :
      kind === "long" ? injection : title));
    for (const [width, height] of [[144, 84], [154, 156], [320, 144], [520, 230]]) {
      await page.setViewportSize({ width, height });
      await frame.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
      const failures = await frame.evaluate(({ card, css, language, kind }) => {
        // The simulated host, not the plugin, renders the synced payload in a shadow root.
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;inset:12px;container-type:inline-size;background:var(--nt-group)";
        if (innerWidth >= 500) box.style.bottom = "auto";
        document.body.append(box);
        const root = box.attachShadow({ mode: "open" });
        root.innerHTML = `<style>${css}</style>${card.html}`;
        const find = selector => root.querySelector(selector);
        const problems = [];
        for (const base of ["default", "plain", "paper", "glass"]) for (const dark of [false, true]) {
          mockNt.setContext({ language, theme: { base, dark } });
          const rect = box.getBoundingClientRect();
          const expect = (condition, label) => { if (!condition) problems.push(`${base}/${dark}: ${label}`); };
          expect(!find("img, script, a") && root.querySelectorAll("b").length === 1, "unsafe DOM");
          expect(find(".eyebrow").textContent === (language === "zh" ? "重点目标" : "Focus goal"), "language");
          expect(getComputedStyle(find("b")).color === (dark ? "rgb(171, 202, 255)" : "rgb(40, 91, 160)"), "theme");
          expect(box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight + 1 && rect.height >= 44, "bounds");
          for (const selector of ["strong", "b", ".step"]) {
            const node = find(selector), r = node.getBoundingClientRect();
            expect(r.height >= 14 && r.width > 20 && r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1 &&
              r.left >= rect.left - 1 && r.right <= rect.right + 1 && node.scrollHeight <= node.clientHeight + 1, selector);
            if (node.scrollWidth > node.clientWidth) expect(getComputedStyle(node).textOverflow === "ellipsis", "ellipsis");
          }
          if (kind !== "unset") {
            expect(find("b").scrollWidth <= find("b").clientWidth && find("b").textContent === "50%", "score");
            expect(Math.abs(find(".rail div").getBoundingClientRect().width * 2 - rect.width) < 1, "bar");
          } else expect(!find(".rail"), "false progress");
          if (kind === "long") expect(find("strong").textContent.startsWith("<img src=x>") &&
            find(".step").textContent.includes("<b>文字</b>"), "text");
          const stacked = innerWidth < 200 && innerHeight > 110;
          expect(getComputedStyle(find(".headline")).flexDirection === (stacked ? "column" : "row"), "layout");
        }
        box.remove();
        return problems;
      }, { card, css: cardCss, language, kind });
      assert.deepEqual(failures, [], `${kind} ${language} ${width}×${height}`);
    }
  }
  t.diagnostic("3 card contents × 4 widget sizes × 2 languages × 4 simulated themes × light/dark = 192");
});

async function historyDays(frame) {
  if (await frame.isVisible("#history-days-toggle[aria-expanded=false]")) await click(frame, "history-days-toggle");
  assert.equal(await frame.isVisible("#history-days"), true);
  return frame.locator(".history-day:visible time").allTextContents();
}
const historyText = frame => frame.innerText("#history-body");
const historyValue = (frame, text) => waitText(frame, ".history-value", text);

test("S16 real entry forms: backdate, correct, undo, restore and change target without rewriting the running total", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  await seedData(frame, { "goal:q": reading });
  await click(frame, "goal-q");
  assert.equal(await frame.isVisible("#history-body"), false);
  await frame.press("#history-toggle", "Enter");
  await waitText(frame, ".history-empty", "无可用记录");
  assert.equal(await frame.locator(".history svg").count(), 0);
  for (const [amount, date, time] of [[90, "2027-01-02", "10:00"], [60, "2026-12-26", "09:00"], [15, "2027-01-02", "08:00"]]) {
    const form = await logForm(host);
    await fillEntry(form, amount, date, time, "<img src=none> 读书");
    await saveEntry(host, form);
  }
  await historyValue(frame, "165 页");
  assert.deepEqual(await historyDays(frame), ["2027-01-02", "2026-12-26"]);
  await click(frame, "history-range-7");
  assert.deepEqual(await historyDays(frame), ["2027-01-02"]);
  assert.match(await historyText(frame), /165 页[\s\S]*当日增加 \+105 页/);
  await click(frame, "history-2027-01-02");
  assert.equal(await frame.locator(".history-source").count(), 2);
  assert.match(await frame.innerText(".history-sources"), /10:00 · \+90 页[\s\S]*<img src=none>[\s\S]*08:00 · \+15/);
  assert.equal(await frame.locator(".history img").count(), 0);
  const id = (await entryRows(frame)).find(row => row.value === 90).id;
  const change = await logForm(host, `editEntry-${id}`);
  await fillEntry(change, 75, "2026-12-31", "11:00", "修订");
  await saveEntry(host, change);
  await historyValue(frame, "150 页");
  assert.deepEqual(await historyDays(frame), ["2027-01-02", "2026-12-31"]);
  await click(frame, "history-2026-12-31");
  assert.ok((await frame.innerText(".history-sources")).includes(id));
  await act(frame, `undoEntry-${id}`);
  await historyValue(frame, "75 页");
  assert.deepEqual(await historyDays(frame), ["2027-01-02"]);
  await act(frame, `restoreEntry-${id}`);
  await historyValue(frame, "150 页");
  const before = await historyText(frame);
  const form = await open(host, "edit");
  await form.fill("#target", "600");
  await form.evaluate(() => mockNt.confirm(true));
  await saveForm(host, form);
  await waitScore(frame, "25%");
  assert.equal(await historyText(frame), before);
  assert.doesNotMatch(before, /%/);
  assert.deepEqual(Object.keys(await snapshot(frame)).map(k => k.split(":")[0]).sort(), ["entry", "entry", "entry", "goal"]);
  await frame.evaluate(() => mockNt.back());
  assert.equal(await focus(frame), "goal-q");
});

test("S16 result picker separates units, local readings, manual milestones and configuration changes", async t => {
  const data = weightData(undefined, [60, 75, 30]);
  data["result:h:b"] = { ...weigh, id: "b", order: 1 };
  data["entry:h:b"].kind = "latest";
  data["entry:h:old"] = { ...data["entry:h:b"], id: "old", day: "2026-12-31", at: Date.parse("2026-12-31T01:00Z"), value: 78 };
  data["result:h:c"] = { ...flag, id: "c", order: 2 };
  delete data["entry:h:c"];
  const host = await weightedHost(t, data);
  const { frame } = host;
  await click(frame, "history-toggle");
  await historyValue(frame, "60 页");
  await frame.selectOption("#history-series", "b");
  await historyValue(frame, "75 kg");
  await click(frame, "history-days-toggle");
  assert.match(await historyText(frame), /当日最新值[\s\S]*78 kg/);
  assert.doesNotMatch(await historyText(frame), /页|%|累计量|累计数量/);
  await click(frame, "history-2027-01-02");
  assert.match(await frame.innerText(".history-source"), /当日最新/);
  await act(frame, "undoEntry-b");
  await historyValue(frame, "78 kg");
  await act(frame, "restoreEntry-b");
  await historyValue(frame, "75 kg");
  const before = await historyText(frame);
  const form = await weightWindow(host);
  await fillWeights(form, [60, 30, 10]);
  await closeWeights(host, form);
  await waitScore(frame, "51%");
  assert.equal(await historyText(frame), before);
  await frame.selectOption("#history-series", "c");
  await waitText(frame, ".history-empty", "无可用记录");
  await act(frame, "toggle-c");
  await historyValue(frame, "已手动完成");
  assert.deepEqual(await historyDays(frame), ["2027-01-03"]);
  await act(frame, "toggle-c");
  await waitText(frame, ".history-empty", "无可用记录");
  await frame.selectOption("#history-series", "a");
  assert.equal(await focus(frame), "history-series");
  await historyValue(frame, "60 页");
});

test("S16 repeat history uses done days and source identity, recomputes on host undo and scope recovery, not frozen percentages", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const rows = [completedOn("2026-12-31"), completedOn("2027-01-01", 1), completedOn("2027-01-01", 2)];
  await native(frame, [{ ...repeated, completions: 888, title: "步行·私密" }]);
  await completions(frame, [...rows, rows[0], { ...completedOn("2027-01-02", 3), deleted: true }]);
  await seedData(frame, { "goal:g": { ...simple, progress: weekCount }, "link:r": rowLink("r") });
  await click(frame, "goal-g");
  await click(frame, "history-toggle");
  await historyValue(frame, "3 次");
  assert.deepEqual(await historyDays(frame), ["2027-01-01", "2026-12-31"]);
  await click(frame, "history-2027-01-01");
  assert.match(await historyText(frame), /步行·私密[\s\S]*排期 2026-12-06 · 序号 2[\s\S]*序号 3/);
  await completions(frame, [rows[0], { ...rows[1], deleted: true }, { ...rows[2], done: "2027-01-02" }]);
  await historyValue(frame, "2 次");
  assert.deepEqual(await historyDays(frame), ["2027-01-02", "2026-12-31"]);
  await native(frame, [], true);
  await waitText(frame, ".history-empty", "无可用记录");
  assert.doesNotMatch(await historyText(frame), /步行·私密|2027-01-02/);
  await frame.evaluate(() => mockNt.failNext("data", "forbidden"));
  await click(frame, "retry");
  await native(frame, [repeated]);
  await historyValue(frame, "2 次");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  await act(frame, "archive");
  await waitScore(frame, "7%");
  await completions(frame, []);
  await waitText(frame, ".history-empty", "无可用记录");
  await waitScore(frame, "7%");
  assert.match(await historyText(frame), /冻结的摘要/);
  await act(frame, "restore");
  await waitScore(frame, "0%");
  await completions(frame, rows);
  await historyValue(frame, "3 次");
  assert.deepEqual(Object.keys(await snapshot(frame)).sort(), ["goal:g", "link:r"]);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("S16 midnight across a month and zone switch use only dated one-off completions, no synthetic snapshots", async t => {
  const host = await paceHost(t, true);
  const { frame, page } = host;
  const old = { ...a, done_at: Date.parse("2027-01-24T16:30Z") };
  await native(frame, [old, { ...b, status: "done", done_at: null }]);
  await seedData(frame, { "goal:g": simple, "link:a": rowLink("a"), "link:b": rowLink("b") });
  await click(frame, "goal-g");
  await click(frame, "history-toggle");
  await click(frame, "history-range-7");
  assert.deepEqual(await historyDays(frame), ["2027-01-25"]);
  await page.clock.fastForward(70_000);
  await waitText(frame, ".history-empty", "无可用记录");
  await click(frame, "history-range-all");
  assert.deepEqual(await historyDays(frame), ["2027-01-25"]);
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "America/Los_Angeles" }));
  await frame.waitForSelector("#history-2027-01-24");
  await click(frame, "history-2027-01-24");
  assert.match(await historyText(frame), /08:30 · 原生-a/);
  await native(frame, [{ ...old, status: "ready" }, b]);
  await waitText(frame, ".history-empty", "无可用记录");
  await frame.evaluate(() => Promise.all(Array.from({ length: 100 }, () => mockNt.notify())));
  await frame.waitForSelector("#history-range-all[selected] button[aria-pressed=true]");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
});

test("S16 long completion histories use bounded chart paths, seven daily rows and eight sources per page", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const rows = Array.from({ length: 20000 }, (_, i) => completedOn(
    new Date(Date.UTC(2027, 0, 3 - i % 1000)).toISOString().slice(0, 10), i));
  await native(frame, [repeated]);
  await completions(frame, rows);
  await seedData(frame, { "goal:g": { ...simple, progress: { ...weekCount, by: "days" } }, "link:r": rowLink("r") });
  await click(frame, "goal-g");
  await waitScore(frame, "100%");
  const elapsed = await frame.evaluate(() => {
    const start = performance.now();
    for (const id of ["history-toggle", "history-range-all", "history-days-toggle", "history-2027-01-03"]) document.getElementById(id).click();
    document.getElementById("history-body").getBoundingClientRect();
    return performance.now() - start;
  });
  t.diagnostic(`20,000 completions · open, switch range, expand and layout after board load: ${elapsed.toFixed(1)} ms`);
  assert.ok(elapsed < 3000);
  await historyValue(frame, "1000 天");
  assert.equal((await historyDays(frame)).length, 7);
  assert.equal(await frame.locator(".history-source").count(), 8);
  assert.match(await historyText(frame), /20 条来源/);
  assert.ok((await frame.getAttribute(".history-dots", "d")).split("M").length <= 403);
  await click(frame, "sources-next");
  await click(frame, "sources-next");
  assert.equal(await frame.locator(".history-source").count(), 4);
  await click(frame, "history-next");
  assert.equal((await historyDays(frame))[0], "2026-12-27");
  assert.equal(await focus(frame), "history-2026-12-27");
  await click(frame, "history-prev");
  await click(frame, "history-range-90");
  await historyValue(frame, "90 天");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
});

test("S16 layout: empty, ordinary, long mixed results, many dates and denied data; short viewport and keyboard", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await seedData(frame, { "goal:q": reading });
  await click(frame, "goal-q");
  await click(frame, "history-toggle");
  const check = (s, lang, where) => assert.equal(s.scrolled, true, where);
  await matrix(host, frame, "empty history", () => {});
  await click(frame, "back");
  const records = weightData();
  await seedData(frame, records);
  await click(frame, "goal-h");
  await click(frame, "history-toggle");
  await click(frame, "history-days-toggle");
  await click(frame, "history-2027-01-02");
  await matrix(host, frame, "ordinary history", check);
  records["result:h:a"].title = longName;
  records["result:h:a"].progress.unit = "Kilometres".repeat(12);
  records["entry:h:a"].note = "test".repeat(30);
  await seedData(frame, records);
  await waitText(frame, ".history-note", "test");
  await matrix(host, frame, "long history", check);
  await click(frame, "back");
  await native(frame, [{ ...repeated, title: longName }]);
  await completions(frame, Array.from({ length: 240 }, (_, n) => completedOn(`2026-12-${String(n % 20 + 10).padStart(2, "0")}`, n)));
  await seedData(frame, { "goal:g": { ...simple, progress: weekCount }, "link:r": rowLink("r") });
  await click(frame, "goal-g");
  await click(frame, "history-toggle");
  await click(frame, "history-days-toggle");
  await click(frame, "history-2026-12-29");
  await matrix(host, frame, "many dated sources", check);
  await page.setViewportSize({ width: 320, height: 180 });
  await frame.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await frame.focus("#history-range-7 button");
  await page.keyboard.press("Tab");
  assert.equal(await focus(frame), "history-range-30");
  await frame.press("#history-range-30 button", "Enter");
  await frame.press("#history-2026-12-29", "Enter");
  await frame.locator("#sources-next").scrollIntoViewIfNeeded();
  assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth && scrollY > 0 &&
    document.getElementById("sources-next").getBoundingClientRect().bottom <= innerHeight + 1), true);
  await frame.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await native(frame, [], true);
  await frame.waitForSelector(".history-empty");
  await matrix(host, frame, "denied history", () => {});
  assert.equal(await frame.locator(".history-source, .history-day, .history-plot").count(), 0);
  t.diagnostic("5 S16 scenes × 48 contexts; 320 × 180 at 24px; Tab/Enter and scrolling");
});

const reviewWeek = { unit: "week", from: "2026-12-28", to: "2027-01-03" };
const reviewKey = `review:week:${reviewWeek.from}`;
const weeklyNote = { version: 1, note: '复盘：读完第一章，"继续"。\n<文字>', step: "下一步：写摘要" };
function logRow(id, day, value, fields = {}) {
  return { version: 1, id, goalId: "q", resultId: null, kind: "sum", value, day, time: "09:00",
    at: Date.parse(`${day}T01:00Z`), createdAt: 120, updatedAt: 120, note: "不导出备注", revoked: false, ...fields };
}
function reviewData() {
  const result = { goalId: "h", resultId: "weigh", kind: "latest" };
  return { ...metrics, "entry:q:early": logRow("early", "2026-12-27", 200), "entry:q:x": logRow("x", "2026-12-31", 60),
    "entry:q:y": logRow("y", "2027-01-02", 15), "entry:q:revoked": logRow("revoked", "2027-01-02", 123, { revoked: true }),
    "entry:h:w": logRow("w", "2026-12-30", 78, result), "entry:h:z": logRow("z", "2027-01-02", 75, result),
    "entry:h:a": logRow("a", "2027-01-02", 76, result) };
}
async function openReview(host, panel) {
  await click(panel ?? await host.openDone(), "open-review");
  const form = await host.openReview();
  await waitText(form, "#review-range", reviewWeek.from);
  return form;
}
async function checkPeriod(form, from, to) {
  await waitText(form, "#review-range", from);
  await waitText(form, "#review-range", to);
}
async function prepareReview(form, scope) {
  await openExport(form);
  await form.selectOption("#review-export-scope", scope);
  await form.evaluate(() => mockNt.confirm(true));
  await click(form, "review-export");
  await form.waitForSelector("#review-download button:enabled");
}
async function openExport(form) {
  if (!await form.locator("#review-export-details").evaluate(details => details.open)) {
    await form.click("#review-export-details > summary");
  }
}
async function downloadReview(host, form) {
  const n = await host.page.evaluate(() => mockHost.saves.length);
  await click(form, "review-download");
  await waitText(form, "#review-message", "已请求系统保存");
  const files = await host.page.evaluate(async () => Promise.all(mockHost.saves.map(async ({ file, name }) =>
    ({ name, type: file.type, text: await file.text() }))));
  assert.equal(files.length, n + 1);
  assert.match(files[n].name, /\.json$/);
  assert.match(files[n].type, /^application\/json/);
  const json = JSON.parse(files[n].text);
  assert.equal(json.version, 1);
  assert.equal(json.pluginVersion, manifest.version);
  assert.ok(json.timeZone && json.basis && Array.isArray(json.missing));
  // The SDK reports void even if the user dismisses the native save sheet.
  assert.doesNotMatch(await form.innerText("#review-message"), /保存成功|已保存|已导出|导出成功/);
  assert.deepEqual(await form.evaluate(() => [mockNt.toasts, mockNt.unexpected]), [[], []]);
  return json;
}

test("S17 Done opens an empty review; calendar week crosses years, months and years navigate, empty export parses", async t => {
  const host = await periodHost(t);
  const form = await openReview(host);
  await checkPeriod(form, reviewWeek.from, reviewWeek.to);
  await waitText(form, "#review", "无可用记录");
  assert.match(await form.innerText("#review-stats"), /有记录\s*0[\s\S]*确认达成\s*0[\s\S]*当前停滞\s*0/);
  assert.equal(await form.inputValue("#review-export-scope"), "");
  assert.equal(await form.isDisabled("#review-export button"), true);
  await click(form, "review-prev");
  await checkPeriod(form, "2026-12-21", "2026-12-27");
  await click(form, "review-next");
  await checkPeriod(form, reviewWeek.from, reviewWeek.to);
  await click(form, "review-prev");
  await checkPeriod(form, "2026-12-21", "2026-12-27");
  await click(form, "review-current");
  await click(form, "review-month");
  await checkPeriod(form, "2027-01-01", "2027-01-31");
  await form.evaluate(() => mockNt.pickDate("2024-02-15"));
  await click(form, "review-date");
  await checkPeriod(form, "2024-02-01", "2024-02-29");
  await click(form, "review-year");
  await checkPeriod(form, "2024-01-01", "2024-12-31");
  await click(form, "review-current");
  await checkPeriod(form, "2027-01-01", "2027-12-31");
  await click(form, "review-week");
  await checkPeriod(form, reviewWeek.from, reviewWeek.to);
  await prepareReview(form, "all");
  const json = await downloadReview(host, form);
  assert.deepEqual(json.goals, []);
  assert.equal(json.timeZone, "Asia/Shanghai");
  assert.deepEqual(json.period, reviewWeek);
  assert.deepEqual(await snapshot(form), {});
  await click(form, "review-close");
  await host.page.waitForFunction(() => !mockHost.editor);
});

test("S17 period amounts follow the S16 timeline, not running totals; latest, corrections, revocation, completion and stall", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const data = reviewData();
  const idle = createGoal("idle", { ...reading, name: "旧进度" }, 100);
  const finished = completeGoal(createGoal("finished", { ...reading, name: "已交书稿" }, 100), [],
    Date.parse("2026-12-31T16:01Z"), { root: { entries: [logRow("f", "2026-12-31", 300)] } });
  await seedData(frame, { ...data, "goal:idle": idle, "entry:idle:last": logRow("last", "2026-12-25", 10, { goalId: "idle" }),
    "goal:finished": transition(finished, "archive", Date.parse("2027-01-02T00:00Z")) });
  await click(frame, "goal-q");
  await click(frame, "history-toggle");
  await click(frame, "history-range-7");
  await historyValue(frame, "275 页");
  assert.deepEqual(await historyDays(frame), ["2027-01-02", "2026-12-31"]);
  const form = await openReview(host);
  const assertSame = async expected => {
    await waitText(form, "#review-goals", `+${expected} 页`);
    const deltas = await frame.locator(".history-number .basis").allTextContents();
    assert.equal(deltas.reduce((sum, text) => sum + Number(text.match(/\+(\d+)/)[1]), 0), expected);
  };
  await assertSame(75);
  await waitText(form, "#review-goals", "75 kg");
  const stats = await form.innerText("#review-stats");
  assert.match(stats, /确认达成\s*1/);
  assert.match(stats, /当前停滞\s*1/);
  assert.doesNotMatch(await form.innerText("#review-goals"), /275 页|76 kg/);
  const corrected = logRow("x", "2027-01-02", 10);
  await frame.evaluate(row => mockNt.seed({ "entry:q:x": row }), corrected);
  await historyValue(frame, "225 页");
  await assertSame(25);
  await frame.evaluate(row => mockNt.seed({ "entry:q:x": { ...row, revoked: true } }), corrected);
  await historyValue(frame, "215 页");
  await assertSame(15);
  await click(form, "review-month");
  await checkPeriod(form, "2027-01-01", "2027-01-31");
  await waitText(form, "#review-goals", "+15 页");
  await click(form, "review-prev");
  await checkPeriod(form, "2026-12-01", "2026-12-31");
  await waitText(form, "#review-goals", "+200 页");
  assert.match(await form.innerText("#review-stats"), /确认达成\s*0/);
  assert.equal(await form.evaluate(() => mockNt.writes), 0);
});

test("S17 notes and next steps survive failed save and reload; dirty back, switching, remote conflict and clear stay scoped", async t => {
  const host = await periodHost(t);
  const panel = await host.openDone();
  let form = await openReview(host, panel);
  await form.fill("#review-note", weeklyNote.note);
  await form.fill("#review-step", weeklyNote.step);
  await click(form, "review-month"); // default confirmation: cancel discarding
  await checkPeriod(form, reviewWeek.from, reviewWeek.to);
  assert.equal(await form.evaluate(() => mockNt.back()), true);
  await form.waitForFunction(() => mockNt.confirms.length >= 2);
  assert.equal(await form.inputValue("#review-step"), weeklyNote.step);
  await form.evaluate(() => mockNt.failNext("set"));
  await click(form, "review-save");
  await form.waitForFunction(() => document.getElementById("review-message").textContent.trim() && !document.getElementById("review-save").hasAttribute("disabled"));
  assert.deepEqual(await snapshot(form), {});
  assert.equal(await form.inputValue("#review-note"), weeklyNote.note);
  await click(form, "review-save");
  await waitText(form, "#review-message", "复盘已保存");
  assert.deepEqual(await snapshot(form), { [reviewKey]: weeklyNote });
  await click(form, "review-close");
  await host.page.waitForFunction(() => !mockHost.editor);
  form = await openReview(host, panel);
  await form.waitForFunction(text => document.querySelector("#review-note").value === text, weeklyNote.note);
  await click(form, "review-month");
  await checkPeriod(form, "2027-01-01", "2027-01-31");
  assert.equal(await form.inputValue("#review-note"), "");
  await click(form, "review-week");
  await form.waitForFunction(text => document.querySelector("#review-step").value === text, weeklyNote.step);
  await form.fill("#review-note", "本机未保存");
  const remote = { ...weeklyNote, note: "其他设备修改" };
  await host.frame.evaluate(data => mockNt.seed(data), { [reviewKey]: remote });
  await waitText(form, "#review-message", "已更改");
  assert.equal(await form.inputValue("#review-note"), "本机未保存");
  assert.deepEqual(await snapshot(form), { [reviewKey]: remote });
  await form.evaluate(() => mockNt.confirm(true));
  await click(form, "review-reload");
  await form.waitForFunction(text => document.querySelector("#review-note").value === text, remote.note);
  await form.fill("#review-note", "");
  await form.fill("#review-step", "");
  await form.evaluate(() => mockNt.confirm(true));
  await click(form, "review-save");
  await form.waitForFunction(() => mockNt.writes === 2);
  assert.deepEqual(await snapshot(form), {});
  assert.deepEqual(await form.evaluate(() => mockNt.applied()), []);
});

const privateRepeat = { ...repeated, id: "private-repeat", title: "严禁导出原生标题" };
async function reviewWithCompletions(host) {
  const { frame } = host;
  await native(frame, [privateRepeat, nativeRow("unlinked", "ready")]);
  const first = completedOn("2026-12-31", 1, privateRepeat.id);
  await completions(frame, [first, first, completedOn("2027-01-01", 2, privateRepeat.id),
    completedOn("2027-01-01", 3, privateRepeat.id), { ...completedOn("2027-01-02", 4, privateRepeat.id), deleted: true },
    completedOn("2026-12-27", 5, privateRepeat.id), completedOn("2027-01-03", 6, "unlinked")]);
  const data = { ...reviewData(), [reviewKey]: weeklyNote, "review:month:2027-01-01": { ...weeklyNote, note: "另一个期间" },
    "goal:g": { ...simple, name: "计次项目", progress: weekCount }, "link:private-repeat": rowLink(privateRepeat.id),
    "goal:outside": { ...reading, id: "outside", name: "无本期记录的目标" },
    "entry:outside:o": logRow("o", "2026-12-01", 10, { goalId: "outside" }) };
  await seedData(frame, data);
  const form = await openReview(host);
  await waitText(form, "#review-goals", "3 次");
  return { form, data };
}

test("S17 export round-trips only the selected goals and dates; no earlier totals, private IDs, source notes or unrelated content", async t => {
  const host = await periodHost(t);
  const { form, data } = await reviewWithCompletions(host);
  await prepareReview(form, "all");
  const all = await downloadReview(host, form);
  assert.deepEqual(all.period, reviewWeek);
  assert.deepEqual(all.review, { note: weeklyNote.note, step: weeklyNote.step });
  assert.deepEqual(all.missing, []);
  assert.deepEqual(all.goals.map(g => g.id).sort(), ["g", "h", "q"]);
  const series = id => all.goals.find(g => g.id === id).series[0];
  assert.deepEqual(series("q").days, [{ day: "2026-12-31", value: 60 }, { day: "2027-01-02", value: 15 }]);
  assert.deepEqual(series("h").days, [{ day: "2026-12-30", value: 78 }, { day: "2027-01-02", value: 75 }]);
  assert.deepEqual(series("g").days, [{ day: "2026-12-31", value: 1 }, { day: "2027-01-01", value: 2 }]);
  assert.deepEqual(["q", "h", "g"].map(id => [series(id).kind, series(id).value]), [["sum", 75], ["latest", 75], ["frequency", 3]]);
  assert.doesNotMatch(JSON.stringify(all), /2026-12-27|2026-12-06|不导出备注|不应复制|无本期记录的目标|另一个期间|private-repeat|严禁导出|unlinked|275|200|123/);
  await prepareReview(form, "goal:q");
  const scoped = await downloadReview(host, form);
  assert.deepEqual(scoped.goals, all.goals.filter(g => g.id === "q"));
  assert.equal(scoped.scope, "goal:q");
  assert.equal(Object.hasOwn(scoped, "review"), false);
  assert.doesNotMatch(JSON.stringify(scoped), /第一章|写摘要|出版计划|计次项目|体重|不导出备注/);
  await click(form, "review-month");
  await checkPeriod(form, "2027-01-01", "2027-01-31");
  await prepareReview(form, "goal:q");
  const month = await downloadReview(host, form);
  assert.equal(month.period.unit, "month");
  assert.deepEqual(month.goals[0].series[0].days, [{ day: "2027-01-02", value: 15 }]);
  assert.equal(month.goals[0].series[0].value, 15);
  assert.deepEqual(await snapshot(form), data);
  assert.equal(await form.evaluate(() => mockNt.writes), 0);
});

test("S17 scoped access loss before and after preparation invalidates export; recovery, host undo and distinct days match history", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  const { form, data } = await reviewWithCompletions(host);
  await openExport(form);
  await form.selectOption("#review-export-scope", "goal:g");
  await page.evaluate(() => mockHost.restrictSilently());
  await form.evaluate(() => mockNt.confirm(true));
  await click(form, "review-export");
  await waitText(form, "#review-message", "数据或范围已变化");
  assert.equal(await form.isVisible("#review-download"), false);
  // The stale warning is immediate. The disabled scope is rebuilt only after
  // the separate read of the restricted board and its period note completes.
  await form.waitForSelector("#review-export-scope:enabled");
  assert.equal(await form.inputValue("#review-export-scope"), "");
  assert.equal(await form.isVisible("#review-download"), false);
  assert.equal(await form.locator('#review-export-scope option[value="goal:g"]').count(), 0);
  await native(frame, [privateRepeat]);
  await waitText(form, "#review-goals", "3 次");
  await prepareReview(form, "all");
  await native(frame, [], true);
  await form.waitForFunction(() => !document.querySelector("#review-download:not([disabled],[hidden])") && !document.querySelector("#review-goals").textContent.includes("3 次"));
  assert.equal(await page.evaluate(() => mockHost.saves.length), 0);
  await waitText(form, "#review-goals", "+75 页");
  await prepareReview(form, "all");
  const denied = await downloadReview(host, form);
  assert.ok(denied.missing.includes("host_unavailable") && denied.missing.includes("incomplete_sources"));
  assert.deepEqual(denied.goals.map(g => g.id).sort(), ["h", "q"]);
  assert.doesNotMatch(JSON.stringify(denied), /private-repeat|严禁导出|计次项目/);
  await native(frame, [privateRepeat]);
  await waitText(form, "#review-goals", "3 次");
  await completions(frame, [completedOn("2027-01-03", 2, privateRepeat.id), completedOn("2027-01-03", 3, privateRepeat.id)]);
  await waitText(form, "#review-goals", "2 次");
  await frame.evaluate(goal => mockNt.seed({ "goal:g": goal }), { ...data["goal:g"], progress: { ...weekCount, by: "days" } });
  await waitText(form, "#review-goals", "1 天");
  await prepareReview(form, "goal:g");
  const days = await downloadReview(host, form);
  assert.deepEqual(days.goals[0].series[0].days, [{ day: "2027-01-03", value: 1 }]);
  await click(form, "review-close");
  await page.waitForFunction(() => !mockHost.editor);
  await host.closeDone();
  await click(frame, "goal-g");
  await click(frame, "history-toggle");
  await click(frame, "history-range-7");
  await historyValue(frame, "1 天");
  assert.deepEqual(await historyDays(frame), ["2027-01-03"]);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
});

test("S17 cancelled confirmation, stale scope, period or draft, rejected save and void response never report success", async t => {
  const host = await periodHost(t);
  await seedData(host.frame, reviewData());
  const form = await openReview(host);
  await openExport(form);
  await form.selectOption("#review-export-scope", "all");
  await click(form, "review-export");
  await waitText(form, "#review-message", "已取消导出");
  assert.equal(await form.isVisible("#review-download"), false);
  await prepareReview(form, "all");
  await form.selectOption("#review-export-scope", "goal:q");
  assert.equal(await form.isVisible("#review-download"), false);
  await prepareReview(form, "goal:q");
  await click(form, "review-month");
  await checkPeriod(form, "2027-01-01", "2027-01-31");
  assert.equal(await form.isVisible("#review-download"), false);
  await prepareReview(form, "all");
  await form.fill("#review-note", "未保存草稿");
  assert.equal(await form.isVisible("#review-download"), false);
  await form.fill("#review-note", "");
  await prepareReview(form, "all");
  await form.evaluate(() => mockNt.failNext("files.save", "forbidden"));
  await click(form, "review-download");
  await waitText(form, "#review-message", "保存未确认");
  assert.equal(await host.page.evaluate(() => mockHost.saves.length), 0);
  await prepareReview(form, "all");
  await downloadReview(host, form);
  assert.deepEqual(await form.evaluate(() => mockNt.applied()), []);
});

test("S17 Sunday boundary retains the draft through read failure; moving to a new week never copies notes or stale downloads", async t => {
  const host = await periodHost(t);
  const { page, frame } = host;
  await seedData(frame, reviewData());
  const form = await openReview(host);
  const reading = form.locator("#review-goals summary").filter({ hasText: "+75 页" });
  await reading.press("Enter");
  const points = form.locator("#review-goals details[open] li");
  await points.first().waitFor();
  assert.deepEqual(await points.allTextContents(), ["2026-12-31+60 页", "2027-01-02+15 页"]);
  await prepareReview(form, "all");
  await page.clock.setFixedTime(new Date("2027-01-03T05:31:01Z"));
  await click(form, "review-download");
  await waitText(form, "#review-message", "数据或范围已变化");
  assert.equal(await page.evaluate(() => mockHost.saves.length), 0);
  await form.fill("#review-step", "跨周草稿");
  await form.evaluate(() => mockNt.failNext("keys"));
  // A broad data notification would also wake the underlying Goals page and
  // let it consume the host's one-shot failure instead of this dialog.
  await form.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await waitText(form, "#review-warning", "操作失败");
  await frame.evaluate(() => mockNt.prefs({ week_start: "sunday", fixed_time_zone: "Asia/Shanghai" }));
  await checkPeriod(form, reviewWeek.from, reviewWeek.to);
  assert.equal(await form.inputValue("#review-step"), "跨周草稿");
  await click(form, "review-save");
  await form.waitForFunction(() => mockNt.writes === 1);
  await click(form, "review-current");
  await checkPeriod(form, "2027-01-03", "2027-01-09");
  assert.equal(await form.inputValue("#review-step"), "");
  assert.equal((await snapshot(form))[reviewKey].step, "跨周草稿");
  assert.equal((await snapshot(form))["review:week:2027-01-03"], undefined);
  await prepareReview(form, "all");
  const fresh = await downloadReview(host, form);
  assert.equal(fresh.weekStart, "sunday");
  assert.equal(fresh.review, undefined);
  assert.deepEqual(fresh.goals, []);
});

test("S17 layouts: Done entry, empty review, normal results, long notes and many goals, restricted scope and keyboard", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  const panel = await host.openDone();
  await panel.waitForSelector("#open-review");
  await matrix(host, panel, "review entry on Done", () => {});
  await panel.press("#open-review [role=button]", "Enter");
  const form = await host.openReview();
  await checkPeriod(form, reviewWeek.from, reviewWeek.to);
  await matrix(host, form, "empty review", () => {});
  await seedData(frame, reviewData());
  await waitText(form, "#review-goals", reading.name);
  await matrix(host, form, "ordinary review", () => {});
  const many = { [reviewKey]: { version: 1, note: "中abcdefghz".repeat(40), step: "a".repeat(200) } };
  for (let i = 0; i < 90; i++) {
    const id = `long${i}`;
    many[`goal:${id}`] = { ...reading, id, name: `${longName}${i}`, progress: { ...pageMode, unit: "Kilometres".repeat(12) } };
    many[`entry:${id}:x`] = logRow("x", "2027-01-02", 10, { goalId: id });
  }
  await seedData(frame, many);
  await waitText(form, "#review-goals", longName);
  await form.waitForFunction(() => document.querySelector("#review-note").value.length === 400);
  await matrix(host, form, "long review and 90 goals", (s, _, where) => assert.equal(s.scrolled, true, where));
  await page.setViewportSize({ width: 320, height: 180 });
  await form.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await form.press("#review-note", "Tab");
  assert.equal(await focus(form), "review-step");
  await openExport(form);
  assert.equal(await form.isVisible("#review-export-scope"), true);
  await form.locator("#review-export-scope").scrollIntoViewIfNeeded();
  const keyboardLayout = await form.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    scrolled: scrollY > 0,
    scopeBottom: document.querySelector("#review-export-scope").getBoundingClientRect().bottom,
    height: innerHeight,
    outside: [...document.querySelectorAll("#review *")].filter(node => node.getBoundingClientRect().right > innerWidth + 1)
      .slice(0, 6).map(node => node.id || node.className || node.tagName),
  }));
  assert.ok(keyboardLayout.overflow <= 0 && keyboardLayout.scrolled && keyboardLayout.scopeBottom <= keyboardLayout.height + 1,
    JSON.stringify(keyboardLayout));
  await form.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await native(frame, [], true);
  await seedData(frame, { ...reviewData(), "goal:g": simple, "link:a": rowLink("a") });
  await waitText(form, "#review-goals", reading.name);
  await matrix(host, form, "restricted review", () => {});
  assert.equal(await form.evaluate(() => mockNt.writes), 0);
  t.diagnostic("5 S17 scenes × 48 contexts; Enter, Tab and scrolling at 320 × 180 / 24px");
});

test("UX01 name only, optional dates and collapsed settings round trip, 300 pages from zero", async t => {
  const host = await start(t);
  const { frame } = host;
  const first = await open(host);
  assert.deepEqual(await first.locator("#fields :is(input,select,textarea):visible").evaluateAll(nodes => nodes.map(n => n.id)),
    ["name", "due", "method-tasks", "method-sum", "method-latest", "method-frequency", "method-results", "method-later"]);
  assert.equal(await selectedMethod(first), "");
  await first.fill("#name", "读完一本书");
  await saveForm(host, first);
  assert.equal(await frame.locator(".score-panel").count(), 0);
  const [key] = Object.keys(await snapshot(frame));
  assert.equal((await snapshot(frame))[key].progress, null);
  const edit = await open(host, "edit");
  await chooseMethod(edit, "sum");
  assert.equal(await selectedMethod(edit), "sum");
  assert.equal(await edit.inputValue("#baseline"), "0");
  assert.match(await edit.innerText("#mode-help"), /20 页/);
  await edit.fill("#target", "300");
  await edit.fill("#unit", "页");
  await edit.fill("#due", "2027-03-01");
  await edit.press("#advanced > summary", "Enter");
  await edit.fill("#description", "每周五阅读");
  await edit.fill("#start", "2027-02-29");
  await edit.selectOption("#pace select", "even");
  assert.equal(await edit.isVisible("#pace-help"), true);
  await edit.check("#whole [role=switch]");
  await edit.selectOption("#period", "week");
  await edit.click("#advanced > summary");
  await click(edit, "save");
  assert.equal(await focus(edit), "start");
  assert.equal(await edit.isVisible("#start"), true);
  await edit.fill("#start", "2027-02-01");
  await edit.click("#advanced > summary");
  await click(edit, "save");
  assert.equal(await focus(edit), "period-target");
  await edit.fill("#period-target", "60");
  await edit.click("#advanced > summary");
  await saveForm(host, edit);
  const goal = (await snapshot(frame))[key];
  assert.deepEqual(goal.progress, { ...pageMode, wholeUnits: true, period: { unit: "week", target: 60 } });
  assert.equal(goal.evenPace, true);
  const again = await open(host, "edit");
  assert.equal(await again.isVisible("#description"), false);
  assert.equal(await again.innerText("#settings-hint"), "已设置");
  await again.fill("#name", "读完 300 页");
  await saveForm(host, again);
  const after = (await snapshot(frame))[key];
  assert.deepEqual(after, { ...goal, name: "读完 300 页", updatedAt: after.updatedAt });
  for (const [value, time] of [[60, "08:00"], [90, "12:00"]]) {
    const entry = await logForm(host);
    await fillEntry(entry, value, "2026-12-20", time);
    await saveEntry(host, entry);
  }
  await waitScore(frame, "50%");
  const locked = await open(host, "edit");
  assert.equal(await locked.isVisible("#change-mode"), false);
  assert.equal(await locked.isDisabled("#method-sum"), true);
});

test("UX01 isolate check-in targets from numeric drafts and save a decreasing current reading", async t => {
  const host = await start(t);
  const form = await open(host);
  await form.fill("#name", "体重");
  // Clearing a validation error fires before the mode change. Rendering that
  // intermediate state must not leak the weekly default into the amount draft.
  await chooseMethod(form, "sum");
  await click(form, "save");
  assert.equal(await focus(form), "target");
  await chooseMethod(form, "frequency");
  assert.equal(await form.inputValue("#period"), "week");
  await chooseMethod(form, "latest");
  assert.equal(await form.inputValue("#period"), "");
  assert.equal(await form.inputValue("#baseline"), "");
  await form.fill("#baseline", "80");
  await form.fill("#target", "70");
  await form.fill("#unit", "kg");
  await chooseMethod(form, "frequency");
  assert.equal(await form.isVisible("#start"), false);
  assert.equal(await form.isVisible("#period-target"), true);
  assert.equal(await form.inputValue("#period"), "week");
  assert.equal(await form.inputValue("#target"), "");
  await form.fill("#target", "100");
  await form.fill("#period-target", "3");
  await chooseMethod(form, "latest");
  assert.equal(await form.inputValue("#target"), "70");
  assert.equal(await selectedMethod(form), "latest");
  assert.equal(await form.inputValue("#period"), "");
  await saveForm(host, form);
  const entry = await logForm(host);
  await fillEntry(entry, 75, "2026-12-20", "08:00");
  await saveEntry(host, entry);
  await waitScore(host.frame, "50%");
  await click(host.frame, "back");
  const repeat = await open(host);
  await repeat.fill("#name", "跑步");
  await chooseMethod(repeat, "frequency");
  await repeat.fill("#target", "100");
  await repeat.fill("#period-target", "3");
  await saveForm(host, repeat);
  const goal = Object.values(await snapshot(host.frame)).find(row => row.name === "跑步");
  assert.deepEqual(goal.progress, { ...weekCount, target: 100 });
  const edit = await open(host, "edit");
  assert.equal(await edit.inputValue("#target"), "100");
  assert.equal(await edit.inputValue("#period-target"), "3");
  assert.equal(await edit.isVisible("#period-target"), true);
});

test("UX01 change method explicitly, keep original, cancel confirmation, preserve identity and other fields", async t => {
  const host = await numericHost(t, "q", { "goal:q": reading });
  const form = await open(host, "edit");
  await form.fill("#name", "未保存");
  await click(form, "change-mode");
  assert.match(await form.innerText("#error"), /先保存/);
  await form.fill("#name", reading.name);
  await click(form, "change-mode");
  await chooseMethod(form, "tasks");
  assert.equal(await form.isEditable("#name"), false);
  await click(form, "change-mode");
  assert.equal(await form.inputValue("#target"), "300");
  assert.equal(await form.isDisabled("#method-sum"), true);
  await click(form, "change-mode");
  await chooseMethod(form, "tasks");
  await click(form, "save");
  assert.match(await form.evaluate(() => mockNt.confirms.at(-1)), /累计数量.*完成事项/);
  assert.equal(await focus(form), "method-tasks");
  assert.deepEqual(await snapshot(host.frame), { "goal:q": reading });
  await form.evaluate(() => mockNt.confirm(true));
  await saveForm(host, form);
  const data = await snapshot(host.frame);
  assert.deepEqual(data, { "goal:q": { ...reading, updatedAt: data["goal:q"].updatedAt, progress: { kind: "tasks" } } });
});

test("UX01 recheck links, revoked entries and permissions between opening and confirming the change", async t => {
  const host = await numericHost(t, "q", { "goal:q": reading });
  const { frame } = host;
  const entry = { version: 1, kind: "sum", id: "x", goalId: "q", resultId: null, at: 15, createdAt: 15, updatedAt: 15,
    day: "2026-12-29", time: "10:00", value: 50, note: "", revoked: true };
  for (const event of ["link", "entry", "permission"]) {
    const form = await open(host, "edit");
    await click(form, "change-mode");
    await chooseMethod(form, "tasks");
    const data = { "goal:q": reading };
    if (event === "link") data["link:a"] = { ...rowLink("a", "action"), goalId: "q" };
    if (event === "entry") data["entry:q:x"] = entry;
    if (event === "permission") await native(frame, [], true);
    else await seedData(frame, data);
    await form.evaluate(() => mockNt.confirm(true));
    await click(form, "save");
    await form.waitForSelector("#error");
    assert.match(await form.innerText("#error"), event === "permission" ? /权限/ : /已更改/);
    assert.deepEqual(await snapshot(frame), data);
    await click(form, "cancel");
    await idle(frame);
    const locked = await open(host, "edit");
    assert.equal(await locked.isVisible("#change-mode"), false);
    assert.equal(await locked.isEditable("#name"), true);
    await click(locked, "cancel");
    await idle(frame);
    await seedData(frame, { "goal:q": reading });
  }
});

test("UX01 packaged editor across languages, themes, small viewports and large data", async t => {
  const host = await start(t);
  const form = await open(host);
  await matrix(host, form, "initial editor", (s, lang, where) => assert.equal(s.text, lang === "zh" ? "目标名称" : "Goal name", where));
  await form.fill("#name", longName);
  await chooseMethod(form, "frequency");
  await matrix(host, form, "required period", (s, _, where) => assert.equal(s.draft, longName, where));
  await chooseMethod(form, "sum");
  await form.fill("#unit", "公里".repeat(120));
  await form.fill("#target", "300");
  await expandEditorSettings(form);
  await form.fill("#description", long.description);
  await form.selectOption("#period", "month");
  await matrix(host, form, "expanded amount", (s, _, where) => assert.equal(s.scrolled, true, where));
  await host.page.setViewportSize({ width: 320, height: 180 });
  await form.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await form.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  assert.ok(await form.evaluate(() => scrollY > 0 && document.documentElement.scrollWidth <= innerWidth));
  await assertPhoneTargets(form, "#cancel, #save");
  await click(form, "cancel");
  await idle(host.frame);
  await native(host.frame, [], true);
  await seed(host.frame, [reading, ...Array.from({ length: 120 }, (_, i) => ({ ...long, id: `ux-${i}` }))]);
  await click(host.frame, "goal-q");
  const restricted = await open(host, "edit");
  assert.equal(await restricted.isVisible("#change-mode"), false);
  await matrix(host, restricted, "locked tracking", (s, _, where) => assert.equal(s.draft, reading.name, where));
  assert.equal(await restricted.evaluate(() => mockNt.writes), 0);
  t.diagnostic("4 UX01 scenes × 48 contexts, 320 × 180 / 24px save reachability");
});

async function primaryIs(frame, id) {
  await frame.waitForSelector(`.detail .primary#${id}`);
  assert.deepEqual(await frame.locator(".detail .primary").evaluateAll(items => items.map(item => item.id)), [id]);
}

test("UX02 name-only on a short screen, straight to tracking, amount form and empty subgoal setup", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const initial = await open(host);
  await initial.fill("#name", longName);
  await saveForm(host, initial);
  await primaryIs(frame, "setProgress");
  await frame.waitForSelector("#title-toggle");
  assert.equal(await frame.evaluate(() => scrollY === 0 && document.querySelector(".primary").getBoundingClientRect().bottom <= innerHeight), true);
  assert.equal(await frame.locator(".facts, .entries, .history, .step-hint").count(), 0);
  await frame.press("#title-toggle", "Enter");
  assert.ok(await frame.evaluate(() => {
    const title = document.querySelector("h1");
    return title.scrollHeight === title.clientHeight && title.offsetHeight > innerHeight;
  }));
  await click(frame, "title-toggle");
  await page.setViewportSize({ width: 320, height: 180 });
  const setup = await open(host, "setProgress");
  assert.equal(await setup.inputValue("#name"), longName);
  assert.equal(await setup.evaluate(() => {
    return new Promise(resolve => requestAnimationFrame(() => {
      const box = document.querySelector("#mode input:checked").getBoundingClientRect();
      resolve(innerHeight === 180 && box.top >= 0 && box.bottom <= innerHeight);
    }));
  }), true);
  await chooseMethod(setup, "sum");
  await setup.fill("#target", "300");
  await setup.fill("#unit", "页");
  await setup.locator("#save").scrollIntoViewIfNeeded();
  assert.equal(await setup.evaluate(() => document.querySelector("#save").getBoundingClientRect().bottom <= innerHeight + 1), true);
  await saveForm(host, setup);
  await primaryIs(frame, "logEntry");
  assert.equal(await frame.innerText("#logEntry"), "记录一次进度");
  assert.doesNotMatch(await frame.innerText(".detail"), /待记录数值/);
  const log = await logForm(host);
  await log.fill("#entry-value", "60");
  await click(log, "entry-save");
  await waitScore(frame, "20%");
  assert.match(await frame.innerText(".remaining"), /240 页/);
  await page.setViewportSize({ width: 320, height: 568 });
  await click(frame, "back");
  await seed(frame, [combo]);
  await click(frame, "goal-h");
  await primaryIs(frame, "addResult");
  assert.equal(await frame.locator(".history, .entries, .result-list").count(), 0);
  const result = await open(host, "addResult");
  await result.fill("#name", "校对");
  await saveForm(host, result);
  await primaryIs(frame, "locateResult");
  await click(frame, "locateResult");
  assert.equal(await focus(frame), await frame.locator(".result").getAttribute("id"));
  await click(frame, "manageResults");
  assert.deepEqual(await frame.locator("#manageResults-menu button:visible").allTextContents(), ["添加子目标", "进度占比"]);
  await frame.press("#weights", "Escape");
  assert.equal(await focus(frame), "manageResults");
});

test("UX02 task choices, waiting, check-in source, ready task, access loss and recovery", async t => {
  const host = await prepareCreate(t);
  const { frame } = host;
  await primaryIs(frame, "addTask");
  await frame.press("#addTask", "Enter");
  assert.deepEqual(await frame.locator("#addTask-menu button:visible").allTextContents(), ["新建事项", "关联已有事项"]);
  const form = await openCreate(host);
  await click(form, "create-cancel");
  await idle(frame);
  await native(frame, [b, repeated]);
  await closeLink(host, await pick(host, "b"));
  await primaryIs(frame, "addTask");
  await waitText(frame, ".step-hint", "等待中");
  await native(frame, [{ ...b, status: "ready" }, repeated]);
  await primaryIs(frame, "step-b");
  await act(frame, "step-b");
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["b"]);
  const counts = { ...simple, progress: weekCount };
  await seedData(frame, { "goal:g": counts, "link:b": rowLink("b", "action") });
  await primaryIs(frame, "linkRepeat");
  await closeLink(host, await pick(host, "r", "linkRepeat"));
  await waitScore(frame, "0%");
  assert.equal((await snapshot(frame))["link:r"].role, "count");
  await native(frame, [b, { ...repeated, status: "waiting" }]);
  await primaryIs(frame, "viewTasks");
  await waitText(frame, ".step-hint", "等待中");
  await click(frame, "viewTasks");
  assert.equal(await focus(frame), "linked-tasks");
  await native(frame, [b, repeated]);
  await primaryIs(frame, "step-r");
  await act(frame, "step-r");
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["b", "r"]);
  const before = await snapshot(frame);
  await native(frame, [b], true);
  await primaryIs(frame, "retry");
  await act(frame, "retry");
  assert.match(await frame.innerText(".step-hint"), /权限/);
  assert.doesNotMatch(await frame.innerText(".detail"), /%|原生-r/);
  assert.equal(await frame.locator(".step, #complete, #logEntry").count(), 0);
  await native(frame, [b, repeated]);
  await primaryIs(frame, "step-r");
  assert.deepEqual(await snapshot(frame), before);
  const op = { version: 1, operationId: "op", folderId: "health", step: "link", link: rowLink("r") };
  await seedData(frame, { "goal:g": simple, "link:a": rowLink("a"), "create:op": op });
  await native(frame, [a, repeated]);
  await primaryIs(frame, "retryLink-op");
  assert.doesNotMatch(await frame.innerText(".detail"), /100%/);
  assert.equal(await frame.locator("#complete, #createTask, #archive").count(), 0);
  await act(frame, "dismissCreate-op");
  assert.deepEqual((await snapshot(frame))["create:op"], op);
  await act(frame, "dismissCreate-op", true);
  await primaryIs(frame, "complete");
});

test("UX02 latest reading with secondary native step, pause, completion, snapshot, archive, restore and reopen", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  await native(frame, [nativeRow("a", "ready")]);
  await seedData(frame, { "goal:g": { ...simple, progress: scale }, "link:a": rowLink("a", "action") });
  await click(frame, "goal-g");
  await primaryIs(frame, "logEntry");
  assert.equal(await frame.innerText("#logEntry"), "更新当前数值");
  assert.match(await frame.innerText(".remaining"), /还需减少 10 kg/);
  assert.equal(await frame.locator(".step:not(.primary)").count(), 1);
  await act(frame, "step-a");
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["a"]);
  await act(frame, "pause");
  await primaryIs(frame, "resume");
  assert.equal(await frame.locator("#logEntry, #createTask, .step").count(), 0);
  await act(frame, "resume");
  const form = await logForm(host);
  await fillEntry(form, 70, "2027-01-02", "09:30");
  await saveEntry(host, form);
  await primaryIs(frame, "complete");
  assert.equal((await snapshot(frame))["goal:g"].summary, null);
  assert.equal(await frame.locator(".step").count(), 0);
  await act(frame, "complete", true);
  await primaryIs(frame, "viewSummary");
  await click(frame, "viewSummary");
  assert.equal(await focus(frame), "snapshot");
  assert.match(await frame.innerText(".snapshot"), /达成摘要[\s\S]*70 \/ 70 kg/);
  const summary = (await snapshot(frame))["goal:g"].summary;
  await act(frame, "archive");
  await primaryIs(frame, "restore");
  assert.equal(await frame.locator("#logEntry, #edit, #reopen").count(), 0);
  await act(frame, "restore");
  await primaryIs(frame, "viewSummary");
  await act(frame, "reopen");
  assert.deepEqual((await snapshot(frame))["goal:g"].summary, summary);
  await act(frame, "reopen", true);
  await primaryIs(frame, "complete");
  assert.equal((await snapshot(frame))["goal:g"].summary, null);
});

test("UX02 menu keyboard, outside and host back dismiss before navigation, cancelled deletion writes nothing", async t => {
  const { frame, page } = await numericHost(t);
  const before = await snapshot(frame);
  await frame.press("#more", "Enter");
  assert.equal(await focus(frame), "edit");
  assert.deepEqual(await frame.locator("#more-menu button:visible").evaluateAll(list => list.map(item => item.id)),
    ["edit", "focus-card", "copyGoal", "saveTemplate", "pause", "archive", "remove"]);
  assert.equal(await frame.evaluate(() => mockNt.listeners.back), 2);
  for (const [key, id] of [["End", "remove"], ["ArrowDown", "edit"], ["ArrowUp", "remove"], ["Home", "edit"],
    ["Tab", "focus-card"], ["Escape", "more"]]) {
    await page.keyboard.press(key);
    assert.equal(await focus(frame), id);
  }
  await frame.press("#more", "ArrowUp");
  assert.equal(await focus(frame), "remove");
  await page.keyboard.press("Enter");
  await idle(frame);
  assert.equal(await focus(frame), "more");
  assert.match(await frame.evaluate(() => mockNt.confirms.at(-1)), /无法撤销/);
  await click(frame, "more");
  await page.mouse.click(2, 2);
  assert.equal(await focus(frame), "more");
  assert.equal(await frame.isVisible("#more-menu"), false);
  await click(frame, "more");
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await focus(frame), "more");
  assert.equal(await frame.evaluate(() => mockNt.listeners.back), 1);
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  assert.deepEqual(await snapshot(frame), before);
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await focus(frame), "goal-q");
});

test("UX02 filtered list and native task return preserve scroll, filter and focus", async t => {
  const { frame } = await start(t);
  const rows = Array.from({ length: 45 }, (_, i) => nativeRow(`t${i}`, "ready"));
  await native(frame, rows);
  const records = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`goal:p${i}`,
    transition({ ...simple, id: `p${i}` }, "pause", 200 + i)]));
  for (const row of rows) records[`link:${row.id}`] = { ...rowLink(row.id), goalId: "p24" };
  await seedData(frame, records);
  await chooseStatus(frame, "paused");
  const center = id => frame.evaluate(id => {
    const node = document.getElementById(id);
    node.scrollIntoView({ block: "center" });
    node.focus({ preventScroll: true });
    return scrollY;
  }, id);
  const listY = await center("goal-p24");
  assert.ok(listY > 1000);
  await frame.press("#goal-p24", "Enter");
  await click(frame, "tasks-doable");
  const detailY = await center("open-t25");
  assert.ok(detailY > 500);
  await act(frame, "open-t25");
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["t25"]);
  await frame.evaluate(() => {
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    scrollTo(0, 0);
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await frame.waitForSelector("#open-t25:focus");
  assert.equal(await frame.getAttribute("#tasks-doable button", "aria-pressed"), "true");
  assert.equal(await frame.evaluate(() => scrollY), detailY);
  await frame.evaluate(() => mockNt.back());
  assert.equal(await focus(frame), "goal-p24");
  assert.equal(await frame.inputValue("#goal-filter select"), "paused");
  assert.equal(await frame.evaluate(() => scrollY), listY);
});

test("UX02 packaged detail order and first-screen action across 5 data states × 48 contexts", async t => {
  const host = await weightedHost(t, { "goal:h": { ...combo, description: "", due: null } });
  const { frame } = host;
  const scene = (label, id, zh, en) => matrix(host, frame, `UX02 · ${label}`, (s, lang, where) => {
    assert.deepEqual(s.moreMenu, { label: lang === "zh" ? "更多" : "More", fits: true, closed: true }, where);
    assert.equal(s.primary.length, 1, where);
    assert.equal(s.primary[0].id, id, where);
    assert.ok(s.primary[0].text.includes(lang === "zh" ? zh : en), where);
    assert.ok(s.primary[0].bottom <= s.viewport, where);
  });
  await scene("empty group", "addResult", "添加子目标", "Add subgoal");
  const data = weightData();
  await seedData(frame, data);
  await primaryIs(frame, "locateResult");
  await scene("entries and results", "locateResult", "前往子目标", "Go to subgoal");
  assert.deepEqual(await frame.evaluate(() => [...document.querySelectorAll(".detail-body, .result-list, .linked-tasks, .entries, .history")]
    .map(node => node.className)), ["detail-body", "result-list", "linked-tasks", "entries", "history"]);
  data["goal:h"] = { ...combo, name: longName, description: long.description };
  data["result:h:a"].title = longName;
  await seedData(frame, data);
  await waitText(frame, "h1", longName);
  await scene("long goal and subgoal", "locateResult", "前往子目标", "Go to subgoal");
  const tasks = Array.from({ length: 120 }, (_, i) => nativeRow(`task${i}`, "ready"));
  await native(frame, tasks);
  for (const task of tasks) data[`link:${task.id}`] = { ...rowLink(task.id, "action"), goalId: "h" };
  await seedData(frame, data);
  await primaryIs(frame, "step-task0");
  assert.equal(await frame.locator(".task-row").count(), 120);
  await scene("120 tasks", "step-task0", "下一步", "Next step");
  await native(frame, [], true);
  await primaryIs(frame, "retry");
  await scene("denied", "retry", "重试", "Retry");
  assert.equal(await frame.evaluate(() => mockNt.writes), 0);
  t.diagnostic(`5 UX02 scenes × 48 contexts; ${host.page.context().browser().version()}`);
});

const bare = { ...simple, name: "交书评", progress: null, due: null };
const beforeSetup = { "goal:g": bare, "link:a": rowLink("a", "action"), "link:b": rowLink("b", "action") };
const writes = frame => frame.evaluate(() => mockNt.writes);

test("UX03 name only → link a finished review → cancel or select it in tracking → 1/1 → undo", async t => {
  const host = await start(t);
  const { frame } = host;
  const create = await open(host);
  await create.fill("#name", "交书评");
  await saveForm(host, create);
  const task = { ...a, title: "提交书评" };
  await native(frame, [task]);
  const first = await pick(host, "a");
  assert.match(await first.innerText(".task-guide"), /是否根据事项完成情况计算进度.*[\s\S]*立即计入/);
  assert.equal(await first.isVisible("#link-save"), false);
  assert.equal(await first.locator("[aria-pressed=true]").count(), 0);
  await first.press("#setup-count", "Enter");
  await waitText(first, ".setup-estimate", "1/1 · 100%");
  await closeLink(host, first, "link-cancel");
  assert.equal(await writes(frame), 1);
  const link = await pick(host, "a");
  await click(link, "setup-action");
  await closeLink(host, link);
  const before = await snapshot(frame), id = before["link:a"].goalId;
  assert.equal(before[`goal:${id}`].progress, null);
  assert.equal(before["link:a"].role, "action");
  const edit = await open(host, "setProgress");
  await chooseMethod(edit, "tasks");
  assert.match(await edit.innerText(".task-guide"), /可计入 1 项，已完成 1 项[\s\S]*提交书评/);
  await edit.press("#include-a", "Space");
  assert.equal(await focus(edit), "include-a");
  await waitText(edit, ".setup-estimate", "1/1 · 100%");
  await edit.evaluate(() => mockNt.back());
  await idle(frame);
  assert.deepEqual(await snapshot(frame), before);
  assert.equal(await writes(frame), 2);
  const form = await open(host, "edit");
  await chooseMethod(form, "tasks");
  await click(form, "include-a");
  await saveForm(host, form);
  await waitScore(frame, "100%");
  assert.match(await frame.innerText(".score-panel"), /1 \/ 1/);
  await primaryIs(frame, "complete");
  assert.deepEqual((await snapshot(frame))["link:a"], { ...before["link:a"], role: "count" });
  await native(frame, [{ ...task, status: "ready" }]);
  await waitScore(frame, "0%");
  assert.equal(await writes(frame), 4);
});

test("UX03 leave existing links alone, then opt in through Manage link; no numeric contribution", async t => {
  const host = await prepareCreate(t, "g", beforeSetup);
  const { frame } = host;
  await native(frame, [a, b]);
  const form = await open(host, "edit");
  await chooseMethod(form, "tasks");
  await click(form, "setup-all");
  await waitText(form, ".setup-estimate", "1/2 · 50%");
  await click(form, "setup-all");
  await waitText(form, ".setup-estimate", "待设置");
  await saveForm(host, form);
  await waitScore(frame, "待设置");
  assert.match(await frame.innerText(".linked-tasks"), /仅关联.*不影响进度.*管理关联/);
  assert.equal(await writes(frame), 1);
  await click(frame, "manage-link-a");
  const change = await host.openLink();
  await change.selectOption("#link-role select", "count");
  await closeLink(host, change, "link-save", true);
  await waitScore(frame, "100%");
  await seedData(frame, { "goal:g": { ...reading, id: "g" } });
  const amount = await pick(host, "a");
  assert.equal(await amount.isVisible("#link-role"), false);
  assert.match(await amount.innerText("#link-help"), /手动记录/);
  await closeLink(host, amount);
  await waitScore(frame, "0%");
  assert.match(await frame.innerText(".score-panel"), /0 \/ 300 页/);
});

test("UX03 native menu includes selected older tasks only, excludes dropped and repeats, and confirms moves", async t => {
  const host = await start(t);
  const { frame } = host;
  const d = nativeRow("d", "dropped"), c = nativeRow("c", "paused");
  await native(frame, [a, b, c, d, repeated]);
  await seedData(frame, { ...goals, ...beforeSetup, "link:d": rowLink("d", "action"), "link:r": rowLink("r", "action"),
    "link:c": { ...rowLink("c"), goalId: "h", resultId: "submit" } });
  await click(frame, "goal-g");
  const menu = await host.openMenu("c");
  await menu.selectOption("#link-goal", "g");
  await click(menu, "setup-count");
  assert.match(await menu.innerText(".task-guide"), /可计入 2 项，已完成 1 项/);
  assert.match(await menu.innerText(".task-guide"), /已放弃/);
  assert.match(await menu.innerText(".task-guide"), /重复事项不计入/);
  await click(menu, "include-a");
  await waitText(menu, ".setup-estimate", "1/2 · 50%");
  await click(menu, "link-save");
  assert.equal(await writes(frame), 0);
  await closeLink(host, menu, "link-save", true);
  await waitScore(frame, "50%");
  const saved = await snapshot(frame);
  for (const id of ["b", "d", "r"]) assert.deepEqual(saved[`link:${id}`], rowLink(id, "action"));
  assert.equal(saved["link:c"].goalId, "g");
  await native(frame, [{ ...a, status: "ready" }, b, c, d, repeated]);
  await waitScore(frame, "0%");
  await frame.evaluate(() => mockNt.deleted("c"));
  await waitText(frame, ".score-panel", "0 / 1");
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("UX03 editor failure after parent write retries only links; changed ownership stops retry", async t => {
  const host = await prepareCreate(t, "g", beforeSetup);
  const { frame } = host;
  await native(frame, [a, b]);
  const form = await open(host, "edit");
  await chooseMethod(form, "tasks");
  await click(form, "setup-all");
  await form.evaluate(() => mockNt.failNext("linkWrite"));
  await click(form, "save");
  await waitText(form, ".setup-notice", "剩余 2 项");
  assert.equal(await writes(frame), 1);
  const afterParent = await snapshot(frame);
  assert.deepEqual(afterParent["goal:g"].progress, { kind: "tasks" });
  assert.equal(afterParent["link:a"].role, "action");
  const moved = { ...afterParent["link:b"], goalId: "h" };
  await frame.evaluate(l => mockNt.seed({ "link:b": l }), moved);
  await click(form, "save");
  await waitText(form, "#save", "仅重试");
  assert.equal(await writes(frame), 1);
  assert.deepEqual((await snapshot(frame))["link:b"], moved);
  await seedData(frame, afterParent);
  await saveForm(host, form);
  assert.equal(await writes(frame), 3);
  await waitScore(frame, "50%");
});

test("UX03 create once, retry only counting, then enable check-ins on an ordinary task", async t => {
  const host = await prepareCreate(t, "g", { "goal:g": bare });
  const { frame } = host;
  const form = await openCreate(host);
  await fillTask(form);
  await form.press("#task-title", "Enter");
  assert.equal(await focus(form), "setup-action");
  await click(form, "setup-count");
  await form.evaluate(() => mockNt.failNext("countWrite"));
  await doubleSubmit(form);
  await waitText(form, ".setup-notice", "不会重复创建");
  const count = await writes(frame);
  assert.equal((await stateOf(frame)).links[0].role, "action");
  await doubleSubmit(form);
  await idle(frame);
  await waitScore(frame, "0%");
  await assertOne(frame);
  assert.equal(await writes(frame), count + 1);
  await seedData(frame, { "goal:g": { ...bare, progress: weekCount } });
  await primaryIs(frame, "linkRepeat");
  const ordinary = await openCreate(host);
  assert.equal(await ordinary.isVisible("#task-role"), false);
  assert.match(await ordinary.innerText("#role-help"), /普通事项.*不会自动打卡.*NextTodo 设置重复.*管理关联/);
  await fillTask(ordinary, "散步");
  await doubleSubmit(ordinary);
  await idle(frame);
  const { links, attempts, tasks } = await stateOf(frame);
  assert.equal(attempts.length, 2);
  assert.equal(links[0].role, "action");
  assert.equal(tasks[1].due, null);
  const id = links[0].taskId;
  await native(frame, [{ ...tasks[1], due: repeated.due }]);
  await completions(frame, [completedOn("2026-12-30", 0, id), completedOn("2026-12-30", 1, id)]);
  await click(frame, `manage-link-${id}`);
  const enable = await host.openLink();
  await enable.selectOption("#link-role select", "count");
  assert.match(await enable.innerText("#link-help"), /含关联前的历史/);
  await closeLink(host, enable, "link-save", true);
  await waitText(frame, ".score-panel", "长期 2 / 30 次");
  await frame.evaluate(goal => mockNt.seed({ "goal:g": goal }), { ...bare, progress: { ...weekCount, by: "days" } });
  await waitText(frame, ".score-panel", "长期 1 / 30 天");
  assert.equal((await stateOf(frame)).attempts.length, 2);
});

test("UX03 failed automatic link retries the original task, and a stale edit cannot change a newer goal", async t => {
  const host = await prepareCreate(t, "g", { "goal:g": bare });
  const { frame } = host;
  await native(frame, [a, b]);
  const form = await pick(host, "a");
  await click(form, "setup-count");
  await form.evaluate(() => mockNt.failNext("linkWrite"));
  await click(form, "link-save");
  await waitText(form, ".setup-notice", "剩余 1 项");
  assert.equal(await writes(frame), 1);
  await closeLink(host, form);
  await waitScore(frame, "100%");
  assert.equal(await writes(frame), 2);
  await seedData(frame, beforeSetup);
  const edit = await open(host, "edit");
  await chooseMethod(edit, "tasks");
  await click(edit, "include-a");
  const updated = { ...bare, name: "另一台设备" };
  await frame.evaluate(goal => mockNt.seed({ "goal:g": goal }), updated);
  await click(edit, "save");
  await edit.waitForSelector("#error");
  assert.equal(await writes(frame), 2);
  assert.deepEqual(await snapshot(frame), { ...beforeSetup, "goal:g": updated });
});

test("UX03 packaged guide: empty, ordinary, long, 100 links and restricted across 48 contexts", async t => {
  const host = await prepareCreate(t, "g", { "goal:g": bare });
  const { frame, page } = host;
  const question = (s, lang, where) => assert.match(s.guide, lang === "zh" ? /仅关联[\s\S]*完成后更新进度/ : /Linked only[\s\S]*Counts toward progress/, where);
  const creation = await openCreate(host);
  await matrix(host, creation, "UX03 empty creation", question);
  await click(creation, "create-cancel");
  await idle(frame);
  await native(frame, [a, b]);
  const link = await pick(host, "a");
  await click(link, "setup-count");
  await matrix(host, link, "UX03 completed task", (s, lang, where) => {
    question(s, lang, where);
    assert.match(s.guide, /1\/1 · 100%/, where);
  });
  await closeLink(host, link, "link-cancel");
  const many = Array.from({ length: 100 }, (_, i) => nativeRow(`many-${i}`, i % 2 ? "done" : "ready"));
  many[0].title = longName;
  await native(frame, [a, ...many]);
  await seedData(frame, { "goal:g": { ...bare, name: longName }, "link:many-0": rowLink("many-0", "action") });
  const menu = await host.openMenu("a");
  await menu.selectOption("#link-goal", "g");
  await click(menu, "setup-count");
  await click(menu, "include-many-0");
  await matrix(host, menu, "UX03 long menu", (s, lang, where) => {
    question(s, lang, where);
    assert.equal(s.choices, 1, where);
    assert.match(s.guide, /1\/2 · 50%/, where);
  });
  await closeLink(host, menu, "link-cancel");
  await seedData(frame, { "goal:g": bare, ...Object.fromEntries(many.map(r => [`link:${r.id}`, rowLink(r.id, "action")])) });
  const edit = await open(host, "edit");
  await chooseMethod(edit, "tasks");
  await click(edit, "setup-all");
  await matrix(host, edit, "UX03 many links", (s, lang, where) => {
    assert.equal(s.choices, 100, where);
    assert.match(s.guide, lang === "zh" ? /可计入 100 项，已完成 50 项/ : /100 eligible, 50 completed/, where);
    assert.match(s.guide, /50\/100 · 50%/, where);
  });
  await page.setViewportSize({ width: 320, height: 180 });
  await edit.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await click(edit, "include-many-99");
  assert.equal(await focus(edit), "include-many-99");
  assert.ok(await edit.evaluate(() => document.querySelector(".setup-list").scrollTop > 0));
  await edit.locator("#save").scrollIntoViewIfNeeded();
  assert.ok(await edit.evaluate(() => {
    const b = document.querySelector("#save").getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth && b.top >= 0 && b.bottom <= innerHeight &&
      document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2).closest("#save");
  }));
  await edit.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await native(frame, [], true);
  await waitText(edit, ".task-guide", "Not visible");
  await matrix(host, edit, "UX03 lost access", (s, lang, where) => {
    assert.equal(s.choices, 0, where);
    assert.match(s.guide, lang === "zh" ? /数据不完整/ : /Incomplete data/, where);
    assert.doesNotMatch(s.guide, /原生-|读完三百页|%/, where);
  });
  await native(frame, many);
  await edit.waitForSelector("#include-many-0");
  assert.equal(await edit.locator("[aria-checked=true]").count(), 0);
  await click(edit, "cancel");
  await idle(frame);
  assert.equal(await writes(frame), 0);
  t.diagnostic(`5 UX03 scenes × 48 contexts; ${page.context().browser().version()}`);
});

test("UX03 new task recovers both the original journal and selected links without replaying create", async t => {
  const host = await prepareCreate(t, "g", beforeSetup);
  const { frame, page } = host;
  await native(frame, [a, b]);
  const form = await openCreate(host);
  await fillTask(form, "寄出副本");
  await click(form, "setup-count");
  await click(form, "include-a");
  await waitText(form, ".setup-estimate", "1/2 · 50%");
  await form.evaluate(() => mockNt.failNext("linkWrite"));
  await doubleSubmit(form);
  await waitText(form, ".setup-notice", "关联或清理待核对");
  const interrupted = await stateOf(frame);
  assert.equal(interrupted.attempts.length, 1);
  assert.equal(interrupted.creates.length, 1);
  assert.equal((await snapshot(frame))["goal:g"].progress, null);
  const id = interrupted.creates[0].link.taskId;
  await form.evaluate(() => mockNt.failNext("pendingRemove"));
  await doubleSubmit(form);
  await waitText(form, "#create-submit", "仅重试");
  const linked = await snapshot(frame);
  assert.equal(linked[`link:${id}`].role, "action");
  const before = await writes(frame);
  await doubleSubmit(form);
  await page.waitForFunction(() => !window.mockHost.editor);
  await idle(frame);
  await waitScore(frame, "50%");
  const finished = await stateOf(frame);
  assert.deepEqual([finished.tasks.length, finished.attempts.length, finished.links.length, finished.creates.length], [3, 1, 3, 0]);
  assert.equal(await writes(frame), before + 4); // cleanup, parent, new link upgrade, selected link upgrade
  assert.deepEqual((await snapshot(frame))[`link:${id}`], { ...linked[`link:${id}`], role: "count" });
  assert.deepEqual((await snapshot(frame))["link:b"], beforeSetup["link:b"]);
});

const overviewSizes = [[320, 568, "narrow"], [390, 844, "narrow"], [1100, 800, "wide"], [1280, 800, "wide"]];

async function sceneA(host) {
  const { page, frame } = host;
  await page.clock.setFixedTime(new Date("2026-12-30T14:32:00+08:00"));
  await frame.evaluate(() => mockNt.setContext({ language: "zh", theme: { base: "default", dark: false } }));
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  const records = {
    "goal:q": { ...reading, description: "", start: "2026-12-15", due: "2027-01-04", evenPace: true },
    "focus:card": { ...pin, goalId: "q" },
    "entry:q:x": logRow("x", "2026-12-20", 100), "entry:q:y": logRow("y", "2026-12-29", 20),
    "goal:run": { ...reading, id: "run", name: "跑步", progress: weekKm },
    "entry:run:a": logRow("a", "2026-12-22", 18, { goalId: "run" }),
    "entry:run:b": logRow("b", "2026-12-29", 12, { goalId: "run" }),
    "goal:w": { ...reading, id: "w", name: "体重", progress: scale },
    "entry:w:w": logRow("w", "2026-12-29", 75, { goalId: "w", kind: "latest" }),
    "goal:plan": { ...normal, id: "plan", name: "新年计划", due: null },
    "goal:book": { ...reading, id: "book", name: "阅读挑战", updatedAt: 500 },
    "entry:book:all": logRow("all", "2026-12-29", 300, { goalId: "book" }),
  };
  const rows = ["整理项目截图", "写书评", "预约场地"].map((title, i) => {
    const id = `s${i}`;
    records[`goal:${id}`] = { ...simple, id, name: ["项目展示", "阅读分享", "周末活动"][i], due: null };
    records[`link:${id}`] = { ...rowLink(id), goalId: id };
    return { ...nativeRow(id, "ready", null, { date: `2026-12-${29 + i}` }), title };
  });
  await native(frame, rows);
  await seedData(frame, records);
  await waitText(frame, ".focus-goal .percentage", "40%");
  await waitSteps(frame, ["s0", "s1", "s2"]);
  assert.equal(await frame.innerText("#goal-filter option:checked"), "进行中 · 8");
  const run = await frame.innerText("#goal-run");
  assert.match(run, /长期 30 \/ 100 公里.*30%/s);
  assert.match(run, /本周 12 \/ 20 公里/);
  assert.match(await frame.innerText("#goal-w"), /75 kg.*70 kg/s);
  assert.match(await frame.innerText(".grid .tile >> nth=0"), /阅读挑战.*300 \/ 300 页.*100%/s);
  return { records, rows };
}

test("UI10–UI13 and UI16: compact pending pair, independent actions and one to three unpinned steps", async t => {
  const host = await start(t);
  const { page, frame } = host;
  await page.setViewportSize({ width: 1280, height: 800 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  const { records, rows } = await sceneA(host);
  delete records["focus:card"];
  records["goal:plan"].updatedAt = 499;
  await seedData(frame, records);
  await frame.waitForSelector(".overview:not(.split) .up-next");
  const sizes = await frame.evaluate(() => {
    const card = id => document.getElementById(`goal-${id}`).closest("nt-card");
    const a = card("book").getBoundingClientRect(), b = card("plan").getBoundingClientRect();
    const buttons = [...card("book").querySelectorAll("button")];
    const rects = buttons.map(button => button.getBoundingClientRect());
    const title = card("book").querySelector(".goal-name").getBoundingClientRect();
    return { pending: a.height, unset: b.height, aligned: a.top === b.top && a.right < b.left,
      targets: buttons.map((button, i) => {
        const box = rects[i];
        return box.width >= 44 && box.height >= 44 && button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      }), independent: title.right <= rects[1].left && rects[1].right <= rects[2].left && rects[1].top === rects[2].top };
  });
  t.diagnostic(`1280px pending / unset (baseline 218 / 105): ${JSON.stringify(sizes)}`);
  assert.ok(sizes.aligned && sizes.independent && sizes.pending > 0 && sizes.unset > 0 && sizes.unset <= 105);
  assert.ok(Math.abs(sizes.pending - sizes.unset) < 60 && sizes.pending < 160);
  assert.deepEqual(sizes.targets, [true, true, true]);
  assert.match(await frame.innerText("#goal-book"), /300 \/ 300 页.*100%.*待确认/s);
  assert.equal(await frame.locator("#goal-plan .track,#goal-plan .percentage").count(), 0);
  for (const count of [3, 2, 1]) {
    if (count < 3) await native(frame, rows.slice(0, count));
    await waitSteps(frame, rows.slice(0, count).map(row => row.id));
    const layout = await frame.evaluate(() => {
      const list = document.querySelector("#overview-steps");
      const steps = [...list.children];
      const bounds = steps.map(b => b.getBoundingClientRect());
      return { bands: steps.map(b => b.dataset.band), colors: steps.map(b => getComputedStyle(b.querySelector(".step-date")).color),
        labels: steps.map(b => b.querySelector(".step-date").textContent),
        fit: bounds.every((box, i) => Math.abs(box.width * steps.length - list.clientWidth) < 2 && box.top === bounds[0].top &&
          (!i || box.left >= bounds[i-1].right)) };
    });
    assert.equal(layout.fit, true);
    assert.deepEqual(layout.bands, ["overdue", "today", "upcoming"].slice(0, count));
    assert.equal(new Set(layout.colors).size, count);
    assert.match(layout.labels[0], /已逾期/);
    if (count > 1) assert.match(layout.labels[1], /今天/);
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await frame.evaluate(() => mockNt.setContext({ layout: "narrow" }));
  assert.equal(await frame.innerText("#quick-run"), "记录");
  assert.equal(await frame.innerText("#quick-w"), "更新");
  await frame.evaluate(() => { document.documentElement.style.fontSize = "24px"; mockNt.setContext({ language: "en" }); });
  assert.equal(await frame.getAttribute("#quick-w", "aria-label"), "Update current value · 体重");
  assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    document.querySelector("#confirm-book").getBoundingClientRect().right <= document.querySelector("#quick-book").getBoundingClientRect().left), true);
  assert.equal(await writes(frame), 0);
});

test("UI15 local name search and stable ordering keep counts, focus, scroll and the unique pinned result", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 390, height: 844 });
  const { records } = await sceneA(host);
  await frame.press("#goal-find", "Enter");
  assert.equal(await focus(frame), "goal-search");
  const ids = () => frame.locator(".grid .tile").evaluateAll(nodes => nodes.map(b => b.id));
  const initial = await ids();
  assert.equal(initial.length, 8);
  await frame.fill("#goal-search", " 300 页 ");
  assert.deepEqual(await ids(), ["goal-q"]);
  assert.equal(await frame.locator("#goal-q .focus-tag").count(), 1);
  assert.equal(await frame.locator(".up-next,.focus-goal").count(), 0);
  await frame.fill("#goal-search", "no such goal");
  assert.equal(await frame.innerText("#goal-filter option:checked"), "进行中 · 8");
  assert.deepEqual(await ids(), []);
  assert.match(await frame.innerText(".overview nt-empty"), /没有匹配的目标/);
  await frame.press("#goal-clear", "Space");
  assert.equal(await focus(frame), "goal-search");
  assert.deepEqual(await ids(), initial);
  for (let i = 1; i <= 16; i++) records[`goal:f${i}`] = { ...reading, id: `f${i}`, updatedAt: 500 + i,
    name: `Fit ${i}`, due: i < 3 ? `2027-01-0${3-i}` : null };
  await seedData(frame, records);
  await frame.waitForSelector("#goal-f16");
  await frame.fill("#goal-search", "fiT");
  await frame.selectOption("#goal-sort select", "due");
  assert.deepEqual((await ids()).slice(0, 4), ["goal-f2", "goal-f1", "goal-f16", "goal-f15"]);
  await frame.selectOption("#goal-sort select", "name");
  assert.deepEqual(await ids(), Array.from({ length: 16 }, (_, i) => `goal-f${i+1}`));
  const y = await frame.locator("#goal-f11").evaluate(node => {
    node.scrollIntoView({ block: "center" }); node.focus({ preventScroll: true }); return scrollY;
  });
  assert.ok(y > 500);
  await page.keyboard.press("Enter");
  await primaryIs(frame, "logEntry");
  await frame.evaluate(() => mockNt.back());
  assert.equal(await frame.inputValue("#goal-search"), "fiT");
  assert.equal(await frame.inputValue("#goal-sort select"), "name");
  assert.equal(await focus(frame), "goal-f11");
  assert.equal(await frame.evaluate(() => scrollY), y);
  await frame.selectOption("#goal-sort select", "default");
  assert.equal((await ids())[0], "goal-f16");
  await frame.press("#goal-find", "Enter");
  assert.equal(await focus(frame), "goal-find");
  assert.equal(await frame.locator(".focus-goal #goal-q,.up-next").count(), 2);
  await chooseStatus(frame, "paused");
  assert.equal(await frame.locator("#goal-find,#goal-search").count(), 0);
  assert.deepEqual(await snapshot(frame), records);
  assert.equal(await writes(frame), 0);
});

test("UI17–UI20 wide detail separates actions and log; narrow containers and no log stay centered", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 1280, height: 800 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  const { records } = await sceneA(host);
  const note = "LongNote".repeat(15); // Maximum valid 120-character note, without break opportunities.
  records["entry:q:y"].note = note;
  records["goal:w"].due = "2027-01-04";
  await seedData(frame, records);
  await frame.waitForSelector("#goal-w .date");
  await click(frame, "goal-q");
  await click(frame, "history-toggle");
  await click(frame, "links-toggle");
  const columns = () => frame.evaluate(() => {
    const rect = sel => document.querySelector(sel).getBoundingClientRect();
    const work = rect(".detail-body"), log = rect(".history"), links = rect(".linked-tasks"), entries = rect(".entries");
    return { side: work.right < log.left && Math.abs(work.top - log.top) < 2 && links.right <= log.left && entries.left === log.left,
      independent: links.top - work.bottom < 100 && log.bottom < entries.top,
      stacked: work.bottom < log.top && log.bottom < entries.top && entries.bottom < links.top,
      fits: document.documentElement.scrollWidth <= innerWidth && rect(".entry-note").right <= entries.right };
  });
  assert.deepEqual(await columns(), { side: true, independent: true, stacked: false, fits: true });
  assert.equal(await frame.innerText(".entry-note"), note);
  await page.setViewportSize({ width: 800, height: 800 });
  assert.deepEqual(await columns(), { side: false, independent: false, stacked: true, fits: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await click(frame, "back");
  await click(frame, "goal-plan");
  assert.equal(await frame.locator(".detail-log").count(), 0);
  assert.ok(await frame.locator(".detail").evaluate(n => {
    const b = n.getBoundingClientRect(); return b.width <= 672 && Math.abs(innerWidth - b.right - b.left) < 2;
  }));
  await click(frame, "back");
  await click(frame, "goal-w");
  assert.match(await frame.innerText(".remaining"), /还需减少 5 kg.*6 天/);
  assert.equal(await frame.locator(".daily").count(), 0);
  assert.equal(await writes(frame), 0);
});

test("UI03 scene B: progress, record, trend and first recent value on the first screen", async t => {
  const host = await start(t);
  const { page, frame } = host;
  await page.setViewportSize({ width: 390, height: 844 });
  await sceneA(host);
  await click(frame, "goal-q");
  await primaryIs(frame, "logEntry");
  const layout = await frame.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const span = selector => {
      const { top, bottom } = document.querySelector(selector).getBoundingClientRect();
      return [top, bottom];
    };
    return { viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).fontSize, visualViewport.scale, scrollY],
      amount: span(".score-panel > .basis"), rail: span(".score-panel > .track"), guidance: span(".action-guidance"),
      primary: span(".primary"), trend: span(".history"), recent: span(".entries"), first: span(".entry-value"), links: span("#links-toggle") };
  });
  t.diagnostic(`${manifest.version} scene B: ${JSON.stringify(layout)}`);
  assert.deepEqual(layout.viewport, [390, 844, "16px", 1, 0]);
  assert.equal(await frame.innerText(".entry-value >> nth=0"), "+20 页");
  assert.ok(layout.amount[1] <= layout.rail[0] && layout.rail[1] <= layout.guidance[0] && layout.guidance[1] <= layout.primary[0]);
  assert.ok(layout.primary[0] >= 0 && layout.primary[1] <= layout.trend[0] && layout.trend[1] <= layout.recent[0]);
  assert.ok(layout.first[0] > layout.recent[0] && layout.first[1] <= 844 && layout.recent[1] <= layout.links[0]);
  assert.match(await frame.innerText(".score-panel"), /40%.*120 \/ 300 页.*还剩 180 页.*含今天还剩 6 天.*每天 30 页.*进度落后.*记录进度/s);
  assert.equal(await frame.isVisible(".action-guidance + #logEntry"), true);
  assert.equal(await frame.locator("#entry-y").evaluate(row => {
    const boxes = [...row.querySelectorAll(".entry-value,time,nt-button")].map(n => n.getBoundingClientRect());
    if (!boxes.slice(2).every(b => b.width >= 44 && b.height >= 44)) return false;
    return boxes.length === 4 && boxes.every((b, i) => (!i || b.left >= boxes[i-1].right) &&
      Math.abs(b.top + b.height / 2 - boxes[0].top - boxes[0].height / 2) < 2);
  }), true);
  assert.match(await frame.innerText(".trend-preview"), /2026-12-20 → 2026-12-29.*100 → 120 页/s);
  assert.equal(await frame.isVisible("#history-body"), false);
  assert.equal(await frame.isVisible(".linked-tasks"), false);
  assert.doesNotMatch(await frame.innerText(".detail"), /后台约每分钟|不超过 10 个百分点|开始日期/);
  await frame.press("#info-toggle", "Enter");
  assert.match(await frame.innerText(".detail-info"), /时间进度.*不超过 10 个百分点.*开始日期.*截止日期.*后台约每分钟/s);
  await frame.press("#links-toggle", "Space");
  assert.ok(await frame.isVisible("#createTask") && await frame.isVisible("#linkTask"));
  await frame.press("#history-toggle", "Enter");
  assert.equal(await frame.locator("#history-info:visible,#history-days:visible").count(), 0);
  assert.match(await frame.innerText(".history-change"), /2026-12-20 → 2026-12-29.*100 → 120 页/s);
  assert.deepEqual(await frame.locator(".history-ranges,.history-plot,.history-change,.history .fold-toggle").evaluateAll(nodes =>
    nodes.map(n => n.id || n.className)), ["history-ranges", "history-plot", "history-change", "history-info-toggle", "history-days-toggle"]);
  await frame.press("#history-info-toggle", "Space");
  assert.match(await frame.innerText("#history-info"), /含范围之前的记录.*不按当前目标值或进度占比推算历史百分比/s);
  await frame.press("#history-days-toggle", "Enter");
  for (const range of [7, 30, 90, "all"]) {
    await click(frame, `history-range-${range}`);
    assert.equal(await frame.getAttribute(`#history-range-${range} button`, "aria-pressed"), "true");
    assert.equal(await frame.isVisible("#history-days"), true);
    assert.deepEqual(await historyDays(frame), range === 7 ? ["2026-12-29"] : ["2026-12-29", "2026-12-20"]);
  }
  await click(frame, "history-2026-12-29");
  assert.match(await frame.innerText(".history-source"), /\+20 页.*ID · y/s);
  await frame.evaluate(() => mockNt.back());
  assert.equal(await focus(frame), "goal-q");
  assert.equal(await writes(frame), 0);
});

test("UI03 zero and single day, later reading, backdated edit beyond page one, undo and restore focus", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const records = { "goal:q": { ...reading, progress: scale } };
  await seedData(frame, records);
  await click(frame, "goal-q");
  await primaryIs(frame, "logEntry");
  assert.equal(await frame.innerText("#logEntry"), "更新当前数值");
  assert.equal(await frame.locator(".trend-preview,.entries,.history-plot").count(), 0);
  assert.match(await frame.innerText(".score-panel"), /暂无记录/);
  const readingAt = (id, day, value) => logRow(id, day, value, { kind: "latest" });
  records["entry:q:y"] = readingAt("y", "2027-01-02", 75);
  await seedData(frame, records);
  await waitText(frame, ".trend-preview", "75 kg");
  assert.doesNotMatch(await frame.innerText(".trend-preview"), /→|80|0%/);
  assert.equal(await frame.innerText(".entry-value"), "75 kg");
  for (let i = 0; i < 6; i++) records[`entry:q:e${i}`] = readingAt(`e${i}`, `2026-12-${20 + i}`, 79 - i / 2);
  await seedData(frame, records);
  await waitText(frame, ".trend-preview", "76.5 → 75 kg");
  assert.equal(await frame.locator(".entry").count(), 5);
  await click(frame, "links-toggle");
  const form = await logForm(host, "editEntry-y");
  await fillEntry(form, 78, "2026-12-15", "12:00", "更正读数");
  await saveEntry(host, form);
  const focused = async id => {
    await frame.waitForSelector(`#${id}:focus`);
    assert.ok(await frame.locator(`#${id}`).evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.top >= -1 && box.bottom <= innerHeight + 1;
    }));
  };
  await focused("editEntry-y");
  assert.equal(await frame.locator(".entry").count(), 7);
  assert.match(await frame.innerText("#entry-y"), /78 kg.*更正读数/s);
  assert.equal(await frame.getAttribute("#links-toggle", "aria-expanded"), "true");
  await act(frame, "undoEntry-y");
  await focused("restoreEntry-y");
  assert.equal((await snapshot(frame))["entry:q:y"].revoked, true);
  await act(frame, "restoreEntry-y");
  await focused("undoEntry-y");
  assert.equal((await snapshot(frame))["entry:q:y"].revoked, false);
  assert.equal(await writes(frame), 3);
  await act(frame, "pause");
  await primaryIs(frame, "resume");
  assert.ok(await frame.isVisible("#editEntry-y") && !await frame.isVisible("#logEntry"));
  await act(frame, "archive");
  await primaryIs(frame, "restore");
  assert.match(await frame.innerText("#snapshot"), /归档摘要/);
  assert.equal(await frame.locator("#editEntry-y, #logEntry, .trend-preview").count(), 0);
  await click(frame, "history-toggle");
  assert.match(await frame.innerText("#history-body"), /不是当时冻结的摘要/);
});

test("UI03 section items, host return and primary jump reveal content before focus; setup and retry override folds", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const records = { "goal:q": reading, "goal:g": { ...simple, progress: weekCount }, "link:r": rowLink("r") };
  await native(frame, [{ ...repeated, status: "waiting" }]);
  await seedData(frame, records);
  await frame.waitForSelector("#goal-q");
  async function visit(item, id) {
    await frame.evaluate(item => mockNt.setContext({ item }), item);
    await frame.waitForSelector(`#${id}:focus`);
    assert.ok(await frame.locator(`#${id}`).evaluate(node => node.getBoundingClientRect().top < innerHeight && node.getBoundingClientRect().bottom > 0));
  }
  await visit("q:links", "linked-tasks");
  assert.equal(await frame.getAttribute("#links-toggle", "aria-expanded"), "true");
  await frame.press("#links-toggle", "Enter");
  assert.equal(await frame.isVisible("#linkTask"), false);
  await visit("q:info", "detail-info");
  assert.equal(await frame.innerText(".notes p"), reading.description);
  await visit("q:history", "history-toggle");
  assert.ok(await frame.isVisible("#history-range-all"));
  await visit("g:links", "linked-tasks");
  await primaryIs(frame, "viewTasks");
  await click(frame, "tasks-waiting");
  await click(frame, "links-toggle");
  assert.equal(await frame.isVisible("#open-r"), false);
  await frame.evaluate(() => mockNt.setContext({ theme: { base: "glass", dark: true } }));
  assert.equal(await frame.getAttribute("#links-toggle", "aria-expanded"), "false");
  await click(frame, "viewTasks");
  assert.equal(await focus(frame), "linked-tasks");
  assert.equal(await frame.getAttribute("#tasks-waiting button", "aria-pressed"), "true");
  await act(frame, "open-r");
  await frame.evaluate(() => {
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await frame.waitForSelector("#open-r:focus");
  assert.equal(await frame.getAttribute("#tasks-waiting button", "aria-pressed"), "true");
  await click(frame, "links-toggle");
  await native(frame, [], true);
  await primaryIs(frame, "retry");
  assert.ok(await frame.isVisible(".alert") && await frame.isVisible("#linked-tasks"));
  assert.doesNotMatch(await frame.textContent(".detail"), /原生-r|\d+%/);
  await native(frame, [repeated]);
  await primaryIs(frame, "step-r");
  await seedData(frame, { "goal:g": records["goal:g"] });
  await primaryIs(frame, "linkRepeat");
  assert.ok(await frame.isVisible("#linkTask"));
  assert.equal(await frame.locator("#links-toggle").count(), 0);
  await frame.evaluate(() => mockNt.back());
  assert.equal(await focus(frame), "goal-g");
  assert.equal(await writes(frame), 0);
});

test("UI03 mixed subgoals precede the next step, links, recent log and switchable history", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const records = { ...weightData(undefined, [60]), "result:h:weigh": { ...weigh, order: 1 },
    "result:h:submit": { ...submission, order: 2 }, "result:h:flag": { ...flag, order: 3 },
    "entry:h:w": logRow("w", "2027-01-02", 75, { kind: "latest", goalId: "h", resultId: "weigh" }),
    "link:b": { ...rowLink("b"), goalId: "h", resultId: "submit" } };
  await native(frame, [b]);
  await seedData(frame, records);
  await click(frame, "goal-h");
  await primaryIs(frame, "locateResult");
  await waitText(frame, ".detail-suggestion", "等待中");
  const order = () => frame.evaluate(() => [...document.querySelectorAll(".detail-body,.result-list,.detail-suggestion,.linked-tasks,.entries,.history")].map(n => n.className));
  const expected = ["detail-body", "result-list", "detail-suggestion", "linked-tasks", "entries", "history"];
  assert.deepEqual(await order(), expected);
  await click(frame, "locateResult");
  assert.equal(await focus(frame), "result-a");
  assert.equal(await frame.locator(".result").count(), 4);
  await native(frame, [{ ...b, status: "ready" }]);
  await primaryIs(frame, "step-b");
  assert.deepEqual(await order(), expected);
  assert.equal(await frame.innerText(".detail-suggestion .step-title"), b.title);
  assert.equal(await frame.locator(".task-row").count(), 1);
  assert.ok(await frame.isVisible("#manage-link-b") && await frame.isVisible("#manageResults"));
  await act(frame, "step-b");
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["b"]);
  await click(frame, "history-toggle");
  await historyValue(frame, "60 页");
  await frame.selectOption("#history-series", "weigh");
  await historyValue(frame, "75 kg");
  await click(frame, "history-range-all");
  await click(frame, "history-days-toggle");
  await click(frame, "history-2027-01-02");
  await native(frame, [b]);
  await primaryIs(frame, "locateResult");
  assert.equal(await frame.inputValue("#history-series"), "weigh");
  assert.equal(await frame.getAttribute("#history-range-all button", "aria-pressed"), "true");
  assert.match(await frame.innerText(".history-source"), /75 kg.*ID · w/s);
  assert.equal(await writes(frame), 0);
});

test("UI03 tasks and repeats show the next step, filters, then daily completions; recovery wins over a section item", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const order = () => frame.evaluate(() => [...document.querySelectorAll(".primary, .task-list, .history")].map(n => n.id || n.className));
  await native(frame, [{ ...a, done_at: Date.parse("2027-01-02T01:00Z") }, { ...b, status: "ready" }, repeated]);
  await seedData(frame, { "goal:g": simple, "link:a": rowLink("a"), "link:b": rowLink("b") });
  await click(frame, "goal-g");
  await primaryIs(frame, "step-b");
  assert.deepEqual(await order(), ["step-b", "task-list", "history"]);
  await click(frame, "tasks-ended");
  await click(frame, "history-toggle");
  await click(frame, "history-days-toggle");
  await click(frame, "history-2027-01-02");
  assert.match(await frame.innerText(".history-source"), /原生-a/);
  await click(frame, "manage-link-a");
  const link = await host.openLink();
  await link.waitForSelector("#current-link");
  await link.evaluate(() => mockNt.back());
  await idle(frame);
  assert.equal(await frame.getAttribute("#tasks-ended button", "aria-pressed"), "true");
  await click(frame, "back");
  await completions(frame, [completedOn("2027-01-02")]);
  await seedData(frame, { "goal:g": { ...simple, progress: weekCount }, "link:r": rowLink("r") });
  await waitText(frame, "#goal-g", "1 / 30");
  await click(frame, "goal-g");
  await primaryIs(frame, "step-r");
  assert.deepEqual(await order(), ["step-r", "task-list", "history"]);
  assert.equal(await frame.isVisible(".period-source"), false);
  await click(frame, "info-toggle");
  assert.match(await frame.innerText(".period-source"), /按实际完成日计次.*有效完成记录/);
  await click(frame, "history-toggle");
  await click(frame, "history-days-toggle");
  await click(frame, "history-2027-01-02");
  assert.match(await frame.innerText(".history-source"), /原生-r/);
  const pending = { version: 1, operationId: "op", folderId: "work", step: "link", link: actionLink("b", "q") };
  await seedData(frame, { "goal:q": reading, "create:op": pending });
  await frame.evaluate(() => mockNt.setContext({ item: "q:history" }));
  await primaryIs(frame, "retryLink-op");
  assert.equal(await frame.isVisible(".recovery"), true);
  assert.equal(await frame.isVisible("#history-body"), false);
  assert.equal(await frame.locator("#logEntry,#links-toggle").count(), 0);
  assert.equal(await writes(frame), 0);
});

test("UI03 packaged detail: empty, ordinary, long, many links, read denial and recovery", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  const scene = (name, id, check) => matrix(host, frame, `UI03 ${name}`, (s, lang, where) => {
    assert.deepEqual(s.ui03.missed, [], where);
    assert.deepEqual(s.ui03.invalid, [], where);
    assert.deepEqual(s.primary.map(b => b.id), [id], where);
    assert.equal(s.ui03.history, lang === "zh" ? "趋势与历史" : "Trends & history", where);
    check(s, lang === "zh", where);
  }, overviewSizes);
  const records = { "goal:q": reading };
  await seedData(frame, records);
  await click(frame, "goal-q");
  await scene("empty", "logEntry", (s, zh, where) => {
    assert.equal(s.primary[0].text, zh ? "记录一次进度" : "Add a first entry", where);
    assert.ok(s.primary[0].bottom <= s.viewport, where);
    assert.equal(s.ui03.links, zh ? "关联事项 · 0" : "Linked tasks · 0", where);
    assert.equal(s.ui03.preview, undefined, where);
  });
  records["entry:q:y"] = logRow("y", "2027-01-02", 20);
  await seedData(frame, records);
  await frame.waitForSelector(".entry");
  await click(frame, "links-toggle");
  await scene("ordinary", "logEntry", (s, zh, where) => {
    assert.equal(s.ui03.info, zh ? "更多信息" : "More info", where);
    assert.ok(s.primary[0].bottom <= s.viewport && s.ui03.preview.includes("20 页"), where);
  });
  const unit = "Kilometres".repeat(12);
  records["goal:q"] = { ...reading, name: longName, description: long.description, progress: { ...pageMode, unit } };
  records["entry:q:y"].note = "unbroken".repeat(15);
  await seedData(frame, records);
  await waitText(frame, "h1", longName);
  await click(frame, "info-toggle");
  await click(frame, "title-toggle");
  await scene("long", "logEntry", (s, _, where) => {
    assert.equal(s.ui03.title, longName, where);
    assert.equal(s.ui03.note.trim(), long.description.trim(), where);
    assert.ok(s.scrolled && s.ui03.preview.includes(unit), where);
  });
  await click(frame, "back");
  const rows = Array.from({ length: 120 }, (_, i) => ({ ...nativeRow(`l${i}`, "ready"), title: `Restricted task ${i}` }));
  await native(frame, rows);
  const tasks = { "goal:g": simple };
  for (const row of rows) tasks[`link:${row.id}`] = rowLink(row.id);
  await seedData(frame, tasks);
  await click(frame, "goal-g");
  await primaryIs(frame, "step-l0");
  await scene("many", "step-l0", (s, _, where) => {
    assert.ok(s.ui03.exposed && s.scrolled && s.primary[0].bottom <= s.viewport, where);
    assert.equal(s.taskRows, 120, where);
  });
  await click(frame, "links-toggle");
  await native(frame, [], true);
  await primaryIs(frame, "retry");
  await scene("denied", "retry", (s, zh, where) => {
    assert.equal(s.percentage, zh ? "数据不完整" : "Incomplete data", where);
    assert.ok(!s.ui03.exposed && !s.ui03.links, where);
  });
  await native(frame, rows);
  await primaryIs(frame, "step-l0");
  assert.equal(await frame.getAttribute("#links-toggle", "aria-expanded"), "false");
  await frame.press("#links-toggle", "Space");
  await frame.waitForSelector("#manage-link-l119");
  assert.equal(await writes(frame), 0);
  t.diagnostic(`5 UI03 scenes × 64 contexts; Edge ${page.context().browser().version()}`);
});

async function measureRegular(host) {
  const { page, frame } = host;
  await page.setViewportSize({ width: 390, height: 844 });
  await frame.waitForFunction(() => innerWidth === 390 && innerHeight === 844);
  await sceneA(host);
  return frame.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const height = id => document.getElementById(`goal-${id}`).closest("nt-card").getBoundingClientRect().height;
    return { viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).fontSize, visualViewport.scale, scrollY],
      weight: height("w"), running: height("run"), first: document.querySelector(".grid nt-card").getBoundingClientRect().top };
  });
}

test("UI02 scene A: measure regular weight and running cards at 390px", async t => {
  // An optional, previously verified release ZIP gives a like-for-like baseline
  // without swapping the candidate in dist or using the network in a test.
  if (process.env.UI02_BASELINE) {
    const old = unzipSync(readFileSync(process.env.UI02_BASELINE));
    const info = JSON.parse(strFromU8(old["plugin.json"]));
    const before = await launch(t, strFromU8(old[info.pages[0].file]));
    await before.frame.waitForSelector(".welcome");
    const sizes = await measureRegular(before);
    t.diagnostic(`${info.version} scene A: ${JSON.stringify(sizes)}`);
    assert.deepEqual(sizes.viewport, [390, 844, "16px", 1, 0]);
    assert.deepEqual(before.errors, []);
  }
  const host = await start(t);
  const { frame } = host;
  const sizes = await measureRegular(host);
  t.diagnostic(`${manifest.version} scene A: ${JSON.stringify(sizes)}`);
  assert.deepEqual(sizes.viewport, [390, 844, "16px", 1, 0]);
  assert.ok(sizes.weight > 0 && sizes.weight <= 160);
  assert.ok(sizes.running > 0 && sizes.running <= 180);
  for (const [id, title, percent, label, symbol] of [["run", "跑步", 30, "记录进度", "plus"], ["w", "体重", 50, "更新当前数值", "pencil"]]) {
    const button = frame.locator(`#quick-${id}`);
    assert.equal(await button.getAttribute("aria-label"), `${label} · ${title}`);
    assert.equal(await button.locator("nt-icon").getAttribute("name"), symbol);
    assert.equal(await frame.innerText(`#goal-${id} .percentage`), `${percent}%`);
    assert.equal(await frame.locator(`#goal-${id} .fill`).evaluate(node => node.style.width), `${percent}%`);
    assert.doesNotMatch(await frame.innerText(`#goal-${id}`), /手动记录|无截止日期/);
    const geometry = await button.evaluate(quick => {
      const tile = quick.previousElementSibling;
      const rect = selector => tile.querySelector(selector).getBoundingClientRect();
      const b = quick.getBoundingClientRect(), name = rect(".goal-name"), amount = rect(".tile-value");
      return { separate: tile.matches("button.tile") && b.left >= name.right && b.top <= name.top && b.bottom >= name.bottom,
        target: b.width >= 44 && b.height >= 44, aligned: Math.abs(amount.top - rect(".percentage").top) < 3,
        rail: rect(".track").height, ordered: name.bottom <= amount.top && amount.bottom <= rect(".track").top &&
          (!tile.querySelector(".period-tile") || rect(".track").bottom <= rect(".period-tile").top) };
    });
    assert.deepEqual(geometry, { separate: true, target: true, aligned: true, rail: 6, ordered: true });
    await frame.locator(`#goal-${id} .goal-name`).click();
    assert.equal(await frame.innerText(".detail h1"), title);
    await frame.evaluate(() => mockNt.back());
    assert.equal(await focus(frame), `goal-${id}`);
    const form = await logForm(host, `quick-${id}`);
    assert.equal(await form.innerText("h1"), label);
    assert.equal(await frame.locator(".detail").count(), 0);
    assert.equal(await focus(form), "entry-value");
    await form.evaluate(() => mockNt.back());
    await idle(frame);
    assert.equal(await focus(frame), `quick-${id}`);
  }
  assert.equal(await writes(frame), 0);
});

test("UI02 one notice, real zero, missing data, weekly vs lifetime, weighted and frozen progress", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  const old = { ...reading, due: "2027-01-02" };
  const pending = { version: 1, operationId: "op", folderId: "library", step: "verify", link: actionLink("a", "recover") };
  const records = { ...weightData({ a: 40, b: 20, c: 40 }), "goal:q": old,
    "goal:zero": { ...reading, id: "zero" }, "goal:plan": { ...normal, id: "plan", due: null }, "goal:g": simple,
    "goal:near": { ...reading, id: "near", evenPace: true, start: "2026-12-01", due: "2027-01-04" },
    "entry:near:x": logRow("x", "2026-12-10", 10, { goalId: "near" }),
    "goal:met": { ...old, id: "met" }, "entry:met:x": logRow("x", "2027-01-02", 315, { goalId: "met" }),
    "goal:week": { ...reading, id: "week", progress: weekKm }, "entry:week:x": logRow("x", "2027-01-02", 25, { goalId: "week" }),
    "goal:recover": { ...old, id: "recover" }, "create:op": pending,
    "goal:paused": transition({ ...old, id: "paused" }, "pause", 200),
    "goal:done": completeGoal({ ...old, id: "done" }, [], 250, { root: { entries: [{ id: "x", value: 325, at: 150 }] } }),
    "entry:done:x": logRow("x", "2027-01-02", 1, { goalId: "done" }), "goal:archive": transition({ ...old, id: "archive" }, "archive", 300) };
  await native(frame, [a]);
  await seedData(frame, records);
  await frame.waitForSelector("#goal-q");
  const check = async (id, tone, text, symbol, percent) => {
    const face = frame.locator(`#goal-${id}`);
    assert.equal(await face.getAttribute("data-tone"), tone, id);
    assert.match(await face.innerText(), text, id);
    const notice = face.locator(".tile-notice, .placeholder");
    assert.equal(await notice.count(), symbol ? 1 : 0, id);
    if (symbol) assert.equal(await notice.locator("nt-icon").getAttribute("name"), symbol, id);
    if (percent == null) {
      assert.equal(await face.locator(".percentage, .track, .period-tile").count(), 0, id);
      assert.doesNotMatch(await face.innerText(), /%|0 \/ 0/);
    } else {
      assert.equal(await face.locator(".percentage").innerText(), `${percent}%`, id);
      assert.equal(await face.locator(".fill").evaluate(n => n.style.width), `${percent}%`, id);
    }
  };
  await check("plan", "muted", /未设置进度/, "circle");
  await check("g", "muted", /待设置/, "circle");
  await check("zero", "normal", /累计 0 \/ 300 页/, null, 0);
  await check("h", "normal", /整体进度/, null, 60);
  await check("week", "normal", /长期 25 \/ 100 公里.*25%.*本周 25 \/ 20 公里 · 本期达标/s, null, 25);
  await check("near", "warn", /临近截止/, "clock", 3);
  await check("q", "error", /已逾期/, "clock", 0);
  await check("recover", "warn", /请先完成或放弃恢复/, "rotate-ccw", 0);
  await check("met", "success", /315 \/ 300 页.*已达标，待确认/s, "check", 100);
  assert.equal(await frame.locator("#quick-recover,#goal-met .tile-left,#goal-week .met").count(), 0);
  assert.doesNotMatch(await frame.innerText("#goal-near"), /停滞|落后/);
  // Supply optional host paints as well as exercising the mock's fallback.
  const paints = await frame.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--nt-success", "#137957");
    root.style.setProperty("--nt-warn", "#a96301");
    return ["zero", "near", "q", "met"].map(id => getComputedStyle(document.querySelector(`#goal-${id} nt-progress`).shadowRoot.querySelector(".fill")).backgroundColor);
  });
  assert.deepEqual(paints, ["rgb(40, 91, 160)", "rgb(169, 99, 1)", "rgb(180, 33, 35)", "rgb(19, 121, 87)"]);
  await frame.press("#goal-met", "Tab");
  assert.equal(await focus(frame), "confirm-met");
  assert.ok(await frame.locator("#confirm-met").evaluate(b => b.matches(":focus-visible") && getComputedStyle(b).outlineStyle !== "none"));
  await frame.press("#confirm-met", "Tab");
  assert.equal(await focus(frame), "quick-met");
  assert.ok(await frame.locator("#quick-met").evaluate(b => b.matches(":focus-visible") && getComputedStyle(b).outlineStyle !== "none"));
  await page.keyboard.press("Enter");
  const form = await host.openEntry();
  await form.waitForSelector("#entry-value");
  await form.evaluate(() => mockNt.back());
  await idle(frame);
  assert.equal(await focus(frame), "quick-met");
  await click(frame, "goal-met");
  await primaryIs(frame, "complete");
  await frame.evaluate(() => mockNt.back());
  for (const [status, id, tone, label, symbol, percent] of [["paused", "paused", "muted", /已暂停/, "pause", 0],
    ["completed", "done", "success", /325 \/ 300 页.*达成摘要/s, "check", 100], ["archived", "archive", "muted", /归档摘要/, "folder", 0]]) {
    await chooseStatus(frame, status);
    await check(id, tone, label, symbol, percent);
    assert.equal(await frame.locator(".quick-entry,.health-summary,.met").count(), 0);
  }
  assert.equal(await writes(frame), 0);
  assert.deepEqual(await snapshot(frame), records);
});

test("UI34–36: readable status text, native shapes and consistent overview/detail hierarchy", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 320, height: 568 });
  await seedData(frame, { "goal:q": { ...reading, due: "2027-01-02" }, "goal:m": { ...reading, id: "m" },
    "entry:m:x": logRow("x", "2027-01-02", 310, { goalId: "m" }), "goal:n": { ...reading, id: "n", due: "2027-01-04" } });
  await frame.waitForSelector("#goal-q");
  for (const [base, dark, radius] of [["default", false, 20], ["plain", false, 4], ["paper", true, 6], ["default", true, 20]]) {
    const result = await frame.evaluate(({ base, dark }) => {
      mockNt.setContext({ theme: { base, dark } });
      const root = document.documentElement;
      // Deliberately supply poor text colours: only the marks may use them directly.
      root.style.setProperty("--nt-warn", dark ? "#502000" : "#ffff00");
      root.style.setProperty("--nt-success", dark ? "#003322" : "#99ff99");
      const ctx = document.createElement("canvas").getContext("2d");
      function luminance(color) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, c => {
          const n = c / 255;
          return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
        });
        return .2126 * r + .7152 * g + .0722 * b;
      }
      const background = luminance(getComputedStyle(root).getPropertyValue("--nt-group"));
      const contrast = [...document.querySelectorAll(".regular .percentage,.tile-notice")].map(node => {
        const ink = luminance(getComputedStyle(node).color);
        return (Math.max(ink, background) + .05) / (Math.min(ink, background) + .05);
      });
      const styles = selector => getComputedStyle(document.querySelector(selector));
      return { contrast, sizes: ["h1", ".goal-name", ".tile-value", ".tile-notice"].map(s => parseFloat(styles(s).fontSize)),
        radius: parseFloat(styles(".quick-entry").borderRadius), fits: root.scrollWidth <= innerWidth };
    }, { base, dark });
    assert.equal(result.radius, radius);
    assert.deepEqual(result.sizes, [22, 16, 16, 14]);
    assert.ok(result.fits && result.contrast.length === 6 && result.contrast.every(c => c >= 4.5), JSON.stringify(result));
  }
  for (const [id, tone, label] of [["q", "error", "已逾期"], ["n", "warn", "临近截止"], ["m", "success", "100%"]]) {
    const bar = await frame.locator(`#goal-${id} .fill`).evaluate(n => getComputedStyle(n).backgroundColor);
    await click(frame, `goal-${id}`);
    await waitText(frame, ".score-panel", label);
    assert.equal(await frame.getAttribute(".detail-body", "data-tone"), tone);
    assert.equal(await frame.locator(".score-panel > .track .fill").evaluate(n => getComputedStyle(n).backgroundColor), bar);
    assert.equal(await frame.locator(".score-panel .percentage").evaluate(n => getComputedStyle(n).fontSize), "26px");
    await click(frame, "back");
  }
  assert.equal(await writes(frame), 0);
});

test("UI02 packaged regular cards: empty, ordinary, long units, 120 goals, denial and recovery", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  const scene = (name, count, check) => matrix(host, frame, `UI02 ${name}`, (s, lang, where) => {
    assert.equal(s.rows, count, where);
    assert.deepEqual(s.ui02.missed, [], where);
    assert.deepEqual(s.ui02.invalid, [], where);
    assert.equal(s.ui02.aligned, true, where);
    check(s.ui02, lang === "zh", where);
  }, overviewSizes);
  await scene("empty", 0, view => assert.equal(view.quick, undefined));
  const records = { "goal:run": { ...reading, id: "run", name: "跑步", progress: weekKm, updatedAt: 400 },
    "entry:run:a": logRow("a", "2026-12-23", 18, { goalId: "run" }), "entry:run:b": logRow("b", "2027-01-02", 12, { goalId: "run" }),
    "goal:w": { ...reading, id: "w", name: "体重", progress: scale, updatedAt: 300 },
    "entry:w:x": logRow("x", "2027-01-02", 75, { goalId: "w", kind: "latest" }), "link:a": actionLink("a", "run") };
  await native(frame, [{ ...a, title: "restricted-title" }]);
  await seedData(frame, records);
  await frame.waitForSelector("#quick-run");
  await scene("ordinary", 2, ({ run, quick, weight, label }, zh, where) => {
    assert.match(run, zh ? /长期 30 \/ 100 公里.*30%.*本周 12 \/ 20 公里/s : /Lifetime 30 \/ 100 公里.*30%.*This week 12 \/ 20 公里/s, where);
    assert.match(weight, zh ? /当前 75 kg · 目标 70 kg.*50%/s : /Current 75 kg · Target 70 kg.*50%/s, where);
    assert.equal(quick, zh ? "记录进度 · 跑步" : "Log progress · 跑步", where);
    assert.equal(label, zh ? "更新当前数值 · 体重" : "Update current value · 体重", where);
  });
  const unit = "kilometresWithoutSpaces".repeat(5);
  const run = { ...records["goal:run"], name: longName, progress: { ...weekKm, unit } };
  const longRows = { "goal:run": run, "entry:run:b": records["entry:run:b"], "link:a": records["link:a"] };
  await seedData(frame, longRows);
  await waitText(frame, "#goal-run", unit);
  const full = (view, _, where) => assert.equal(view.run.split(unit).length, 3, where);
  await scene("long", 1, full);
  await click(frame, "goal-run");
  assert.equal(await frame.textContent(".detail h1"), longName);
  await frame.evaluate(() => mockNt.back());
  for (let i = 1; i < 120; i++) longRows[`goal:m${i}`] = { ...reading, id: `m${i}`, name: `${longName} ${i}` };
  await seedData(frame, longRows);
  await frame.waitForSelector("#goal-m119");
  await scene("many", 120, full);
  await native(frame, [], true);
  await frame.waitForSelector("#retry");
  await scene("denied", 120, (view, zh, where) => {
    assert.equal(view.denied, true, where);
    assert.match(view.run, zh ? /数据不完整/ : /Incomplete data/, where);
    assert.doesNotMatch(view.run, /%|kilometresWithoutSpaces|restricted-title/, where);
    assert.equal(view.quick, undefined, where);
  });
  await native(frame, [a]);
  await frame.waitForSelector("#quick-run");
  assert.match(await frame.innerText("#goal-run"), /12%/);
  assert.equal(await writes(frame), 0);
  t.diagnostic(`5 UI02 scenes × 64 contexts; Edge ${page.context().browser().version()}`);
});

test("UI01 scene A: measure first regular goal from the plugin viewport", async t => {
  const host = await start(t);
  const { page, frame } = host;
  await sceneA(host);
  for (const [width, height, layout] of overviewSizes) {
    await page.setViewportSize({ width, height });
    await frame.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
    const box = await frame.evaluate(async layout => {
      mockNt.setContext({ layout, language: "zh", theme: { base: "default", dark: false } });
      scrollTo(0, 0);
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const rows = [...document.querySelectorAll(".up-next .step")].filter(b => b.offsetHeight);
      const advice = rect(".focus-advice"), quick = rect("#quick-q");
      return { scrollY, size: getComputedStyle(document.documentElement).fontSize, scale: visualViewport.scale,
        actionRow: advice.right <= quick.left && advice.top >= quick.top && advice.bottom <= quick.bottom,
        taskFirst: rows.every(b => b.querySelector(".step-title").getBoundingClientRect().bottom <= b.querySelector(".step-meta").getBoundingClientRect().top),
        top: rect(".grid nt-card").top, nameBottom: rect(".grid .goal-name").bottom,
        focus: rect(".focus-goal").width, next: rect(".up-next").width,
        art: rect(".focus-goal .landscape").width > 0,
        aligned: rect(".focus-goal").top === rect(".up-next").top && rect(".focus-goal").right < rect(".up-next").left,
        complete: rows.every((b, i) => b.getBoundingClientRect().bottom <= innerHeight &&
          (!i || rows[i - 1].getBoundingClientRect().bottom <= b.getBoundingClientRect().top) &&
          b.querySelector(".step-title").scrollWidth <= b.querySelector(".step-title").clientWidth),
        steps: rows.map(b => b.id) };
    }, layout);
    t.diagnostic(`${manifest.version} ${width}×${height}: ${JSON.stringify(box)}`);
    assert.deepEqual([box.scrollY, box.size, box.scale], [0, "16px", 1]);
    assert.ok(box.top <= (width === 320 ? 520 : width === 390 ? 450 : 400));
    assert.ok(box.taskFirst && box.actionRow);
    assert.ok(box.nameBottom <= height && box.complete);
    assert.equal(box.aligned, layout === "wide");
    assert.equal(box.art, box.focus >= 31 * 16);
    if (box.aligned) assert.ok(Math.abs(box.focus / box.next - 1.5) < .01);
    assert.deepEqual(box.steps, ["step-s0", "step-s1", "step-s2"].slice(0, width === 320 ? 1 : width === 390 ? 2 : 3));
    assert.equal(await frame.isVisible("#toggle-steps"), layout !== "wide");
    assert.match(await frame.innerText(".focus-goal"), /含今天还剩 6 天.*读完 300 页.*120 \/ 300 页.*40%.*每天 30 页.*记录进度/s);
    assert.doesNotMatch(await frame.innerText(".focus-goal"), /手动记录|百分点/);
    assert.equal(await frame.locator(".focus-goal .fill").evaluate(b => b.style.width), "40%");
  }
  assert.equal(await writes(frame), 0);
});

test("UI01 disclosure survives refresh, entry, detail, resize and scope changes without storage writes", async t => {
  const host = await start(t);
  const { page, frame } = host;
  await page.setViewportSize({ width: 320, height: 568 });
  const { records, rows } = await sceneA(host);
  const visible = () => frame.locator(".up-next .step:visible").evaluateAll(nodes => nodes.map(b => b.id));
  const all = ["step-s0", "step-s1", "step-s2"];
  const toggle = frame.locator("#toggle-steps");
  assert.equal(await toggle.innerText(), "展开其余 2 条");
  await toggle.press("Enter");
  assert.deepEqual(await visible(), all);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await toggle.innerText(), "收起");
  await native(frame, rows.map((row, i) => i === 2 ? { ...row, title: "订场" } : row));
  await waitText(frame, "#step-s2", "订场");
  assert.equal(await focus(frame), "toggle-steps");
  assert.deepEqual(await visible(), all);
  await click(frame, "step-s2");
  await idle(frame);
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["s2"]);
  assert.equal(await frame.locator(".detail").count(), 0);
  assert.equal(await focus(frame), "step-s2");
  await frame.locator(".focus-goal .focus-amount").click();
  assert.equal(await frame.innerText(".detail h1"), reading.name);
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await focus(frame), "goal-q");
  assert.deepEqual(await visible(), all);
  const form = await logForm(host, "quick-q");
  assert.equal(await frame.locator(".detail").count(), 0);
  assert.match(await form.innerText("#entry-current"), /120 \/ 300 页 · 40%/);
  await form.evaluate(() => mockNt.back());
  await idle(frame);
  assert.equal(await focus(frame), "quick-q");
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["s2"]);
  assert.deepEqual(await visible(), all);
  const offset = await frame.evaluate(() => {
    const button = document.querySelector("#goal-book");
    button.scrollIntoView({ block: "center" });
    button.focus({ preventScroll: true });
    return scrollY;
  });
  assert.ok(offset > 0);
  await page.keyboard.press("Enter");
  await frame.waitForSelector(".detail");
  await frame.evaluate(() => mockNt.back());
  assert.equal(await focus(frame), "goal-book");
  assert.equal(await frame.evaluate(() => scrollY), offset);
  assert.deepEqual(await visible(), all);
  await native(frame, rows.slice(0, 1));
  await waitSteps(frame, ["s0"]);
  assert.equal(await toggle.count(), 0);
  assert.doesNotMatch(await frame.textContent("main"), /写书评|订场/);
  await native(frame, [], true);
  await frame.waitForSelector("#retry");
  assert.equal(await frame.locator(".up-next").count(), 0);
  assert.doesNotMatch(await frame.textContent("main"), /整理项目截图|写书评|订场/);
  await native(frame, rows);
  await waitSteps(frame, ["s0", "s1", "s2"]);
  assert.deepEqual(await visible(), all);
  await toggle.press("Space");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.deepEqual(await visible(), [all[0]]);
  await page.setViewportSize({ width: 390, height: 844 });
  await waitText(frame, "#toggle-steps", "展开其余 1 条");
  assert.deepEqual(await visible(), all.slice(0, 2));
  await page.setViewportSize({ width: 1100, height: 800 });
  await toggle.waitFor({ state: "hidden" });
  assert.deepEqual(await visible(), all);
  assert.equal(await focus(frame), "step-s0");
  assert.deepEqual(await snapshot(frame), records);
  assert.equal(await writes(frame), 0);
});

test("UI01 only focus keeps status switching; schedule, reading, setup and weighted alternatives never fake a pace", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 1100, height: 800 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  const { records, rows } = await sceneA(host);
  const only = { "goal:q": records["goal:q"], "focus:card": records["focus:card"],
    "entry:q:x": records["entry:q:x"], "entry:q:y": records["entry:q:y"] };
  await seedData(frame, only);
  await frame.waitForSelector(".overview > .status-filter #goal-filter-active");
  assert.equal(await frame.locator(".grid,.goal-list-heading,.up-next,nt-empty").count(), 0);
  assert.equal(await frame.innerText("#goal-filter option:checked"), "进行中 · 1");
  assert.equal(await frame.evaluate(() => document.querySelector(".focus-goal").offsetWidth === document.querySelector(".overview").clientWidth), true);
  await frame.focus("#goal-filter-active");
  for (const state of ["paused", "completed", "archived", "active"]) {
    await page.keyboard.press(state === "active" ? "Home" : "ArrowDown");
    assert.equal(await frame.inputValue("#goal-filter select"), state);
    assert.equal(await frame.locator(".focus-goal").count(), Number(state === "active"));
    assert.equal(await focus(frame), `goal-filter-${state}`);
  }
  for (const [patch, text] of [[{ due: null }, "120 / 300 页"], [{ due: "2026-12-30" }, "今天截止"],
    [{ due: "2026-12-28" }, "已逾期"], [{ start: "2026-12-31" }, "尚未开始"]]) {
    await seedData(frame, { ...only, "goal:q": { ...only["goal:q"], ...patch, name: text } });
    await waitText(frame, ".focus-goal .goal-name", text);
    if (patch.due === null) assert.equal(await frame.innerText(".focus-heading"), "重点目标");
    else assert.match(await frame.innerText(".focus-heading"), new RegExp(text));
    assert.doesNotMatch(await frame.innerText(".focus-goal"), /每天|手动记录/);
  }
  await seedData(frame, { "goal:w": { ...records["goal:w"], due: "2027-01-04" }, "entry:w:w": records["entry:w:w"],
    "focus:card": { ...pin, goalId: "w" } });
  await frame.waitForSelector(".focus-goal #quick-w");
  assert.match(await frame.innerText(".focus-goal"), /当前 75 kg · 目标 70 kg.*50%.*更新当前数值/s);
  assert.doesNotMatch(await frame.innerText(".focus-goal"), /每天|减少|手动记录/);
  await seedData(frame, { "goal:plan": records["goal:plan"], "focus:card": { ...pin, goalId: "plan" } });
  await waitText(frame, "#goal-plan", "设置进度");
  assert.equal(await frame.locator(".percentage,.track,.quick-entry").count(), 0);
  await click(frame, "goal-plan");
  assert.equal(await frame.isVisible("#setProgress"), true);
  await frame.evaluate(() => mockNt.back());
  await seedData(frame, { ...weightData({ a: 40, b: 20, c: 40 }), "focus:card": { ...pin, goalId: "h" },
    "link:s1": actionLink("s1", "h") });
  await frame.waitForSelector(".focus-goal #step-s1");
  assert.match(await frame.innerText("#goal-h"), /整体进度.*60%/s);
  assert.doesNotMatch(await frame.innerText("#goal-h"), /0 \/ 3|每天/);
  assert.equal(await frame.locator(".up-next").count(), 0);
  const { ["focus:card"]: unused, ...unpinned } = records;
  await seedData(frame, unpinned);
  await waitSteps(frame, rows.map(row => row.id));
  assert.equal(await frame.locator(".focus-goal").count(), 0);
  assert.equal(await frame.evaluate(() => document.querySelector(".up-next").offsetWidth === document.querySelector(".overview").clientWidth), true);
  assert.equal(await writes(frame), 0);
});

test("UI01 packaged overview: empty, scene A, long content, 120 goals and denied access", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const scene = (name, count, check) => matrix(host, frame, `UI01 ${name}`, (s, lang, where) => {
    assert.equal(s.rows, count, where);
    assert.deepEqual(s.ui01.missed, [], where);
    check(s.ui01, lang === "zh", where);
  }, overviewSizes);
  await scene("empty", 0, ({ copy, visible }) => assert.deepEqual([copy, visible], [undefined, 0]));
  const { records, rows } = await sceneA(host);
  const check = ({ width, visible, toggle, copy, quick, step, advice }, zh, where) => {
    const limit = width === 320 ? 1 : width === 390 ? 2 : 3;
    assert.equal(visible, limit, where);
    assert.equal(toggle, limit === 3 ? undefined : zh ? `展开其余 ${3 - limit} 条` : `Show ${3 - limit} more`, where);
    assert.match(copy, zh ? /重点目标.*含今天还剩 6 天/s : /Focus goal.*6 days left including today/s, where);
    assert.match(advice, zh ? /每天 30 页/ : /30 页 per day/, where);
    assert.match(quick, zh ? /^记录进度 · 读完/ : /^Log progress · 读完/, where);
    assert.match(step, zh ? /整理项目截图.*打开原生详情/ : /整理项目截图.*Open/s, where);
    assert.doesNotMatch(copy, /手动记录|logged manually/, where);
  };
  await scene("regular", 8, check);
  const longRecords = { ...records, "goal:q": { ...records["goal:q"], name: longName, progress: { ...pageMode, unit: "页" + "pages".repeat(14) } } };
  await native(frame, rows.map(r => ({ ...r, title: r.title + longName })));
  await seedData(frame, longRecords);
  await waitText(frame, "#goal-q", longName);
  await scene("long", 8, (view, zh, where) => check({ ...view, advice: view.advice.replaceAll("pages", "") }, zh, where));
  for (let i = 0; i < 112; i++) longRecords[`goal:m${i}`] = { ...reading, id: `m${i}`, name: longName };
  await seedData(frame, longRecords);
  await frame.waitForSelector("#goal-m111");
  await scene("many", 120, ({ quick, copy }) => { assert.ok(quick && copy.includes("pages".repeat(14))); });
  await seedData(frame, { ...longRecords, "focus:card": { ...pin, goalId: "s0" } });
  await frame.waitForSelector(".focus-goal #step-s0");
  await native(frame, [], true);
  await frame.waitForSelector("#retry");
  await scene("denied", 120, ({ denied, copy, visible }) => assert.deepEqual([denied, copy, visible], [true, undefined, 0]));
  assert.equal(await writes(frame), 0);
  t.diagnostic(`5 UI01 scenes × 64 contexts; Edge ${page.context().browser().version()}`);
});

test("UX04 one goal, explicit focus only, no ready action, pause, archive and restore without replacement", async t => {
  const { frame, page } = await start(t);
  assert.equal(await frame.locator(".welcome #create").count(), 1);
  assert.equal(await frame.locator("#templates,.focus-goal,.up-next,#goal-filter").count(), 0);
  await seed(frame, [reading]);
  await frame.waitForSelector(".grid #goal-q");
  assert.equal(await frame.locator(".focus-goal,.up-next,.tile .date,.tile time").count(), 0);
  assert.equal(await writes(frame), 0);
  await seedData(frame, { "goal:q": reading, "focus:card": { ...pin, goalId: "q" } });
  await frame.waitForSelector(".focus-goal #goal-q");
  assert.equal(await frame.locator(".grid,.up-next,nt-empty").count(), 0);
  assert.equal(await frame.innerText("#goal-filter option:checked"), "进行中 · 1");
  assert.equal(await frame.locator(".tile").count(), 1);
  await frame.press("#goal-q", "Enter");
  assert.equal(await frame.innerText("h1"), reading.name);
  assert.equal(await frame.isVisible("#logEntry"), true);
  await act(frame, "pause");
  await frame.evaluate(() => mockNt.back());
  assert.equal(await frame.inputValue("#goal-filter select"), "paused");
  assert.equal(await focus(frame), "goal-q");
  assert.equal(await frame.locator(".focus-tag,.focus-goal,.up-next").count(), 0);
  await chooseStatus(frame, "active");
  assert.equal(await frame.innerText("nt-empty"), "没有进行中的目标");
  await chooseStatus(frame, "paused");
  await click(frame, "goal-q");
  await act(frame, "resume");
  await act(frame, "archive");
  await click(frame, "back");
  assert.equal(await frame.inputValue("#goal-filter select"), "archived");
  assert.equal(await frame.locator(".focus-tag,.focus-goal,.up-next").count(), 0);
  await click(frame, "goal-q");
  await act(frame, "restore");
  await click(frame, "back");
  assert.equal(await frame.isVisible(".focus-goal #goal-q:focus"), true);
  assert.deepEqual((await snapshot(frame))["focus:card"], { ...pin, goalId: "q" });
  assert.deepEqual(await cardWrites(page), []);
});

test("UX04 panel order, same-day winner, focus deduplication, separate task and goal destinations", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.clock.setFixedTime(new Date("2026-12-29T02:30:00Z"));
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  const { records, rows } = actionSet();
  await native(frame, rows);
  await seedData(frame, records);
  const panel = await host.openPanel();
  const expected = ["d", "a", "c"];
  await Promise.all([waitSteps(panel, expected), waitSteps(frame, expected)]);
  assert.deepEqual(await frame.locator(".up-next .step-owner").allTextContents(), ["Goal d", "Goal a", "Goal c"]);
  assert.equal(await frame.locator(".focus-goal,.grid .step").count(), 0);
  assert.deepEqual(await snapshot(frame), records);
  await seedData(frame, { ...records, "focus:card": { ...pin, goalId: "a" } });
  await frame.waitForSelector(".focus-goal #step-a");
  const panelIds = await nextIds(panel);
  assert.deepEqual(panelIds, expected);
  assert.deepEqual(await frame.locator(".up-next .step").evaluateAll(nodes => nodes.map(n => n.id.slice(5))), panelIds.filter(id => id !== "a"));
  assert.deepEqual(await frame.locator(".overview > *").evaluateAll(nodes => nodes.map(n => n.className || n.localName)),
    ["header", "focus-goal", "up-next", "pair goal-list-heading", "grid"]);
  assert.equal(await frame.locator(".overview > header #goalReview:visible").count(), 1);
  assert.equal(await frame.locator(".overview > .menu-shield,#overview-more,#goal-find").count(), 0);
  assert.deepEqual(await frame.locator(".overview > :visible").evaluateAll(nodes => nodes.map(n => n.className || n.localName)),
    ["header", "focus-goal", "up-next", "pair goal-list-heading", "grid"]);
  assert.equal(await frame.locator("#goal-a").count(), 1);
  assert.equal(await frame.locator(".grid .tile").count(), 4);
  assert.equal(await frame.innerText("#goal-filter option:checked"), "进行中 · 5");
  await panel.press("#step-c [role=button]", "Enter");
  await panel.waitForFunction(() => mockNt.opened.length === 1);
  assert.deepEqual(await panel.evaluate(() => mockNt.opened), ["c"]);
  await host.closeEditor();
  await click(frame, "step-a");
  await idle(frame);
  assert.equal(await frame.isVisible("#step-c"), false); // Short window: second suggestion starts folded.
  await frame.press("#toggle-steps", "Enter");
  assert.equal(await frame.isVisible("#step-c"), true);
  await frame.press("#step-c", "Space");
  await idle(frame);
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), ["a", "c"]);
  assert.equal(await frame.locator(".detail").count(), 0);
  for (const id of ["c", "a"]) {
    await click(frame, `goal-${id}`);
    assert.equal(await frame.innerText("h1"), `Goal ${id}`);
    await frame.evaluate(() => mockNt.back());
    assert.equal(await focus(frame), `goal-${id}`);
  }
  assert.deepEqual(await frame.evaluate(() => [mockNt.opened, mockNt.writes]), [["a", "c"], 0]);
});

test("UX04 scoped absence and denial remove a focus step and partial scores, stale clicks cannot open it", async t => {
  const host = await start(t);
  const { frame } = host;
  await native(frame, focusTasks);
  await seedData(frame, focusRecords);
  await frame.waitForSelector(".focus-goal #step-b");
  assert.equal(await frame.locator(".up-next,.step-date,.date,nt-empty").count(), 0);
  await frame.evaluate(() => { window.wasReady = document.getElementById("step-b"); });
  await native(frame, [a]);
  await waitText(frame, ".grid #goal-g", "数据不完整");
  assert.equal(await frame.locator(".focus-goal,.up-next,.percentage,.tile-left,.track").count(), 0);
  assert.doesNotMatch(await frame.innerText("main"), /原生-b|%|1 \/ 1/);
  await frame.evaluate(() => window.wasReady.click());
  await waitText(frame, ".alert", "事项不可用");
  assert.deepEqual(await frame.evaluate(() => mockNt.opened), []);
  await native(frame, focusTasks, true);
  await frame.waitForSelector("#retry");
  assert.equal(await frame.locator(".step,.focus-tag,.tile-progress").count(), 0);
  await native(frame, focusTasks);
  await frame.waitForSelector(".focus-goal #step-b");
  assert.equal(await frame.innerText("#goal-g .percentage"), "50%");
  await native(frame, [a, b]);
  await waitText(frame, ".focus-goal .step-hint", "等待中");
  assert.equal(await frame.locator(".up-next,.step,.grid,nt-empty").count(), 0);
  assert.deepEqual(await snapshot(frame), focusRecords);
  assert.equal(await writes(frame), 0);
});

test("UX04 actual quantities, decrease, check-ins, separate period and lifetime gaps, weighted and unset cards", async t => {
  const { frame } = await periodHost(t);
  await native(frame, [a, b, nativeRow("x", "done"), repeated]);
  await completions(frame, [completedOn("2026-12-27"), completedOn("2027-01-02", 1)]);
  const records = { ...weightData({ a: 40, b: 20, c: 40 }), "goal:g": simple, "goal:a": normal,
    "link:a": rowLink("a"), "link:b": rowLink("b"), "link:x": rowLink("x"),
    "goal:q": reading, "entry:q:p": logRow("p", "2027-01-01", 60),
    "goal:w": { ...reading, id: "w", progress: scale },
    "entry:w:v": logRow("v", "2027-01-01", 75, { goalId: "w", kind: "latest" }),
    "goal:km": { ...reading, id: "km", progress: weekKm },
    "entry:km:old": logRow("old", "2026-12-27", 18, { goalId: "km" }),
    "entry:km:now": logRow("now", "2027-01-02", 12, { goalId: "km" }),
    "goal:r": { ...simple, id: "r", progress: weekCount }, "link:r": { ...rowLink("r"), goalId: "r" },
    "goal:empty": { ...simple, id: "empty" } };
  await seedData(frame, records);
  await frame.waitForSelector("#goal-g");
  const text = id => frame.innerText(`#goal-${id}`);
  assert.match(await text("g"), /已完成 2 \/ 3 项.*还剩 1 项.*67%/s);
  assert.match(await text("q"), /累计 60 \/ 300 页.*还剩 240 页.*20%/s);
  assert.match(await text("w"), /当前 75 kg · 目标 70 kg.*还需减少 5 kg.*50%/s);
  assert.match(await text("km"), /长期 30 \/ 100 公里.*还剩 70 公里.*30%.*本周 12 \/ 20 公里.*还剩 8 公里/s);
  assert.match(await text("r"), /长期 2 \/ 30 次.*还剩 28 次.*7%.*本周 1 \/ 3 次.*还剩 2 次/s);
  assert.match(await text("h"), /整体进度.*60%/s);
  assert.doesNotMatch(await text("h"), /0 \/ 3|还剩/);
  assert.match(await text("a"), /未设置进度/);
  assert.match(await text("empty"), /待设置/);
  assert.doesNotMatch(await text("empty") + await text("a"), /%|0 \/ 0/);
  await frame.evaluate(() => mockNt.setContext({ language: "en" }));
  assert.match(await text("g"), /2 \/ 3 tasks done.*Remaining: 1 task/s);
  assert.match(await text("w"), /Current 75 kg · Target 70 kg.*Decrease needed: 5 kg/s);
  await seedData(frame, { ...records, "entry:q:p": logRow("p", "2027-01-01", 320) });
  await waitText(frame, "#goal-q", "320 / 300");
  assert.match(await text("q"), /100%.*Target reached/s);
  assert.doesNotMatch(await text("q"), /Remaining|No due date/);
  assert.equal(await writes(frame), 0);
});

test("UX04 keyboard filter and return isolate four statuses; frozen amounts survive changed or unavailable inputs", async t => {
  const { frame, page } = await start(t);
  const done = completeGoal({ ...reading, id: "done" }, [], 200, { root: { entries: [{ id: "u", value: 315, at: 150 }] } });
  const old = transition({ ...simple, id: "old" }, "archive", 300, [], { root: { tasks: [
    { id: "hidden", status: "done", role: "count" }, { id: "gone", status: "ready", role: "count" }] } });
  const records = { ...focusRecords, "goal:paused": transition({ ...reading, id: "paused" }, "pause", 150),
    "goal:done": done, "entry:done:u": logRow("u", "2026-12-01", 42, { goalId: "done" }), "goal:old": old,
    "link:hidden": { ...rowLink("hidden"), goalId: "old" }, "goal:q": reading, "link:y": actionLink("y", "q") };
  await native(frame, [...focusTasks, nativeRow("y", "ready")]);
  await seedData(frame, records);
  await waitSteps(frame, ["b", "y"]);
  assert.deepEqual(await frame.locator("#goal-filter select option").allTextContents(), ["进行中 · 2", "已暂停 · 1", "已完成 · 1", "已归档 · 1"]);
  for (const [status, id, expected] of [["paused", "paused", /0 \/ 300 页/], ["completed", "done", /315 \/ 300 页.*达成摘要/s],
    ["archived", "old", /已完成 1 \/ 2 项.*50%.*归档摘要/s], ["active", "g", /已完成 1 \/ 2 项/]]) {
    await frame.focus("#goal-filter");
    await page.keyboard.press(status === "active" ? "Home" : "ArrowDown");
    assert.equal(await frame.inputValue("#goal-filter select"), status);
    assert.equal(await focus(frame), "goal-filter");
    if (status !== "active") assert.equal(await frame.locator(".up-next,.focus-goal,.step,.focus-tag").count(), 0);
    else assert.deepEqual(await nextIds(frame), ["b", "y"]);
    assert.match(await frame.innerText(`#goal-${id}`), expected);
    await frame.press(`#goal-${id}`, "Enter");
    assert.equal(await frame.innerText("h1"), records[`goal:${id}`].name);
    assert.equal(await frame.evaluate(() => mockNt.back()), true);
    assert.equal(await focus(frame), `goal-${id}`);
    assert.equal(await frame.inputValue("#goal-filter select"), status);
  }
  assert.deepEqual(await snapshot(frame), records);
  assert.equal(await writes(frame), 0);
});

test("UX04 packaged overview: welcome, ordinary, long names, 120 goals and restricted focus across 48 contexts", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const scene = (name, count, focused, steps, check) => matrix(host, frame, `UX04 ${name}`, (s, lang, where) => {
    const zh = lang === "zh";
    const view = s.overview;
    assert.deepEqual(view.collisions, [], where);
    assert.equal(s.rows, count, where);
    assert.equal(s.steps, steps, where);
    assert.equal(view.focus, focused ? zh ? "重点目标" : "Focus goal" : undefined, where);
    assert.equal(view.count, count - Number(focused), where);
    assert.equal(view.status, count ? `${zh ? "进行中" : "Active"} · ${count}` : undefined, where);
    assert.deepEqual(view.headings, [...(steps > Number(focused) ? [zh ? "接下来" : "Next"] : []),
      ...(count ? [zh ? "我的目标" : "My goals"] : [])], where);
    check(s, zh, where);
  });
  await scene("empty", 0, false, 0, (s, zh, where) => assert.equal(s.text, zh ? "还没有目标" : "No goals yet", where));
  await native(frame, [...focusTasks, nativeRow("y", "ready")]);
  const regular = { ...focusRecords, "goal:q": reading, "link:y": actionLink("y", "q") };
  await seedData(frame, regular);
  await waitSteps(frame, ["b", "y"]);
  await scene("ordinary", 2, true, 2, (s, zh, where) => {
    assert.match(s.overview.copy, zh ? /已完成 1 \/ 2 项.*还剩 1 项/s : /1 \/ 2 tasks done.*Remaining: 1 task/s, where);
  });
  const { rows, records } = actionSet(true);
  const pinned = { ...records, "focus:card": { ...pin, goalId: "a" } };
  await native(frame, rows);
  await seedData(frame, pinned);
  await frame.waitForSelector(".focus-goal #goal-a");
  await scene("long", 5, true, 3, (s, _, where) => assert.match(s.overview.copy, /读完三百页/, where));
  for (let i = 0; i < 115; i++) {
    const id = `many-${i}`;
    pinned[`goal:${id}`] = { ...reading, id, name: `${i} ${longName}`, progress: { ...weekKm, unit: "kilometres".repeat(8) } };
  }
  await seedData(frame, pinned);
  await frame.waitForSelector("#goal-many-114");
  await scene("many", 120, true, 3, (s, _, where) => assert.equal(s.scrolled, true, where));
  await page.setViewportSize({ width: 320, height: 568 });
  await frame.evaluate(() => mockNt.setContext({ layout: "narrow" }));
  const y = await frame.evaluate(() => {
    const tile = document.getElementById("goal-many-55");
    tile.scrollIntoView({ block: "center" });
    tile.focus({ preventScroll: true });
    return scrollY;
  });
  assert.ok(y > 1000);
  await page.keyboard.press("Enter");
  await frame.waitForSelector(".detail");
  await frame.evaluate(() => mockNt.back());
  assert.equal(await focus(frame), "goal-many-55");
  assert.equal(await frame.evaluate(() => scrollY), y);
  await native(frame, [], true);
  await frame.waitForSelector("#retry");
  await scene("restricted", 120, false, 0, (s, zh, where) => {
    assert.match(s.overview.copy, zh ? /数据不完整/ : /Incomplete data/, where);
    assert.doesNotMatch(s.overview.copy, /%|veryLongTask/, where);
  });
  await page.setViewportSize({ width: 320, height: 180 });
  await frame.evaluate(() => { mockNt.setContext({ layout: "narrow" }); document.documentElement.style.fontSize = "24px"; });
  await frame.locator(".grid .tile").last().scrollIntoViewIfNeeded();
  assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth && scrollY > 0));
  const form = await open(host);
  await form.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await form.fill("#name", "阅读");
  await chooseMethod(form, "sum");
  await form.fill("#target", "300");
  await form.fill("#unit", "页");
  await form.locator("#save").scrollIntoViewIfNeeded();
  assert.ok(await form.evaluate(() => {
    const b = document.getElementById("save").getBoundingClientRect();
    return b.top >= 0 && b.bottom <= innerHeight && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2).closest("#save");
  }));
  await click(form, "cancel");
  await idle(frame);
  assert.equal(await writes(frame), 0);
  t.diagnostic(`5 UX04 scenes × 48 contexts; 320 × 180 at 24px; ${page.context().browser().version()}`);
});

test("UX06 ordinary creation stays direct with no templates, templates only, goals and templates, or an invalid template", async t => {
  const host = await start(t);
  const library = libraryData();
  for (const [db, usable] of [[{}, false], [library, true], [{ ...library, "goal:q": reading }, true], [{ "template:x": { version: 999 } }, false]]) {
    await seedData(host.frame, db);
    await host.reload();
    const page = host.frame;
    await page.waitForSelector("#create");
    assert.equal(await page.locator("#templates,#review-export,#review-download").count(), 0);
    const form = await open(host);
    assert.equal(await form.isVisible("#templates"), usable);
    assert.equal(await focus(form), "name");
    assert.equal(await selectedMethod(form), "");
    await form.fill("#name", "直接新建");
    await saveForm(host, form);
    await page.waitForSelector("#setProgress");
    const state = await snapshot(page);
    const added = copiesOf(state, "goal:").filter(g => g.name === "直接新建");
    assert.equal(added.length, 1);
    assert.equal(added[0].progress, null);
    assert.deepEqual(state, { ...db, [`goal:${added[0].id}`]: added[0] });
    const edit = await open(host, "edit");
    assert.equal(await edit.isVisible("#templates"), false);
    await click(edit, "cancel");
    await idle(page);
    await act(page, "back");
  }
});

test("UX06 bilingual quick start: create a 300-page goal directly, log +20, then show the returning action", async t => {
  const host = await start(t);
  const { frame } = host;
  for (const lang of ["zh", "en"]) {
    const zh = lang === "zh";
    const [name, unit, first, next] = zh ? ["读完 300 页", "页", "记录一次进度", "记录进度"] :
      ["Read 300 pages", "pages", "Add a first entry", "Log progress"];
    const guide = strFromU8(files[zh ? "README.md" : "README.en.md"]);
    const db = libraryData();
    await seedData(frame, db);
    await frame.evaluate(language => mockNt.setContext({ language }), lang);
    const form = await open(host);
    assert.ok(await form.isVisible("#templates"));
    await form.fill("#name", name);
    await chooseMethod(form, "sum");
    for (const selector of ["#mode input:checked + .method-face strong", "#templates"]) {
      assert.ok(guide.includes(await form.innerText(selector)), `${lang}: ${selector}`);
    }
    await form.fill("#target", "300");
    await form.fill("#unit", unit);
    await saveForm(host, form);
    await primaryIs(frame, "logEntry");
    assert.equal(await frame.innerText("#logEntry"), first);
    const [goal] = copiesOf(await snapshot(frame), "goal:");
    assert.equal(goal.name, name);
    assert.deepEqual(goal.progress, { kind: "sum", start: 0, target: 300, unit });
    await act(frame, "back");
    const quick = `quick-${goal.id}`;
    assert.equal(await frame.getAttribute(`#${quick}`, "aria-label"), `${first} · ${name}`);
    const entry = await logForm(host, quick);
    assert.equal(await entry.innerText("h1"), first);
    await entry.getByRole("button", { name: `+20 ${unit}` }).click();
    await assertForecast(entry, { ...pageMode, unit }, 0, 20, 0, 7, lang);
    assert.deepEqual(await snapshot(frame), { ...db, [`goal:${goal.id}`]: goal });
    await click(entry, "entry-save");
    await idle(frame);
    assert.equal(await frame.getAttribute(`#${quick}`, "aria-label"), `${next} · ${name}`);
    assert.equal(await focus(frame), quick);
    assert.deepEqual((await entryRows(frame)).map(e => e.value), [20]);
    await click(frame, `goal-${goal.id}`);
    await waitScore(frame, "7%");
    assert.equal(await frame.innerText("#logEntry"), next);
    await act(frame, "back");
    for (const label of [name, first, next, "+20"]) assert.ok(guide.includes(label), `${lang}: ${label}`);
  }
});

test("UX06 preview, cancel, system back and confirmed deletion preserve raw input and hidden drafts without preview writes", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  const db = { "goal:q": reading, ...libraryData(), [reviewKey]: weeklyNote };
  await seedData(frame, db);
  await frame.waitForSelector("#goal-q");
  let editor = await open(host);
  await editor.fill("#name", "  草稿  ");
  await editor.evaluate(() => mockNt.pickLook({ color: "#ee9911", icon: "book" }));
  await click(editor, "look");
  await editor.fill("#due", "2027-0");
  await chooseMethod(editor, "sum");
  await editor.fill("#baseline", "10");
  await editor.fill("#target", "300");
  await editor.fill("#unit", "页");
  await expandEditorSettings(editor);
  await editor.check("#whole [role=switch]");
  await editor.selectOption("#period", "month");
  await editor.fill("#period-target", "25");
  await editor.fill("#description", "草稿说明\n第二行");
  await editor.fill("#start", "2027-01-01");
  await editor.selectOption("#pace select", "even");
  await chooseMethod(editor, "frequency");
  await editor.selectOption("#count-by select", "days");
  await editor.fill("#target", "100");
  await editor.fill("#period-target", "3");
  for (const action of ["cancel", "back", "delete"]) {
    await editor.press("#templates button", "Enter");
    const form = await host.openTemplate();
    await form.waitForSelector("#template-save");
    assert.deepEqual(await form.evaluate(() => nt.context.args), { action: "templates", id: null });
    await form.fill("#copy-name", "不保存的预览");
    await form.fill("#copy-date", "2026-12-30");
    await waitText(form, "#copy-preview", "2027-01-04");
    if (action === "cancel") await click(form, "template-cancel");
    if (action === "back") await form.evaluate(() => mockNt.back());
    if (action === "delete") {
      await form.evaluate(() => mockNt.confirm(true));
      await click(form, "template-delete");
      delete db["template:tpl1"];
    }
    editor = await host.openEditor();
    await editor.waitForSelector("#fields");
    assert.equal(await editor.isVisible("#templates"), action !== "delete");
    assert.equal(await focus(editor), action === "delete" ? "name" : "templates");
    assert.deepEqual(await snapshot(frame), db);
    assert.equal(await writes(frame), action === "delete" ? 1 : 0);
    assert.equal(await selectedMethod(editor), "frequency");
    assert.deepEqual(await editor.evaluate(() => ["name", "due", "count-by", "target", "period", "period-target", "start", "description", "pace"].map(id => document.getElementById(id).value)),
      ["  草稿  ", "2027-0", "days", "100", "week", "3", "2027-01-01", "草稿说明\n第二行", "even"]);
    assert.equal(await editor.isVisible("#description"), true);
  }
  await chooseMethod(editor, "sum");
  assert.equal(await selectedMethod(editor), "sum");
  assert.deepEqual(await editor.evaluate(() => ["baseline", "target", "unit", "period", "period-target"].map(id => document.getElementById(id).value)),
    ["10", "300", "页", "month", "25"]);
  assert.equal(await editor.isChecked("#whole [role=switch]"), true);
  await page.setViewportSize({ width: 320, height: 180 });
  await editor.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await editor.fill("#due", "2027-12-31");
  await saveForm(host, editor);
  const saved = copiesOf(await snapshot(frame), "goal:").find(g => g.name === "草稿");
  assert.deepEqual([saved.icon, saved.color, saved.evenPace, saved.progress.wholeUnits, saved.progress.period.target], ["book", "#ee9911", true, true, 25]);
});

test("UX06 oversized UTF-8 draft stays editable instead of being lost at the dialog size limit", async t => {
  const host = await start(t);
  const { frame } = host;
  await seedData(frame, { ...libraryData(), "goal:q": reading });
  await frame.waitForSelector("#goal-q");
  const form = await open(host);
  await expandEditorSettings(form);
  const note = "书".repeat(34000);
  await form.fill("#description", note);
  await click(form, "templates");
  await waitText(form, "#error", "草稿太长");
  assert.equal(await form.inputValue("#description"), note);
  assert.equal(await form.isEditable("#description"), true);
  assert.equal(await writes(frame), 0);
  await form.fill("#description", "缩短后仍可进入模板");
  await click(form, "templates");
  const preview = await host.openTemplate();
  await preview.waitForSelector("#template-save");
  await click(preview, "template-cancel");
  const restored = await host.openEditor();
  assert.equal(await restored.inputValue("#description"), "缩短后仍可进入模板");
  assert.equal(await writes(frame), 0);
});

async function overviewReview(host) {
  const { frame } = host;
  const direct = frame.locator(".overview header .review-action");
  assert.equal(await frame.locator("#overview-more").count(), 0);
  const control = direct.locator("button").or(frame.locator("button.review-action"));
  await control.focus();
  assert.equal(await focus(frame), await direct.getAttribute("id"));
  await control.press("Enter");
  const form = await host.openReview();
  await checkPeriod(form, reviewWeek.from, reviewWeek.to);
  return form;
}

test("UX06 name only → set up tracking → link → task completion → confirm → shared review and scoped export", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  const create = await open(host);
  await create.fill("#name", "交书评");
  await saveForm(host, create);
  const setup = await open(host, "setProgress");
  await chooseMethod(setup, "tasks");
  assert.equal(await setup.innerText("#mode input:checked + .method-face strong"), "完成事项");
  await saveForm(host, setup);
  await primaryIs(frame, "addTask");
  await native(frame, [nativeRow("a", "ready")]);
  const link = await pick(host, "a");
  assert.equal(await link.innerText("#link-role option:checked"), "完成后更新进度");
  await closeLink(host, link);
  await waitScore(frame, "0%");
  await native(frame, [{ ...a, done_at: Date.parse("2027-01-03T04:00Z") }]);
  await waitScore(frame, "100%");
  const id = (await snapshot(frame))["link:a"].goalId;
  assert.equal((await snapshot(frame))[`goal:${id}`].status, "active");
  await act(frame, "complete", true);
  await primaryIs(frame, "viewSummary");
  await act(frame, "back");
  const before = await writes(frame);
  const cancelled = await overviewReview(host);
  await cancelled.evaluate(() => mockNt.back());
  await idle(frame);
  assert.equal(await focus(frame), "goalReview");
  assert.equal(await writes(frame), before);
  const review = await overviewReview(host);
  await waitText(review, "#review-goals", "交书评");
  assert.match(await review.innerText("#review-stats"), /确认达成\s*1/);
  await review.fill("#review-note", weeklyNote.note);
  await review.fill("#review-step", weeklyNote.step);
  await click(review, "review-save");
  await waitText(review, "#review-message", "复盘已保存");
  assert.deepEqual((await snapshot(frame))[reviewKey], weeklyNote);
  assert.equal(await page.evaluate(() => mockHost.saves.length), 0);
  await prepareReview(review, `goal:${id}`);
  const scoped = await downloadReview(host, review);
  assert.deepEqual(scoped.goals.map(goal => goal.id), [id]);
  assert.equal(Object.hasOwn(scoped, "review"), false);
  await click(review, "review-close");
  await idle(frame);
  assert.equal(await focus(frame), "goalReview");
  const done = await openReview(host);
  assert.deepEqual([await done.inputValue("#review-note"), await done.inputValue("#review-step")], [weeklyNote.note, weeklyNote.step]);
  await done.fill("#review-step", "继续阅读");
  await click(done, "review-save");
  await waitText(done, "#review-message", "复盘已保存");
  await click(done, "review-close");
  await page.waitForFunction(() => !mockHost.editor);
  await host.closeDone();
  const again = await overviewReview(host);
  assert.equal(await again.inputValue("#review-step"), "继续阅读");
  assert.deepEqual(copiesOf(await snapshot(frame), "review:"), [{ ...weeklyNote, step: "继续阅读" }]);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("UX06 personal template with a live source: select, rename and shift without copying tasks, entries, reviews or completion", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const db = { ...copyData(), ...libraryData(), [reviewKey]: weeklyNote };
  const another = makePlan(structureOf(reading, []), "个人模板 B", () => "other", 180);
  db["template:other"] = another;
  await native(frame, [a]);
  await seedData(frame, db);
  await frame.waitForSelector("#goal-h");
  const form = await templateWindow(host, "templates");
  assert.equal(await form.inputValue("#copy-name"), "个人模板 B");
  await form.selectOption("#template-list", "tpl1");
  await form.fill("#copy-name", "独立副本");
  await form.fill("#copy-date", "2026-12-30");
  await waitText(form, "#copy-preview", "2027-01-04");
  assert.equal(await writes(frame), 0);
  await finishTemplate(host, form);
  await waitScore(frame, "0%");
  const state = await snapshot(frame);
  const [copy] = copiesOf(state, "goal:").filter(g => g.id !== "h");
  const rows = copiesOf(state, `result:${copy.id}:`).sort((x, y) => x.order - y.order);
  assert.deepEqual([copy.name, copy.start, copy.due, copy.status, copy.summary, rows[0].due, rows[2].progress.doneAt],
    ["独立副本", "2026-12-30", "2027-01-04", "active", null, "2026-12-31", null]);
  assert.deepEqual(rows.map(r => copy.progress.weights[r.id]), [40, 20, 40]);
  assert.equal(new Set([copy.id, ...rows.map(r => r.id), "h", "a", "b", "c", "tpl1", "tpl2", "tpl3", "tpl4"]).size, 12);
  assert.doesNotMatch(JSON.stringify([copy, ...rows]), /原生-a|不带入|taskId|linkedAt|第一章/);
  assert.deepEqual(state, { ...db, [`goal:${copy.id}`]: copy, ...Object.fromEntries(rows.map(r => [`result:${copy.id}:${r.id}`, r])) });
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
});

test("UX06 bilingual tracking, role, panel, trend and review labels agree and preserve user-authored legacy words", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const legacy = "关键结果 · Key results · 仅行动";
  const db = { ...metrics, "goal:q": { ...reading, name: legacy }, "link:a": actionLink("a", "q"),
    "goal:g": simple, "link:b": rowLink("b"), ...libraryData() };
  await native(frame, [a, b]);
  await seedData(frame, db);
  await frame.waitForSelector("#quick-q");
  for (const language of ["zh", "en"]) {
    const zh = language === "zh";
    await frame.evaluate(language => mockNt.setContext({ language }), language);
    const add = zh ? "累计数量" : "Add amounts", latest = zh ? "更新当前数值" : "Update current value";
    const first = zh ? "记录一次进度" : "Add a first entry", tasks = zh ? "按事项完成" : "Task completion";
    const count = zh ? "完成后更新进度" : "Counts toward progress", only = zh ? "仅关联，不影响进度" : "Linked only";
    assert.equal(await frame.getAttribute("#quick-q", "aria-label"), `${first} · ${legacy}`);
    await click(frame, "goal-q");
    assert.equal(await frame.innerText(".score-panel h2"), add);
    assert.equal(await frame.innerText("#logEntry"), first);
    await waitText(frame, ".history", zh ? "趋势与历史" : "Trends & history");
    await waitText(frame, ".task-row", only);
    const edit = await open(host, "edit");
    assert.equal(await edit.inputValue("#name"), legacy);
    assert.equal(await edit.innerText("#mode-label"), zh ? "如何跟踪进度？" : "How do you want to track progress?");
    assert.deepEqual(await edit.locator("#method-sum-title,#method-latest-title").allTextContents(), [add, zh ? "更新数值" : latest]);
    assert.equal(await edit.textContent("#method-tasks-title"), zh ? "完成事项" : tasks);
    assert.equal(await edit.textContent("#method-frequency-title"), zh ? "重复打卡" : "Repeated check-ins");
    await click(edit, "cancel");
    await idle(frame);
    const detail = await host.openDetail("a");
    await waitText(detail, "#detail-log-entry", first);
    await click(detail, "detail-log-entry");
    const entry = await host.openEntry();
    await entry.waitForSelector("#entry-fields");
    assert.equal(await entry.innerText("h1"), first);
    await click(entry, "entry-cancel");
    await host.page.waitForFunction(() => !mockHost.editor);
    await host.closeDetail();
    await act(frame, "back");
    await click(frame, "goal-g");
    await waitText(frame, ".score-panel h2", tasks);
    await waitText(frame, ".task-row", count);
    const link = await host.openMenu("b");
    await link.waitForSelector("#link-role");
    assert.deepEqual(await link.locator("#link-role select option").allTextContents(), [count, only]);
    await closeLink(host, link, "link-cancel");
    const task = await host.openDetail("b");
    await waitText(task, ".detail-basis", count);
    await host.closeDetail();
    await act(frame, "back");
    const template = await templateWindow(host, "templates");
    for (const key of [tasks, add, zh ? "手动完成" : "Mark manually", zh ? "进度占比" : "progress weights"]) await waitText(template, "#copy-preview", key);
    await finishTemplate(host, template, "template-cancel");
    const form = await overviewReview(host);
    assert.equal(await form.title(), zh ? "目标复盘" : "Goal review");
    await click(form, "review-close");
    await idle(frame);
  }
  assert.deepEqual(await snapshot(frame), db);
  assert.equal(await writes(frame), 0);
});

test("UX06 packaged direct review, editor and preview: empty, ordinary, long, many, denied", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  const scene = (surface, name, check) => matrix(host, surface, `UX06 ${name}`, (s, lang, where) => {
    assert.deepEqual(s.ux06.missed, [], where);
    assert.doesNotMatch(s.ux06.body, /关键结果|结果权重|手动里程碑|计入结果|仅行动|待记录数值|设为重点卡片|key results?|result weights|manual milestone|log a value|set focus card/i, where);
    check(s, lang === "zh", where);
  });
  const menu = (s, zh, where) => assert.equal(s.ux06.review, zh ? "目标复盘" : "Goal review", where);
  await scene(frame, "empty", (s, zh, where) => {
    assert.equal(s.ux06.review, undefined, where);
  });
  const db = { "goal:q": reading, ...libraryData(longName) };
  await seedData(frame, db);
  await frame.waitForSelector("#quick-q");
  await scene(frame, "ordinary", menu);
  const editor = await open(host);
  await editor.fill("#name", longName);
  await chooseMethod(editor, "latest");
  await scene(editor, "editor", (s, zh, where) => {
    assert.equal(s.draft, longName, where);
    assert.equal(s.ux06.template, zh ? "从模板创建" : "Create from template", where);
  });
  const preview = await templateWindow(host, "templates", "#template-save", editor);
  await scene(preview, "long template", (s, zh, where) => {
    assert.equal(s.previewRows, 3, where);
    assert.ok(s.ux06.copy.includes(zh ? "子目标" : "Subgoals"), where);
    assert.ok(s.ux06.copy.includes(longName), where);
  });
  await finishTemplate(host, preview, "template-cancel");
  for (let i = 0; i < 100; i++) db[`goal:g${i}`] = { ...reading, id: `g${i}`, name: `${i} ${longName}` };
  await seedData(frame, db);
  await frame.waitForSelector("#goal-g99");
  await scene(frame, "many", (s, zh, where) => { menu(s, zh, where); assert.equal(s.rows, 101, where); assert.ok(s.scrolled, where); });
  await native(frame, [], true);
  await seedData(frame, { ...goals, "link:b": rowLink("b"), [reviewKey]: { ...weeklyNote, note: "长".repeat(400) } });
  await frame.waitForSelector(".alert");
  await scene(frame, "denied", (s, zh, where) => { menu(s, zh, where); assert.ok(s.ux06.body.includes(zh ? "数据不完整" : "Incomplete data"), where); });
  const review = await overviewReview(host);
  await scene(review, "denied review", (s, zh, where) => assert.ok(s.ux06.body.includes(zh ? "无法读取宿主数据" : "Host data unavailable"), where));
  assert.equal(await writes(frame), 0);
  t.diagnostic(`7 UX06 scenes × 48 contexts, direct review hit tests and focus, ${page.context().browser().version()}`);
});

test("UI04 native radio navigation, bilingual names and direct fields; selection and cancel do not write", async t => {
  const host = await start(t);
  const form = await open(host);
  await form.fill("#name", "阅读");
  assert.equal(await form.locator("#number-kind,select#mode").count(), 0);
  for (const language of ["en", "zh"]) {
    await form.evaluate(language => mockNt.setContext({ language }), language);
    const zh = language === "zh";
    const group = form.getByRole("radiogroup", { name: zh ? "如何跟踪进度？" : "How do you want to track progress?" });
    const titles = zh ? ["完成事项", "累计数量", "更新数值", "重复打卡", "拆分子目标", "稍后设置"] :
      ["Task completion", "Add amounts", "Update current value", "Repeated check-ins", "Break into subgoals", "Decide later"];
    const guide = strFromU8(files[zh ? "README.md" : "README.en.md"]);
    for (const name of titles) {
      const radio = group.getByRole("radio", { name, exact: true });
      assert.ok(guide.includes(name));
      assert.ok(await radio.evaluate(r => document.getElementById(r.getAttribute("aria-describedby")).innerText.trim()));
    }
    assert.match(await group.innerText(), /20.*\n[\s\S]*75 kg/);
  }
  assert.equal(await form.isVisible("#clear-due"), false);
  await form.evaluate(() => mockNt.pickDate("2028-02-29"));
  await click(form, "pick-due");
  assert.equal(await form.inputValue("#due"), "2028-02-29");
  await form.press("#clear-due", "Tab");
  assert.equal(await focus(form), "method-later");
  await click(form, "clear-due");
  assert.equal(await focus(form), "due");
  assert.equal(await form.inputValue("#due"), "");
  assert.equal(await form.isVisible("#clear-due"), false);
  await form.fill("#due", "2028-03-01");
  assert.ok(await form.isVisible("#clear-due"));
  await form.fill("#due", "");
  await form.press("#pick-due", "Tab");
  assert.equal(await focus(form), "method-later");
  await host.page.keyboard.press("Space");
  assert.equal(await form.getByRole("radio").count(), 1);
  await form.press("#reselect-mode", "Enter");
  assert.equal(await focus(form), "method-later");
  for (const [key, kind, fields] of [["ArrowDown", "tasks", []], ["ArrowRight", "sum", ["baseline", "target", "unit"]],
    ["ArrowDown", "latest", ["baseline", "target", "unit"]], ["ArrowRight", "frequency", ["count-by", "target", "period", "period-target"]],
    ["ArrowRight", "results", []], ["ArrowLeft", "frequency", ["count-by", "target", "period", "period-target"]]]) {
    await host.page.keyboard.press(key);
    assert.equal(await focus(form), `method-${kind}`);
    assert.equal(await selectedMethod(form), kind);
    assert.equal(await form.getByRole("radio").count(), 6);
    assert.equal(await form.locator("#mode :checked").count(), 1);
    assert.ok(await form.evaluate(() => getComputedStyle(document.activeElement.nextElementSibling).outlineStyle !== "none"));
    assert.deepEqual(await form.locator("#counting select:visible,#measurement input:visible,#period-fields :is(input,select):visible")
      .evaluateAll(nodes => nodes.map(n => n.getRootNode().host?.id ?? n.id)), fields);
    await host.page.keyboard.press("Enter");
    assert.equal(await form.isVisible("#error"), false);
    assert.equal(await focus(form), `method-${kind}`);
    assert.equal(await form.getByRole("radio").count(), 1);
  }
  await host.page.keyboard.press("Tab");
  assert.equal(await focus(form), "count-by");
  await click(form, "cancel");
  await idle(host.frame);
  assert.equal(await writes(host.frame), 0);
  assert.deepEqual(await snapshot(host.frame), {});
});

// Check before any Playwright action can implicitly scroll a target into view.
async function assertPhoneTargets(form, selector) {
  const missed = await form.locator(selector).evaluateAll(nodes => nodes.filter(node => {
    const b = node.getBoundingClientRect();
    return b.width < 44 || b.height < 44 || b.left < 0 || b.right > innerWidth || b.top < 0 || b.bottom > innerHeight ||
      !node.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  }).map(node => node.id || node.tagName));
  assert.deepEqual(missed, []);
}

test("UI04 phone fits the new goal on one screen and advances through missing fields above the keyboard", async t => {
  const host = await start(t);
  const form = await open(host);
  await form.fill("#due", "2028-02-29");
  const common = "#name, #due, #pick-due, #clear-due, #advanced > summary, #save, #cancel";
  assert.ok(await form.evaluate(() => {
    const due = document.querySelector("#due");
    return innerWidth === 320 && innerHeight === 568 && due.scrollWidth <= due.clientWidth;
  }));
  await assertPhoneTargets(form, `${common}, #mode input`);
  await chooseMethod(form, "frequency");
  await assertPhoneTargets(form, `${common}, #count-by, #target, #period, #period-target, #reselect-mode`);
  await chooseMethod(form, "sum");
  await assertPhoneTargets(form, `${common}, #measurement input`);
  assert.equal(await form.evaluate(() => scrollY), 0);
  await host.page.setViewportSize({ width: 320, height: 180 });
  await form.fill("#name", "读完一本书");
  await assertPhoneTargets(form, "#name, #save, #cancel");
  for (const [before, after, value] of [["name", "target", "300"], ["target", "unit", "页"]]) {
    assert.equal(await form.getAttribute(`#${before}`, "enterkeyhint"), "next");
    await form.press(`#${before}`, "Enter");
    assert.equal(await focus(form), after);
    await assertPhoneTargets(form, `#${after}, #save, #cancel`);
    await form.fill(`#${after}`, value);
  }
  assert.equal(await writes(host.frame), 0);
  assert.equal(await form.getAttribute("#unit", "enterkeyhint"), "done");
  await form.press("#unit", "Enter");
  await host.frame.waitForSelector(".detail");
  assert.equal(await writes(host.frame), 1);
  assert.deepEqual(Object.values(await snapshot(host.frame))[0].progress, pageMode);
});

test("UI04 compare three widths, recover hidden validation and save with a compressed keyboard viewport", async t => {
  const host = await start(t);
  const form = await open(host);
  await form.fill("#name", "读完 300 页");
  for (const [width, height] of [overviewSizes[0], overviewSizes[3], overviewSizes[1]]) {
    await host.page.setViewportSize({ width, height });
    await form.waitForFunction(w => innerWidth === w, width);
    const bounds = await form.evaluate(async () => {
      await document.fonts.ready;
      scrollTo(0, 0);
      return ["method-sum", "method-latest", "save"].map(id => {
        const r = document.getElementById(id).getBoundingClientRect();
        return [id, r.x, r.y, r.width, r.height];
      });
    });
    assert.ok(bounds.every(([, , top, w, h]) => w >= 44 && h >= 44 && top >= 0 && top + h <= height));
    t.diagnostic(`${width} × ${height} [id,x,y,w,h] ${JSON.stringify(bounds)}`);
  }
  const grid = await form.locator("#mode").evaluate(group => {
    const cards = [...group.querySelectorAll("input")].map(r => r.getBoundingClientRect());
    return [new Set(cards.map(r => r.x)).size, new Set(cards.map(r => r.y)).size, group.offsetHeight];
  });
  assert.deepEqual(grid.slice(0, 2), [2, 3]);
  await chooseMethod(form, "sum");
  const measured = await form.evaluate(() => {
    const footer = document.querySelector("footer").getBoundingClientRect().bottom;
    const inputs = [...document.querySelectorAll("#measurement input")];
    const boxes = inputs.map(n => n.getBoundingClientRect());
    return { footer, top: boxes[1].top, bottom: boxes[2].bottom, rows: new Set(boxes.map(b => b.top)).size,
      visible: boxes.every((b, i) => b.top >= footer && b.bottom <= innerHeight && b.height >= 44 &&
        b.width >= 44 && inputs[i] === document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) };
  });
  assert.ok(measured.visible && measured.rows === 1, JSON.stringify(measured));
  assert.equal(await form.getByRole("radio").count(), 1);
  assert.equal(await form.innerText("#reselect-mode"), "更换");
  t.diagnostic(`390 × 844 · methods ${grid[2]}px · ${JSON.stringify(measured)}`);
  await form.fill("#target", "300");
  await form.fill("#unit", "页");
  await host.page.setViewportSize({ width: 320, height: 568 });
  const columns = selector => form.locator(selector).evaluate(n => getComputedStyle(n).gridTemplateColumns.split(" ").length);
  assert.equal(await columns("#measurement"), 2);
  await click(form, "reselect-mode");
  assert.equal(await focus(form), "method-sum");
  await expandEditorSettings(form);
  await form.selectOption("#period", "week");
  await form.click("#advanced summary");
  await form.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  assert.equal(await columns("#mode"), 1);
  assert.equal(await columns("#measurement"), 1);
  await host.page.setViewportSize({ width: 320, height: 180 });
  await click(form, "save");
  assert.equal(await focus(form), "period-target");
  assert.ok(await form.isVisible("#advanced[open] #period-target[aria-invalid=true][aria-describedby=error]"));
  assert.ok(await form.evaluate(() => {
    const b = document.activeElement.getBoundingClientRect();
    return b.top >= 0 && b.bottom <= innerHeight && document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === document.activeElement;
  }));
  await form.fill("#period-target", "20");
  assert.equal(await form.isVisible("#error"), false);
  assert.ok(await form.evaluate(() => innerHeight === 180 && document.documentElement.scrollWidth <= innerWidth));
  await assertPhoneTargets(form, "#cancel, #save");
  await saveForm(host, form);
  assert.equal(await writes(host.frame), 1);
  assert.deepEqual(Object.values(await snapshot(host.frame))[0].progress, { ...pageMode, period: { unit: "week", target: 20 } });
});

test("UI04 a template round trip restores all three drafts even behind a nonnumeric selection", async t => {
  const host = await start(t);
  const db = libraryData();
  await seedData(host.frame, db);
  let form = await open(host);
  await form.fill("#name", "草稿");
  await expandEditorSettings(form);
  const inputs = ["baseline", "target", "unit", "period", "period-target", "count-by"];
  const drafts = { sum: ["0", "300", "页", "month", "25", "times"], latest: ["80.", "70", "kg", "", "", "times"],
    frequency: ["", "100", "", "week", "3", "days"] };
  for (const [kind, values] of Object.entries(drafts)) {
    await chooseMethod(form, kind);
    for (const [index, id] of inputs.entries()) {
      if (!await form.isVisible(`#${id}`)) continue;
      if (id === "period" || id === "count-by") await form.selectOption(id === "period" ? "#period" : "#count-by select", values[index]);
      else await form.fill(`#${id}`, values[index]);
    }
    if (kind === "sum") await form.check("#whole [role=switch]");
  }
  await chooseMethod(form, "results");
  await click(form, "templates");
  const preview = await host.openTemplate();
  await click(preview, "template-cancel");
  form = await host.openEditor();
  await form.waitForSelector("#fields");
  assert.equal(await focus(form), "templates");
  assert.equal(await selectedMethod(form), "results");
  assert.equal(await form.isVisible("#measurement"), false);
  for (const [kind, values] of Object.entries(drafts)) {
    await chooseMethod(form, kind);
    assert.deepEqual(await form.evaluate(ids => ids.map(id => document.getElementById(id).value), inputs), values);
    assert.equal(await form.isChecked("#whole [role=switch]"), kind === "sum");
    assert.equal(await form.isVisible("#period"), kind !== "latest");
  }
  await click(form, "cancel");
  await idle(host.frame);
  assert.equal(await writes(host.frame), 0);
  assert.deepEqual(await snapshot(host.frame), db);
});

test("UI04 a live entry arriving during confirmation prevents changing methods and invalidates stale recalculation", async t => {
  const host = await numericHost(t, "q", { "goal:q": reading });
  const { frame } = host;
  const insertDuringConfirm = (form, row) => form.evaluate(row => {
    const confirm = nt.ui.confirm;
    nt.ui.confirm = async text => {
      const accepted = await confirm(text);
      await mockNt.seed({ [`entry:q:${row.id}`]: row });
      return accepted;
    };
    mockNt.confirm(true);
  }, row);
  const form = await open(host, "edit");
  await click(form, "change-mode");
  await click(form, "save");
  assert.equal(await focus(form), "method-sum");
  assert.match(await form.innerText("#error"), /不同的跟踪方式/);
  await chooseMethod(form, "tasks");
  const first = logRow("x", "2026-12-29", 20);
  await insertDuringConfirm(form, first);
  await click(form, "save");
  await waitText(form, "#error", "已更改");
  assert.equal(await focus(form), "method-tasks");
  assert.match(await form.getAttribute("#method-tasks", "aria-describedby"), /example error/);
  await click(form, "cancel");
  await idle(frame);
  await waitScore(frame, "7%");
  const locked = await open(host, "edit");
  assert.equal(await locked.getByRole("radio").count(), 1);
  assert.ok(await locked.isDisabled("#method-sum"));
  assert.ok(!await locked.isVisible("#change-mode"));
  assert.match(await locked.innerText("#mode-lock"), /不能更换/);
  await locked.fill("#target", "200");
  assert.match(await locked.innerText("#preview"), /7% → 10%/);
  const second = logRow("y", "2026-12-30", 10);
  await insertDuringConfirm(locked, second);
  await click(locked, "save");
  await waitText(locked, "#error", "已更改");
  assert.match(await locked.evaluate(() => mockNt.confirms.at(-1)), /重新计算.*[\s\S]*7% → 10%/);
  await click(locked, "cancel");
  await idle(frame);
  assert.deepEqual(await snapshot(frame), { "goal:q": reading, "entry:q:x": first, "entry:q:y": second });
  assert.equal(await writes(frame), 0);
});

test("UI04 repeated check-ins, composite and completed milestone reopen with only the selected method", async t => {
  const host = await start(t);
  const { frame } = host;
  const repeat = await open(host);
  await repeat.fill("#name", "跑步");
  await chooseMethod(repeat, "frequency");
  await repeat.selectOption("#count-by select", "days");
  await repeat.fill("#target", "100");
  await repeat.fill("#period-target", "3");
  await saveForm(host, repeat);
  const count = await open(host, "edit");
  assert.equal(await selectedMethod(count), "frequency");
  assert.ok(await count.isDisabled("#count-by select"));
  assert.deepEqual(await count.evaluate(() => ["count-by", "target", "period", "period-target"].map(id => document.getElementById(id).value)),
    ["days", "100", "week", "3"]);
  await click(count, "cancel");
  await idle(frame);
  await act(frame, "back");
  const plan = await open(host);
  await plan.fill("#name", "年度计划");
  await chooseMethod(plan, "results");
  await saveForm(host, plan);
  const sub = await open(host, "addResult");
  assert.equal(await sub.locator("#method-results,#method-later").count(), 0);
  await sub.fill("#name", "交书评");
  await chooseMethod(sub, "latest");
  await chooseMethod(sub, "milestone");
  assert.equal(await sub.isVisible("#advanced"), false);
  await saveForm(host, sub);
  const [item] = copiesOf(await snapshot(frame), "result:");
  await act(frame, `toggle-${item.id}`);
  await waitScore(frame, "100%");
  const before = await snapshot(frame);
  const owner = await open(host, "edit");
  assert.equal(await selectedMethod(owner), "results");
  assert.ok(await owner.isDisabled("#method-results"));
  assert.equal(await owner.isVisible("#change-mode"), false);
  await click(owner, "cancel");
  await idle(frame);
  await click(frame, `manage-${item.id}`);
  const edit = await open(host, `edit-${item.id}`);
  assert.equal(await selectedMethod(edit), "milestone");
  assert.ok(await edit.isDisabled("#method-milestone"));
  assert.match(await edit.innerText("#mode-lock"), /另建子目标/);
  await edit.fill("#name", "提交书评");
  await saveForm(host, edit);
  const key = `result:${item.goalId}:${item.id}`;
  assert.ok(before[key].progress.doneAt);
  assert.deepEqual(await snapshot(frame), { ...before, [key]: { ...before[key], title: "提交书评" } });
});

test("UI04 packaged radio cards: empty, ordinary, long, subgoal, 120 linked tasks and denied read", async t => {
  const host = await start(t);
  const { frame } = host;
  const scene = (form, label, kind, count, check) => matrix(host, form, `UI04 ${label}`, (state, lang, where) => {
    const s = state.ui04;
    assert.deepEqual(s.missed, [], where);
    assert.deepEqual(s.invalid, [], where);
    assert.deepEqual(s.checked, [kind], where);
    assert.equal(s.count, count, where);
    const phoneCreation = ["empty", "ordinary", "long"].includes(label) && s.width <= 390;
    assert.equal(s.columns, count > 1 && (phoneCreation || s.width >= 1100 || lang === "zh" && s.width === 390) ? 2 : 1, where);
    assert.equal(s.heading, lang === "zh" ? "如何跟踪进度？" : "How do you want to track progress?", where);
    assert.equal(s.save, lang === "zh" ? "保存" : "Save", where);
    check(state, where);
  }, overviewSizes);
  const form = await open(host);
  await scene(form, "empty", "", 6, (s, w) => assert.equal(s.draft, "", w));
  await form.fill("#name", "跑步");
  await chooseMethod(form, "frequency");
  assert.equal(await form.getByRole("radio").count(), 1);
  await click(form, "reselect-mode");
  await scene(form, "ordinary", "frequency", 6, (s, w) => assert.equal(s.ui04.expanded, false, w));
  await chooseMethod(form, "sum");
  await form.fill("#name", longName);
  await form.fill("#unit", "公里".repeat(60));
  await expandEditorSettings(form);
  await form.fill("#description", long.description);
  await click(form, "reselect-mode");
  await scene(form, "long", "sum", 6, (s, w) => {
    assert.equal(s.draft, longName, w);
    assert.equal(s.ui04.expanded, true, w);
  });
  await click(form, "cancel");
  await idle(frame);
  await seed(frame, [combo]);
  await click(frame, "goal-h");
  const sub = await open(host, "addResult");
  await scene(sub, "subgoal", "milestone", 5, (s, w) => assert.equal(s.draft, "", w));
  await click(sub, "cancel");
  await idle(frame);
  await act(frame, "back");
  const many = Array.from({ length: 120 }, (_, i) => nativeRow(`card-${i}`, i % 2 ? "done" : "ready"));
  many[0].title = longName;
  await native(frame, many);
  await seedData(frame, { "goal:g": bare, ...Object.fromEntries(many.map(r => [`link:${r.id}`, rowLink(r.id, "action")])) });
  await click(frame, "goal-g");
  const linked = await open(host, "edit");
  await chooseMethod(linked, "tasks");
  await click(linked, "setup-all");
  await click(linked, "reselect-mode");
  await scene(linked, "many", "tasks", 6, (s, w) => {
    assert.equal(s.choices, 120, w);
    assert.match(s.guide, /60\/120 · 50%/, w);
  });
  await click(linked, "cancel");
  await idle(frame);
  await act(frame, "back");
  await native(frame, [], true);
  await seed(frame, [reading]);
  await click(frame, "goal-q");
  const denied = await open(host, "edit");
  await scene(denied, "denied", "sum", 1, (s, w) => assert.match(s.ui04.lock, /不能更换|locked/, w));
  assert.equal(await writes(frame), 0);
  t.diagnostic(`6 UI04 scenes × 64 contexts · ${host.page.context().browser().version()}`);
});

test("UI05 saved entry shows verified feedback, synchronized progress motion, undo and restore without losing focus", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await seedData(frame, { "goal:q": reading, "entry:q:start": logRow("start", "2027-01-02", 120) });
  await click(frame, "goal-q");
  await waitScore(frame, "40%");
  await frame.evaluate(() => {
    window.__motion = [];
    new MutationObserver(() => {
      const text = document.querySelector(".score-panel .percentage")?.textContent;
      const fill = document.querySelector(".score-panel nt-progress")?.shadowRoot.querySelector(".fill").style.width;
      if (text && fill && (window.__motion.at(-1)?.[0] !== text || window.__motion.at(-1)?.[1] !== fill)) {
        window.__motion.push([text, fill]);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["value"] });
  });
  const cancelled = await logForm(host);
  await cancelled.fill("#entry-value", "20");
  await click(cancelled, "entry-cancel");
  await idle(frame);
  assert.equal(await writes(frame), 0);
  assert.equal(await frame.locator("#entry-feedback").count(), 0);
  const log = await logForm(host);
  await log.fill("#entry-value", "20");
  await saveEntry(host, log);
  await frame.waitForSelector("#entry-feedback");
  await waitScore(frame, "47%");
  assert.match(await frame.innerText("#entry-feedback"), /已记录 20 页，当前 140 \/ 300 页 · 47%/);
  assert.equal(await frame.getAttribute("#entry-feedback", "role"), "status");
  assert.equal(await focus(frame), "logEntry");
  const samples = await frame.evaluate(() => window.__motion);
  assert.ok(samples.some(([text, fill]) => text !== "40%" && text !== "47%" &&
    text === `${Math.round(parseFloat(fill))}%`), JSON.stringify(samples));
  assert.ok(samples.every(([text, fill]) => text === `${Math.round(parseFloat(fill))}%`), JSON.stringify(samples));
  const [key, added] = Object.entries(await snapshot(frame)).find(([k, row]) => k.startsWith("entry:q:") && row.id !== "start");
  assert.equal(added.value, 20);
  assert.equal(added.revoked, false);
  await click(frame, "feedback-toggle");
  await waitText(frame, "#entry-feedback", "已撤销本次记录，当前 120 / 300 页 · 40%");
  await waitScore(frame, "40%");
  assert.equal((await snapshot(frame))[key].revoked, true);
  assert.equal(await focus(frame), "feedback-toggle");
  await click(frame, "feedback-toggle");
  await waitText(frame, "#entry-feedback", "已记录 20 页，当前 140 / 300 页 · 47%");
  await waitScore(frame, "47%");
  assert.equal((await snapshot(frame))[key].revoked, false);
  assert.equal((await snapshot(frame))["entry:q:start"].revoked, false);

  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await frame.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), true);
  const reduced = await logForm(host);
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await frame.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), true);
  await frame.evaluate(() => { window.__motion = []; });
  await frame.evaluate(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = query => query === "(prefers-reduced-motion: reduce)" ? { matches: true } : original(query);
  });
  await reduced.fill("#entry-value", "10");
  await saveEntry(host, reduced);
  await waitScore(frame, "50%");
  await waitText(frame, "#entry-feedback", "已记录 10 页，当前 150 / 300 页 · 50%");
  const noTween = await frame.evaluate(() => window.__motion.map(([text]) => text));
  assert.equal(noTween.some(text => text === "48%" || text === "49%"), false, JSON.stringify(noTween));

  await click(frame, "back");
  await click(frame, "goal-q");
  await click(frame, "editEntry-start");
  const edit = await host.openEntry();
  await edit.fill("#entry-value", "121");
  await saveEntry(host, edit);
  await waitScore(frame, "50%");
  assert.equal(await frame.locator("#entry-feedback").count(), 0);
  assert.equal((await snapshot(frame))["entry:q:start"].value, 121);
});

test("UI05 lost acknowledgement retries one entry; consecutive saves, remote changes and permission loss never undo the wrong row", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await seedData(frame, { "goal:q": reading, "entry:q:start": logRow("start", "2027-01-02", 120) });
  await click(frame, "goal-q");
  await waitScore(frame, "40%");
  const first = await logForm(host);
  await first.fill("#entry-value", "20");
  await first.evaluate(() => mockNt.failNext("entryReply"));
  await click(first, "entry-save");
  await waitText(first, "#entry-error", "未能保存");
  assert.equal(await first.isVisible("#entry-save"), true);
  await click(first, "entry-save");
  await page.waitForFunction(() => !mockHost.editor);
  await waitText(frame, "#entry-feedback", "已记录 20 页，当前 140 / 300 页 · 47%");
  await idle(frame);
  assert.deepEqual(Object.values(await snapshot(frame)).filter(e => e.goalId === "q" && e.id !== "start").map(e => e.value), [20]);

  const second = await logForm(host);
  await second.fill("#entry-value", "10");
  await saveEntry(host, second);
  await waitText(frame, "#entry-feedback", "已记录 10 页，当前 150 / 300 页 · 50%");
  const records = await snapshot(frame);
  const [key10, row10] = Object.entries(records).find(([k, row]) => k.startsWith("entry:q:") && row.id !== "start" && row.value === 10);
  const [key20] = Object.entries(records).find(([k, row]) => k.startsWith("entry:q:") && row.id !== "start" && row.value === 20);
  await click(frame, "feedback-toggle");
  await waitText(frame, "#entry-feedback", "已撤销本次记录，当前 140 / 300 页 · 47%");
  let state = await snapshot(frame);
  assert.equal(state[key10].revoked, true);
  assert.equal(state[key20].revoked, false);
  await click(frame, "feedback-toggle");
  await waitText(frame, "#entry-feedback", "已记录 10 页，当前 150 / 300 页 · 50%");
  const remote = { ...row10, note: "其他设备修改", updatedAt: row10.updatedAt + 1 };
  await frame.evaluate(([key, row]) => mockNt.seed({ [key]: row }), [key10, remote]);
  await frame.waitForFunction(() => !document.querySelector("#entry-feedback"));
  assert.equal((await snapshot(frame))[key10].note, "其他设备修改");

  const third = await logForm(host);
  await third.fill("#entry-value", "5");
  await saveEntry(host, third);
  await frame.waitForSelector("#entry-feedback");
  const [key5] = Object.entries(await snapshot(frame)).find(([k, row]) => k.startsWith("entry:q:") && row.id !== "start" && row.value === 5);
  await frame.evaluate(() => mockNt.failNext("keys", "forbidden"));
  await frame.evaluate(() => mockNt.notify());
  await frame.waitForSelector(".alert");
  assert.equal(await frame.locator("#entry-feedback").count(), 0);
  assert.equal((await snapshot(frame))[key5].revoked, false);
  await click(frame, "retry");
  await frame.waitForFunction(() => !document.querySelector(".alert"));
  assert.equal(await frame.locator("#entry-feedback").count(), 0);
  await waitScore(frame, "52%");
  assert.equal((await snapshot(frame))[key5].revoked, false);
});

test("UI05 native task panel keeps save semantics and return focus with a compact verified feedback", async t => {
  const host = await start(t);
  const { frame } = host;
  await native(frame, [a, b]);
  await seedData(frame, { ...detailRecords, "entry:q:start": logRow("start", "2027-01-02", 120) });
  const detail = await host.openDetail("a");
  await waitText(detail, ".detail-value", "40%");
  await click(detail, "detail-log-entry");
  const log = await host.openEntry();
  await log.fill("#entry-value", "20");
  await saveEntry(host, log);
  await waitText(detail, "#entry-feedback", "已记录 20 页，当前 140 / 300 页 · 47%");
  assert.equal(await focus(detail), "detail-log-entry");
  assert.equal(await detail.textContent(".detail-value"), "47%");
  await click(detail, "feedback-toggle");
  await waitText(detail, "#entry-feedback", "已撤销本次记录，当前 120 / 300 页 · 40%");
  assert.equal(await detail.textContent(".detail-value"), "40%");
  assert.equal((await snapshot(frame))["entry:q:start"].revoked, false);
  await click(detail, "feedback-toggle");
  await waitText(detail, "#entry-feedback", "已记录 20 页，当前 140 / 300 页 · 47%");
  await click(detail, "view-goal");
  await frame.waitForSelector(".detail h1");
  await waitScore(frame, "47%");
  assert.equal(await detail.textContent(".detail-value"), "47%");
  assert.equal(await detail.evaluate(() => !!(document.querySelector("#detail-log-entry"))), true);
});

test("UI06 a 280+20 page goal shows the card confirmation after save, cancel is zero-write, and completion routes to Completed", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const other = { ...reading, id: "other", name: "下一目标", updatedAt: 101 };
  await seedData(frame, { "goal:q": reading, "entry:q:start": logRow("start", "2027-01-02", 280), "goal:other": other });
  await waitText(frame, "#goal-q", "280 / 300 页");
  assert.equal(await frame.locator("#confirm-q").count(), 0);
  const log = await logForm(host, "quick-q");
  await log.fill("#entry-value", "20");
  await saveEntry(host, log);
  await waitText(frame, "#goal-q", "300 / 300 页");
  await frame.waitForSelector("#confirm-q");
  assert.equal(await frame.isVisible("#quick-q"), true);
  assert.equal(await frame.locator("#goal-q .goal-confirm").count(), 0);
  assert.equal(await frame.innerText("#goal-q .met"), "已达标，待确认");
  assert.equal(await frame.innerText("#confirm-q"), "确认达成");
  const before = await snapshot(frame), confirms = await frame.evaluate(() => mockNt.confirms.length);
  await click(frame, "confirm-q");
  await idle(frame);
  assert.equal(await frame.evaluate(() => mockNt.confirms.length), confirms + 1);
  assert.deepEqual(await snapshot(frame), before);
  assert.equal(await frame.isVisible("#confirm-q"), true);
  await frame.evaluate(() => mockNt.confirm(true));
  await click(frame, "confirm-q");
  await frame.waitForFunction(async () => (await mockNt.snapshot())["goal:q"]?.status === "completed");
  await idle(frame);
  await frame.waitForSelector("#completion-notice");
  const after = await snapshot(frame);
  assert.equal(after["goal:q"].status, "completed");
  assert.equal(after["goal:q"].summary.evaluation.score.percent, 100);
  assert.equal(after["goal:q"].summary.evaluation.score.current, 300);
  assert.equal(await frame.locator("#entry-feedback").count(), 0);
  assert.equal(await focus(frame), "goal-other");
  assert.match(await frame.innerText("#completion-notice"), /已达成，可在已完成查看/);
  await click(frame, "view-completed");
  await frame.waitForSelector("#goal-q");
  assert.equal(await frame.inputValue("#goal-filter select"), "completed");
  assert.equal(await focus(frame), "goal-q");
  assert.match(await frame.innerText("#goal-q"), /300 \/ 300 页.*达成摘要/s);
  assert.equal(await frame.locator("#confirm-q,#quick-q").count(), 0);
});

test("UI06 overshoot, decreasing readings, tasks and weighted results use real overall achievement; weekly-only success cannot complete", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const over = createGoal("over", { ...normal, name: "超额", progress: { kind: "sum", start: 0, target: 100, unit: "页" } }, 100);
  const down = createGoal("down", { ...normal, name: "下降读数", progress: { kind: "latest", start: 80, target: 70, unit: "kg" } }, 100);
  const tasksGoal = createGoal("tasks", { ...normal, name: "事项", progress: { kind: "tasks" } }, 100);
  const weighted = createGoal("weighted", { ...normal, name: "加权组合", progress: { kind: "results", weights: { a: 30, b: 70 } } }, 100);
  const weekly = createGoal("week", { ...normal, name: "仅本周达标", progress: weekKm }, 100);
  const pageA = { version: 1, goalId: "weighted", id: "a", title: "阅读", due: null, order: 0, progress: pageMode };
  const pageB = { version: 1, goalId: "weighted", id: "b", title: "体重", due: null, order: 1, progress: { kind: "latest", start: 80, target: 70, unit: "kg" } };
  const doneTask = { ...nativeRow("t1", "done"), done_at: Date.parse("2027-01-02T03:00:00Z"), title: "完成事项" };
  await native(frame, [doneTask]);
  await seedData(frame, {
    "goal:over": over, "goal:down": down, "goal:tasks": tasksGoal, "goal:weighted": weighted, "goal:week": weekly,
    "result:weighted:a": pageA, "result:weighted:b": pageB,
    "entry:over:e": logRow("e", "2027-01-02", 120, { goalId: "over" }),
    "entry:down:d": logRow("d", "2027-01-02", 70, { goalId: "down", kind: "latest" }),
    "entry:weighted:ae": logRow("ae", "2027-01-02", 300, { goalId: "weighted", resultId: "a" }),
    "entry:weighted:be": logRow("be", "2027-01-02", 70, { goalId: "weighted", resultId: "b", kind: "latest" }),
    "entry:week:w": logRow("w", "2027-01-03", 20, { goalId: "week" }),
    "link:t1": { ...rowLink("t1", "count"), goalId: "tasks" },
  });
  await frame.waitForSelector("#confirm-over");
  for (const id of ["over", "down", "tasks", "weighted"]) await frame.waitForSelector(`#confirm-${id}`);
  assert.equal(await frame.locator("#confirm-week").count(), 0);
  assert.match(await frame.innerText("#goal-week"), /本周 20 \/ 20 公里/s);
  for (const id of ["over", "down", "tasks", "weighted"]) {
    await frame.evaluate(() => mockNt.confirm(true));
    await click(frame, `confirm-${id}`);
    await frame.waitForFunction(async goalId => (await mockNt.snapshot())[`goal:${goalId}`]?.status === "completed", id);
    await idle(frame);
    const saved = (await snapshot(frame))[`goal:${id}`];
    assert.equal(saved.summary.evaluation.score.achieved, true, id);
    assert.equal(saved.summary.evaluation.score.percent, 100, id);
    if (id === "over") assert.equal(saved.summary.evaluation.score.current, 120);
    if (id === "down") assert.equal(saved.summary.evaluation.score.current, 70);
    if (id === "weighted") {
      assert.equal(saved.summary.results.length, 2);
      assert.deepEqual(saved.summary.results.map(r => r.id), ["a", "b"]);
      assert.ok(saved.progress.weights);
    }
  }
  const data = await snapshot(frame);
  assert.equal(data["goal:week"].status, "active");
  assert.equal(data["goal:week"].summary, null);
  assert.equal(await frame.locator("#confirm-week").count(), 0);
});

test("UI06 stale completion after an external revoke, new count link or permission loss is rejected; double click confirms once and reopen restores live score", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const goal = createGoal("q", { ...normal, name: "读到目标", progress: pageMode }, 100);
  const pending = createGoal("tasks", { ...normal, name: "待完成事项", progress: { kind: "tasks" } }, 100);
  const taskDone = { ...nativeRow("t1", "done"), done_at: Date.parse("2027-01-02T03:00:00Z") };
  const taskReady = nativeRow("t2", "ready");
  await native(frame, [taskDone, taskReady]);
  await seedData(frame, { "goal:q": goal, "entry:q:x": logRow("x", "2027-01-02", 300), "goal:tasks": pending, "link:t1": { ...rowLink("t1"), goalId: "tasks" } });
  await frame.waitForSelector("#confirm-q");
  const before = await snapshot(frame);
  await frame.evaluate(() => mockNt.failNext("keys", "forbidden"));
  await click(frame, "confirm-q");
  await frame.waitForSelector(".alert");
  assert.deepEqual(await snapshot(frame), before);
  await frame.waitForSelector("#confirm-q");

  await frame.evaluate(() => {
    const original = nt.ui.confirm;
    nt.ui.confirm = async text => {
      nt.ui.confirm = original;
      const accepted = await original(text);
      const data = await mockNt.snapshot();
      await mockNt.seed({ "entry:q:x": { ...data["entry:q:x"], revoked: true, updatedAt: data["entry:q:x"].updatedAt + 1 } });
      return accepted;
    };
    mockNt.confirm(true);
  });
  await click(frame, "confirm-q");
  await frame.waitForSelector(".alert");
  assert.equal((await snapshot(frame))["goal:q"].status, "active");
  assert.equal((await snapshot(frame))["entry:q:x"].revoked, true);
  assert.equal(await frame.locator("#confirm-q").count(), 0);
  await seedData(frame, { ...await snapshot(frame), "entry:q:x": { ...(await snapshot(frame))["entry:q:x"], revoked: false, updatedAt: Date.now() } });
  await frame.waitForSelector("#confirm-q");

  await frame.evaluate(() => {
    const original = nt.ui.confirm;
    nt.ui.confirm = async text => {
      nt.ui.confirm = original;
      const accepted = await original(text);
      await mockNt.seed({ "link:t2": { version: 1, taskId: "t2", goalId: "tasks", resultId: null, linkedAt: 200, role: "count" } });
      return accepted;
    };
    mockNt.confirm(true);
  });
  await click(frame, "confirm-tasks");
  await frame.waitForSelector(".alert");
  assert.equal((await snapshot(frame))["goal:tasks"].status, "active");
  assert.ok((await snapshot(frame))["link:t2"]);
  await seedData(frame, { ...await snapshot(frame) });
  await frame.waitForFunction(async () => {
    const data = await mockNt.snapshot();
    return data["goal:q"]?.status === "active" && !data["goal:tasks"]?.summary;
  });
  assert.equal(await frame.locator("#confirm-q").count(), 1);

  const beforeDouble = await frame.evaluate(() => mockNt.confirms.length);
  await frame.evaluate(() => {
    mockNt.confirm(true);
    const button = document.getElementById("confirm-q");
    button.click();
    button.click();
  });
  await frame.waitForFunction(async () => (await mockNt.snapshot())["goal:q"]?.status === "completed");
  await idle(frame);
  assert.equal(await frame.evaluate(() => mockNt.confirms.length), beforeDouble + 1);
  assert.equal((await snapshot(frame))["goal:q"].status, "completed");
  await click(frame, "view-completed");
  await frame.waitForSelector("#goal-q");
  await click(frame, "goal-q");
  await act(frame, "reopen", true);
  let reopened = (await snapshot(frame))["goal:q"];
  assert.equal(reopened.status, "active");
  assert.equal(reopened.summary, null);
  await waitScore(frame, "100%");
  await click(frame, "back");
  await chooseStatus(frame, "active");
  await frame.waitForSelector("#confirm-q");
  assert.equal(await frame.locator("#confirm-q").count(), 1);
  await seedData(frame, { ...await snapshot(frame), "entry:q:x": { ...(await snapshot(frame))["entry:q:x"], revoked: true, updatedAt: Date.now() } });
  await waitText(frame, "#goal-q", "0%");
  assert.equal(await frame.locator("#confirm-q").count(), 0);
});

test("UI07 empty state offers only create in wide and narrow", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 1280, height: 800 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  await frame.waitForSelector("#create");
  assert.equal(await frame.locator(".actions button").count(), 1);
  assert.equal(await frame.locator("#overview-more,#goalReview-wide,#goalReview").count(), 0);
  await page.setViewportSize({ width: 320, height: 568 });
  await frame.evaluate(() => mockNt.setContext({ layout: "narrow" }));
  await frame.waitForSelector("#create");
  assert.equal(await frame.locator(".actions button").count(), 1);
  assert.equal(await frame.locator("#overview-more,#goalReview-wide,#goalReview").count(), 0);
});

test("UI07 wide radios show four counted states, preserve choice and focus across widths, and hide focus/recommendations outside Active", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 1280, height: 800 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  await seedData(frame, { "goal:q": reading, "focus:card": { version: 1, goalId: "q", language: "zh" } });
  await frame.waitForSelector("#goal-filter-wide");
  assert.deepEqual(await frame.locator(".status-radio .status-count").allTextContents(), ["1", "0", "0", "0"]);
  const paused = transition({ ...reading, id: "p", name: "暂停目标" }, "pause", 150);
  const doneGoal = completeGoal({ ...reading, id: "d", name: "完成目标" }, [], 200, { root: { entries: [{ id: "u", value: 300, at: 150 }] } });
  const archived = transition({ ...reading, id: "a", name: "归档目标" }, "archive", 250);
  await seedData(frame, { "goal:q": reading, "focus:card": { version: 1, goalId: "q", language: "zh" }, "goal:p": paused, "goal:d": doneGoal, "goal:a": archived });
  await frame.waitForSelector("#goal-filter-wide");
  assert.equal(await frame.isVisible("#goal-filter"), false);
  assert.deepEqual(await frame.locator(".status-radio input").evaluateAll(nodes => nodes.map(n => n.value)), ["active", "paused", "completed", "archived"]);
  assert.deepEqual(await frame.locator(".status-radio .status-face").evaluateAll(nodes => nodes.map(n => [n.querySelector("span")?.textContent, n.querySelector(".status-count")?.textContent])),
    [["进行中", "1"], ["已暂停", "1"], ["已完成", "1"], ["已归档", "1"]]);
  assert.equal(await frame.getByRole("radio", { name: /已暂停.*1/ }).count(), 1);
  await frame.focus("#goal-filter-active");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focus(frame), "goal-filter-paused");
  assert.equal(await frame.inputValue("#goal-filter select"), "paused");
  assert.equal(await frame.locator(".focus-goal,.up-next,.focus-tag").count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await frame.evaluate(() => mockNt.setContext({ layout: "narrow" }));
  await frame.waitForSelector("#goal-filter:not([hidden])");
  assert.equal(await frame.inputValue("#goal-filter select"), "paused");
  assert.equal(await focus(frame), "goal-filter");
  assert.equal(await frame.getByRole("radio").count(), 0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  await frame.waitForSelector("#goal-filter-paused");
  assert.equal(await focus(frame), "goal-filter-paused");
  assert.equal(await frame.inputValue("#goal-filter select"), "paused");
  await frame.focus("#goal-filter-paused");
  await page.keyboard.press("End");
  assert.equal(await focus(frame), "goal-filter-archived");
  assert.equal(await frame.inputValue("#goal-filter select"), "archived");
  assert.equal(await frame.isVisible("#goal-a"), true);
  await frame.check("#goal-filter-completed");
  assert.equal(await frame.inputValue("#goal-filter select"), "completed");
  assert.equal(await frame.isVisible("#goal-d"), true);
  assert.equal(await frame.locator(".focus-goal,.up-next").count(), 0);
});

test("UI07 wide direct review and narrow direct review read and write the same period note; cancelling the draft adds no write", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 1280, height: 800 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  await seedData(frame, { "goal:q": reading, "entry:q:start": logRow("start", "2027-01-02", 120), [reviewKey]: weeklyNote });
  await frame.waitForSelector("#goalReview-wide");
  await click(frame, "goalReview-wide");
  let review = await host.openReview();
  await waitText(review, "#review-range", reviewWeek.from);
  await review.waitForFunction(text => document.querySelector("#review-note").value === text, weeklyNote.note);
  await review.fill("#review-step", "宽屏更新");
  await click(review, "review-save");
  await waitText(review, "#review-message", "复盘已保存");
  assert.equal((await snapshot(frame))[reviewKey].step, "宽屏更新");
  const written = await writes(frame);
  assert.equal(written, 1);
  await click(review, "review-close");
  await page.waitForFunction(() => !mockHost.editor);
  assert.equal(await focus(frame), "goalReview-wide");
  await page.setViewportSize({ width: 390, height: 844 });
  await frame.evaluate(() => mockNt.setContext({ layout: "narrow" }));
  await frame.waitForSelector("#goalReview:focus");
  assert.equal(await frame.innerText("#goalReview"), "复盘");
  assert.equal(await frame.locator("#overview-more,.overview .menu-shield").count(), 0);
  await page.setViewportSize({ width: 320, height: 568 });
  assert.equal(await frame.getAttribute("#goalReview", "aria-label"), "目标复盘");
  await frame.press("#goalReview", "Enter");
  review = await host.openReview();
  await waitText(review, "#review-range", reviewWeek.from);
  await review.waitForFunction(text => document.querySelector("#review-note").value === text, weeklyNote.note);
  assert.equal(await review.inputValue("#review-step"), "宽屏更新");
  await review.fill("#review-step", "窄屏未保存草稿");
  await review.evaluate(() => mockNt.confirm(true));
  await click(review, "review-close");
  await page.waitForFunction(() => !mockHost.editor);
  assert.equal(await writes(frame), written);
  assert.equal((await snapshot(frame))[reviewKey].step, "宽屏更新");
  assert.equal(await focus(frame), "goalReview");
});

test("UI08 activity chart deduplicates goals per day/month, excludes confirm-only goals, clears stale selection and keeps export folded", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const plan = createGoal("A", { ...normal, name: "阅读计划", progress: { kind: "results" } }, 100);
  const pages = { version: 1, goalId: "A", id: "a1", title: "读书", due: null, order: 0, progress: { kind: "sum", start: 0, target: 100, unit: "页" } };
  const words = { version: 1, goalId: "A", id: "a2", title: "背词", due: null, order: 1, progress: { kind: "sum", start: 0, target: 200, unit: "词" } };
  const body = createGoal("B", { ...normal, name: "体重", progress: scale }, 100);
  const confirmOnly = completeGoal(createGoal("C", { ...normal, name: "只确认达成", progress: { kind: "tasks" } }, 100), [], Date.parse("2027-01-02T04:00:00Z"),
    { root: { tasks: [{ id: "c", role: "count", status: "done" }] } });
  await seedData(frame, {
    "goal:A": plan, "result:A:a1": pages, "result:A:a2": words, "goal:B": body, "goal:C": confirmOnly,
    "entry:A:p": logRow("p", "2027-01-02", 20, { goalId: "A", resultId: "a1" }),
    "entry:A:w": logRow("w", "2027-01-02", 60, { goalId: "A", resultId: "a2" }),
    "entry:B:b": logRow("b", "2027-01-02", 75, { goalId: "B", kind: "latest" }),
  });
  const form = await openReview(host);
  await waitText(form, "#review-goals", "+20 页");
  await waitText(form, "#review-goals", "+60 词");
  await waitText(form, "#review-goals", "75 kg");
  assert.match(await form.innerText("#review-stats"), /有记录\s*2[\s\S]*确认达成\s*1/);
  assert.equal(await form.getAttribute("#activity-2027-01-02", "aria-label"), "2027-01-02 · 2 个目标有记录");
  assert.equal(await form.getAttribute("#activity-2027-01-01", "aria-label"), "2027-01-01 · 无可核实记录");
  assert.equal(await form.locator("#review-export-details").evaluate(details => details.open), false);
  assert.equal(await form.isVisible("#review-export-scope"), false);
  await form.click("#activity-2027-01-02");
  await waitText(form, "#activity-detail", "2027-01-02 · 2 个目标有记录");
  assert.equal(await focus(form), "activity-2027-01-02");
  assert.equal(await form.getAttribute("#activity-2027-01-02", "aria-pressed"), "true");
  await frame.evaluate(row => mockNt.seed({ "entry:A:next": row }), logRow("next", "2027-01-03", 10, { goalId: "A", resultId: "a1" }));
  await waitText(form, "#review-goals", "+30 页");
  await form.waitForFunction(() => document.querySelector("#activity-detail").textContent.startsWith("选择一个日期范围"));
  assert.equal(await form.getAttribute("#activity-2027-01-03", "aria-label"), "2027-01-03 · 1 个目标有记录");
  await click(form, "review-year");
  await checkPeriod(form, "2027-01-01", "2027-12-31");
  await form.waitForFunction(() => document.querySelector("#activity-2027-01")?.getAttribute("aria-label")?.includes("2 个目标有记录"));
  assert.equal(await form.getAttribute("#activity-2027-01", "aria-label"), "2027-01-01 – 2027-01-31 · 2 个目标有记录");
  assert.deepEqual(await form.locator(".activity-bucket").evaluateAll(nodes => nodes.map(n => n.id)), ["activity-2027-01"]);
  await form.click("#activity-2027-01");
  await waitText(form, "#activity-detail", "2027-01-01 – 2027-01-31 · 2 个目标有记录");
  await native(frame, [], true);
  await waitText(form, "#review-warning", "无法读取");
  await form.waitForFunction(() => document.querySelector("#activity-detail").textContent.startsWith("选择一个日期范围"));
  await form.click("#review-export-details > summary");
  assert.equal(await form.isVisible("#review-export-scope"), true);
  assert.equal(await form.evaluate(() => mockNt.writes), 0);
});

test("UI26–30 account calendar, local chart scrolling, compact sources and write shortcut", async t => {
  const host = await periodHost(t);
  const { frame, page } = host;
  await seedData(frame, { ...reviewData(), "entry:q:sun": logRow("sun", "2027-01-03", 5) });
  await page.setViewportSize({ width: 390, height: 844 });
  const form = await openReview(host);
  const chart = form.locator("#activity-chart");
  const geometry = () => chart.evaluate(grid => {
    const buttons = [...grid.querySelectorAll("button")];
    const boxes = buttons.map(b => b.getBoundingClientRect());
    const axes = [...grid.querySelectorAll(".weekday")].map(n => n.getBoundingClientRect().left);
    return [buttons.length, new Set(boxes.map(r => r.top)).size, axes.indexOf(boxes[0].left), axes.indexOf(boxes.at(-1).left),
      grid.querySelectorAll(".activity-future[aria-hidden=true]").length, grid.scrollWidth > grid.clientWidth,
      document.documentElement.scrollWidth <= innerWidth && boxes.every(b => b.width >= 44 && b.height >= 44)];
  });
  assert.deepEqual(await geometry(), [7, 1, 0, 6, 0, false, true]);
  assert.equal(await form.locator("#review-stats nt-icon[aria-hidden=true]").count(), 3);
  assert.equal(await form.innerText("#review-activity-help"), "按日期统计有记录的目标数。");
  assert.match(await form.textContent("#review-basis"), /按目标去重.*读数变化不一定代表进步/);
  const sum = form.locator("#review-goals summary").filter({ hasText: "+80 页" });
  assert.ok(await sum.evaluate(s => s.querySelector(".goal-name").getBoundingClientRect().right <= s.querySelector("strong").getBoundingClientRect().left));
  await sum.press("Enter");
  await form.waitForSelector("#review-goals details[open] li");
  assert.deepEqual(await form.locator("#review-goals details[open] li").allTextContents(),
    ["2026-12-31+60 页", "2027-01-02+15 页", "2027-01-03+5 页"]);
  await form.press("#activity-2027-01-02", "Enter");
  assert.equal(await form.locator("#review-goals details[open]").count(), 1);
  await click(form, "review-month");
  await checkPeriod(form, "2027-01-01", "2027-01-31");
  assert.deepEqual(await geometry(), [3, 1, 4, 6, 28, false, true]); // Friday, Monday start
  assert.equal(await chart.locator('[aria-pressed="true"]').count(), 0);
  assert.equal(await form.locator("#review-legend > span:visible").count(), 4);
  await form.press("#activity-2027-01-02", "Space");
  await waitText(form, "#activity-detail", "2027-01-02 · 2 个目标有记录");
  assert.equal(await focus(form), "activity-2027-01-02");
  await form.evaluate(() => scrollTo(0, 0));
  assert.ok(await form.locator("#review-write").evaluate(n => {
    const b = n.getBoundingClientRect();
    return b.top >= 0 && b.bottom <= innerHeight && b.width >= 44 && b.height >= 44;
  }));
  await form.press("#review-write button", "Enter");
  assert.equal(await focus(form), "review-note");
  assert.ok(await form.evaluate(() => {
    const r = document.activeElement.getBoundingClientRect();
    return scrollY > 0 && r.top >= 0 && r.bottom <= innerHeight;
  }));
  await click(form, "review-prev");
  await checkPeriod(form, "2026-12-01", "2026-12-31");
  assert.deepEqual(await geometry(), [31, 5, 1, 3, 0, false, true]);
  await page.setViewportSize({ width: 320, height: 568 });
  await form.waitForFunction(() => innerWidth === 320);
  assert.deepEqual(await geometry(), [31, 5, 1, 3, 0, true, true]);
  await click(form, "review-year");
  await checkPeriod(form, "2026-01-01", "2026-12-31");
  assert.deepEqual(await geometry(), [12, 1, -1, -1, 0, true, true]);
  await form.press("#activity-2026-12", "Enter");
  assert.ok(await chart.evaluate(grid => grid.scrollLeft > 0 && grid.contains(document.activeElement)));
  await frame.evaluate(() => mockNt.prefs({ week_start: "sunday", fixed_time_zone: "Asia/Shanghai" }));
  await waitText(form, "#review-calendar", "周日开始");
  await click(form, "review-current");
  await click(form, "review-week");
  await checkPeriod(form, "2027-01-03", "2027-01-09");
  assert.deepEqual(await geometry(), [1, 1, 0, 0, 6, true, true]);
  await click(form, "review-month");
  await checkPeriod(form, "2027-01-01", "2027-01-31");
  await page.setViewportSize({ width: 1100, height: 800 });
  await form.waitForFunction(() => innerWidth === 1100);
  assert.deepEqual(await geometry(), [3, 2, 5, 0, 28, false, true]);
  assert.equal(await form.isVisible("#review-write"), false);
  assert.ok(await form.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const left = box(".progress"), right = box(".journal");
    return left.top === right.top && left.right < right.left && [box(".activity"), box("#review-stats")].every(b =>
      b.left === left.left && b.right === right.right && b.bottom < left.top);
  }));
  assert.equal(await form.evaluate(() => mockNt.writes), 0);
});

test("UI08 empty period shows no verifiable records and no chart bars, with export still folded", async t => {
  const host = await periodHost(t);
  const form = await openReview(host);
  await waitText(form, "#review", "无可用记录");
  assert.equal(await form.isVisible("#activity-chart"), false);
  assert.equal(await form.isVisible("#activity-empty"), true);
  assert.equal(await form.innerText("#activity-empty"), "本期无可核实记录。");
  assert.equal(await form.locator(".activity-bucket").count(), 0);
  assert.equal(await form.locator("#review-export-details").evaluate(details => details.open), false);
  const notes = await form.locator('label[for="review-note"]').innerText();
  assert.match(notes, /本周总结/);
  await click(form, "review-month");
  assert.match(await form.locator('label[for="review-note"]').innerText(), /本月总结/);
  assert.match(await form.locator('label[for="review-step"]').innerText(), /下月计划/);
});

test("UI09 confirmed summaries show frozen memorial cards for cumulative, decreasing latest, frequency and weighted goals without writes", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const at = Date.parse("2027-01-02T04:00:00Z"), start = "2026-12-30";
  const cumulative = completeGoal(createGoal("p", { ...normal, name: "读完 300 页", start, progress: pageMode }, 100), [], at,
    { root: { entries: [{ id: "p1", value: 300, at: at - 1000 }] } });
  const latest = completeGoal(createGoal("d", { ...normal, name: "降到 70 kg", start: null, progress: scale }, 100), [], at,
    { root: { entries: [{ id: "d1", value: 70, at: at - 1000 }] } });
  const frequency = completeGoal(createGoal("r", { ...normal, name: "每周跑步", start, progress: { kind: "frequency", by: "days", target: 3, period: { unit: "week", target: 3 } } }, 100), [], at,
    { root: { tasks: [{ id: "r", role: "count", status: "done", repeating: true, completionDays: ["2027-01-01", "2027-01-02", "2027-01-03"] }] } });
  const readingResult = { version: 1, goalId: "w", id: "a", title: "阅读", due: null, order: 0, progress: pageMode };
  const weightResult = { version: 1, goalId: "w", id: "b", title: "体重", due: null, order: 1, progress: scale };
  const weighted = completeGoal(createGoal("w", { ...normal, name: "加权出版计划", start, progress: { kind: "results", weights: { a: 30, b: 70 } } }, 100),
    [readingResult, weightResult], at, { byResult: new Map([["a", { entries: [{ id: "a1", value: 300, at: at - 1000 }] }], ["b", { entries: [{ id: "b1", value: 70, at: at - 1000 }] }]]) });
  await seedData(frame, { "goal:p": cumulative, "goal:d": latest, "goal:r": frequency, "goal:w": weighted });
  await chooseStatus(frame, "completed");
  await click(frame, "goal-p");
  await primaryIs(frame, "viewSummary");
  await click(frame, "viewSummary");
  await frame.waitForSelector(".memorial");
  const card = await frame.innerText(".memorial");
  assert.match(card, /达成摘要[\s\S]*读完 300 页[\s\S]*300\s*页[\s\S]*100%[\s\S]*累计达成 300 页[\s\S]*从开始到确认共 4 个日历日/);
  assert.equal(await frame.locator(".memorial.celebrate").count(), 0);
  assert.equal(await frame.getAttribute(".memorial time", "datetime"), "2027-01-02");
  await frame.evaluate(row => mockNt.seed({ "entry:p:late": row }), logRow("late", "2027-01-03", 1000, { goalId: "p" }));
  await frame.waitForFunction(() => document.querySelector(".memorial")?.textContent.includes("300 页"));
  assert.doesNotMatch(await frame.innerText(".memorial"), /1300|1000 页/);

  await click(frame, "back");
  await click(frame, "goal-d");
  await click(frame, "viewSummary");
  await frame.waitForSelector(".memorial");
  const down = await frame.innerText(".memorial");
  assert.match(down, /降到 70 kg[\s\S]*70\s*kg[\s\S]*100%[\s\S]*70 \/ 70 kg/);
  assert.equal(await frame.locator(".memorial-days").count(), 0);
  assert.equal(await frame.getAttribute(".memorial time", "datetime"), "2027-01-02");

  await click(frame, "back");
  await click(frame, "goal-r");
  await click(frame, "viewSummary");
  await frame.waitForSelector(".memorial");
  assert.match(await frame.innerText(".memorial"), /每周跑步[\s\S]*3\s*天[\s\S]*3 \/ 3 天/);
  assert.equal(await frame.getAttribute(".memorial time", "datetime"), "2027-01-02");

  await click(frame, "back");
  await click(frame, "goal-w");
  await click(frame, "viewSummary");
  await frame.waitForSelector(".memorial-results");
  assert.match(await frame.innerText(".memorial"), /加权出版计划[\s\S]*2 \/ 2\s*个子目标[\s\S]*100%/);
  await frame.click("#memorial-results summary");
  const results = await frame.innerText("#memorial-results");
  assert.match(results, /阅读[\s\S]*300 \/ 300 页[\s\S]*体重[\s\S]*70 \/ 70 kg/);
  assert.deepEqual((await snapshot(frame))["goal:w"].summary.results.map(r => r.id), ["a", "b"]);
  assert.equal(await writes(frame), 0);
});

test("UI09 unconfirmed and archive-only goals do not celebrate; completed then archived keeps the frozen card; reopen hides it and a new confirmation freezes new data", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const at = Date.parse("2027-01-02T04:00:00Z"), start = "2026-12-30";
  const confirmed = completeGoal(createGoal("done", { ...normal, name: "已确认达成", start, progress: pageMode }, 100), [], at,
    { root: { entries: [{ id: "e1", value: 300, at: at - 1000 }] } });
  const archivedDone = transition(completeGoal(createGoal("arch", { ...normal, name: "归档的达成", start, progress: pageMode }, 100), [], at,
    { root: { entries: [{ id: "ar", value: 300, at: at - 1000 }] } }), "archive", at + 1000);
  const unconfirmed = createGoal("u", { ...normal, name: "100% 未确认", progress: pageMode }, 100);
  const archiveOnly = transition(createGoal("only", { ...normal, name: "仅归档", progress: pageMode }, 100), "archive", at, [], { root: { entries: [{ id: "o1", value: 300, at: at - 1000 }] } });
  await seedData(frame, {
    "goal:done": confirmed, "entry:done:e1": logRow("e1", "2027-01-02", 300, { goalId: "done" }),
    "goal:arch": archivedDone, "goal:u": unconfirmed, "entry:u:x": logRow("x", "2027-01-02", 300, { goalId: "u" }),
    "goal:only": archiveOnly, "entry:only:x": logRow("x", "2027-01-02", 300, { goalId: "only" }),
  });
  await frame.waitForSelector("#confirm-u");
  await chooseStatus(frame, "archived");
  await click(frame, "goal-arch");
  await frame.waitForSelector(".memorial");
  const archivedCard = await frame.innerText(".memorial");
  assert.match(archivedCard, /达成摘要[\s\S]*归档的达成[\s\S]*300\s*页/);
  assert.equal((await snapshot(frame))["goal:arch"].summary.at, at);
  assert.equal(await frame.isVisible("#restore"), true);
  await click(frame, "back");
  await click(frame, "goal-only");
  assert.equal(await frame.locator(".memorial").count(), 0);
  assert.match(await frame.innerText(".snapshot"), /归档摘要/);
  await click(frame, "back");
  await chooseStatus(frame, "completed");
  await click(frame, "goal-done");
  await click(frame, "viewSummary");
  await frame.waitForSelector(".memorial");
  assert.match(await frame.innerText(".memorial"), /已确认达成[\s\S]*300 \/ 300 页[\s\S]*从开始到确认共 4 个日历日/);
  await act(frame, "reopen", true);
  assert.equal((await snapshot(frame))["goal:done"].summary, null);
  await waitScore(frame, "100%");
  assert.equal(await frame.locator(".memorial").count(), 0);
  await frame.evaluate(row => mockNt.seed({ "entry:done:e2": row }), logRow("e2", "2027-01-03", 50, { goalId: "done" }));
  await frame.waitForFunction(() => document.querySelector(".score-panel .basis")?.textContent.includes("350 / 300"));
  await frame.evaluate(() => mockNt.confirm(true));
  await click(frame, "complete");
  await frame.waitForFunction(async () => (await mockNt.snapshot())["goal:done"]?.status === "completed");
  await idle(frame);
  await primaryIs(frame, "viewSummary");
  await click(frame, "viewSummary");
  await frame.waitForSelector(".memorial");
  const again = await frame.innerText(".memorial");
  assert.match(again, /已确认达成[\s\S]*350\s*页[\s\S]*350 \/ 300 页[\s\S]*从开始到确认共 5 个日历日/);
  assert.equal(await frame.getAttribute(".memorial time", "datetime"), "2027-01-03");
  assert.ok((await snapshot(frame))["goal:done"].summary.at > at);
});

test("UI09 an old v1 summary falls back to retained text instead of fabricating a new memorial", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const legacy = { id: "legacy", version: 1, name: "旧版成果", description: "", start: null, due: null, icon: null, color: null,
    createdAt: 100, updatedAt: 200, archivedAt: null, status: "completed", progress: null,
    summary: { completedAt: 200, result: "旧版最终结果", basis: "旧版计算依据" } };
  await seedData(frame, { "goal:legacy": legacy });
  await chooseStatus(frame, "completed");
  await click(frame, "goal-legacy");
  await primaryIs(frame, "viewSummary");
  await click(frame, "viewSummary");
  const text = await frame.innerText(".snapshot");
  assert.match(text, /达成摘要[\s\S]*旧版最终结果[\s\S]*旧版计算依据/);
  assert.equal(await frame.locator(".memorial").count(), 0);
  assert.equal(await writes(frame), 0);
});

test("UI05–UI09 packaged visuals: verified feedback, achieved cards and frozen memorial across languages, themes, sizes and long content", async t => {
  const host = await periodHost(t);
  const { frame } = host;
  const visual = createGoal("visual", { ...normal, name: "读完 300 页", progress: pageMode }, 100);
  await seedData(frame, { "goal:visual": visual, "entry:visual:start": logRow("start", "2027-01-02", 120, { goalId: "visual" }) });
  await click(frame, "goal-visual");
  const log = await logForm(host);
  await log.fill("#entry-value", "20");
  await saveEntry(host, log);
  await frame.waitForSelector("#entry-feedback");
  await matrix(host, frame, "UI05 verified feedback", (state, lang, where) => {
    assert.ok(state.feedback.includes(lang === "zh" ? "已记录 20 页" : "Logged 20 页"), where);
    assert.ok(state.feedback.includes("47%"), where);
  });
  await frame.evaluate(() => mockNt.setContext({ language: "zh", layout: "narrow", theme: { base: "default", dark: false } }));
  await click(frame, "back");
  const achieved = createGoal("ready", { ...normal, name: "待确认的阅读目标", progress: pageMode }, 100);
  await seedData(frame, { "goal:visual": visual, "entry:visual:start": logRow("start", "2027-01-02", 120, { goalId: "visual" }),
    "goal:ready": achieved, "entry:ready:e": logRow("e", "2027-01-02", 300, { goalId: "ready" }),
    "focus:card": { version: 1, goalId: "ready", language: "zh" } });
  await frame.waitForSelector("#confirm-ready");
  await matrix(host, frame, "UI06 confirm card", (state, lang, where) => {
    assert.equal(state.confirmation, lang === "zh" ? "确认达成" : "Confirm completion", where);
  });
  await frame.evaluate(() => mockNt.setContext({ language: "zh", layout: "narrow", theme: { base: "default", dark: false } }));
  const completeAt = Date.parse("2027-01-02T04:00:00Z");
  const memorial = completeGoal(createGoal("memorial", { ...normal, name: longName, start: "2026-12-30", progress: pageMode }, 100), [], completeAt,
    { root: { entries: [{ id: "done", value: 300, at: completeAt - 1000 }] } });
  await seedData(frame, { "goal:memorial": memorial });
  await chooseStatus(frame, "completed");
  await click(frame, "goal-memorial");
  await click(frame, "viewSummary");
  await frame.waitForSelector(".memorial");
  await matrix(host, frame, "UI09 frozen memorial", (state, lang, where) => {
    assert.ok(state.memorial, where);
    assert.ok(state.memorial.includes(lang === "zh" ? "达成摘要" : "Completion snapshot"), where);
    assert.ok(state.memorial.includes("300 / 300") && state.memorial.includes("100%"), where);
  });
  assert.equal(await writes(frame), 1);
  t.diagnostic(`3 additional scenes × 48 contexts, 320 × 568 / 360 × 800 / 1280 × 800 · ${host.page.context().browser().version()}`);
});
