import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { createGoal } from "../src/goals.ts";
import { formatDayLabel } from "../src/date-label.ts";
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
const detailHtml = panel("task-goal");
const folderHtml = panel("folder-goals");
const backgroundHtml = strFromU8(files[manifest.background]);

const normal = createGoal("g", { name: "阅读计划", description: "周末留一小时", start: null,
  due: "2028-02-29", color: "purple" }, 100);
const longName = "读完三百页并在周五前提交书评".repeat(22) + "LongTitle".repeat(24);
const task = (id, status = "ready", due = null) => ({ id, status, folder_id: "library", due,
  title: `原生-${id}`, description: "不应复制的正文", tags: ["不应复制的标签"] });
const link = (taskId, linkedAt = 120) => ({ version: 2, taskId, goalId: "g", role: "count", linkedAt });
const snapshot = frame => frame.evaluate(() => mockNt.snapshot());
const writes = frame => frame.evaluate(() => mockNt.writes);
const focus = frame => frame.evaluate(() => document.activeElement.id);
const idle = frame => frame.waitForSelector("#goals:not([aria-busy])");
const waitText = (frame, selector, text) => frame.waitForFunction(([selector, text]) =>
  document.querySelector(selector)?.textContent.includes(text), [selector, text]);
const waitScore = (frame, text) => waitText(frame, ".detail-hero .percentage", text);

async function click(frame, id) {
  const target = frame.locator(`#${id}`);
  if (["edit", "pause", "remove", "reopen", "focus-card", "resume",
    "createTask", "linkTask"].includes(id)) {
    const trigger = await target.evaluate(node => node.closest("[hidden] [role=menu]")?.getAttribute("aria-labelledby"));
    if (trigger) await frame.locator(`#${trigger}`).click();
  }
  await target.click();
}
async function pointClick(page, frame, selector) {
  const box = await frame.locator(selector).boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
async function start(t, options) {
  const host = await launch(t, html, editorHtml, linkHtml, createHtml, detailHtml, backgroundHtml, folderHtml, options);
  host.page.setDefaultTimeout(5000);
  await host.frame.waitForSelector(".welcome");
  t.after(() => assert.deepEqual(host.errors, []));
  return host;
}
async function open(host, id = "create") {
  // This helper is about the dialog contract, not pointer actionability.
  // Opening the editor mounts an iframe; dispatch the activation directly so
  // Playwright cannot wait on the dialog frame it creates.
  await host.frame.locator(`#${id}`).evaluate(node => node.click());
  const form = await host.openEditor();
  await form.waitForSelector("#fields");
  return form;
}
async function saveForm(host, form) {
  await click(form, "save");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
}
async function seed(frame, values) {
  await frame.evaluate(values => mockNt.seed(values), values);
}
async function native(frame, rows, denied = false) {
  await frame.evaluate(([rows, denied]) => mockNt.native(rows, denied), [rows, denied]);
}
async function act(frame, id, confirm = false) {
  if (confirm) await frame.evaluate(() => mockNt.confirm(true));
  await click(frame, id);
  await idle(frame);
}
async function localDays(frame) {
  return frame.evaluate(() => {
    const pad = value => String(value).padStart(2, "0");
    const day = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const today = new Date();
    return { today: day(today), next: day(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)) };
  });
}
const dayText = async (frame, id) => ((await frame.locator(`#${id}`).textContent()) ?? "").trim();
const dayLabel = (value, language = "zh") => formatDayLabel(value, language);
const historyRange = (frame, value) => frame.locator(`#history-range button[data-value="${value}"]`);
async function chooseRange(frame, value) {
  const menus = await frame.evaluate(async () => (await mockNt.choiceCalls()).length);
  const buttons = frame.locator("#history-range button");
  assert.deepEqual(await buttons.evaluateAll(nodes => nodes.filter(n => n.offsetWidth).map(n => n.dataset.value)), ["7", "30", "90", "all"]);
  await historyRange(frame, value).click();
  assert.equal(await historyRange(frame, value).getAttribute("aria-pressed"), "true");
  assert.equal(await frame.evaluate(async () => (await mockNt.choiceCalls()).length), menus);
  await frame.waitForSelector(".history-bar");
}
async function chooseGoal(frame, value) {
  const calls = await frame.evaluate(async () => (await mockNt.choiceCalls()).length);
  await frame.evaluate(value => mockNt.choose(value), value);
  await click(frame, "history-goal");
  await frame.waitForFunction(async count => (await mockNt.choiceCalls()).length > count, calls);
  await frame.waitForFunction(() => document.querySelector("#history-goal")?.getAttribute("aria-expanded") === "false");
  if (value !== null) await frame.waitForFunction(value => document.querySelector("#history-goal")?.value === value, value);
}
async function chooseDate(frame, id, value) {
  const [year, month, day] = value.split("-").map(Number);
  await frame.locator(`#${id}`).click();
  await frame.waitForSelector(".date-picker-viewport:not(.measuring)");
  const wheels = frame.locator(".date-picker-wheel");
  const setWheel = (index, next) => wheels.nth(index).evaluate((node, next) => {
    node.value = String(next);
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }, next);
  await setWheel(0, year);
  await setWheel(1, month);
  await setWheel(2, day);
  await frame.locator(".date-picker-confirm").click();
  await frame.waitForSelector(".date-picker-overlay", { state: "detached" });
}
async function editorContract(form, language = "zh") {
  assert.equal(await form.innerText("#mode"), language === "zh" ? "完成事项" : "Complete tasks");
  assert.equal(await form.locator("h1").count(), 0);
  assert.equal(await form.locator("#advanced,#change-mode,#reselect-mode,input[type=radio],#measurement,#period,#count-by,#templates").count(), 0);
  assert.doesNotMatch(await form.innerText("#fields"), /更多设置|累计数量|更新数值|重复打卡|拆分子目标|稍后设置|More settings|Add amounts|Update current value|Repeated check-ins|Break into subgoals|Decide later/i);
  for (const id of ["name", "start", "due", "description", "pace", "save", "cancel"]) assert.ok(await form.locator(`#${id}`).count(), id);
  for (const id of ["start", "due"]) {
    assert.equal(await form.locator(`#${id}`).evaluate(node => node.tagName), "SPAN", id);
    assert.equal(await form.locator(`#pick-${id}`).evaluate(node => node.tagName), "BUTTON", `pick-${id}`);
    assert.equal(await form.locator(`#pick-${id}`).evaluate(node => node.classList.contains("field-row")), true, `pick-${id}`);
  }
  assert.equal(await form.locator("#fields input:not(#custom-color)").count(), 1);
  assert.equal(await form.locator('#fields input[type="color"]#custom-color').count(), 1);
  assert.equal(await form.locator(".row-end").count(), 0);
  assert.equal(await form.locator("#pick-start button, #pick-due button").count(), 0);
  assert.equal(await form.locator("#fields .hero nt-glyph").count(), 0);
  assert.equal(await form.locator("#look").getAttribute("aria-controls"), "color-panel");
  assert.equal(await form.locator("#color-panel").isVisible(), false);
  assert.equal(await form.locator("#pace").evaluate(node => node.tagName), "NT-SEGMENTED");
  assert.deepEqual(await form.locator("#pace button").allInnerTexts(), language === "zh" ? ["关闭", "开启"] : ["Off", "On"]);
  assert.equal(await form.locator("#pace-help").isVisible(), true);
  assert.equal(await form.locator("#pace-help").evaluate(node => node.previousElementSibling?.matches(".fields")), true);
  assert.equal(await form.locator(".field-label").evaluateAll(nodes => nodes.some(node => /选填|optional/i.test(node.textContent))), false);
  assert.equal(await form.locator("#clear-start,#clear-due").count(), 0);
}

test("ZIP manifest and packaged pages exclude retired features", () => {
  assert.deepEqual(manifest, JSON.parse(readFileSync("plugin.json", "utf8")));
  for (const asset of [manifest.icon, ...manifest.screenshots, "README.md", "README.en.md"]) {
    assert.ok(files[asset]?.length, asset);
  }
  assert.deepEqual(manifest.name, { zh: "目标", en: "Goals" });
  assert.deepEqual(manifest.pages.find(row => row.id === "goals").title, manifest.name);
  for (const [path, language] of [["README.md", "zh"], ["README.en.md", "en"]]) {
    assert.equal(strFromU8(files[path]).split(/\r?\n/, 1)[0], `# ${manifest.name[language]}`);
  }
  assert.deepEqual(manifest.permissions, ["read", "write"]);
  assert.deepEqual(manifest.dialogs.map(row => row.id), ["editor", "link", "create-task"]);
  assert.deepEqual(manifest.panels.map(row => row.id), ["task-goal", "folder-goals"]);
  assert.equal(manifest.background, "background.html");
  assert.equal(manifest.cards, undefined);
  assert.equal(manifest.badges, undefined);
  assert.equal(manifest.network, undefined);
  assert.match(html, /\.overview\b/);
  for (const [form, selector] of [[editorHtml, "#editor"], [linkHtml, "#link-form"], [createHtml, "#create-task"]]) {
    assert.ok(form.includes(selector) && form.includes("[hidden]"), selector);
    assert.ok(!form.includes(".overview"), selector);
  }
  for (const path of ["entry.html", "weights.html", "review.html", "done.html", "template.html"]) {
    assert.equal(files[path], undefined, path);
  }
  for (const text of [html, editorHtml, linkHtml, createHtml, detailHtml, folderHtml, backgroundHtml]) {
    assert.doesNotMatch(text, /goal-(find|search|sort|tools|clear)\b|搜索与排序|按名称搜索目标|Search and sort|Search goals by name/);
    assert.doesNotMatch(text, /已完成|关联已有/);
    assert.doesNotMatch(text, /累计数量|更新数值|重复打卡|拆分子目标|稍后设置|Add amounts|Update current value|Repeated check-ins|Break into subgoals|Decide later/);
    assert.doesNotMatch(text, /没有归档的目标|归档摘要|还原后将回到归档前|还原已归档的目标|No archived goals|Archive snapshot|Restoring returns this goal|restore an archived goal/i);
  }
  for (const [path, bytes] of Object.entries(files)) {
    if (manifest.screenshots.includes(path) || ["README.md", "README.en.md"].includes(path)) continue;
    const text = strFromU8(bytes);
    assert.doesNotMatch(text, /method-(?:sum|latest|frequency|results|milestone|later)|#(?:measurement|period-target|count-by|link-result)/);
    assert.doesNotMatch(text, /复盘|复制目标|存为模板|从模板创建|goalReview|copyGoal|saveTemplate|templateDraft|hasTemplates|Goal review|Copy goal|Save as template|Create from template/i, path);
  }
});

test("overview stays quiet during the first read and still offers retry on failure", async t => {
  const delayed = html.replace("<head>", `<head><script>
    const keys = nt.storage.keys;
    nt.storage.keys = () => new Promise((_, reject) => {
      nt.storage.keys = keys;
      window.failRead = () => reject(new Error("read failed"));
    });
  </script>`);
  const { frame, errors } = await launch(t, delayed);
  await frame.waitForFunction(() => !!window.failRead, null, { timeout: 5000 });
  for (const language of ["zh", "en"]) {
    await frame.evaluate(language => mockNt.setContext({ language }), language);
    assert.equal(await frame.textContent("#goals"), "");
  }
  await frame.evaluate(() => window.failRead());
  await frame.locator('[role="alert"] #retry').click({ timeout: 5000 });
  await frame.waitForSelector(".welcome #create", { timeout: 5000 });
  assert.deepEqual(errors, []);
});

test("empty state is plain, bilingual and has one create action", async t => {
  const host = await start(t);
  for (const [width, height, layout, language, title, hint] of [[1280, 800, "wide", "zh", "还没有目标", "先给目标起个名字，再关联事项跟踪进度。"],
    [320, 568, "narrow", "zh", "还没有目标", "先给目标起个名字，再关联事项跟踪进度。"],
    [320, 568, "narrow", "en", "No goals yet", "Name your goal, then link tasks to track progress."]]) {
    await host.page.setViewportSize({ width, height });
    await host.frame.evaluate(context => mockNt.setContext(context), { layout, language });
    await waitText(host.frame, ".empty-title", title);
    assert.equal(await host.frame.title(), manifest.name[language]);
    assert.equal(await host.frame.getAttribute("#goals", "aria-label"), manifest.name[language]);
    assert.equal(await host.frame.innerText(".welcome .hint"), hint);
    assert.ok(await host.frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await host.frame.locator(".welcome .actions button").count(), 1);
    assert.equal(await host.frame.locator(".welcome .landscape,.welcome nt-empty,.welcome img,.welcome svg").count(), 0);
  }
});

test("sidebar swipe is enabled only on the narrow overview and restored on return", async t => {
  const { frame } = await start(t, { sidebarSwipe: true });
  const calls = () => frame.evaluate(() => mockNt.sidebarSwipes);
  assert.deepEqual(await calls(), [true]);
  await seed(frame, { "goal:g": normal });
  await frame.waitForSelector("#goal-g");
  await frame.evaluate(() => mockNt.setContext({ theme: { dark: true } }));
  assert.deepEqual(await calls(), [true]);

  for (const [entry, view] of [["goal-g", ".detail"], ["open-history", ".history"]]) {
    await click(frame, entry);
    await frame.waitForSelector(view);
    assert.equal((await calls()).at(-1), false);
    assert.equal(await frame.evaluate(() => mockNt.back()), true);
    await frame.waitForSelector(".overview #goal-g");
    assert.equal((await calls()).at(-1), true);
  }
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  assert.equal((await calls()).at(-1), false);
  await frame.evaluate(() => mockNt.setContext({ layout: "narrow" }));
  assert.equal((await calls()).at(-1), true);
  await frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  assert.equal((await calls()).at(-1), false);
  await frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await frame.waitForSelector(".overview #goal-g");
  assert.equal((await calls()).at(-1), true);
  assert.equal(await writes(frame), 0);
});

test("sidebar swipe remains optional on older hosts", async t => {
  const { frame } = await start(t);
  assert.equal(manifest.api, "1.6");
  assert.equal(await frame.evaluate(() => "sidebarSwipe" in nt.ui), false);
  await seed(frame, { "goal:g": normal });
  await click(frame, "goal-g");
  await frame.waitForSelector(".detail");
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  await frame.waitForSelector(".overview #goal-g");
});

test("a goal removed after arrival through context leaves no missing alert on the overview", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal });
  await host.frame.waitForSelector("#goal-g");
  await host.frame.evaluate(() => mockNt.setContext({ item: "g" }));
  await host.frame.waitForSelector(".detail #more");
  await host.frame.evaluate(() => mockNt.confirm(true));
  await click(host.frame, "remove");
  await host.frame.waitForSelector(".welcome");
  assert.equal(await host.frame.locator(".alert").count(), 0);
  // The host may still hold the deleted goal in its item context.
  await host.frame.evaluate(() => mockNt.setContext({ language: "zh" }));
  await host.frame.waitForFunction(() => document.querySelector(".welcome") && !document.querySelector(".detail"));
  assert.equal(await host.frame.locator(".alert").count(), 0);
  assert.equal(await host.frame.locator(".welcome .empty-title").innerText(), "还没有目标");
});

test("new and edit goal forms persist only the current goal fields", async t => {
  const host = await start(t);
  const form = await open(host);
  await editorContract(form);
  const { today, next } = await localDays(host.frame);
  assert.notEqual(await dayText(form, "start"), "");
  assert.notEqual(await dayText(form, "due"), "");
  await form.fill("#name", "  读完一本书  ");
  await form.fill("#description", "每周五");
  await chooseDate(form, "start", "2027-01-01");
  await chooseDate(form, "due", "2027-01-06");
  await form.locator('#pace button[data-value="even"]').click();
  await form.press("#name", "Enter");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
  const [created] = Object.values(await snapshot(host.frame));
  assert.deepEqual(created, { version: 3, id: created.id, name: "读完一本书", description: "每周五",
    color: created.color, start: "2027-01-01", due: "2027-01-06", evenPace: true, createdAt: created.createdAt,
    updatedAt: created.createdAt, status: "active", archivedAt: null, summary: null });
  const edit = await open(host, "edit");
  await editorContract(edit, "zh");
  assert.equal(await edit.inputValue("#description"), "每周五");
  await edit.fill("#name", longName);
  await edit.fill("#description", "改后的说明");
  // Let the newly mounted editor finish sliding in before the pointer click.
  await edit.locator("#editor").evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
  await saveForm(host, edit);
  assert.equal(await host.frame.innerText("h1"), longName);
  assert.equal(await host.frame.textContent(".notes p"), "改后的说明");
  assert.equal(await writes(host.frame), 2);
});

test("goal forms choose default, named and custom colors inline without picking an icon", async t => {
  const host = await start(t);
  const form = await open(host);
  await form.waitForSelector("#fields:not([hidden])");
  const palette = await form.evaluate(() => {
    const buttons = [...document.querySelectorAll("#color-options button")];
    const probe = document.createElement("span");
    document.body.append(probe);
    const colors = Object.fromEntries(buttons.map(button => {
      probe.style.backgroundColor = `var(--swatch)`;
      const hex = button.dataset.color === "default" ? null : button.style.getPropertyValue("--swatch");
      if (hex) probe.style.backgroundColor = hex;
      return [button.dataset.color, [getComputedStyle(button, "::before").backgroundColor, hex]];
    }));
    probe.remove();
    return {
      colors,
      labels: buttons.map(button => button.getAttribute("aria-label")),
      pressed: buttons.filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.dataset.color),
      title: document.querySelector("#look").title,
      expanded: document.querySelector("#look").getAttribute("aria-expanded"),
    };
  });
  assert.deepEqual(Object.keys(palette.colors), ["default", "red", "orange", "amber", "yellow", "lime", "green",
    "teal", "cyan", "blue", "indigo", "purple", "pink", "brown", "gray"]);
  assert.deepEqual(Object.fromEntries(Object.entries(palette.colors).slice(1).map(([name, [, hex]]) => [name, hex])), {
    red: "#e5484d", orange: "#f08c3a", amber: "#e8a220", yellow: "#d9b420", lime: "#7cb342", green: "#2e9e6b",
    teal: "#159e94", cyan: "#1a9bb8", blue: "#3b6fd4", indigo: "#5b5bd6", purple: "#8b5cf6", pink: "#d94f8a",
    brown: "#a06a48", gray: "#7d8694",
  });
  for (const [name, value] of Object.entries(palette.colors)) {
    assert.equal(value[1], name === "default" ? null : value[1]);
  }
  assert.deepEqual(palette.labels.slice(0, 4), ["默认颜色", "红色", "橙色", "琥珀色"]);
  assert.deepEqual(palette.pressed, ["default"]);
  assert.equal(palette.title, "选择颜色");
  assert.equal(palette.expanded, "false");
  await form.locator("#look").click();
  assert.equal(await form.locator("#color-panel").isVisible(), true);
  assert.equal(await form.locator("#look").getAttribute("aria-expanded"), "true");
  await form.locator('#color-options button[data-color="purple"]').click();
  assert.equal(await form.locator("#color-panel").isVisible(), false);
  assert.equal(await form.locator("#look").getAttribute("data-value"), "purple");
  assert.equal(await form.locator("#look .color-dot").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(139, 92, 246)");
  await form.fill("#name", "紫色目标");
  await saveForm(host, form);
  let [created] = Object.values(await snapshot(host.frame));
  assert.equal(created.color, "purple");
  assert.equal(Object.hasOwn(created, "icon"), false);

  const edit = await open(host, "edit");
  await edit.waitForSelector("#fields:not([hidden])");
  assert.equal(await edit.locator("#look").getAttribute("data-value"), "purple");
  // Wait for the entrance animation before sending a pointer at fixed coordinates.
  await host.page.waitForTimeout(250);
  await pointClick(host.page, edit, "#look");
  assert.equal(await edit.locator("#look").getAttribute("aria-expanded"), "true");
  assert.equal(await edit.locator("#color-panel").isVisible(), true);
  assert.equal(await edit.locator('#color-options button[data-color="purple"]').getAttribute("aria-pressed"), "true");
  await pointClick(host.page, edit, '#color-options button[data-color="default"]');
  assert.equal(await edit.locator("#look").getAttribute("aria-expanded"), "false");
  assert.equal(await edit.locator('#color-options button[data-color="default"]').getAttribute("aria-pressed"), "true");
  assert.equal(await edit.locator("#look").getAttribute("data-value"), "default");
  await saveForm(host, edit);
  [created] = Object.values(await snapshot(host.frame));
  assert.equal(created.color, null);

  const custom = await open(host, "edit");
  await custom.waitForSelector("#fields:not([hidden])");
  await custom.locator("#look").click();
  await custom.locator("#custom-color").evaluate(node => {
    node.value = "#12ab34";
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.equal(await custom.locator("#color-panel").isVisible(), false);
  assert.equal(await custom.locator("#look").getAttribute("data-value"), "#12ab34");
  assert.equal(await custom.locator("#look .color-dot").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(18, 171, 52)");
  await saveForm(host, custom);
  [created] = Object.values(await snapshot(host.frame));
  assert.equal(created.color, "#12ab34");
  assert.equal(Object.hasOwn(created, "icon"), false);
});

test("date pace selection survives a failed save and retry without hidden settings", async t => {
  const host = await start(t);
  const form = await open(host);
  await editorContract(form);
  await form.fill("#name", "按期完成");
  await chooseDate(form, "start", "2027-01-01");
  await chooseDate(form, "due", "2027-01-31");
  await form.locator('#pace button[data-value="even"]').click();
  assert.equal(await form.locator("#pace-help").isVisible(), true);
  await form.evaluate(() => mockNt.failNext("set", "invalid"));
  await click(form, "save");
  assert.equal(await form.locator("#pace").evaluate(node => node.value), "even");
  assert.equal(await form.locator("#pace-help").isVisible(), true);
  assert.equal(await dayText(form, "start"), dayLabel("2027-01-01"));
  assert.match(await dayText(form, "start"), /2027年1月1日 周五/);
  assert.match(await form.innerText("#error"), /存储/);
  await saveForm(host, form);
  const [goal] = Object.values(await snapshot(host.frame));
  assert.deepEqual([goal.start, goal.due, goal.evenPace, goal.summary], ["2027-01-01", "2027-01-31", true, null]);
  assert.equal(await writes(host.frame), 1);
});

test("new goal cancel writes nothing and a fresh save leaves other goals intact", async t => {
  const host = await start(t);
  const existing = { "goal:g": normal };
  await seed(host.frame, existing);
  await host.frame.waitForSelector("#goal-g");
  const form = await open(host);
  await editorContract(form);
  assert.equal(await form.inputValue("#name"), "");
  await form.fill("#name", "未完成草稿");
  await form.fill("#description", "保留说明");
  await chooseDate(form, "start", "2027-01-01");
  await chooseDate(form, "due", "2027-01-06");
  await click(form, "cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
  assert.equal(await writes(host.frame), 0);
  assert.deepEqual(await snapshot(host.frame), existing);
  const fresh = await open(host);
  assert.equal(await fresh.inputValue("#name"), "");
  await fresh.fill("#name", "全新目标");
  await saveForm(host, fresh);
  const records = await snapshot(host.frame);
  const created = Object.values(records).find(row => row.name === "全新目标");
  assert.ok(created);
  assert.equal(created.version, 3);
  assert.deepEqual(records, { ...existing, [`goal:${created.id}`]: created });
  assert.equal(await writes(host.frame), 1);
});

test("link and task creation forms always count and the task menu reads the saved link", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal });
  await native(host.frame, [task("a")]);
  await click(host.frame, "goal-g");
  await host.frame.evaluate(() => mockNt.pickTask("a"));
  await click(host.frame, "linked-link");
  const linkForm = await host.openLink();
  await linkForm.waitForSelector("#link-save");
  assert.equal(await linkForm.locator("#link-goal").evaluate(node => node.tagName), "BUTTON");
  assert.equal(await linkForm.innerText("#link-goal-name"), "阅读计划");
  assert.equal(await linkForm.locator("#link-result,#link-role").count(), 0);
  await linkForm.evaluate(() => mockNt.choose("g"));
  await click(linkForm, "link-goal");
  assert.deepEqual(await linkForm.evaluate(() => mockNt.choiceCalls()), [{
    options: [{ value: "g", label: "阅读计划" }], at: "link-goal", value: "g" }]);
  assert.deepEqual(await linkForm.evaluate(() => nt.context.args), { goalId: "g", taskId: "a" });
  await click(linkForm, "link-save");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await waitScore(host.frame, "0%");
  const saved = (await snapshot(host.frame))["link:a"];
  assert.deepEqual(saved, link("a", saved.linkedAt));
  assert.deepEqual(await host.page.evaluate(() => window.mockHost.badgeSnapshot()), {
    a: { text: "阅读计划", color: "primary" },
  });
  const menu = await host.openMenu("a");
  await waitText(menu, "#current-link", normal.name);
  assert.equal(await menu.locator("#link-role").count(), 0);
  await click(menu, "link-cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await click(host.frame, "linked-create");
  const create = await host.openCreate();
  assert.deepEqual(await create.evaluate(() => nt.context.args), { goalId: "g" });
  assert.equal(await create.locator("#task-role,#link-result").count(), 0);
  await click(create, "create-cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  assert.equal(await writes(host.frame), 1);
});

test("linked task card opens, links and manages from independent controls, including when empty", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(frame, { "goal:g": normal });
  await native(frame, [task("a")]);
  await click(frame, "goal-g");
  await waitText(frame, "#linked-tasks .task-empty", "尚未关联事项");
  assert.equal(await frame.locator(".task-filters").count(), 0);
  await click(frame, "linked-create");
  const create = await host.openCreate();
  assert.deepEqual(await create.evaluate(() => nt.context.args), { goalId: "g" });
  await click(create, "create-cancel");
  await idle(frame);
  assert.equal(await writes(frame), 0);
  await frame.evaluate(() => mockNt.pickTask("a"));
  await click(frame, "linked-link");
  const linkForm = await host.openLink();
  assert.deepEqual(await linkForm.evaluate(() => nt.context.args), { goalId: "g", taskId: "a" });
  await click(linkForm, "link-save");
  await waitText(frame, "#open-a", "原生-a");
  await idle(frame);
  assert.equal(await frame.getAttribute("#tasks-allTasks", "aria-pressed"), "true");
  await page.evaluate(() => {
    window.openCalls = [];
    window.addEventListener("message", ({ data }) => {
      if (data.method === "open") window.openCalls.push(data.args[0]);
    });
  });
  await act(frame, "open-a");
  assert.deepEqual(await page.evaluate(() => window.openCalls), ["a"]);
  assert.equal(await frame.locator("#manage-link-a").getAttribute("aria-label"), "管理关联 · 原生-a");
  assert.deepEqual(await frame.locator("#manage-link-a").evaluate(button => {
    const style = getComputedStyle(button), box = button.getBoundingClientRect();
    return {
      text: button.innerText.trim(), symbol: button.querySelector("nt-icon")?.getAttribute("name"),
      popup: button.getAttribute("aria-haspopup"), width: Math.round(box.width), height: Math.round(box.height),
      background: style.backgroundColor,
    };
  }), { text: "", symbol: "ellipsis", popup: "dialog", width: 44, height: 44, background: "rgba(0, 0, 0, 0)" });
  await click(frame, "manage-link-a");
  const manage = await host.openLink();
  assert.deepEqual(await manage.evaluate(() => nt.context.args), { taskId: "a" });
  await click(manage, "unlink");
  await manage.check("#delete-task");
  await click(manage, "link-cancel");
  await manage.waitForSelector("#unlink:not([disabled])");
  assert.equal(await writes(frame), 1);
  await click(manage, "unlink");
  assert.equal(await manage.isChecked("#delete-task"), false);
  assert.equal(await manage.innerText("#unlink-confirm"), "仅解除关联");
  await click(manage, "unlink-confirm");
  await frame.waitForSelector(".task-empty #linked-link");
  await idle(frame);
  assert.deepEqual(await snapshot(frame), { "goal:g": normal });
  assert.deepEqual(await page.evaluate(() => window.openCalls), ["a"]);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
  await act(frame, "pause");
  await frame.waitForSelector("#resume");
  assert.equal(await frame.locator("#linked-create, #addTask").count(), 0);
  assert.equal(await frame.locator("#linked-link").isVisible(), true);
});

test("unlink offers explicit deletion, warns about repeats and retries only the unfinished cleanup", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const rows = [task("a", "ready", { date: "2028-01-01", repeat: {} }), task("b")];
  await native(frame, rows);
  const records = { "goal:g": normal, "link:a": link("a"), "link:b": link("b") };
  await seed(frame, records);
  await click(frame, "goal-g");
  await click(frame, "manage-link-a");
  const form = await host.openLink();
  await click(form, "unlink");
  assert.equal(await form.isChecked("#delete-task"), false);
  assert.equal(await form.innerText("#delete-task-label"), "同时删除整个重复事项");
  await form.check("#delete-task");
  assert.equal(await form.evaluate(() => mockNt.back()), true);
  assert.equal(await form.isHidden("#unlink-confirm"), true);
  assert.equal(await form.evaluate(() => mockNt.listeners.back), 0);
  await click(form, "unlink");
  assert.equal(await form.isChecked("#delete-task"), false);
  await form.locator("#delete-task").press("Space");
  assert.equal(await form.innerText("#unlink-confirm"), "解除并删除事项");
  assert.equal(await form.getAttribute("#unlink-confirm", "variant"), "danger");
  assert.match(await form.innerText("#link-help"), /整个重复事项/);
  for (const [width, language, dark] of [[320, "en", true], [390, "zh", false]]) {
    await page.setViewportSize({ width, height: 568 });
    await form.evaluate(context => mockNt.setContext(context), { language, theme: { dark } });
    assert.ok(await form.evaluate(() => [...document.querySelectorAll("#unlink-option, #link-help, #link-cancel, #unlink-confirm")]
      .every(el => el.offsetWidth > 0 && el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1)));
    assert.equal(await form.isChecked("#delete-task"), true);
  }
  await form.evaluate(() => mockNt.failNext("apply", "forbidden"));
  await click(form, "unlink-confirm");
  await waitText(form, "#link-error", "关联已保留");
  assert.deepEqual(await snapshot(frame), records);
  assert.deepEqual(await frame.evaluate(async () => (await nt.data()).tasks), rows);
  assert.equal(await form.isChecked("#delete-task"), false);
  await form.evaluate(() => mockNt.failNext("remove", "failed"));
  await form.check("#delete-task");
  await click(form, "unlink-confirm");
  await waitText(form, "#link-error", "关联未能清除");
  assert.equal(await form.innerText("#link-notice"), "事项已从 NextTodo 中删除。");
  assert.equal(await form.isHidden("#unlink-option"), true);
  assert.deepEqual(await snapshot(frame), records);
  assert.deepEqual(await frame.evaluate(async () => (await nt.data()).tasks), rows.slice(1));
  await click(form, "unlink-confirm");
  await page.waitForFunction(() => !mockHost.editor);
  await idle(frame);
  assert.deepEqual(await snapshot(frame), { "goal:g": normal, "link:b": link("b") });
  const batch = [{ op: "task.delete", id: "a" }];
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), [batch, batch]);
  assert.equal(await writes(frame), 1);
});

test("unlink from the task menu discards stale consent, respects access and deletes just the selected task", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const rows = [task("a"), task("b", "done")];
  await native(frame, rows);
  await seed(frame, { "goal:g": normal, "link:a": link("a"), "link:b": link("b") });
  const form = await host.openMenu("a");
  await click(form, "unlink");
  await form.check("#delete-task");
  await page.evaluate(() => mockHost.holdNextDialogRead("data"));
  await native(frame, [{ ...rows[0], title: "另一标题" }, rows[1]]);
  await page.waitForFunction(() => mockHost.dialogReadHeld);
  await click(form, "unlink-confirm");
  await page.evaluate(() => mockHost.releaseDialogRead());
  await waitText(form, "#link-task", "另一标题");
  assert.equal(await form.isHidden("#unlink-confirm"), true);
  assert.equal(await writes(frame), 0);
  await frame.evaluate(() => mockNt.folders([{ id: "library", parent_id: null, plugin: { access: "view" } }]));
  await click(form, "unlink");
  await form.waitForSelector("#unlink-option", { state: "hidden" });
  assert.equal(await form.innerText("#unlink-confirm"), "仅解除关联");
  await click(form, "link-cancel");
  await frame.evaluate(() => mockNt.folders([]));
  await click(form, "unlink");
  await form.check("#delete-task");
  await click(form, "unlink-confirm");
  await page.waitForFunction(() => !mockHost.editor);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), [[{ op: "task.delete", id: "a" }]]);
  assert.deepEqual(await frame.evaluate(async () => (await nt.data()).tasks), [rows[1]]);
  assert.deepEqual(await snapshot(frame), { "goal:g": normal, "link:b": link("b") });
  await click(frame, "goal-g");
  await waitScore(frame, "100%");
});

test("deletion reports native success but leaves a concurrent relink untouched", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await native(frame, [task("a")]);
  await seed(frame, { "goal:g": normal, "link:a": link("a") });
  const form = await host.openMenu("a");
  await click(form, "unlink");
  await form.check("#delete-task");
  await page.evaluate(() => mockHost.holdNextDialogRead("apply"));
  await click(form, "unlink-confirm");
  await page.waitForFunction(() => mockHost.dialogReadHeld);
  const replacement = { "goal:g": normal, "link:a": link("a", 999) };
  await seed(frame, replacement);
  await page.evaluate(() => mockHost.releaseDialogRead());
  await waitText(form, "#link-notice", "事项已从 NextTodo 中删除");
  await waitText(form, "#link-error", "已更改");
  assert.equal(await form.getAttribute("#unlink-confirm", "disabled"), "");
  assert.deepEqual(await snapshot(frame), replacement);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), [[{ op: "task.delete", id: "a" }]]);
  assert.equal(await writes(frame), 0);
});

test("linked task checks inherit folder colours, adapt to appearance and follow the native task-colour switch", async t => {
  const { frame } = await start(t);
  const base = [
    { id: "root", name: "工作", parent_id: null, color: "blue" },
    { id: "branch", name: "项目", parent_id: "root", color: null },
    { id: "library", name: "阅读", parent_id: null, color: "yellow" },
    { id: "ink", name: "写作", parent_id: null, color: "#123456" },
    { id: "plain", name: "未分类", parent_id: null, color: null },
  ];
  const rows = [
    { ...task("a"), folder_id: "branch" },
    { ...task("b", "waiting"), folder_id: "library" },
    { ...task("c", "paused"), folder_id: "library" },
    { ...task("d", "done"), folder_id: "library" },
    { ...task("e", "dropped"), folder_id: "ink" },
    { ...task("f"), folder_id: "plain" },
    { ...task("g", "done"), folder_id: "ink" },
  ];
  await seed(frame, { "goal:g": normal, ...Object.fromEntries(rows.map((row, i) => [`link:${row.id}`, link(row.id, 100 + i)])) });
  await native(frame, rows);
  await frame.evaluate(folders => mockNt.folders(folders), base);
  await click(frame, "goal-g");
  await click(frame, "tasks-allTasks");
  await frame.waitForSelector("#check-a .task-box");
  const face = id => frame.locator(`#check-${id}`).evaluate(button => {
    const box = button.querySelector(".task-box");
    if (!box) return { native: button.querySelectorAll(":scope > nt-task").length };
    const style = getComputedStyle(box);
    return {
      native: button.querySelectorAll(":scope > nt-task").length,
      accent: button.style.getPropertyValue("--task-accent"),
      width: Math.round(box.getBoundingClientRect().width * 10) / 10,
      radius: style.borderTopLeftRadius, border: style.borderTopColor, borderStyle: style.borderTopStyle,
      background: style.backgroundColor, color: style.color, shadow: style.boxShadow,
    };
  });
  assert.deepEqual(await face("a"), {
    native: 0, accent: "#2071f3", width: 24, radius: "50%", border: "rgb(32, 113, 243)",
    borderStyle: "solid", background: "rgb(255, 255, 255)", color: "rgba(0, 0, 0, 0)", shadow: "none",
  });
  assert.deepEqual(await face("b"), {
    native: 0, accent: "#beb10d", width: 24, radius: "50%", border: "rgb(119, 119, 119)",
    borderStyle: "dashed", background: "rgb(255, 255, 255)", color: "rgba(0, 0, 0, 0)", shadow: "none",
  });
  assert.deepEqual(await face("c"), {
    native: 0, accent: "#beb10d", width: 24, radius: "50%", border: "rgb(119, 119, 119)",
    borderStyle: "solid", background: "rgb(255, 255, 255)", color: "rgb(80, 80, 80)", shadow: "none",
  });
  assert.deepEqual(await face("d"), {
    native: 0, accent: "#beb10d", width: 24, radius: "50%", border: "rgb(190, 177, 13)",
    borderStyle: "solid", background: "rgb(190, 177, 13)", color: "rgb(23, 29, 26)", shadow: "none",
  });
  assert.deepEqual(await face("e"), {
    native: 0, accent: "#123456", width: 24, radius: "50%", border: "rgb(119, 119, 119)",
    borderStyle: "solid", background: "rgb(119, 119, 119)", color: "rgb(248, 248, 250)", shadow: "none",
  });
  assert.deepEqual(await face("f"), { native: 1 });
  assert.equal(await frame.locator("#open-d .task-title").evaluate(title => getComputedStyle(title).color), "rgb(80, 80, 80)");

  await frame.evaluate(() => mockNt.setContext({ theme: { controls: "paper" } }));
  await frame.waitForFunction(() => getComputedStyle(document.querySelector("#check-a .task-box")).width === "17px");
  assert.equal((await face("a")).radius, "2.5px");
  assert.equal((await face("d")).background, "rgba(0, 0, 0, 0)");
  await frame.evaluate(() => mockNt.setContext({ theme: { controls: "plain" } }));
  await frame.waitForFunction(() => getComputedStyle(document.querySelector("#check-a .task-box")).width === "22px");
  assert.equal((await face("a")).radius, "4px");
  await frame.evaluate(() => mockNt.setContext({ theme: { controls: "glass", dark: true } }));
  await frame.waitForFunction(() => getComputedStyle(document.querySelector("#check-a .task-box")).width === "24px");
  assert.notEqual((await face("a")).shadow, "none");
  assert.equal((await face("g")).background, "rgb(98, 107, 123)");
  await frame.evaluate(() => mockNt.setContext({ theme: { controls: "default", dark: true } }));
  await frame.waitForFunction(() => getComputedStyle(document.querySelector("#check-d .task-box")).backgroundColor === "rgb(229, 213, 19)");
  assert.equal((await face("d")).color, "rgb(23, 29, 26)");
  assert.equal((await face("g")).accent, "#626b7b");
  assert.equal((await face("g")).color, "rgb(255, 255, 255)");

  await frame.evaluate(() => mockNt.prefs({ task_colors: false }));
  await frame.waitForFunction(() => document.querySelectorAll("#check-a > nt-task").length === 1);
  assert.deepEqual(await face("a"), { native: 1 });
  await frame.evaluate(() => mockNt.prefs({ task_colors: true }));
  await frame.waitForSelector("#check-a .task-box");
  await frame.evaluate(folders => mockNt.folders(folders.map(folder => folder.id === "root" ? { ...folder, color: "green" } : folder)), base);
  await frame.waitForFunction(() => document.querySelector("#check-a")?.style.getPropertyValue("--task-accent") === "#05b047");
  assert.equal((await face("a")).border, "rgb(5, 176, 71)");
  assert.equal(await writes(frame), 0);
});

async function dragList(t, rows, width = 920, height = 880) {
  const { page, frame } = await start(t);
  await page.setViewportSize({ width, height });
  await page.evaluate(() => {
    window.openCalls = [];
    window.addEventListener("message", ({ data }) => {
      if (data.method === "open") window.openCalls.push(data.args[0]);
    });
  });
  await frame.evaluate(wide => mockNt.setContext(wide ? { layout: "wide" } : { theme: { base: "paper", dark: true } }), width > 600);
  const records = { "goal:g": normal, ...Object.fromEntries(rows.map((row, i) => [`link:${row.id}`, link(row.id, i)])) };
  await native(frame, rows);
  await seed(frame, records);
  await click(frame, "goal-g");
  const ids = () => frame.locator(".task-group button.task-open").evaluateAll(nodes => nodes.map(n => n.id.slice(5)));
  const position = id => frame.locator(`#open-${id}`).evaluate(async button => {
    await Promise.all(document.getAnimations().map(a => a.finished.catch(() => {})));
    const box = button.closest("li").getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), height: box.height };
  });
  return { frame, page, records, ids, position, ghost: frame.locator(".task-drag-ghost") };
}

test("linked task drag follows the mouse, shifts unequal rows and saves only filtered positions on drop", async t => {
  const { page, frame, records, ids, position, ghost } = await dragList(t, [
    { ...task("a"), title: longName }, task("b", "done"), task("c"), task("d", "ready", { date: "2028-02-29" }),
  ]);
  await click(frame, "tasks-doable");
  const a = await position("a"), d = await position("d");
  assert.ok(a.height > d.height);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x, a.y + 8);
  assert.equal(await ghost.count(), 0);
  await page.mouse.move(a.x + 12, d.y);
  await ghost.waitFor();
  assert.equal(await ghost.locator("[id]").count(), 0);
  const box = await ghost.boundingBox();
  assert.ok(Math.abs(box.x + box.width / 2 - a.x - 12) < 1 && Math.abs(box.y + box.height / 2 - d.y) < 1);
  assert.equal(await frame.locator("#open-a").isVisible(), false);
  const shifting = await frame.locator(".task-group li").nth(1).evaluate(row => ({
    offset: parseFloat(row.style.transform.split("(")[1]), duration: getComputedStyle(row).transitionDuration,
  }));
  assert.ok(Math.abs(shifting.offset + a.height) < .1);
  assert.equal(shifting.duration, "0.2s");
  assert.equal(await writes(frame), 0);
  await page.mouse.up();
  await idle(frame);
  assert.equal(await ghost.count(), 0);
  assert.deepEqual(await ids(), ["c", "d", "a"]);
  assert.deepEqual(await snapshot(frame), { ...records, "order:g": [["c", 2], ["b", 1], ["d", 3], ["a", 0]] });
  assert.equal(await writes(frame), 1);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
  assert.deepEqual(await page.evaluate(() => window.openCalls), []);
  await frame.evaluate(() => mockNt.back());
  await click(frame, "goal-g");
  assert.deepEqual(await ids(), ["c", "d", "a", "b"]);
  assert.equal(await frame.getAttribute("#tasks-allTasks", "aria-pressed"), "true");
  await frame.locator("#open-a").press("Alt+ArrowUp");
  await idle(frame);
  assert.deepEqual(await ids(), ["c", "a", "d", "b"]);
  assert.deepEqual((await snapshot(frame))["order:g"], [["c", 2], ["b", 1], ["a", 0], ["d", 3]]);
  assert.equal(await focus(frame), "open-a");
  await act(frame, "open-a");
  assert.deepEqual(await page.evaluate(() => window.openCalls), ["a"]);
});

test("linked task All groups preserve manual slots and reject cross-group pointer and keyboard drops", async t => {
  const { frame, page, ids, position, ghost } = await dragList(t, [task("a", "done"), task("b"), task("c", "done"), task("d")]);
  assert.deepEqual(await ids(), ["b", "d", "a", "c"]);
  assert.match(await frame.innerText(".task-divider"), /已达成 · 2/);
  assert.equal(await frame.innerText("#open-a .task-state"), "已达成");
  for (const [from, to, key] of [["b", "c", "Alt+ArrowDown"], ["c", "b", "Alt+ArrowUp"]]) {
    const start = await position(from), end = await position(to);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y);
    await ghost.locator(".task-row").waitFor();
    assert.notEqual(await ghost.getAttribute("data-blocked"), null);
    await page.mouse.up();
    await frame.locator(from === "b" ? "#open-d" : "#open-a").press(key);
    await idle(frame);
    assert.deepEqual(await ids(), ["b", "d", "a", "c"]);
    assert.equal(await writes(frame), 0);
  }
  await frame.locator("#open-c").press("Alt+ArrowUp");
  await idle(frame);
  assert.deepEqual(await ids(), ["b", "d", "c", "a"]);
  assert.deepEqual((await snapshot(frame))["order:g"], [["c", 2], ["b", 1], ["a", 0], ["d", 3]]);
  await click(frame, "check-b");
  await frame.waitForSelector('.task-row[data-leaving] #check-b[aria-busy="true"]');
  assert.deepEqual(await ids(), ["b", "d", "c", "a"]);
  await frame.waitForSelector('#check-b[aria-checked="true"]:not([aria-busy])');
  assert.deepEqual(await ids(), ["d", "c", "b", "a"]);
  await click(frame, "check-b");
  await idle(frame);
  assert.deepEqual(await ids(), ["b", "d", "c", "a"]);
  assert.equal(await writes(frame), 1);
});

test("keyboard checks stay visible after sinking and undo, while pointer taps keep the reading position", async t => {
  const { frame, page } = await dragList(t, Array.from({ length: 22 }, (_, i) => task(String(i))), 390, 620);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const check = frame.locator("#check-2");
  const state = () => check.evaluate(node => {
    const box = node.getBoundingClientRect();
    return { active: node === document.activeElement, top: box.top, bottom: box.bottom, height: innerHeight, scrollY };
  });
  const visible = async () => {
    const value = await state();
    return value.active && value.top >= -1 && value.bottom <= value.height + 1;
  };
  await check.press("Space");
  await frame.waitForSelector('#check-2[aria-checked="true"]');
  await idle(frame);
  assert.equal(await visible(), true, JSON.stringify(await state()));
  await check.press("Space");
  await frame.waitForSelector('#check-2[aria-checked="false"]');
  await idle(frame);
  assert.equal(await visible(), true, JSON.stringify(await state()));
  await check.click();
  await frame.waitForSelector('#check-2[aria-checked="true"]');
  await idle(frame);
  assert.ok(await check.evaluate(node => node.getBoundingClientRect().top > innerHeight));
  assert.equal(await writes(frame), 0);
});

test("linked task drag cancels on Escape or redraw and restores the order after a failed save", async t => {
  const rows = [task("a"), task("b"), task("c")];
  const { page, frame, ids, records, position, ghost } = await dragList(t, rows);
  await click(frame, "tasks-allTasks");
  const startDrag = async () => {
    const c = await position("c"), a = await position("a");
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(a.x, a.y);
    await ghost.waitFor();
  };
  await startDrag();
  await page.keyboard.press("Escape");
  await ghost.waitFor({ state: "detached" });
  await page.mouse.up();
  assert.deepEqual(await ids(), ["a", "b", "c"]);
  await startDrag();
  await native(frame, [task("a", "done"), ...rows.slice(1)]);
  await ghost.waitFor({ state: "detached" });
  await page.mouse.up();
  assert.deepEqual(await ids(), ["b", "c", "a"]);
  await native(frame, rows);
  await frame.waitForSelector('#check-a[aria-checked="false"]');
  await frame.evaluate(() => mockNt.failNext("set", "forbidden"));
  await startDrag();
  await page.mouse.up();
  await frame.waitForSelector("#goals > [role=alert]");
  assert.deepEqual(await ids(), ["a", "b", "c"]);
  assert.deepEqual(await snapshot(frame), records);
  assert.equal(await writes(frame), 0);
  assert.deepEqual(await page.evaluate(() => window.openCalls), []);
});

test("linked task drag lets a swipe scroll, then lifts on touch hold and scrolls at the edge", async t => {
  const rows = Array.from({ length: 16 }, (_, i) => task(String(i)));
  const { frame, page, position, ids, ghost } = await dragList(t, rows, 370, 680);
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const touch = (type, point) => session.send("Input.dispatchTouchEvent", { type, touchPoints: point ? [{ x: point.x, y: point.y }] : [] });
  await frame.locator("#open-3").evaluate(node => node.scrollIntoView({ block: "center" }));
  const p = await position("3");
  const initial = await frame.evaluate(() => scrollY);
  await touch("touchStart", p);
  await touch("touchMove", { x: p.x, y: p.y - 80 });
  await frame.waitForFunction(before => scrollY > before, initial);
  // The browser may fling several more rows after release. Wait for the real scroll to end.
  await frame.evaluate(() => document.addEventListener("scrollend", () => { window.swipeEnded = true; }, { once: true }));
  await touch("touchEnd");
  await frame.waitForFunction(() => window.swipeEnded);
  assert.equal(await ghost.count(), 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await frame.locator("#open-4").evaluate(node => node.scrollIntoView({ block: "center" }));
  const point = await position("4");
  await touch("touchStart", point);
  await ghost.waitFor();
  assert.equal(await ghost.locator(".task-title").textContent(), "原生-4");
  assert.equal(await ghost.locator(".task-open > nt-icon").isVisible(), false);
  assert.equal(await ghost.locator(".task-copy").evaluate(n => n.offsetWidth), await frame.locator("#open-4 .task-copy").evaluate(n => n.offsetWidth));
  assert.ok(Math.abs((await ghost.boundingBox()).height - point.height) < 1);
  const before = await frame.evaluate(() => scrollY);
  await touch("touchMove", { x: point.x, y: 660 });
  await frame.waitForFunction(y => scrollY >= y + 80, before);
  assert.ok(Math.abs((await ghost.boundingBox()).y + point.height / 2 - 660) < 1);
  await touch("touchEnd");
  await idle(frame);
  assert.equal(await ghost.count(), 0);
  assert.ok((await ids()).indexOf("4") > 5);
  assert.equal(await writes(frame), 1);
  assert.deepEqual(await page.evaluate(() => window.openCalls), []);
});

test("linked task filters keep counts, timing, permissions and focus through narrow and wide layouts", async t => {
  const { page, frame } = await start(t);
  await page.clock.setFixedTime(new Date("2028-02-15T12:00:00"));
  const { today, next } = await localDays(frame);
  const rows = [
    { ...task("a"), title: longName }, task("b", "ready", { date: today, time: "09:30" }),
    { ...task("c", "waiting", { date: next }), start: next, start_time: "08:00" },
    task("d", "paused", { date: today }), task("e", "done", { date: "2027-12-31" }), task("f", "dropped"),
    task("r", "ready", { date: next, repeat: {} }), { ...task("other"), assignees: ["other"] },
  ];
  await native(frame, rows);
  await seed(frame, { "goal:g": normal, ...Object.fromEntries(rows.map((r, i) => [`link:${r.id}`, link(r.id, i)])) });
  await click(frame, "goal-g");
  const ids = () => frame.locator("button.task-open").evaluateAll(nodes => nodes.map(n => n.id));
  const counts = () => frame.locator(".filter-count").allTextContents();
  assert.deepEqual(await counts(), ["8", "3", "2"]);
  assert.equal(await frame.getAttribute("#tasks-allTasks", "aria-pressed"), "true");
  assert.deepEqual(await ids(), ["open-a", "open-b", "open-c", "open-d", "open-f", "open-r", "open-other", "open-e"]);
  assert.equal(await frame.innerText("#open-b .task-due"), "已逾期 · 今天 09:30");
  assert.equal(await frame.innerText("#open-d .task-due"), "今天截止");
  assert.equal(await frame.locator("#open-e .task-due").getAttribute("data-tone"), null);
  assert.equal(await frame.innerText("#open-c .task-reason"), `未到可做时间 · ${next} 08:00`);
  assert.equal(await frame.innerText("#open-other .task-state"), "由他人负责");
  assert.equal(await frame.innerText("#open-r .task-excluded"), "重复 · 不计入进度");
  assert.equal(await frame.innerText("#open-f .task-excluded"), "不计入进度");
  await frame.locator("#tasks-doable").press("Enter");
  assert.deepEqual(await ids(), ["open-a", "open-b", "open-r"]);
  assert.equal(await focus(frame), "tasks-doable");
  await click(frame, "tasks-ended");
  assert.deepEqual(await ids(), ["open-e", "open-f"]);
  await click(frame, "tasks-more"); // Cancel the host picker.
  await frame.waitForSelector('#tasks-more[aria-expanded="false"]');
  assert.deepEqual(await ids(), ["open-e", "open-f"]);
  assert.deepEqual((await frame.evaluate(() => mockNt.choiceCalls()))[0].options, [
    { value: "waiting", label: "等待中 · 1" }, { value: "paused", label: "已暂停 · 1" },
    { value: "unscheduled", label: "未排期 · 2" },
  ]);
  for (const [key, expected] of [["waiting", ["open-c"]], ["paused", ["open-d"]], ["unscheduled", ["open-a", "open-other"]]]) {
    await frame.evaluate(value => mockNt.choose(value), key);
    await click(frame, "tasks-more");
    await frame.waitForSelector('#tasks-more[aria-pressed="true"][aria-expanded="false"]');
    assert.deepEqual(await ids(), expected);
    assert.equal(await focus(frame), "tasks-more");
  }
  for (const [width, language, dark] of [[320, "zh", false], [320, "en", true], [390, "zh", true], [1024, "en", false]]) {
    await page.setViewportSize({ width, height: 780 });
    await frame.evaluate(ctx => mockNt.setContext(ctx), { language, layout: width > 600 ? "wide" : "narrow", theme: { dark } });
    const layout = await frame.locator("#linked-tasks").evaluate(card => {
      const nodes = [...card.querySelectorAll(".card-head, .task-tools, .task-filters, .task-row, .task-meta, button")];
      const rect = sel => card.querySelector(sel).getBoundingClientRect();
      const title = card.querySelector(".task-title");
      return {
        clipped: [card, ...nodes].filter(n => n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > innerWidth).map(n => n.className),
        compact: rect(".task-title").height <= 2 * parseFloat(getComputedStyle(title).lineHeight) + 1,
        oneLine: rect(".task-filters").height <= 40 && rect(".card-head").height <= 40,
        separate: rect("#open-a").right < rect("#manage-link-a").left && rect("#linked-create").right < rect("#linked-link").left,
        targets: [...card.querySelectorAll("button")].every(n => {
          const after = getComputedStyle(n, "::after");
          return n.offsetWidth >= 44 && n.offsetHeight - (parseFloat(after.top) || 0) - (parseFloat(after.bottom) || 0) >= 44;
        }),
      };
    });
    assert.deepEqual(layout, { clipped: [], compact: true, oneLine: true, separate: true, targets: true }, `${language} ${width}`);
    assert.deepEqual(await counts(), ["8", "3", "2"]);
    assert.deepEqual(await ids(), ["open-a", "open-other"]);
  }
  await native(frame, rows.map(r => ({ ...r, status: "done" })));
  await frame.waitForSelector("#tasks-reset");
  await click(frame, "tasks-reset");
  assert.equal(await focus(frame), "tasks-allTasks");
  assert.deepEqual(await counts(), ["8", "0", "8"]);
  assert.equal((await ids()).length, 8);
  await click(frame, "tasks-doable");
  assert.deepEqual(await ids(), []);
  await frame.evaluate(() => mockNt.back());
  await click(frame, "goal-g");
  assert.equal(await frame.getAttribute("#tasks-allTasks", "aria-pressed"), "true");
  assert.equal(await frame.locator(".task-divider, #tasks-reset").count(), 0);
  assert.equal((await ids()).length, 8);
  assert.equal(await writes(frame), 0);
});

test("linked task checks complete, undo, recur and fail without opening or rewriting goals", async t => {
  const { frame, page } = await start(t);
  await page.clock.setFixedTime(new Date("2028-02-15T12:00:00"));
  const { today } = await localDays(frame);
  const rows = [
    task("a"), task("w", "waiting"), task("p", "paused"), task("z", "dropped"), task("d", "done"),
    { ...task("r", "ready", { date: today, repeat: {} }), completions: { count: 2, last: "2028-01-15" } },
  ];
  await native(frame, rows);
  await seed(frame, {
    "goal:g": normal,
    ...Object.fromEntries(rows.map((row, index) => [`link:${row.id}`, link(row.id, index)])),
  });
  await click(frame, "goal-g");
  await click(frame, "tasks-allTasks");
  await frame.waitForSelector("#check-a");
  await waitScore(frame, "25%");

  const controls = await frame.locator("#linked-tasks .task-row").evaluateAll(items => items.map(row => {
    const button = row.querySelector(".task-check");
    const face = button.querySelector("nt-task");
    const box = button.getBoundingClientRect();
    return {
      id: button.id, role: button.getAttribute("role"), checked: button.getAttribute("aria-checked"),
      disabled: button.disabled, label: button.getAttribute("aria-label"), title: button.title,
      tag: face.tagName, task: face.getAttribute("task"), ariaHidden: face.getAttribute("aria-hidden"),
      inert: face.inert, size: [Math.round(box.width), Math.round(box.height)], marks: row.querySelectorAll(".task-mark").length,
    };
  }));
  const control = id => controls.find(row => row.id === `check-${id}`);
  assert.deepEqual(control("a"), {
    id: "check-a", role: "checkbox", checked: "false", disabled: false,
    label: "完成事项 · 原生-a", title: "完成事项 · 原生-a", tag: "NT-TASK", task: "a",
    ariaHidden: "true", inert: true, size: [44, 44], marks: 0,
  });
  assert.equal(control("w").disabled, false);
  assert.equal(control("w").label, "完成事项 · 原生-w");
  assert.equal(control("p").disabled, true);
  assert.equal(control("z").disabled, true);
  assert.equal(control("d").checked, "true");
  assert.equal(control("d").disabled, false);
  assert.equal(control("d").label, "撤销完成 · 原生-d");
  assert.equal(control("r").disabled, false);
  assert.equal(control("r").label, "完成本次 · 原生-r");
  assert.ok(controls.every(row => row.tag === "NT-TASK" && row.inert && row.ariaHidden === "true" && row.marks === 0));

  await page.evaluate(() => {
    window.openCalls = [];
    window.addEventListener("message", ({ data }) => {
      if (data.method === "open") window.openCalls.push(data.args[0]);
    });
  });
  await click(frame, "open-a");
  assert.deepEqual(await page.evaluate(() => window.openCalls), ["a"]);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
  assert.deepEqual(await frame.evaluate(() => mockNt.sounds()), []);

  await frame.locator("#check-a").click();
  await frame.waitForSelector('#check-a[aria-checked="true"]:not([aria-busy])');
  await idle(frame);
  await waitScore(frame, "50%");
  assert.equal(await focus(frame), "check-a");
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), [[{ op: "task.update", id: "a", done: true, today }]]);
  assert.deepEqual(await frame.evaluate(() => mockNt.sounds()), ["done"]);
  assert.equal(await writes(frame), 0);
  assert.deepEqual(await page.evaluate(() => window.openCalls), ["a"]);

  await frame.locator("#check-a").click();
  await frame.waitForSelector('#check-a[aria-checked="false"]:not([aria-busy])');
  await idle(frame);
  await waitScore(frame, "25%");
  assert.equal(await focus(frame), "check-a");
  assert.deepEqual((await frame.evaluate(() => mockNt.applied())).at(-1), [{ op: "task.update", id: "a", done: false }]);
  assert.deepEqual(await frame.evaluate(() => mockNt.sounds()), ["done"]);

  await frame.evaluate(() => mockNt.failNext("apply", "forbidden"));
  await frame.locator("#check-a").click();
  await frame.waitForFunction(() => mockNt.toasts.includes("无法修改此事项，请检查文件夹和插件权限。"));
  await idle(frame);
  assert.equal(await frame.locator("#check-a").getAttribute("aria-checked"), "false");
  assert.equal(await frame.locator("#check-a").getAttribute("aria-busy"), null);
  assert.deepEqual(await frame.evaluate(() => mockNt.sounds()), ["done"]);
  await waitScore(frame, "25%");

  await frame.locator("#check-r").click();
  await frame.waitForSelector('#check-r[aria-busy="true"][aria-checked="true"]');
  await frame.waitForFunction(async () => (await nt.data()).tasks.find(task => task.id === "r")?.completions?.count === 3);
  await idle(frame);
  assert.deepEqual((await frame.evaluate(() => mockNt.applied())).at(-1), [{
    op: "task.update", id: "r", done: true, today, occurrence: { due: today, completions: 2 },
  }]);
  assert.deepEqual(await frame.evaluate(() => mockNt.sounds()), ["done", "done"]);
  assert.equal(await frame.locator("#check-r > nt-icon").count(), 1);
  await frame.waitForSelector('#check-r[aria-checked="false"]:not([aria-busy])');
  assert.equal(await frame.locator("#check-r > nt-icon").count(), 0);
  assert.match(await frame.innerText("#open-r"), /重复 · 不计入进度/);
  await waitScore(frame, "25%");
  assert.equal(await writes(frame), 0);
});

test("linked task checks preserve native theme shapes, compact layout, touch targets and motion families", async t => {
  const { frame, page } = await start(t);
  await frame.evaluate(() => mockNt.folders([
    { id: "library", name: "Library", parent_id: null },
    { id: "viewonly", name: "View only", parent_id: null, plugin: { access: "view" } },
  ]));
  const rows = [
    { ...task("a"), title: longName }, task("b"), task("c", "waiting"), task("d", "paused"),
    task("e", "done"), task("f", "dropped"), { ...task("ro"), folder_id: "viewonly" },
  ];
  await native(frame, rows);
  await seed(frame, {
    "goal:g": normal,
    ...Object.fromEntries(rows.map((row, index) => [`link:${row.id}`, link(row.id, index)])),
  });
  await click(frame, "goal-g");
  await click(frame, "tasks-allTasks");
  await frame.waitForSelector("#check-ro");

  for (const [width, language, dark, controls, radius] of [
    [390, "zh", false, "default", "50%"], [320, "en", true, "plain", "4px"],
    [390, "zh", false, "paper", "2.5px"], [1024, "en", true, "glass", "50%"],
  ]) {
    await page.setViewportSize({ width, height: 820 });
    await frame.evaluate(({ language, width, dark, controls }) => mockNt.setContext({
      language, layout: width > 600 ? "wide" : "narrow", theme: { base: controls === "plain" ? "default" : controls, controls, dark },
    }), { language, width, dark, controls });
    await frame.waitForSelector(`#linked-tasks[data-controls="${controls}"]`);
    const layout = await frame.locator("#linked-tasks").evaluate(card => {
      const rect = node => node.getBoundingClientRect();
      const round = value => Math.round(value);
      const box = rect(card);
      const items = [...card.querySelectorAll(".task-row")].map(row => {
        const button = row.querySelector(".task-check"), face = button.querySelector("nt-task");
        const check = rect(button), open = rect(row.querySelector(".task-open")), manage = rect(row.querySelector(".task-tool"));
        const slots = [check, open, manage];
        return {
          id: button.id, left: row.scrollWidth <= row.clientWidth + 1,
          slots: slots.every(slot => slot.left >= box.left - 1 && slot.right <= box.right + 1 && slot.width >= 44),
          separated: check.right <= open.left + 1 && open.right <= manage.left + 1,
          size: [check.width, check.height],
          face: [round(rect(face).left - check.left), round(rect(face).top - check.top)],
          clipped: face.scrollWidth > face.clientWidth && rect(face).right <= check.right + 1,
          radius: getComputedStyle(face.shadowRoot.querySelector(".check")).borderRadius,
          inert: face.inert && face.getAttribute("aria-hidden") === "true",
          disabled: button.disabled,
        };
      });
      return { width: document.documentElement.scrollWidth <= innerWidth, items, controls: card.dataset.controls };
    });
    assert.equal(layout.width, true, `${width} ${language} ${controls}`);
    assert.equal(layout.controls, controls);
    assert.ok(layout.items.every(item => item.left && item.slots && item.separated &&
      item.size.every(value => Math.round(value) === 44) && item.face.every(value => value >= 0) &&
      item.clipped && item.inert && item.radius === (item.id === "check-d" ? "4px" : radius)),
      `${width} ${language} ${controls} expected=${JSON.stringify(radius)} ${JSON.stringify(layout.items)}`);
    const state = Object.fromEntries(layout.items.map(item => [item.id, item.disabled]));
    assert.deepEqual(state, {
      "check-a": false, "check-b": false, "check-c": false, "check-d": true,
      "check-e": false, "check-f": true, "check-ro": true,
    });
  }

  // The first complete also exercises leaving the filtered list; its transient
  // done state must be visible before the row is removed.
  await page.setViewportSize({ width: 390, height: 820 });
  await frame.evaluate(() => mockNt.setContext({
    language: "zh", layout: "narrow", theme: { base: "default", controls: "default", dark: false },
  }));
  await frame.waitForSelector('#linked-tasks[data-controls="default"]');
  await click(frame, "tasks-doable");
  await frame.locator("#check-a").click();
  await frame.waitForSelector('.task-row[data-effect="pop"] #check-a[aria-busy="true"]');
  await frame.waitForFunction(() => !document.querySelector("#open-a"));
  assert.equal(await frame.innerText("#tasks-ended .filter-count"), "3");
  assert.deepEqual(await frame.evaluate(() => mockNt.sounds()), ["done"]);
  await click(frame, "tasks-ended");
  await frame.locator("#check-a").click();
  await frame.waitForFunction(() => !document.querySelector("#open-a"));
  assert.equal(await frame.innerText("#tasks-ended .filter-count"), "2");
  await click(frame, "tasks-allTasks");
  await frame.waitForSelector("#check-a");
  await frame.waitForFunction(async () => (await nt.data()).tasks.find(task => task.id === "a")?.status === "ready");

  for (const [controls, effect] of [["default", "pop"], ["glass", "pop"], ["paper", "ink"]]) {
    await frame.evaluate(controls => mockNt.setContext({
      theme: { base: controls, controls, dark: controls === "glass" },
    }), controls);
    await frame.waitForSelector(`#linked-tasks[data-controls="${controls}"]`);
    await frame.locator("#check-a").click();
    await frame.waitForSelector(`.task-row[data-effect="${effect}"] #check-a[aria-busy="true"]`);
    const motion = await frame.locator("#check-a").evaluate(button => {
      const row = button.closest(".task-row");
      const child = button.querySelector(":scope > :not(nt-icon)");
      return {
        face: getComputedStyle(child).animationName,
        title: getComputedStyle(row.querySelector(".task-title > span")).animationName,
        overlay: button.querySelectorAll(":scope > nt-icon").length,
      };
    });
    assert.equal(motion.face, effect === "ink" ? "task-ink" : "task-pop", controls);
    assert.equal(motion.title, "task-strike", controls);
    assert.equal(motion.overlay, 0, controls);
    await frame.waitForSelector('#check-a[aria-checked="true"]:not([aria-busy])');
    assert.equal(await frame.locator('.task-row[data-effect]').count(), 0);
    await frame.locator("#check-a").click();
    await frame.waitForSelector('#check-a[aria-checked="false"]:not([aria-busy])');
  }

  await frame.evaluate(() => mockNt.setContext({
    theme: { base: "default", controls: "plain", dark: false },
  }));
  await frame.waitForSelector('#linked-tasks[data-controls="plain"]');
  await frame.locator("#check-a").click();
  await frame.waitForSelector('#check-a[aria-checked="true"]:not([aria-busy])');
  assert.equal(await frame.locator('.task-row[data-effect]').count(), 0);
  await frame.locator("#check-a").click();
  await frame.waitForSelector('#check-a[aria-checked="false"]:not([aria-busy])');

  await frame.evaluate(() => mockNt.setContext({
    theme: { base: "default", controls: "default", dark: false },
  }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await frame.waitForSelector('#linked-tasks[data-controls="default"]');
  await frame.locator("#check-a").click();
  await frame.waitForSelector('#check-a[aria-checked="true"]:not([aria-busy])');
  assert.equal(await frame.locator('.task-row[data-effect]').count(), 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
});

// Observe even short-lived intermediate views, not just the final DOM after idle.
async function watchDetail(frame) {
  await frame.evaluate(() => {
    window.intermediateActions = [];
    const watch = new MutationObserver(records => {
      for (const { addedNodes } of records) for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        const actions = ".recovery, #retryCleanup, #retry, #completion-notice, #view-completed";
        if (node.matches(actions)) window.intermediateActions.push(node.textContent);
        for (const action of node.querySelectorAll(actions)) window.intermediateActions.push(action.textContent);
      }
    });
    watch.observe(document.querySelector("main"), { childList: true, subtree: true });
  });
}

test("task creation keeps the detail still across journal writes, linking and cleanup", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const rows = Array.from({ length: 8 }, (_, i) => task(`a${i}`));
  await seed(frame, { "goal:g": normal, ...Object.fromEntries(rows.map(({ id }) => [`link:${id}`, link(id)])) });
  await native(frame, rows);
  await click(frame, "goal-g");
  await waitScore(frame, "0%");
  await frame.locator("#linked-create").evaluate(button => button.scrollIntoView({ block: "center" }));
  await click(frame, "linked-create");
  const form = await host.openCreate();
  await form.fill("#task-title", "读完第一章");
  await watchDetail(frame);
  const top = () => frame.locator("#linked-tasks").evaluate(node => node.getBoundingClientRect().top);
  const before = await top();
  // The native task exists while apply's reply is still on its way.
  await page.evaluate(() => mockHost.holdNextDialogRead("apply"));
  await click(form, "create-submit");
  await page.waitForFunction(() => mockHost.dialogReadHeld);
  assert.ok(Object.keys(await snapshot(frame)).some(key => key.startsWith("create:")));
  await page.evaluate(() => mockHost.releaseDialogRead());
  await idle(frame);
  await waitText(frame, "#linked-tasks", "读完第一章");
  assert.deepEqual(await frame.evaluate(() => window.intermediateActions), []);
  assert.equal(await top(), before);
  assert.equal(await frame.locator(".task-row").count(), rows.length + 1);
  assert.equal(await focus(frame), "linked-create");
});

test("unconfirmed task creation points back to the localized page without retrying", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal });
  await click(host.frame, "goal-g");
  await click(host.frame, "linked-create");
  const form = await host.openCreate();
  await form.fill("#task-title", "读完第一章");
  await form.evaluate(() => mockNt.failNext("apply"));
  await click(form, "create-submit");
  await waitText(form, "#create-error", `请返回「${manifest.name.zh}」核对`);
  await form.evaluate(() => mockNt.setContext({ language: "en" }));
  await waitText(form, "#create-error", `Return to ${manifest.name.en} to check`);
  assert.ok(await form.isHidden("#create-submit"));
  assert.ok(await form.locator("#create-error").evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.equal(await host.frame.evaluate(async () => (await mockNt.applied()).length), 1);
  await click(form, "create-cancel");
  await idle(host.frame);
  await host.frame.waitForSelector(".recovery [id^='checkAgain-']");
});

test("interrupted task creation resumes with one direct link and no second native task", async t => {
  const host = await start(t);
  const { frame } = host;
  await seed(frame, { "goal:g": normal });
  await frame.evaluate(() => mockNt.folders([{ id: "library", name: "图书馆", parent_id: null }]));
  await click(frame, "goal-g");
  await click(frame, "linked-create");
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  await form.fill("#task-title", "读完第一章");
  const { today: startDay, next: dueDay } = await localDays(frame);
  assert.equal(await dayText(form, "task-start"), dayLabel(startDay));
  assert.equal(await dayText(form, "task-due"), dayLabel(dueDay));
  await form.evaluate(() => mockNt.pickFolder("library"));
  await click(form, "pick-folder");
  await waitText(form, "#task-folder", "图书馆");
  await form.evaluate(() => mockNt.failNext("exitAfterApply"));
  await click(form, "create-submit");
  await frame.waitForSelector(".recovery [id^='retryLink-']");
  const records = await snapshot(frame);
  const pending = Object.values(records).find(row => row.operationId);
  const [[op]] = await frame.evaluate(() => mockNt.applied());
  assert.deepEqual(op, { op: "task.create", id: pending.link.taskId, title: "读完第一章", start: startDay,
    folder_id: "library", due: { date: dueDay } });
  const position = link(op.id, pending.link.linkedAt);
  assert.deepEqual(records, { "goal:g": normal, [`create:${pending.operationId}`]: {
    version: 1, operationId: pending.operationId, folderId: "library", step: "verify", link: position,
  } });
  await watchDetail(frame);
  await act(frame, `retryLink-${pending.operationId}`);
  await waitScore(frame, "0%");
  assert.deepEqual(await frame.evaluate(() => window.intermediateActions), []);
  assert.equal(await frame.getAttribute("#tasks-allTasks", "aria-pressed"), "true");
  assert.deepEqual(await snapshot(frame), { "goal:g": normal, [`link:${op.id}`]: position });
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), [[op]]);
});

test("link, complete, reopen, pause and resume a task goal with a compact frozen snapshot", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal, "link:a": link("a") });
  await native(host.frame, [task("a")]);
  await host.frame.waitForSelector("#goal-g");
  await click(host.frame, "goal-g");
  await waitScore(host.frame, "0%");
  await native(host.frame, [task("a", "done")]);
  await waitScore(host.frame, "100%");
  await host.frame.evaluate(() => mockNt.back());
  await host.frame.waitForSelector(".overview #goal-g");
  await host.frame.locator("#goal-g").press("Shift+F10");
  await host.frame.waitForSelector("#more-menu #complete");
  await act(host.frame, "complete");
  assert.equal(await writes(host.frame), 0);
  await host.frame.locator("#goal-g").press("Shift+F10");
  await host.frame.waitForSelector("#more-menu #complete");
  await watchDetail(host.frame);
  await act(host.frame, "complete", true);
  const stored = await snapshot(host.frame);
  const done = stored["goal:g"];
  assert.equal(done.status, "completed");
  assert.equal(done.archivedAt, null);
  assert.deepEqual(done.summary, { at: done.updatedAt, current: 1, total: 1 });
  assert.deepEqual(stored, { "goal:g": done, "link:a": link("a") });
  assert.deepEqual(await host.frame.evaluate(() => window.intermediateActions), []);
  assert.equal(await focus(host.frame), "goal-filter");
  await native(host.frame, [task("a")]);
  await host.frame.locator('#goal-filter button[data-value="completed"]').click();
  await host.frame.waitForSelector(".overview #goal-g");
  await click(host.frame, "goal-g");
  await host.frame.waitForSelector("#snapshot");
  assert.equal(await host.frame.locator("#snapshot .memorial").count(), 1);
  assert.equal(await host.frame.locator(".detail-hero-unit, .detail-hero-left").count(), 0);
  assert.equal(await host.frame.textContent(".memorial-result"), "顺利完成 1 个事项");
  assert.equal(await host.frame.locator(".memorial-days").count(), 0);
  assert.equal(await host.frame.locator("#viewSummary, #collapseSummary, #complete").count(), 0);
  assert.equal(await host.frame.locator("#linked-tasks .task-tools").count(), 0);
  assert.equal(await host.frame.locator("#manage-link-a").isVisible(), true);
  await waitScore(host.frame, "100%");
  await click(host.frame, "more");
  assert.deepEqual(await host.frame.locator("#more-menu button").allInnerTexts(), ["重开目标", "删除目标"]);
  await act(host.frame, "reopen");
  assert.deepEqual(await snapshot(host.frame), stored);
  assert.equal(await writes(host.frame), 1);
  await act(host.frame, "reopen", true);
  const reopened = (await snapshot(host.frame))["goal:g"];
  assert.deepEqual(reopened, { ...normal, updatedAt: reopened.updatedAt });
  assert.equal(await host.frame.innerText(".detail-hero .percentage"), "0%");
  await act(host.frame, "pause");
  const paused = (await snapshot(host.frame))["goal:g"];
  assert.deepEqual(paused, { ...normal, status: "paused", updatedAt: paused.updatedAt });
  assert.equal(await host.frame.isDisabled("#check-a"), true);
  await native(host.frame, [task("a", "done")]);
  await waitScore(host.frame, "100%");
  assert.equal(await host.frame.locator("#snapshot, #complete").count(), 0);
  assert.deepEqual(await host.frame.locator("#more-menu button").evaluateAll(nodes => nodes.map(n => n.id)), ["edit", "remove"]);
  assert.equal(await host.frame.isVisible(".detail-action #resume"), true);
  await act(host.frame, "resume");
  const resumed = await snapshot(host.frame);
  assert.deepEqual(resumed, { "goal:g": { ...normal, updatedAt: resumed["goal:g"].updatedAt }, "link:a": link("a") });
});

test("task progress follows current authorized status, handles deletion and scope recovery without writes", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal, "link:a": link("a"), "link:b": link("b") });
  await native(host.frame, [task("a", "done"), task("b", "waiting")]);
  await click(host.frame, "goal-g");
  await waitScore(host.frame, "50%");
  await click(host.frame, "tasks-allTasks");
  await host.frame.evaluate(() => mockNt.deleted("b"));
  await waitScore(host.frame, "100%");
  await waitText(host.frame, "#linked-tasks", "事项已删除");
  assert.equal(await host.frame.locator("#open-b").count(), 0);
  assert.equal(await host.frame.locator("#manage-link-b").isVisible(), true);
  await native(host.frame, [], true);
  await waitScore(host.frame, "数据不完整");
  assert.equal(await host.frame.locator(".detail-hero .track, .detail-hero-unit").count(), 0);
  await host.frame.waitForSelector("#retry");
  assert.equal(await host.frame.locator("button.task-open, #linked-create").count(), 0);
  assert.doesNotMatch(await host.frame.innerText("#linked-tasks"), /原生-/);
  assert.equal(await host.frame.locator("#manage-link-a").getAttribute("aria-label"), "管理关联 · 事项不可见");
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
  await click(host.frame, "open-history");
  const { frame } = host;
  await chooseGoal(frame, "g");
  await chooseRange(frame, "all");
  assert.equal(await frame.locator(".history-bar").count(), 20);
  assert.deepEqual(await frame.locator(".history-stats dd").allInnerTexts(), ["200 项", "20 天"]);
  assert.equal(await frame.locator(".history-change").count(), 0);
  await click(frame, "history-more");
  assert.match(await frame.innerText(".history-secondary"), /10\.0 项/);
  assert.match(await frame.innerText(".history-secondary"), /10 项.*2月29日/s);
  await click(frame, "history-more");
  assert.equal(await frame.locator("#history-extra").evaluate(n => n.inert), true);
  assert.equal(await frame.innerText(".history-pages"), "1 / 25");
  assert.equal(await frame.locator(".history-source").count(), 8);
  await click(frame, "history-next");
  assert.equal(await focus(frame), "history-next");
  assert.deepEqual(await frame.locator(".history-day time").evaluateAll(nodes => nodes.map(n => n.dateTime)), ["2028-02-29", "2028-02-28"]);
  await click(frame, "history-next");
  assert.equal(await frame.innerText(".history-pages"), "3 / 25");
  assert.equal(await frame.isVisible("#history-chart"), true);
  await frame.locator(".history-bar").first().click();
  await click(frame, "history-view-records");
  assert.equal(await frame.locator(".history-day time").innerText(), dayLabel("2028-02-10"));
  assert.equal(await frame.locator(".history-source").count(), 8);
  assert.equal(await frame.innerText(".history-pages"), "1 / 2");
  assert.match(await frame.innerText(".history-value"), /200 项/);
  await click(frame, "history-next");
  assert.equal(await frame.locator(".history-source").count(), 2);
  assert.equal(await frame.innerText(".history-day span"), "9–10 / 10");
  assert.equal(await focus(frame), "history-prev");
  await chooseGoal(frame, ":all");
  assert.equal(await frame.locator(".history-source").count(), 8);
  assert.equal(await frame.innerText(".history-pages"), "1 / 25");
  assert.equal(await frame.locator(".history-day time").first().innerText(), dayLabel("2028-02-29"));
  assert.equal(await historyRange(frame, "all").getAttribute("aria-pressed"), "true");
  assert.equal(await frame.locator("#history-chart").getAttribute("aria-valuenow"), "0");
  assert.equal(await writes(frame), 0);
});

test("task detail panel keeps long goals compact and opens the whole row by pointer or keyboard", async t => {
  const host = await start(t);
  const records = { "goal:g": { ...normal, name: longName }, "link:a": link("a"), "link:b": link("b") };
  await seed(host.frame, records);
  await native(host.frame, [task("a"), task("b", "done")]);
  const panel = await host.openDetail("a");
  await waitText(panel, ".detail-value", "50%");
  for (const [width, language, dark] of [[320, "zh", false], [720, "en", true]]) {
    await host.page.setViewportSize({ width, height: 568 });
    await panel.evaluate(ctx => mockNt.setContext(ctx), { language, theme: { base: "default", dark } });
    await waitText(panel, ".detail-progress", language === "zh" ? "进行中" : "Active");
    const row = panel.getByRole("button", { name: language === "zh" ? /查看目标/ : /View goal/ });
    assert.ok((await row.getAttribute("aria-label")).includes(longName));
    assert.equal(await row.locator(".track").getAttribute("value"), "50");
    const layout = await row.evaluate(button => {
      const card = button.closest("nt-card"), name = button.querySelector(".detail-goal");
      const bar = button.querySelector(".track").getBoundingClientRect();
      const value = button.querySelector(".detail-value").getBoundingClientRect();
      return {
        height: card.offsetHeight, full: button.offsetWidth === card.offsetWidth && button.offsetHeight === card.offsetHeight,
        fits: button.scrollWidth <= button.clientWidth && card.offsetWidth <= innerWidth,
        truncated: name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === "ellipsis",
        inline: bar.width > 0 && bar.right < value.left && bar.top >= value.top && bar.bottom <= value.bottom,
        noTarget: !button.querySelector('nt-icon[name="target"]'),
        reclaimed: Math.abs(button.querySelector(".detail-copy").getBoundingClientRect().left - button.getBoundingClientRect().left - 12) <= 1
          && !!button.querySelector('nt-icon[name="chevron-right"]'),
      };
    });
    assert.ok(layout.height >= 44 && layout.height <= 68, `${width}px panel: ${layout.height}px`);
    assert.ok(layout.full && layout.fits && layout.truncated && layout.inline && layout.noTarget && layout.reclaimed, JSON.stringify(layout));
  }
  await panel.locator(".detail-goal").click();
  await waitScore(host.frame, "50%");
  await host.frame.evaluate(() => mockNt.back());
  await host.frame.waitForSelector(".overview #goal-g");
  await native(host.frame, [task("a")]);
  await waitText(panel, ".detail-value", "Incomplete data");
  assert.equal(await panel.locator(".track").count(), 0);
  await panel.locator("#view-goal").press("Enter");
  await host.frame.waitForSelector(".detail-hero");
  await seed(host.frame, { "goal:g": normal });
  await panel.waitForSelector("#task-goal:empty", { state: "attached" });
  assert.equal(await writes(host.frame), 0);
});

test("folder grid separates adjacent goals without native list lines above the first row", async t => {
  const host = await start(t, { contextOptions: { reducedMotion: "reduce" } });
  const ids = ["a", "b", "c", "d", "e"];
  const records = {};
  for (const id of ids) {
    records[`goal:${id}`] = { ...normal, id, name: id === "a" ? longName : `Goal ${id}` };
    records[`link:${id}`] = { ...link(id), goalId: id };
  }
  await seed(host.frame, records);
  await native(host.frame, ids.map(id => task(id)));
  const panel = await host.openFolder("library");
  await panel.waitForSelector("#folder-goal-e");
  for (const [width, columns, dark] of [[320, 1, false], [800, 2, true], [1280, 3, false], [1920, 5, true]]) {
    await host.page.setViewportSize({ width, height: 568 });
    await panel.evaluate(dark => mockNt.setContext({ theme: { dark } }), dark);
    const layout = await panel.locator(".folder-list").evaluate(list => {
      const rows = [...list.querySelectorAll("nt-row")];
      const first = rows[0].getBoundingClientRect();
      return {
        columns: rows.filter(row => row.getBoundingClientRect().top === first.top).length,
        fits: list.scrollWidth <= list.clientWidth && document.documentElement.scrollWidth <= innerWidth,
        nativeLines: rows.filter(row => getComputedStyle(row.shadowRoot.querySelector(".row"), "::before").content !== "none").length,
        clipped: getComputedStyle(list).overflow === "clip",
        rules: rows.every(row => {
          const cell = row.parentElement;
          const vertical = getComputedStyle(cell, "::before"), horizontal = getComputedStyle(cell, "::after");
          return vertical.width === "1px" && vertical.left === "-1px" && horizontal.height === "1px" && horizontal.top === "-1px";
        }),
      };
    });
    assert.deepEqual(layout, { columns, fits: true, nativeLines: 0, clipped: true, rules: true }, `${width}px`);
  }
  await panel.locator("#folder-goal-e").click();
  await waitText(host.frame, "#goal-title", "Goal e");
  assert.equal(await writes(host.frame), 0);
});

test("details and folder panels expose only task links and preserve stale-click protection", async t => {
  const host = await start(t);
  const records = { "goal:g": normal, "link:a": link("a"), "link:b": link("b") };
  await seed(host.frame, records);
  await native(host.frame, [task("a"), task("b", "done")]);
  const folder = await host.openFolder("library");
  await waitText(folder, "#folder-goal-g .folder-name", normal.name);
  assert.equal(await folder.innerText(".folder-info strong"), "整体进度 50%");
  await host.closeEditor();
  const detail = await host.openDetail("a");
  await waitText(detail, ".detail-goal", normal.name);
  assert.equal(await detail.innerText(".detail-value"), "50%");
  assert.equal(await detail.locator(".detail-result,#detail-log-entry").count(), 0);
  assert.equal(await detail.locator(".detail-basis").count(), 0);
  await detail.evaluate(() => { window.old = document.querySelector("#view-goal"); });
  await seed(host.frame, { ...records, "link:a": { ...link("a"), goalId: "missing" } });
  await detail.evaluate(() => window.old.click());
  await detail.waitForFunction(() => mockNt.toasts.length === 1);
  assert.equal(await writes(host.frame), 0);
});

test("goal card hold opens the detail menu without navigating, even after a touch scroll", async t => {
  const { page, frame } = await start(t);
  const records = Object.fromEntries(Array.from({ length: 10 }, (_, i) =>
    [`goal:g${i}`, { ...normal, id: `g${i}`, name: `${i} ${longName}` }]));
  await seed(frame, records);
  await frame.evaluate(() => mockNt.setContext({ theme: { base: "glass", dark: true } }));
  await frame.waitForSelector("#goal-g0");
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const touch = (type, point) => session.send("Input.dispatchTouchEvent", { type, touchPoints: point ? [point] : [] });
  const center = async id => {
    const box = await frame.locator(id).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const p = await center("#goal-g1");
  await touch("touchStart", p);
  await touch("touchMove", { x: p.x, y: p.y - 80 });
  await frame.waitForFunction(() => document.querySelector(".overview-scroll").scrollTop > 0);
  await frame.evaluate(() => document.querySelector(".overview-scroll").addEventListener("scrollend", () => { window.swipeEnded = true; }, { once: true }));
  await touch("touchEnd");
  await frame.waitForFunction(() => window.swipeEnded);
  assert.equal(await frame.locator(".detail,.menu-shield").count(), 0);

  const card = frame.locator("#goal-g9");
  await card.evaluate(node => node.scrollIntoView({ block: "end" }));
  const point = await center("#goal-g9");
  const before = await frame.locator(".overview-scroll").evaluate(node => node.scrollTop);
  await touch("touchStart", point);
  const menu = frame.locator(".overview #more-menu");
  await menu.waitFor();
  await touch("touchEnd");
  assert.deepEqual(await menu.locator("button").allInnerTexts(), ["编辑", "暂停", "删除目标"]);
  assert.equal(await menu.getAttribute("aria-labelledby"), "goal-g9");
  assert.equal(await focus(frame), "edit");
  const bounds = await menu.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320 && bounds.y >= 0 && bounds.y + bounds.height < point.y);
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await focus(frame), "goal-g9");
  assert.equal(await frame.locator(".overview-scroll").evaluate(node => node.scrollTop), before);
  assert.equal(await frame.locator(".menu-shield").count(), 0);
  await touch("touchStart", point);
  await touch("touchEnd");
  await frame.waitForSelector(".detail #more");
  assert.equal(await frame.innerText(".detail h1"), records["goal:g9"].name);
  assert.equal(await writes(frame), 0);
});

test("goal card mouse hold, right-click and keyboard operate on the pressed goal with detail safeguards", async t => {
  const host = await start(t);
  const { page, frame } = host;
  await page.setViewportSize({ width: 1280, height: 480 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide", language: "en" }));
  const second = { ...normal, id: "h", name: "Second goal", start: "2027-01-01" };
  const others = Object.fromEntries(Array.from({ length: 12 }, (_, i) =>
    [`goal:a${i}`, { ...normal, id: `a${i}`, name: `Goal ${i}` }]));
  await seed(frame, { ...others, "goal:g": normal, "goal:h": second, "link:a": link("a"), "link:b": { ...link("b"), goalId: "h" } });
  await native(frame, [task("a", "done"), task("b", "done")]);
  await frame.waitForSelector("#goal-g .tile-notice");
  assert.equal(await frame.locator("#confirm-g, .goal-confirm").count(), 0);
  const card = frame.locator("#goal-h");
  const menu = frame.locator(".overview #more-menu");
  await card.evaluate(node => node.scrollIntoView({ block: "center" }));
  await card.hover();
  assert.ok(await frame.locator(".overview-scroll").evaluate(node => node.scrollTop > 0));
  await page.mouse.down();
  await menu.waitFor();
  await page.mouse.up();
  assert.deepEqual(await menu.locator("button").allInnerTexts(), ["Edit", "Pause", "Mark achieved", "Delete goal"]);
  assert.equal(await menu.getAttribute("aria-labelledby"), "goal-h");
  assert.equal(await frame.locator("#edit").count(), 1);
  await page.mouse.click(2, 2);
  assert.equal(await menu.count(), 0);
  assert.equal(await focus(frame), "goal-h");
  const show = async () => {
    await card.press("Shift+F10");
    await menu.waitFor();
  };
  await card.evaluate(node => node.addEventListener("contextmenu", event => {
    window.nativeMenuPrevented = event.defaultPrevented;
  }, { once: true }));
  await card.locator(".goal-name").click({ button: "right" });
  assert.equal(await frame.evaluate(() => window.nativeMenuPrevented), true);
  assert.equal(await menu.getAttribute("aria-labelledby"), "goal-h");
  assert.deepEqual(await menu.locator("button").allInnerTexts(), ["Edit", "Pause", "Mark achieved", "Delete goal"]);
  assert.equal(await frame.evaluate(() => mockNt.listeners.back), 1);
  const form = await open(host, "edit");
  assert.equal(await form.inputValue("#name"), "Second goal");
  await form.fill("#name", "Revised goal");
  await saveForm(host, form);
  await waitText(frame, "#goal-h", "Revised goal");
  assert.equal(await focus(frame), "goal-h");
  assert.ok(await card.evaluate(node => node.getBoundingClientRect().top >= node.closest(".overview-scroll").getBoundingClientRect().top));
  await show();
  await act(frame, "pause");
  assert.equal((await snapshot(frame))["goal:h"].status, "paused");
  assert.equal(await card.count(), 0);
  assert.equal(await focus(frame), "goal-a0");
  await frame.locator('#goal-filter button[data-value="paused"]').click();
  await show();
  assert.deepEqual(await menu.locator("button").allInnerTexts(), ["Edit", "Resume", "Delete goal"]);
  assert.equal(await frame.locator("#confirm-h").count(), 0);
  await act(frame, "resume");
  assert.equal((await snapshot(frame))["goal:h"].status, "active");
  assert.equal(await card.count(), 0);
  assert.equal(await focus(frame), "goal-filter");
  await frame.locator('#goal-filter button[data-value="active"]').click();
  await waitText(frame, "#goal-h", "Revised goal");
  await show();
  assert.deepEqual(await menu.locator("button").allInnerTexts(), ["Edit", "Pause", "Mark achieved", "Delete goal"]);
  await act(frame, "complete", true);
  const completed = await snapshot(frame);
  assert.equal(completed["goal:h"].status, "completed");
  assert.equal(completed["goal:h"].archivedAt, null);
  assert.deepEqual(completed["goal:h"].summary, { at: completed["goal:h"].updatedAt, current: 1, total: 1 });
  await frame.locator('#goal-filter button[data-value="completed"]').click();
  await show();
  assert.deepEqual(await menu.locator("button").allInnerTexts(), ["Reopen goal", "Delete goal"]);
  const beforeDelete = await writes(frame);
  await act(frame, "remove");
  assert.deepEqual(await snapshot(frame), completed);
  assert.equal(await writes(frame), beforeDelete);
  assert.equal(await focus(frame), "goal-h");
  await show();
  await watchDetail(frame);
  await act(frame, "remove", true);
  assert.deepEqual(await snapshot(frame), { ...others, "goal:g": normal, "link:a": link("a") });
  assert.deepEqual(await frame.evaluate(() => window.intermediateActions), []);
  assert.equal(await focus(frame), "goal-filter");
  assert.equal(await frame.evaluate(() => mockNt.listeners.back), 0);
  await frame.locator('#goal-filter button[data-value="active"]').click();
  await native(frame, [], true);
  await waitText(frame, "#goal-g", "Incomplete");
  await frame.locator("#goal-g").press("Shift+F10");
  assert.deepEqual(await menu.locator("button").allInnerTexts(), ["Edit", "Pause", "Delete goal"]);
  await page.keyboard.press("Escape");
  assert.equal(await focus(frame), "goal-g");
  await click(frame, "goal-g");
  assert.equal(await frame.innerText(".detail h1"), normal.name);
  await act(frame, "pause");
  await frame.waitForSelector(".detail-action #retry");
  await click(frame, "more");
  assert.deepEqual(await frame.locator("#more-menu button").allInnerTexts(), ["Edit", "Resume", "Delete goal"]);
  await act(frame, "resume");
  assert.equal((await snapshot(frame))["goal:g"].status, "active");
  assert.equal(await frame.locator("#complete").count(), 0);
});

test("overview and detail use host back for menus and focus on wide and narrow screens", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal });
  const { frame } = host;
  for (const [width, height, layout, language] of [[1280, 800, "wide", "en"], [390, 600, "narrow", "zh"], [320, 568, "narrow", "zh"]]) {
    await host.page.setViewportSize({ width, height });
    await frame.evaluate(context => mockNt.setContext(context), { layout, language });
    await frame.waitForSelector(".overview #goal-g");
    assert.equal(await frame.locator(".overview h1,#goalReview,#goalReview-wide").count(), 0);
    assert.equal(await frame.locator(".status-radio, .status-radios, #goal-filter input").count(), 0);
    const seg = frame.locator("#goal-filter");
    assert.equal(await seg.evaluate(node => node.tagName), "NT-SEGMENTED");
    assert.equal(await seg.evaluate(node => node.getAttribute("value")), "active");
    const full = language === "zh" ? ["进行中", "已暂停", "已达成"] : ["Active", "Paused", "Completed"];
    assert.deepEqual(await seg.locator("option").evaluateAll(options => options.map(o => o.title)), full);
    assert.deepEqual(await seg.locator("button").allInnerTexts(), full);
    await frame.evaluate(() => { window.__seg = document.querySelector("#goal-filter"); });
    const paused = seg.locator('button[data-value="paused"]');
    await paused.focus();
    await paused.press("Enter");
    await waitText(frame, "nt-empty", language === "zh" ? "没有暂停的目标" : "No paused goals");
    assert.equal(await seg.evaluate(node => node.getAttribute("value")), "paused");
    await seg.locator('button[data-value="active"]').click();
    await frame.waitForSelector(".overview #goal-g");
    assert.equal(await frame.evaluate(() => window.__seg === document.querySelector("#goal-filter")), true);
    assert.ok(await frame.isVisible(".overview #create.fab"));
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await click(frame, "goal-g");
    assert.equal(await frame.innerText(".detail h1"), normal.name);
    assert.equal(await frame.locator("#back,#copyGoal,#saveTemplate").count(), 0);
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await click(frame, "more");
    assert.ok(await frame.isVisible("#more-menu #edit"));
    assert.deepEqual(await frame.locator("#more-menu button").allInnerTexts(), language === "zh" ?
      ["编辑", "暂停", "删除目标"] : ["Edit", "Pause", "Delete goal"]);
    const menu = await frame.locator("#more-menu").evaluate(node => {
      for (const animation of node.getAnimations()) animation.finish();
      const css = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      const item = node.querySelector("#edit");
      const remove = node.querySelector("#remove");
      return {
        position: css.position, minWidth: css.minWidth, padding: css.padding, radius: css.borderRadius,
        width: Math.round(rect.width), left: rect.left, right: rect.right, vw: innerWidth,
        itemHeight: item.getBoundingClientRect().height, itemAlign: getComputedStyle(item).justifyContent,
        itemFont: getComputedStyle(item).fontSize,
        removeColor: getComputedStyle(remove).color, error: getComputedStyle(node).getPropertyValue("--nt-error").trim(),
        sep: node.querySelector(".menu-sep").getBoundingClientRect().height,
        shield: getComputedStyle(node.parentElement).backgroundColor,
      };
    });
    assert.equal(menu.position, "fixed");
    assert.equal(menu.minWidth, "152px");
    assert.equal(menu.padding, "6px");
    assert.equal(menu.radius, "16px");
    assert.ok(menu.width >= 152 && menu.left >= 0 && menu.right <= menu.vw);
    assert.equal(menu.itemHeight, 44);
    assert.equal(menu.itemAlign, "flex-start");
    assert.equal(menu.itemFont, "15px");
    assert.equal(menu.sep, 0.5);
    assert.equal(menu.shield, "rgba(0, 0, 0, 0)");
    assert.equal(menu.removeColor, "rgb(180, 33, 35)");
    assert.equal(await frame.evaluate(() => mockNt.back()), true);
    assert.equal(await frame.isVisible("#more-menu"), false);
    assert.equal(await focus(frame), "more");
    assert.equal(await frame.evaluate(() => mockNt.back()), true);
    await frame.waitForSelector(".overview #goal-g");
    assert.equal(await focus(frame), "goal-g");
    assert.equal(await frame.evaluate(() => mockNt.listeners.back), 0);
  }
  await host.page.setViewportSize({ width: 256, height: 568 });
  await frame.waitForFunction(() => document.querySelector("#goal-filter option")?.textContent === "进行");
  assert.deepEqual(await frame.locator("#goal-filter button").allInnerTexts(), ["进行", "暂停", "达成"]);
  assert.deepEqual(await frame.locator("#goal-filter option").evaluateAll(options => options.map(o => o.title)), ["进行中", "已暂停", "已达成"]);
  assert.equal(await writes(frame), 0);
});

test("overview floats create and details show a tinted hero with open cards", async t => {
  const host = await start(t);
  await host.page.setViewportSize({ width: 390, height: 844 });
  await host.page.emulateMedia({ reducedMotion: "reduce" });
  await seed(host.frame, { "goal:g": normal, "link:a": link("a") });
  await native(host.frame, [task("a", "done")]);
  await waitText(host.frame, ".overview .tile .percentage", "100%");
  assert.equal(await host.frame.innerText("#create.fab"), "新建目标");
  assert.equal(await host.frame.locator("#create.fab").evaluate(node => getComputedStyle(node).position), "fixed");
  await click(host.frame, "goal-g");
  const detail = host.frame;
  await waitText(detail, ".detail-hero .percentage", "100%");
  assert.equal(await detail.locator(".detail-hero").getAttribute("data-color"), null);
  assert.equal(await detail.locator(".detail").getAttribute("data-color"), "purple");
  assert.equal(await detail.locator(".detail-hero-wm, .detail-hero-avatar, .detail-hero nt-glyph").count(), 0);
  assert.equal(await detail.locator(".detail-hero > #more").count(), 1);
  const hero = await detail.locator(".detail-hero").boundingBox();
  const more = await detail.locator("#more").boundingBox();
  assert.ok(hero && more);
  assert.ok(more.y - hero.y <= 20 && hero.x + hero.width - (more.x + more.width) <= 20);
  const title = await detail.locator("#goal-title").boundingBox();
  assert.ok(title);
  assert.equal(Math.round(title.x - hero.x), 16);
  assert.equal(Math.round(more.width), 36);
  assert.equal(await detail.locator(".detail .fold-toggle,#info-toggle,#history-toggle").count(), 0);
  assert.equal(await detail.locator("#detail-info").isVisible(), true);
  assert.equal(await detail.locator("#linked-tasks").isVisible(), true);
  assert.equal(await detail.locator("#history-card,#history-body,#history-days").count(), 0);
  // The achieved goal no longer needs a separate confirmation action card.
  assert.ok(await detail.locator(".detail-card").count() >= 2);
  assert.ok(await detail.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await detail.locator("#detail-info").click();
  assert.equal(await detail.locator("#detail-info").evaluate(node => getComputedStyle(node).outlineStyle), "none");
  assert.equal(await detail.evaluate(() => mockNt.back()), true);
  await click(detail, "open-history");
  assert.equal(await detail.locator("#history-card").isVisible(), true);
  assert.equal(await detail.locator("#history-card h1.sr-only").innerText(), "趋势与历史");
  assert.equal(await detail.locator("#history-card .history-scope svg").count(), 2);
  assert.equal(await detail.locator(".overview,.detail-hero,#detail-info,#linked-tasks,.fab").count(), 0);
  await detail.locator("#history-body .history-empty").click();
  assert.equal(await detail.locator("#history-body").evaluate(node => getComputedStyle(node).outlineStyle), "none");
});

test("compact overview cards keep the score, full-width bar and footer separate across themes", async t => {
  const { page, frame } = await start(t);
  const { today } = await localDays(frame);
  await seed(frame, {
    "goal:g": { ...normal, due: null }, "link:a": link("a"), "link:b": link("b"),
    "goal:long": { ...normal, id: "long", name: longName, due: today }, "link:c": { ...link("c"), goalId: "long" },
    "goal:met": { ...normal, id: "met", name: longName, due: today }, "link:d": { ...link("d"), goalId: "met" },
    "goal:empty": { ...normal, id: "empty" },
    "goal:missing": { ...normal, id: "missing" }, "link:e": { ...link("e"), goalId: "missing" },
  });
  await native(frame, [task("a", "done"), task("b"), task("c"), task("d", "done")]);
  await frame.waitForSelector("#goal-met .tile-notice");
  for (const [width, language, base, dark] of [
    [320, "en", "glass", true], [390, "zh", "paper", false], [768, "en", "plain", false],
    [1280, "zh", "default", true], [1280, "en", "default", false],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    await frame.evaluate(ctx => mockNt.setContext(ctx), { language, layout: width >= 768 ? "wide" : "narrow", theme: { base, dark } });
    const count = language === "zh" ? "1 / 2 项" : "1 / 2 tasks";
    await waitText(frame, '#goal-g .tile-value [aria-hidden="true"]', count);
    const layout = await frame.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const heading = rect("#goal-g .tile-heading"), pct = rect("#goal-g .percentage"), bar = rect("#goal-g .track");
      const footer = rect("#goal-g .meta");
      const tile = document.querySelector("#goal-g"), name = rect("#goal-g .goal-name"), tileRect = rect("#goal-g");
      const clipped = [...document.querySelectorAll(".goal-card, .tile, .tile-heading, .meta, .tile-timing, .tile-value, .goal-confirm")]
        .filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1);
      return {
        height: rect("#goal-g").height, clipped: clipped.map(el => el.className),
        bands: pct.right === heading.right && heading.bottom < bar.top && bar.bottom < footer.top &&
          bar.height === 6 && bar.width === heading.width,
        noCrest: !document.querySelector("#goal-g .crest, #goal-g .tile-heading nt-glyph"),
        reclaimed: Math.abs(name.left - tileRect.left - parseFloat(getComputedStyle(tile).paddingLeft)) <= 1,
        wrapped: rect("#goal-long .goal-name").height === 44 && rect("#goal-long .percentage").left >= rect("#goal-long .goal-name").right,
        noQuickConfirm: !document.querySelector("#goal-met .goal-confirm, #confirm-met"),
      };
    });
    assert.deepEqual({ height: layout.height, clipped: layout.clipped, bands: layout.bands, noCrest: layout.noCrest, reclaimed: layout.reclaimed,
      wrapped: layout.wrapped, noQuickConfirm: layout.noQuickConfirm },
    { height: 100, clipped: [], bands: true, noCrest: true, reclaimed: true, wrapped: true, noQuickConfirm: true }, `${width} ${language} ${base}`);
    assert.equal(await frame.textContent("#goal-g .percentage"), "50%");
    assert.equal(await frame.textContent('#goal-g .tile-value [aria-hidden="true"]'), count);
    assert.equal(await frame.locator(".tile-left").count(), 0);
    assert.equal(await frame.getAttribute("#goal-long .track", "value"), "0");
    assert.equal(await frame.getAttribute("#goal-long time", "datetime"), today);
    assert.equal(await frame.textContent("#goal-long time"), language === "zh" ? "今天截止" : "Due today");
    assert.equal(await frame.locator("#goal-long .tile-notice").count(), 0);
    assert.equal(await frame.getAttribute("#goal-long", "data-tone"), "warn");
    assert.equal(await frame.locator("#goal-empty .track, #goal-missing .track, #goal-met .tile-left").count(), 0);
    assert.equal(await frame.textContent("#goal-empty .placeholder"), language === "zh" ? "暂无进度" : "No progress yet");
    assert.equal(await frame.textContent("#goal-missing .placeholder"), language === "zh" ? "数据不完整" : "Incomplete data");
  }
  await frame.locator("#goal-met").press("Shift+F10");
  await frame.waitForSelector("#more-menu #complete");
  await act(frame, "complete");
  assert.equal(await writes(frame), 0);
  await frame.locator("#goal-met").press("Shift+F10");
  await frame.waitForSelector("#more-menu #complete");
  await act(frame, "complete", true);
  assert.equal(await frame.locator("#completion-notice, #view-completed").count(), 0);
  assert.deepEqual(await frame.evaluate(() => mockNt.toasts), []);
  assert.equal(await focus(frame), "goal-missing");
  assert.equal((await snapshot(frame))["goal:met"].status, "completed");
  assert.equal(await frame.locator(".detail, #goal-met").count(), 0);
});

test("achieved cards expose confirmation only from the card menu", async t => {
  const host = await start(t);
  const { frame } = host;
  await host.page.setViewportSize({ width: 390, height: 844 });
  await frame.evaluate(() => mockNt.setContext({ language: "zh", layout: "narrow" }));
  await seed(frame, { "goal:g": normal, "link:a": link("a") });
  await native(frame, [task("a", "done")]);
  await frame.waitForSelector(".overview #goal-g .tile-notice");
  assert.equal(await frame.locator("#confirm-g, .goal-confirm").count(), 0);
  assert.equal(await frame.textContent("#goal-g .tile-notice"), "已达标，待确认");
  await frame.locator("#goal-g").press("Shift+F10");
  await frame.waitForSelector("#more-menu #complete");
  assert.deepEqual(await frame.locator("#more-menu button").allInnerTexts(), ["编辑", "暂停", "达成目标", "删除目标"]);
  await act(frame, "complete", true);
  await frame.locator('#goal-filter button[data-value="completed"]').click();
  await frame.waitForSelector("#goal-g");
  assert.equal(await frame.textContent("#goal-g .tile-notice"), "已达成");
  assert.equal(await frame.textContent("#goal-g time"), await frame.evaluate(value =>
    new Intl.DateTimeFormat("zh", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value)), normal.due));
  assert.equal(await frame.locator("#confirm-g, .goal-confirm").count(), 0);
  await click(frame, "goal-g");
  await frame.waitForSelector("#snapshot .memorial");
  assert.equal(await frame.locator("#viewSummary, #collapseSummary, #complete").count(), 0);
});

test("overview deadlines count days left while cards keep their progress and health tones", async t => {
  const host = await start(t);
  const { frame } = host;
  await host.page.setViewportSize({ width: 390, height: 640 });
  const days = await frame.evaluate(() => {
    const pad = value => String(value).padStart(2, "0");
    const key = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const base = new Date();
    base.setHours(12, 0, 0, 0);
    const add = offset => { const date = new Date(base); date.setDate(date.getDate() + offset); return key(date); };
    return { soon: add(30), today: add(0), past: add(-2) };
  });
  const make = (id, name, due) => createGoal(id, { name, description: "", start: null, due, color: "purple" }, 100);
  await seed(frame, {
    "goal:soon": make("soon", "阅读计划", days.soon),
    "goal:today": make("today", "今日截止", days.today),
    "goal:past": make("past", "已逾期目标", days.past),
    "link:soon": { ...link("soon"), goalId: "soon" },
    "link:today": { ...link("today"), goalId: "today" },
    "link:past": { ...link("past"), goalId: "past" },
  });
  await native(frame, [task("soon"), task("today"), task("past")]);
  await frame.waitForSelector(".overview #goal-soon time");
  const cards = () => frame.evaluate(() => Object.fromEntries(["soon", "today", "past"].map(id => {
    const card = document.querySelector(`#goal-${id}`), time = card.querySelector("time");
    return [id, {
      due: time?.textContent, datetime: time?.getAttribute("datetime"),
      icon: card.querySelector(".date nt-icon")?.getAttribute("name"),
      notice: card.querySelector(".tile-notice")?.textContent ?? null,
      count: card.querySelector('.tile-value [aria-hidden="true"]')?.textContent,
      tone: card.dataset.tone,
    }];
  })));
  assert.deepEqual(await cards(), {
    soon: { due: "还剩 30 天", datetime: days.soon, icon: "calendar", notice: null, count: "0 / 1 项", tone: "normal" },
    today: { due: "今天截止", datetime: days.today, icon: "calendar", notice: null, count: "0 / 1 项", tone: "warn" },
    past: { due: "已逾期 2 天", datetime: days.past, icon: "calendar", notice: null, count: "0 / 1 项", tone: "error" },
  });
  await frame.evaluate(() => mockNt.setContext({ language: "en" }));
  await waitText(frame, "#goal-soon time", "30 days left");
  assert.deepEqual(await cards(), {
    soon: { due: "30 days left", datetime: days.soon, icon: "calendar", notice: null, count: "0 / 1 task", tone: "normal" },
    today: { due: "Due today", datetime: days.today, icon: "calendar", notice: null, count: "0 / 1 task", tone: "warn" },
    past: { due: "2 days overdue", datetime: days.past, icon: "calendar", notice: null, count: "0 / 1 task", tone: "error" },
  });
});

test("completion summaries are always open and keep their snapshot card", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await page.setViewportSize({ width: 320, height: 640 });
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  const base = createGoal("g", {
    name: "读完一本厚书", description: "每天读二十页，周末写一段读书笔记，读完后再整理成一篇完整的分享。".repeat(3),
    start: "2027-12-19", due: "2027-12-31", color: "purple",
  }, 100);
  const at = Date.parse("2027-12-27T16:15:00Z"); // The 28th in the account zone.
  const finished = { ...base, status: "completed", updatedAt: at, summary: { at, current: 12, total: 12 } };
  await seed(frame, { "goal:g": finished, "link:a": link("a") });
  await native(frame, [task("a", "done")]);
  await frame.waitForSelector("#goal-filter");
  await frame.locator('#goal-filter button[data-value="completed"]').click();
  await frame.waitForSelector("#goal-g");
  await click(frame, "goal-g");
  await frame.waitForSelector("#snapshot .memorial");
  assert.equal(await frame.locator("#snapshot .memorial").isVisible(), true);
  assert.equal(await frame.locator("#viewSummary, #collapseSummary").count(), 0);
  assert.equal(await frame.locator("#complete").count(), 0);
  assert.equal(await frame.textContent("#snapshot h2"), "达成摘要");
  assert.equal(await frame.textContent(".memorial-result"), "12 个事项全部完成");
  assert.equal(await frame.textContent(".memorial-badge"), "提前 3 天达成");
  assert.equal(await frame.textContent(".memorial-days"), "共 10 天");
  assert.deepEqual(await frame.locator("#snapshot time").evaluateAll(nodes => nodes.map(n => n.dateTime)),
    ["2027-12-19", "2027-12-28"]);
  assert.doesNotMatch(await frame.innerText("#snapshot"), /读完一本厚书|100%|12 \/ 12/);
  const layout = () => frame.locator("#snapshot").evaluate(card => {
    const [start, end] = [...card.querySelectorAll("time")].map(n => n.getBoundingClientRect());
    const days = card.querySelector(".memorial-days").getBoundingClientRect();
    return {
      fits: card.scrollWidth <= card.clientWidth + 1 && start.right < end.left && start.y === end.y,
      placement: days.top >= start.bottom ? "below" : days.left > start.right && days.right < end.left ? "between" : "overlap",
    };
  });
  assert.deepEqual(await layout(), { fits: true, placement: "below" });
  await frame.evaluate(() => mockNt.setContext({ language: "en", theme: { dark: true } }));
  assert.equal(await frame.textContent(".memorial-result"), "All 12 tasks completed");
  assert.equal(await frame.textContent(".memorial-badge"), "3 days early");
  assert.deepEqual(await layout(), { fits: true, placement: "below" });
  await page.setViewportSize({ width: 1024, height: 768 });
  await frame.evaluate(() => mockNt.setContext({ layout: "wide" }));
  assert.deepEqual(await layout(), { fits: true, placement: "between" });
  await seed(frame, { "goal:g": { ...finished, start: "2027-12-28", due: "2027-12-28" } });
  await waitText(frame, ".memorial-badge", "On time");
  assert.equal(await frame.textContent(".memorial-days"), "Same day");
  await seed(frame, { "goal:g": { ...finished, due: "2027-12-27" } });
  await waitText(frame, ".memorial-days", "10 days");
  assert.equal(await frame.locator(".memorial-badge").count(), 0);
  assert.equal(await writes(frame), 0);
});

test("compact detail hero leaves room for linked tasks and keeps progress on one line", async t => {
  const { page, frame } = await start(t);
  await page.clock.setFixedTime(new Date("2027-01-03T12:00:00"));
  const goal = { ...normal, name: "城市摄影计划", description: "", due: "2027-01-31" };
  const rows = Array.from({ length: 20 }, (_, i) => task(`r${i}`, i < 8 ? "ready" : "done", { date: "2027-01-24" }));
  await native(frame, rows);
  await seed(frame, { "goal:g": goal, ...Object.fromEntries(rows.map((r, i) => [`link:${r.id}`, link(r.id, i)])) });
  await click(frame, "goal-g");
  await waitScore(frame, "60%");
  for (const [width, language, dark] of [[1024, "zh", false], [390, "zh", true], [320, "en", false]]) {
    await page.setViewportSize({ width, height: 600 });
    const layout = width > 600 ? "wide" : "narrow";
    await frame.evaluate(ctx => mockNt.setContext(ctx), { language, layout, theme: { dark } });
    await waitText(frame, `#goals[data-layout="${layout}"] .detail-hero-unit`,
      language === "zh" ? "已达成 12 / 20 项" : "12 / 20 tasks done");
    const result = await frame.locator(".detail-hero").evaluate(hero => {
      const rect = sel => hero.querySelector(sel).getBoundingClientRect();
      const title = rect("#goal-title"), badge = rect(".detail-hero-badge"), date = rect(".detail-hero-extra");
      const value = rect(".percentage"), bar = rect(".track"), unit = rect(".detail-hero-unit");
      const center = r => r.top + r.height / 2;
      return {
        height: hero.offsetHeight, fits: hero.scrollWidth <= hero.clientWidth,
        header: title.right < badge.left && Math.abs(center(title) - center(badge)) < 3 &&
          badge.right <= rect("#more").left - 4 && title.bottom <= date.top && date.bottom < value.top,
        progress: value.right < bar.left && bar.width >= 24 && bar.right < unit.left &&
          Math.abs(center(value) - center(bar)) < 1 && Math.abs(center(unit) - center(bar)) < 1,
        visible: [...document.querySelectorAll(".task-row")].filter(row => {
          const r = row.getBoundingClientRect();
          return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
        }).length,
      };
    });
    assert.ok(result.fits && result.header && result.progress, `${width}: ${JSON.stringify(result)}`);
    assert.ok(result.height <= (width === 390 ? 116 : 126), `${width}: ${result.height}px`);
    assert.ok(result.visible >= 5, `${width}: ${result.visible} rows`);
  }
  await seed(frame, { "goal:g": { ...goal, name: longName, due: null } });
  await waitText(frame, "#goal-title", longName);
  await waitScore(frame, "No progress yet");
  assert.equal(await frame.locator(".detail-hero-extra, .detail-hero .track").count(), 0);
  assert.equal(await frame.textContent(".detail-hero-unit"), "No tasks count toward progress yet.");
  const long = await frame.locator(".detail-hero").evaluate(hero => {
    const more = hero.querySelector("#more").getBoundingClientRect();
    const title = hero.querySelector("#goal-title").getBoundingClientRect();
    const value = hero.querySelector(".percentage").getBoundingClientRect();
    return { overflow: hero.scrollWidth - hero.clientWidth, rightGap: more.left - title.right, bottomGap: value.top - title.bottom };
  });
  assert.equal(long.overflow, 0);
  assert.ok(long.rightGap >= 4 && long.bottomGap > 0, JSON.stringify(long));
});

test("goal details show the due date and days left in the hero without the start date", async t => {
  const host = await start(t);
  const { frame } = host;
  await host.page.setViewportSize({ width: 320, height: 640 });
  const days = await frame.evaluate(() => {
    const pad = value => String(value).padStart(2, "0");
    const key = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const base = new Date();
    base.setHours(12, 0, 0, 0);
    const add = offset => { const date = new Date(base); date.setDate(date.getDate() + offset); return key(date); };
    return { start: add(-10), soon: add(30), today: add(0), past: add(-2) };
  });
  const make = (id, name, description, due) => createGoal(id, { name, description,
    start: days.start, due, color: "purple" }, 100);
  await seed(frame, {
    "goal:soon": make("soon", "阅读计划", "", days.soon),
    "goal:today": make("today", "今日截止", "", days.today),
    "goal:past": make("past", "已逾期目标", "", days.past),
    "goal:note": make("note", "半程马拉松", "每周跑三次", days.soon),
  });
  await frame.waitForSelector(".overview #goal-soon");
  const openGoal = async (id, due) => {
    await click(frame, "goal-" + id);
    await frame.waitForSelector(".detail-hero-extra");
    await frame.waitForFunction(expected => {
      const time = document.querySelector(".detail-hero-extra time");
      return time?.getAttribute("datetime") === expected && time.textContent !== expected;
    }, due);
  };
  const extra = () => frame.evaluate(() => {
    const node = document.querySelector(".detail-hero-extra");
    const time = node.querySelector("time");
    return {
      icon: node.querySelector("nt-icon")?.getAttribute("name"),
      due: time.title,
      label: time.textContent,
      tag: node.querySelector(".detail-hero-due")?.textContent ?? null,
      sequence: [...node.children].map(child => child.matches("nt-icon") ? "icon" :
        child.matches("time") ? "date" : child.matches(".detail-hero-due") ? "tag" :
        child.matches(".detail-hero-left") ? "left" : child.tagName.toLowerCase()),
      left: node.querySelector(".detail-hero-left")?.textContent ?? null,
      oneLine: node.getBoundingClientRect().height < 30,
      startShown: (document.querySelector(".detail")?.innerText ?? "").includes("开始日期"),
      facts: document.querySelectorAll(".facts, .fact, .detail-hero-dates").length,
      heroLabel: document.querySelectorAll(".detail-hero-label").length,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  const back = async () => {
    assert.equal(await frame.evaluate(() => mockNt.back()), true);
    await frame.waitForSelector(".overview");
  };

  await openGoal("soon", days.soon);
  let view = await extra();
  assert.equal(view.icon, "calendar");
  assert.equal(view.due, days.soon);
  assert.match(view.label, /^\d{4}年\d{1,2}月\d{1,2}日$/);
  assert.equal(view.tag, "截止");
  assert.deepEqual(view.sequence, ["icon", "date", "tag", "left"]);
  assert.equal(view.left, "还剩 30 天");
  assert.equal(view.oneLine, true);
  assert.equal(view.startShown, false);
  assert.equal(view.facts, 0);
  assert.equal(view.heroLabel, 0);
  assert.ok(!(await frame.locator(".detail-hero").innerText()).includes("完成事项"));
  assert.equal(view.overflow, false);
  assert.equal(await frame.locator("#detail-info").count(), 0);
  await back();

  await openGoal("today", days.today);
  assert.equal((await extra()).left, "今天截止");
  await back();

  await openGoal("past", days.past);
  assert.equal((await extra()).left, "已逾期 2 天");
  await back();

  // Notes keep their own card below the hero, and the hero still counts down.
  await openGoal("note", days.soon);
  assert.equal((await extra()).left, "还剩 30 天");
  assert.equal(await frame.locator("#detail-info .notes p").innerText(), "每周跑三次");
  assert.equal(await frame.locator("#detail-info .facts, #detail-info .fact").count(), 0);
  assert.match(await frame.locator("#detail-info").innerText(), /说明/);

  await frame.evaluate(() => mockNt.setContext({ language: "en" }));
  await frame.waitForFunction(() => document.querySelector(".detail-hero-left")?.textContent === "30 days left");
  view = await extra();
  assert.equal(view.label, new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" })
    .format(new Date(days.soon + "T00:00Z")));
  assert.equal(view.tag, "Due");
  assert.deepEqual(view.sequence, ["icon", "tag", "date", "left"]);
  assert.equal(view.left, "30 days left");
  assert.equal(view.startShown, false);
});

test("pace check shares one compact row with the deadline and never creates a notes card", async t => {
  const host = await start(t);
  const { frame } = host;
  const { today, next } = await localDays(frame);
  const startDay = new Date(Date.parse(today) - 8 * 86_400_000).toISOString().slice(0, 10);
  const goal = { ...normal, start: startDay, due: next, description: "", evenPace: false };
  await seed(frame, { "goal:g": goal, "link:a": link("a"), "link:b": link("b") });
  await native(frame, [task("a", "done"), task("b")]);
  await click(frame, "goal-g");
  await waitScore(frame, "50%");
  const guide = frame.locator(".detail-action .action-guidance");
  assert.equal(await guide.innerText(), "临近截止");
  const form = await open(host, "edit");
  // Let the sliding dialog finish before choosing the control.
  await form.locator("#editor").evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
  await form.locator('#pace button[data-value="even"]').click();
  assert.equal(await form.locator("#pace").evaluate(node => node.value), "even");
  await saveForm(host, form);
  await waitText(frame, ".pace-time", "80%");
  for (const [width, language, dark] of [[320, "zh", false], [390, "en", true], [1200, "zh", true]]) {
    await host.page.setViewportSize({ width, height: 720 });
    const layout = width >= 800 ? "wide" : "narrow";
    await frame.evaluate(context => mockNt.setContext(context), { language, layout, theme: { dark } });
    const labels = language === "zh" ? ["临近截止", "进度落后 · 时间已过 80%"] : ["Due soon", "Behind schedule · 80% elapsed"];
    await waitText(frame, `#goals[data-layout="${layout}"] .pace-status`, labels[1]);
    assert.deepEqual(await guide.locator("p").allTextContents(), labels);
    assert.equal(await frame.locator("#detail-info, .detail-action .track, .pace-detail").count(), 0);
    assert.equal(await frame.locator(".detail-hero .track").count(), 1);
    assert.ok(await guide.evaluate(row => row.clientHeight < 26 && row.scrollWidth <= row.clientWidth), `one line at ${width}`);
    assert.ok((await frame.locator(".detail-action").boundingBox()).height <= 50, `compact card at ${width}`);
  }
  const edit = await open(host, "edit");
  await edit.locator("#editor").evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
  await edit.locator('#pace button[data-value="deadlines"]').click();
  await saveForm(host, edit);
  await frame.waitForSelector(".pace-time", { state: "detached" });
  assert.equal(await guide.innerText(), "临近截止");
  assert.equal(await frame.locator("#detail-info").count(), 0);
});

test("pace check keeps notes separate and only judges active multi-day goals", async t => {
  const { frame } = await start(t);
  const { today } = await localDays(frame);
  const day = offset => new Date(Date.parse(today) + offset * 86_400_000).toISOString().slice(0, 10);
  const dates = (start, due) => seed(frame, {
    "goal:g": { ...normal, start, due, evenPace: true }, "link:a": link("a"), "link:b": link("b"),
  });
  await dates(day(-5), day(4));
  await native(frame, [task("a", "done"), task("b")]);
  await click(frame, "goal-g");
  await waitText(frame, ".detail-action .pace-status", "进度正常 · 时间已过 50%");
  assert.equal(await frame.locator("#detail-info > *").count(), 1);
  assert.equal(await frame.innerText("#detail-info .notes p"), normal.description);
  await dates(today, day(9));
  await waitText(frame, ".detail-action .pace-status", "进度领先 · 时间已过 0%");
  for (const [start, due, label] of [[today, today, "同日目标不比较进度"], [null, day(9), "补全起止日期后可对照进度"],
    [day(1), day(5), "尚未开始"], [day(-5), day(-1), "已逾期"]]) {
    await dates(start, due);
    await waitText(frame, ".action-guidance", label);
    assert.equal(await frame.locator(".pace-time").count(), 0);
    assert.doesNotMatch(await frame.innerText(".detail-action"), /进度领先|进度落后|进度正常/);
    assert.equal(await frame.innerText("#detail-info .notes p"), normal.description);
  }
  assert.equal(await writes(frame), 0);
});

test("detail actions live on the linked tasks card and dialogs share the sheet layout", async t => {
  const host = await start(t);
  await host.page.setViewportSize({ width: 390, height: 844 });
  await seed(host.frame, { "goal:g": normal });
  await host.frame.waitForSelector(".overview #goal-g");
  await click(host.frame, "goal-g");
  await host.frame.waitForSelector("#linked-tasks #linked-create");
  assert.equal(await host.frame.locator("#addTask, .detail-fab").count(), 0);
  const cardActions = await host.frame.locator("#linked-tasks").evaluate(card => {
    const create = card.querySelector("#linked-create"), link = card.querySelector("#linked-link");
    const rect = node => node.getBoundingClientRect();
    const box = rect(card), empty = rect(card.querySelector(".task-empty"));
    const a = rect(create), b = rect(link);
    return {
      emptyStateOnly: !!create.closest(".task-empty") && !!link.closest(".task-empty") &&
        !card.querySelector(".card-head #linked-create, .card-head #linked-link"),
      labels: [create.innerText, link.innerText],
      inside: [a, b].every(r => r.left >= box.left && r.right <= box.right && r.width >= 44 && r.height >= 44),
      row: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) <= 2 && a.right < b.left,
      centered: Math.abs((a.left + b.right) / 2 - (empty.left + empty.right) / 2) <= 4,
    };
  });
  assert.deepEqual(cardActions, {
    emptyStateOnly: true, labels: ["新建事项", "关联事项"], inside: true, row: true, centered: true,
  });
  await click(host.frame, "linked-create");
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  // Fractional entrance transforms can change the measured height between frames.
  const settleSheet = frame => frame.locator("main").evaluate(async node => {
    await document.fonts.ready;
    await Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished));
  });
  await settleSheet(form);
  const create = await form.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const css = selector => getComputedStyle(document.querySelector(selector));
    const rows = [...document.querySelectorAll("#folder-fields .field-row, #create-fields .field-row")].map(row => row.offsetHeight);
    const cancel = rect("#create-cancel"), submit = rect("#create-submit");
    const folder = document.querySelector("#pick-folder"), folderRect = rect("#pick-folder"), folderCss = css("#pick-folder");
    const dates = [...document.querySelectorAll("#create-fields .field-row")];
    const radii = node => {
      const css = getComputedStyle(node);
      return [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius];
    };
    const folderCard = css("#folder-fields"), dateCard = css("#create-fields");
    const split = {
      groups: document.querySelectorAll("#create-task .fields").length,
      gap: Math.round(dates[0].getBoundingClientRect().top - folderRect.bottom),
      folderRadius: [folderCard.borderTopLeftRadius, folderCard.borderTopRightRadius, folderCard.borderBottomRightRadius, folderCard.borderBottomLeftRadius],
      dateRadius: [dateCard.borderTopLeftRadius, dateCard.borderTopRightRadius, dateCard.borderBottomRightRadius, dateCard.borderBottomLeftRadius],
      rowRadii: [radii(folder), ...dates.map(radii)],
      rowBackgrounds: [folderCss.backgroundColor, ...dates.map(node => getComputedStyle(node).backgroundColor)],
      cardOverflow: [folderCard.overflow, dateCard.overflow],
      cardEdges: [folderCard.boxShadow, dateCard.boxShadow],
      separators: dates.slice(1).map(node => getComputedStyle(node, "::before").borderTopStyle),
      switchStatic: document.querySelector("#use-goal-dates").closest(".field-row").classList.contains("is-static"),
    };
    return {
      tile: { width: document.querySelector("#create-goal-tile").offsetWidth, height: document.querySelector("#create-goal-tile").offsetHeight }, title: css("#task-title").fontSize, titleBorder: css("#task-title").borderBottomWidth,
      rows, split, folderIsButton: folder.tagName,
      folderTag: document.querySelector("#pick-folder").tagName,
      help: css("#create-help").fontSize, cancel: { x: cancel.x, y: cancel.y, h: cancel.height },
      submit: { x: submit.x, right: submit.right, y: submit.y, h: submit.height }, width: innerWidth,
    };
  });
  assert.equal(Math.round(create.tile.width), 56);
  assert.equal(Math.round(create.tile.height), 56);
  assert.equal(create.title, "22px");
  assert.ok(parseFloat(create.titleBorder) >= 1);
  assert.equal(create.rows.length, 4);
  assert.ok(create.rows.every(h => h >= 52));
  assert.equal(create.folderTag, "BUTTON");
  assert.equal(create.split.groups, 2);
  assert.equal(create.split.gap, 12);
  assert.deepEqual(create.split.folderRadius, ["16px", "16px", "16px", "16px"]);
  assert.deepEqual(create.split.dateRadius, ["16px", "16px", "16px", "16px"]);
  for (const radius of create.split.rowRadii) assert.deepEqual(radius, ["0px", "0px", "0px", "0px"]);
  for (const color of create.split.rowBackgrounds) assert.equal(color, "rgba(0, 0, 0, 0)");
  assert.deepEqual(create.split.cardOverflow, ["clip", "clip"]);
  for (const edge of create.split.cardEdges) assert.notEqual(edge, "none");
  assert.deepEqual(create.split.separators, ["solid", "solid"]);
  assert.equal(create.split.switchStatic, true);
  assert.equal(create.help, "13px");
  assert.ok(create.cancel.h >= 44 && create.submit.h >= 44);
  assert.ok(create.cancel.x < 30 && create.submit.right > create.width - 30);
  assert.ok(Math.abs(create.cancel.y - create.submit.y) <= 2);
  await click(form, "create-cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);

  await host.frame.locator("#more").click();
  await host.frame.locator("#edit").click();
  const editForm = await host.openEditor();
  await editForm.waitForSelector("#fields:not([hidden])");
  await editForm.waitForSelector("#save", { state: "visible" });
  await settleSheet(editForm);
  await editForm.waitForFunction(() => {
    const height = selector => document.querySelector(selector).getBoundingClientRect().height;
    return height("#cancel") >= 44 && height("#save") >= 44;
  });
  const editor = await editForm.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const css = selector => getComputedStyle(document.querySelector(selector));
    const rows = [...document.querySelectorAll("#fields .field-row")].map(row => row.offsetHeight);
    const cancel = rect("#cancel"), save = rect("#save");
    const rowRadii = [...document.querySelectorAll("#fields .field-row")].map(row => {
      const rowCss = getComputedStyle(row);
      return [rowCss.borderTopLeftRadius, rowCss.borderTopRightRadius, rowCss.borderBottomRightRadius, rowCss.borderBottomLeftRadius];
    });
    return {
      tile: { width: document.querySelector("#look").offsetWidth, height: document.querySelector("#look").offsetHeight }, name: css("#name").fontSize, rows,
      fieldsRadius: css("#fields .fields").borderRadius, fieldsEdge: css("#fields .fields").boxShadow, rowRadii,
      noteRadius: css(".note-card").borderRadius, noteArea: css("#description").borderTopWidth,
      noteFont: css("#description").fontSize, cancel: { x: cancel.x, y: cancel.y, h: cancel.height },
      save: { right: save.right, y: save.y, h: save.height }, width: innerWidth,
      headings: document.querySelectorAll("h1").length,
    };
  });
  assert.equal(Math.round(editor.tile.width), 56);
  assert.equal(editor.name, "22px");
  assert.equal(editor.rows.length, 3);
  assert.ok(editor.rows.every(h => h >= 52));
  assert.equal(editor.fieldsRadius, "16px");
  assert.equal(editor.noteRadius, "16px");
  assert.notEqual(editor.fieldsEdge, "none");
  for (const radius of editor.rowRadii) assert.deepEqual(radius, ["0px", "0px", "0px", "0px"]);
  assert.equal(editor.noteArea, "0px");
  assert.equal(editor.noteFont, "15px");
  assert.equal(editor.headings, 0);
  assert.ok(editor.cancel.h >= 44 && editor.save.h >= 44);
  assert.ok(editor.cancel.x < 30 && editor.save.right > editor.width - 30);
  assert.ok(Math.abs(editor.cancel.y - editor.save.y) <= 2);
  await click(editForm, "cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);
});

test("details drop the remaining card and dialogs use the host segmented pace control", async t => {
  const host = await start(t);
  await host.page.setViewportSize({ width: 390, height: 844 });
  await seed(host.frame, { "goal:g": normal, "link:a": link("a"), "link:b": link("b") });
  await native(host.frame, [task("a", "done"), task("b")]);
  await host.frame.waitForSelector(".overview #goal-g");
  await click(host.frame, "goal-g");
  await waitScore(host.frame, "50%");
  assert.equal(await host.frame.locator(".detail-action").count(), 0);
  assert.doesNotMatch(await host.frame.innerText(".detail"), /均分/);
  assert.match(await host.frame.innerText(".detail-hero-extra"), /还剩 \d+ 天/);
  assert.equal(await host.frame.locator(".detail .remaining").count(), 0);

  await host.frame.locator("#more").click();
  await host.frame.locator("#edit").click();
  const form = await host.openEditor();
  await form.waitForSelector("#fields:not([hidden])");
  const paced = await form.locator("#pace").evaluate(node => {
    const rect = node.getBoundingClientRect();
    return { tag: node.tagName, width: Math.round(rect.width), value: node.value };
  });
  assert.equal(paced.tag, "NT-SEGMENTED");
  assert.ok(paced.width >= 120 && paced.width <= 150);
  assert.equal(paced.value, "deadlines");
  assert.deepEqual(await form.locator("#pace button").allInnerTexts(), ["关闭", "开启"]);
  assert.equal(await form.locator("#pace-help").isVisible(), true);
  assert.equal(await form.locator("#pace-help").evaluate(node => node.previousElementSibling?.matches(".fields")), true);
  assert.match(await form.innerText("#pace-help"), /开始日期和截止日期.*时间进度/);
  await form.locator('#pace button[data-value="even"]').click();
  assert.equal(await form.locator("#pace").evaluate(node => node.value), "even");
  assert.equal(await form.locator("#pace-help").isVisible(), true);
  await form.locator("#pick-start").focus();
  const row = await form.locator("#fields .field-row").first().evaluate(node => {
    const css = getComputedStyle(node);
    const press = getComputedStyle(node, "::after");
    return { focusWithin: node.matches(":focus-within"), boxShadow: css.boxShadow,
      pressTransition: press.transitionDuration, pressZ: press.zIndex };
  });
  assert.equal(row.focusWithin, true);
  assert.equal(row.boxShadow, "none");
  assert.equal(row.pressTransition, "0.15s");
  assert.equal(row.pressZ, "-1");
  await click(form, "cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);
});

test("overview matches Countdown's top bar without scaling the native tabs", async t => {
  const { frame, page } = await start(t);
  for (const count of [1, 8]) {
    await seed(frame, Object.fromEntries(Array.from({ length: count }, (_, i) => [`goal:g${i}`, { ...normal, id: `g${i}` }])));
    await frame.waitForSelector(`#goal-g${count - 1}`);
    assert.deepEqual(await frame.locator(".status-filter > *").evaluateAll(nodes => nodes.map(n => n.id)),
      ["goal-filter", "open-history"]);
    for (const width of [320, 332, 360, 361, 390, 1280]) {
      await page.setViewportSize({ width, height: 640 });
      await frame.waitForFunction(w => innerWidth === w, width);
      for (const language of ["zh", "en"]) {
        await frame.evaluate(context => mockNt.setContext(context), { language, layout: width > 600 ? "wide" : "narrow" });
        if (width === 320 && language === "zh") {
          assert.deepEqual(await frame.locator("#goal-filter button").allInnerTexts(), ["进行中", "已暂停", "已达成"]);
        }
        const metrics = await frame.locator("#goal-filter").evaluate(seg => {
          const bar = seg.closest(".overview-bar").getBoundingClientRect();
          const tabs = seg.getBoundingClientRect();
          const buttons = [...seg.shadowRoot.querySelectorAll("button")];
          return {
            height: bar.height, inset: tabs.top - bar.top, tabHeight: tabs.height,
            size: getComputedStyle(seg).fontSize, labelSize: getComputedStyle(buttons[0]).fontSize,
            clipped: buttons.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent),
          };
        });
        assert.deepEqual(metrics, { height: 60, inset: 13, tabHeight: 34,
          size: width <= 360 ? "13px" : "16px", labelSize: "14px", clipped: [] }, `${count} goals, ${width}px, ${language}`);
      }
    }
  }
});

test("overview keeps the filter bar fixed while the list scrolls in its own host", async t => {
  const host = await start(t);
  await host.page.setViewportSize({ width: 390, height: 600 });
  const goals = Object.fromEntries(Array.from({ length: 12 }, (_, i) =>
    [`goal:g${i}`, createGoal(`g${i}`, { name: `目标 ${i}`, description: "", start: null, due: null, color: "blue" }, 100)]));
  await seed(host.frame, goals);
  await host.frame.waitForSelector(".overview #goal-g0");
  const before = await host.frame.evaluate(() => {
    const bar = document.querySelector(".overview-bar");
    const scroller = document.querySelector(".overview-scroll");
    return {
      bar: bar.getBoundingClientRect().top,
      barPosition: getComputedStyle(bar).position,
      bodyOverflow: getComputedStyle(document.body).overflowY,
      scrolls: scroller.scrollHeight > scroller.clientHeight,
    };
  });
  assert.notEqual(before.barPosition, "sticky");
  assert.equal(before.bodyOverflow, "hidden");
  assert.equal(before.scrolls, true);
  const after = await host.frame.evaluate(() => {
    const bar = document.querySelector(".overview-bar");
    const scroller = document.querySelector(".overview-scroll");
    scroller.scrollTop = scroller.scrollHeight;
    return { bar: bar.getBoundingClientRect().top, scrollTop: scroller.scrollTop, windowY: scrollY,
      pageScrolls: document.documentElement.scrollHeight > innerHeight };
  });
  assert.ok(after.scrollTop > 0);
  assert.equal(after.windowY, 0);
  assert.equal(after.pageScrolls, false);
  assert.equal(Math.round(after.bar), Math.round(before.bar));
  await host.frame.locator('#goal-filter button[data-value="paused"]').click();
  await waitText(host.frame, ".overview nt-empty", "没有暂停的目标");
  assert.equal(await host.frame.locator(".overview-scroll").evaluate(node => node.scrollTop), 0);
});

test("history button sits beside the tabs without search and restores the scrolled list and focus", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const goals = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`goal:g${i}`,
    { ...normal, id: `g${i}`, name: i ? `计划 ${i}` : longName }]));
  await seed(frame, goals);
  await frame.waitForSelector("#goal-g15");
  const cardIds = () => frame.locator(".overview .tile").evaluateAll(nodes => nodes.map(node => node.id));
  const order = await cardIds();
  assert.equal(order.length, 16);
  for (const [width, language, dark, reduce] of [[320, "zh", false, false], [320, "en", true, true],
    [390, "zh", true, false], [1280, "en", false, false]]) {
    await page.setViewportSize({ width, height: 568 });
    await frame.waitForFunction(w => innerWidth === w, width);
    await page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });
    await frame.evaluate(context => mockNt.setContext(context), { language, theme: { dark }, layout: width > 600 ? "wide" : "narrow" });
    const entry = frame.locator("#open-history");
    const title = language === "zh" ? "趋势与历史" : "Trends & history";
    assert.equal(await entry.getAttribute("aria-label"), title);
    assert.equal(await entry.locator("nt-icon").getAttribute("name"), "chart-column");
    const layout = await frame.evaluate(() => {
      const seg = document.querySelector("#goal-filter");
      const tool = document.querySelector("#open-history"), css = getComputedStyle(tool);
      const a = seg.getBoundingClientRect(), b = tool.getBoundingClientRect();
      return {
        clipped: [...seg.shadowRoot.querySelectorAll("button")].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent),
        ordered: a.x >= 0 && b.x - a.right === 8 && b.right <= innerWidth && a.y + a.height / 2 === b.y + b.height / 2,
        round: b.width === 36 && b.height === 36 && css.borderRadius === "50%",
        search: !!document.querySelector('#goal-find, #goal-tools, #goal-sort, input[type="search"], nt-icon[name="search"]'),
      };
    });
    assert.deepEqual(layout, { clipped: [], ordered: true, round: true, search: false }, `${width} ${language}`);
    const offset = await frame.locator(".overview-scroll").evaluate(n => n.scrollTop = Math.min(180, n.scrollHeight - n.clientHeight));
    assert.ok(offset > 0);
    const enter = await entry.evaluate(button => {
      button.click();
      return getComputedStyle(document.querySelector(".history")).animationName;
    });
    assert.equal(enter, reduce ? "none" : "detail-in");
    assert.equal(await frame.innerText(".history h1"), title);
    const compact = await frame.evaluate(() => {
      const el = document.querySelector("#history-goal"), head = el.closest(".history-head");
      const heading = head.querySelector("#history-help"), card = head.closest(".history");
      const b = el.getBoundingClientRect(), t = heading.getBoundingClientRect(), c = card.getBoundingClientRect();
      const css = getComputedStyle(el), hit = getComputedStyle(el, "::after");
      return {
        tag: el.tagName, height: Math.round(b.height), width: b.width, font: css.fontSize, weight: css.fontWeight,
        radius: css.borderRadius, sameRow: Math.abs((b.top + b.bottom) / 2 - (t.top + t.bottom) / 2) <= 1,
        ordered: b.right <= t.left && t.right <= c.right, fits: head.scrollWidth <= head.clientWidth + 1 &&
          card.scrollWidth <= card.clientWidth + 1, clipped: el.scrollWidth > el.clientWidth + 1,
        hitHeight: parseFloat(hit.height),
      };
    });
    assert.equal(compact.tag, "BUTTON");
    assert.equal(compact.height, 36);
    assert.ok(compact.width >= 44 && compact.width < 180, `${compact.width}`);
    assert.equal(compact.font, width <= 352 ? "13px" : "14px");
    assert.equal(compact.weight, "600");
    assert.equal(compact.radius, "999px");
    assert.deepEqual({ sameRow: compact.sameRow, ordered: compact.ordered, fits: compact.fits, clipped: compact.clipped },
      { sameRow: true, ordered: true, fits: true, clipped: false }, `${width} ${language}`);
    assert.ok(compact.hitHeight >= 44, `${compact.hitHeight}`);
    const menuIndex = await frame.evaluate(async () => (await mockNt.choiceCalls()).length);
    const changed = await frame.evaluate(async () => {
      const control = document.querySelector("#history-goal");
      mockNt.choose("g0");
      control.click();
      const deadline = performance.now() + 2000;
      while (control.value !== "g0" && performance.now() < deadline) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      return { value: control.value, animation: getComputedStyle(document.querySelector(".history-body")).animationName };
    });
    assert.equal(changed.value, "g0");
    assert.equal(changed.animation, reduce ? "none" : "surface-in");
    assert.equal(await frame.getAttribute("#history-goal", "aria-expanded"), "false");
    const menu = await frame.evaluate(async index => (await mockNt.choiceCalls())[index], menuIndex);
    assert.equal(menu.at, "history-goal");
    assert.equal(menu.value, ":all");
    assert.equal(menu.options.length, 17);
    assert.deepEqual(menu.options[0], { value: ":all", label: language === "zh" ? "全部目标" : "All goals" });
    assert.equal(menu.options[1].label, `${longName} · ${language === "zh" ? "进行中" : "Active"}`);
    assert.equal(await frame.innerText("#history-goal .history-goal-name"), longName);
    assert.ok((await frame.getAttribute("#history-goal", "title")).startsWith(longName));
    assert.ok((await frame.getAttribute("#history-goal", "aria-label")).includes(longName));
    const filtered = await frame.evaluate(() => {
      const el = document.querySelector("#history-goal"), label = el.querySelector(".history-goal-name");
      const b = el.getBoundingClientRect(), name = label.getBoundingClientRect();
      return { height: Math.round(b.height), styles: getComputedStyle(label).textOverflow,
        clipped: label.scrollWidth > label.clientWidth + 1, singleLine: name.height <= parseFloat(getComputedStyle(label).lineHeight) + 1,
        fits: el.scrollWidth <= el.clientWidth + 1 && el.closest(".history-head").scrollWidth <= el.closest(".history-head").clientWidth + 1 };
    });
    assert.equal(filtered.height, 36);
    assert.equal(filtered.styles, "ellipsis");
    assert.equal(filtered.clipped, true);
    assert.deepEqual({ singleLine: filtered.singleLine, fits: filtered.fits }, { singleLine: true, fits: true });
    assert.equal(await frame.locator(".history-empty").innerText(), language === "zh" ? "无可用记录" : "No records available");
    assert.equal(await frame.evaluate(() => {
      mockNt.back();
      return getComputedStyle(document.querySelector(".overview .grid")).animationName;
    }), reduce ? "none" : "list-in-prev");
    assert.equal(await focus(frame), "open-history");
    assert.deepEqual(await cardIds(), order);
    assert.equal(await frame.locator("#goal-find, #goal-search, #goal-sort, #goal-tools").count(), 0);
    assert.equal(await frame.locator(".overview-scroll").evaluate(n => n.scrollTop), offset);
    assert.equal(await frame.evaluate(() => mockNt.listeners.back), 0);
  }
  assert.equal(await writes(frame), 0);
});

test("history shows only daily task completions", async t => {
  const host = await start(t);
  await host.page.clock.setFixedTime(new Date("2028-03-01T05:30:00Z"));
  const rows = [task("a", "done"), task("b", "done")];
  rows[0].done_at = Date.parse("2028-02-27T03:00:00Z");
  rows[1].done_at = Date.parse("2028-02-28T03:00:00Z");
  await seed(host.frame, { "goal:g": normal, "link:a": link("a"), "link:b": link("b") });
  await native(host.frame, rows);
  await click(host.frame, "open-history");
  assert.equal(await host.frame.locator("#history-series,.trend-preview,.history-title,.history-note").count(), 0);
  assert.equal(await host.frame.locator("#history-info,#history-days").count(), 2);
  assert.equal(await host.frame.innerText(".history-trend h2"), "完成趋势");
  assert.deepEqual(await host.frame.locator("#history-mode button").allInnerTexts(), ["按日", "按周"]);
  assert.equal(await host.frame.locator(".history-line,.history-mini,.history-ring,.history-heat,.history-tabs").count(), 0);
  assert.match(await host.frame.innerText(".history-value"), /2 项/);
  assert.ok(await host.frame.isVisible("#history-days"));
  const motion = await host.frame.evaluate(async () => {
    const extra = document.querySelector("#history-extra"), more = document.querySelector("#history-more");
    const chart = document.querySelector("#history-chart");
    const start = chart.getBoundingClientRect().top + scrollY;
    more.click();
    const effects = extra.getAnimations();
    await Promise.all(effects.map(a => a.finished));
    const shown = extra.offsetHeight;
    more.click();
    await Promise.all(extra.getAnimations().map(a => a.finished));
    chart.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    const next = getComputedStyle(document.querySelector("#history-days")).animationName;
    chart.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    const prev = getComputedStyle(document.querySelector("#history-days")).animationName;
    chart.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    return { next, prev, opened: shown > 0, closed: !extra.offsetHeight && extra.inert,
      transition: effects.some(a => a.transitionProperty === "grid-template-rows"),
      anchored: Math.abs(chart.getBoundingClientRect().top + scrollY - start) < 1 };
  });
  assert.deepEqual(motion, { next: "list-in-next", prev: "list-in-prev", opened: true, closed: true, transition: true, anchored: true });
  assert.equal(await host.frame.locator("#history-days .history-day").count(), 2);
  assert.deepEqual(await host.frame.locator(".history-source .task-title").allInnerTexts(), ["原生-b", "原生-a"]);
  assert.doesNotMatch(await host.frame.innerText(".history"), /按日明细|条来源|ID ·|最近两个记录日/);
  assert.ok(await host.frame.isHidden("#history-explanation"));
  await click(host.frame, "history-help");
  assert.match(await host.frame.innerText("#history-explanation"), /活跃天数是有完成记录的天数/);
  await click(host.frame, "history-help");
  assert.ok(await host.frame.isHidden("#history-explanation"));
});

test("history filters the task log from the chart, opens native details and fits both themes", async t => {
  const { page, frame } = await start(t);
  await page.clock.setFixedTime(new Date("2028-03-01T12:00:00Z"));
  const rows = ["2028-02-26", "2028-02-28", "2028-02-28", "2028-03-01"].map((day, i) => ({
    ...task(`t${i}`, "done"), title: i ? `已读 ${i}` : longName, done_at: Date.parse(`${day}T0${3 + i}:00:00Z`),
  }));
  await seed(frame, { "goal:g": { ...normal, name: longName }, ...Object.fromEntries(rows.map(r => [`link:${r.id}`, link(r.id)])) });
  await native(frame, rows);
  await click(frame, "open-history");
  await chooseRange(frame, 7);
  const chart = frame.locator("#history-chart");
  const titles = () => frame.locator(".history-source .task-title").allTextContents();
  assert.deepEqual(await titles(), ["已读 3", "已读 2", "已读 1", longName]);
  assert.deepEqual(await frame.locator(".history-stats dd").allInnerTexts(), ["4 项", "3 天"]);
  await click(frame, "history-more");
  assert.match(await frame.innerText(".history-secondary"), /1\.3 项.*2 项.*2月28日/s);
  await click(frame, "history-more");
  assert.deepEqual(await frame.locator(".history-bar").evaluateAll(bars => bars.map(b => b.style.height)), ["50%", "100%", "50%"]);
  await frame.locator(".history-bar").nth(1).click();
  assert.deepEqual(await titles(), ["已读 2", "已读 1"]);
  assert.equal(await chart.getAttribute("aria-valuetext"), "2028-02-28 · 2 项");
  assert.ok(await frame.isVisible("#history-clear"));
  await click(frame, "history-backward");
  assert.deepEqual(await titles(), [longName]);
  assert.equal(await frame.isDisabled("#history-backward"), true);
  for (const [width, language, dark] of [[320, "zh", false], [320, "en", true], [390, "zh", true], [1024, "en", false]]) {
    await page.setViewportSize({ width, height: 730 });
    await frame.evaluate(ctx => mockNt.setContext(ctx), { language, layout: width > 600 ? "wide" : "narrow", theme: { dark } });
    assert.equal(await frame.locator(".history-day time").getAttribute("datetime"), "2028-02-26");
    assert.equal(await historyRange(frame, 7).getAttribute("aria-pressed"), "true");
    assert.ok(await frame.isVisible(".history-records") && await frame.isVisible(".history-trend"));
    const layout = await frame.evaluate(() => {
      const el = sel => document.querySelector(sel);
      const controls = [...el("#history-range").shadowRoot.querySelectorAll("button")];
      const boxes = [...document.querySelectorAll(".history, .history-card, .history-stats, .history-header, .history-selection, .history-source, .history-tool:not([hidden])")];
      return {
        clipped: [...boxes, ...controls].filter(b => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > innerWidth).map(n => n.className),
        rows: new Set(controls.map(b => b.getBoundingClientRect().top)).size,
        size: controls.length, active: el(".history-indicator").style.height,
        compact: el(".history-source .task-title").clientHeight <= 2 * parseFloat(getComputedStyle(el(".task-title")).lineHeight) + 1,
        target: el(".task-open").clientHeight >= 44 && el("#history-reset").clientWidth >= 44,
      };
    });
    assert.deepEqual(layout, { clipped: [], rows: 1, size: 4, active: "50%", compact: true, target: true }, `${language} ${width}`);
  }
  await click(frame, "history-forward");
  await chart.press("End");
  assert.deepEqual(await titles(), ["已读 3"]);
  assert.equal(await frame.isDisabled("#history-forward"), true);
  await chart.press("ArrowLeft");
  assert.equal(await chart.getAttribute("aria-valuetext"), "2028-02-28 · 2 tasks");
  await page.evaluate(() => {
    window.openCalls = [];
    window.addEventListener("message", ({ data }) => {
      if (data.method === "data" || data.method === "open") window.openCalls.push([data.method, ...data.args]);
    });
  });
  await click(frame, "history-task-t2");
  await idle(frame);
  assert.deepEqual(await page.evaluate(() => window.openCalls), [["data"], ["open", "t2"]]);
  await click(frame, "history-reset");
  assert.equal(await focus(frame), "history-chart");
  assert.equal((await titles()).length, 4);
  await chart.press("ArrowRight");
  assert.deepEqual(await titles(), [longName]);
  await native(frame, rows.slice(1).concat({ ...rows[0], status: "ready" }));
  await waitText(frame, ".history-value", "3 tasks");
  assert.equal(await chart.getAttribute("aria-valuenow"), "0");
  assert.deepEqual(await titles(), ["已读 3", "已读 2", "已读 1"]);
  await chart.press("End");
  await historyRange(frame, 90).click();
  assert.equal(await chart.getAttribute("aria-valuenow"), "0");
  assert.equal(await writes(frame), 0);
});

test("history combines all statuses, filters by goal, refreshes sources and accepts old section links", async t => {
  const host = await start(t);
  const { frame } = host;
  await host.page.clock.setFixedTime(new Date("2028-03-01T05:30:00Z"));
  const summary = { at: 100, current: 8, total: 8 };
  // Legacy archives: only a confirmed completion keeps its snapshot, even at 100%.
  const records = { "goal:g": normal, "goal:p": { ...normal, name: "练琴", id: "p", status: "paused" },
    "goal:c": { ...normal, name: "旅行", id: "c", status: "completed", archivedAt: 120, updatedAt: 120, summary },
    "goal:r": { ...normal, name: "跑步", id: "r", archivedAt: 100, summary } };
  const rows = ["g", "p", "c", "r"].map((id, i) => {
    records[`link:${id}`] = { ...link(id), goalId: id };
    const date = ["2028-02-28", "2028-02-28", "2028-02-20", "2028-01-01"][i];
    return { ...task(id, "done"), done_at: Date.parse(`${date}T03:00:00Z`) };
  });
  await seed(frame, records);
  await native(frame, rows);
  await frame.locator('#goal-filter button[data-value="paused"]').click();
  await click(frame, "open-history");
  const picker = frame.locator("#history-goal");
  const picked = () => picker.evaluate(node => node.value);
  assert.equal(await picker.locator(".history-goal-name").innerText(), "全部目标");
  await chooseGoal(frame, null);
  assert.equal(await picked(), ":all");
  const menu = await frame.evaluate(async () => (await mockNt.choiceCalls()).at(-1));
  assert.deepEqual(menu, { at: "history-goal", value: ":all", options: [
    { value: ":all", label: "全部目标" }, { value: "c", label: "旅行 · 已达成" },
    { value: "g", label: "阅读计划 · 进行中" }, { value: "p", label: "练琴 · 已暂停" },
    { value: "r", label: "跑步 · 已暂停" },
  ] });
  await waitText(frame, ".history-value", "3 项");
  await chooseRange(frame, 7);
  assert.match(await frame.innerText(".history-value"), /2 项/);
  assert.equal(await frame.locator("#history-chart .history-bar").count(), 1);
  await click(frame, "history-more");
  assert.equal(await frame.locator(".history-key").count(), 2);
  assert.equal(await frame.locator(".history-secondary,.history-heat").count(), 0);
  const time = new Date(rows[0].done_at).toTimeString().slice(0, 5);
  assert.deepEqual(await frame.locator(".history-source .basis").allTextContents(), [`${time} · 阅读计划`, `${time} · 练琴`]);
  assert.deepEqual(await frame.locator(".history-source .basis bdi").allInnerTexts(), ["阅读计划", "练琴"]);
  assert.ok(await frame.locator(".history-time").first().isVisible());
  assert.deepEqual(await frame.locator(".history-source button").evaluateAll(nodes => nodes.map(n => n.id)), ["history-task-g", "history-task-p"]);
  await chooseGoal(frame, "p");
  assert.equal(await frame.locator(".history-source").count(), 1);
  assert.match(await frame.innerText(".history-value"), /1 项/);
  assert.equal(await frame.textContent(".history-source .basis"), time);
  assert.match(await frame.getAttribute(".history-source button", "title"), /练琴/);
  assert.equal(await frame.locator("#history-more").count(), 0);
  assert.equal(await frame.innerText(".history-source .history-time"), time);
  assert.doesNotMatch(await frame.innerText(".history-sources"), /原生-g/);
  await chooseGoal(frame, "r");
  assert.equal(await historyRange(frame, 7).getAttribute("aria-pressed"), "true");
  assert.ok(await frame.locator(".history-records").evaluate(n => n.hidden && !n.childElementCount));
  assert.equal(await frame.innerText(".history-empty"), "无可用记录");
  await click(frame, "history-show-all");
  assert.equal(await historyRange(frame, "all").getAttribute("aria-pressed"), "true");
  assert.match(await frame.innerText(".history-value"), /1 项/);
  assert.doesNotMatch(await frame.innerText("#history-info"), /冻结/);
  await chooseGoal(frame, "c");
  assert.match(await frame.innerText("#history-info"), /冻结/);
  assert.deepEqual(await snapshot(frame), records);
  await chooseGoal(frame, ":all");
  assert.match(await frame.innerText(".history-value"), /4 项/);
  assert.equal(await frame.getAttribute("#history-more", "aria-expanded"), "false");
  await frame.locator(".history-bar").last().click();
  assert.equal(await frame.locator(".history-day time").getAttribute("datetime"), "2028-02-28");
  await native(frame, rows.slice(1));
  await waitText(frame, ".history-value", "已核实小计");
  assert.match(await frame.innerText(".history-value"), /3 项/);
  assert.doesNotMatch(await frame.innerText(".history-sources"), /原生-g/);
  await native(frame, rows);
  await waitText(frame, ".history-value", "4 项");
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await frame.locator("#goal-filter").getAttribute("value"), "paused");
  await frame.evaluate(() => mockNt.setContext({ item: "c:history" }));
  await frame.waitForFunction(() => document.querySelector("#history-goal")?.value === "c");
  assert.equal(await frame.locator(".history-day time").innerText(), dayLabel("2028-02-20"));
  await frame.evaluate(() => mockNt.setContext({ language: "en", layout: "wide", theme: { dark: true } }));
  assert.equal(await picked(), "c");
  assert.equal(await frame.innerText(".history h1"), "Trends & history");
  assert.equal(await frame.innerText(".history-value dd"), "1 task");
  assert.equal(await frame.evaluate(() => mockNt.listeners.back), 1);
  delete records["goal:c"];
  delete records["link:c"];
  await seed(frame, records);
  await waitText(frame, ".history-value", "2 tasks");
  assert.equal(await picker.locator(".history-goal-name").innerText(), "All goals");
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  assert.equal(await focus(frame), "open-history");
  assert.equal(await frame.evaluate(() => mockNt.listeners.back), 0);
  assert.equal(await writes(frame), 0);
});

// Offline fixtures only. The December series is sparse; November provides a
// separate, verifiable comparison period, never a synthetic progress history.
function dashboardFixture() {
  const names = ["新版上线", "英语进阶", "健康管理", "年度阅读", "家庭旅行"];
  const colors = ["#754cd8", "#528af2", "#20b4a1", "#efa153", "#e47baa"];
  const store = Object.fromEntries(names.map((name, i) => [`goal:g${i}`, { ...normal, id: `g${i}`, name, color: colors[i], due: null }]));
  const counts = [2,3,0,2,4,5,2,0,3,4,3,0,6,4,2,0,3,5,7,0,3,5,4,9,0,6,3,7,4,0];
  const peak = [[4, "21:36", "整理旅行路线和住宿备选清单"], [2, "18:20", "完成本周第三次跑步训练"],
    [0, "15:45", "核对应用商店的发布素材"], [0, "14:10", "整理产品内测反馈"], [1, "11:32", "复习第三单元的听力错题"],
    [0, "10:56", "完成上线前的支付流程验收"], [0, "10:15", "确认首页文案"], [3, "09:20", "整理读书笔记"], [1, "08:10", "完成听写练习"]];
  const rows = [];
  function add(month, day, owner, time, title) {
    const id = `d${rows.length}`;
    rows.push({ ...task(id, "done"), title, done_at: Date.parse(`2026-${month}-${String(day).padStart(2, "0")}T${time}:00+08:00`) });
    store[`link:${id}`] = { ...link(id), goalId: `g${owner}` };
  }
  const owners = [32,22,15,11,7].flatMap((n, i) => Array(n).fill(i));
  const times = ["08:20", "11:15", "10:30", "09:00", "17:30", "12:20", "20:45", "14:35", "18:15", "06:30", "21:10"];
  let index = 0;
  counts.forEach((n, i) => {
    if (i === 23) for (const [owner, time, title] of peak) add(12, 24, owner, time, title);
    else for (let j = 0; j < n; j++) {
      const owner = owners[index * 17 % owners.length];
      add(12, i + 1, owner, times[index % times.length], `${names[owner]} · ${i + 1} 日计划 ${j + 1}`);
      index++;
    }
  });
  for (let i = 0; i < 80; i++) add(11, 1 + i % 20, i % 5, times[i % times.length], "上期事项");
  return { rows, store };
}

test("history phone labels keep full time slots, compact weekdays and unbroken controls", async t => {
  const { frame, page } = await start(t, { contextOptions: { hasTouch: true } });
  await page.clock.setFixedTime(new Date("2026-12-30T14:30Z"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { rows, store } = dashboardFixture();
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  await seed(frame, store);
  await native(frame, rows);
  await click(frame, "open-history");
  await frame.waitForSelector(".history-bar");
  await click(frame, "history-more");
  const breakdown = value => frame.locator(`#history-breakdown-mode button[data-value="${value}"]`).click();
  await breakdown("time");
  for (const [width, size, language] of [[320,16,"zh"],[320,20,"zh"],[320,16,"en"],[320,20,"en"],[360,20,"zh"],[375,16,"en"],[390,16,"zh"],[390,20,"en"],[430,16,"zh"],[694,20,"zh"],[940,20,"en"]]) {
    await page.setViewportSize({ width, height: 640 });
    await frame.evaluate(([size, language, wide]) => {
      mockNt.setContext({ language, layout: wide ? "wide" : "narrow" });
      document.documentElement.style.setProperty("--nt-font-size", `${size}px`);
    }, [size, language, width >= 600]);
    await frame.waitForSelector(`.history[lang="${language}"] .heat-cell`);
    await frame.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const layout = await frame.evaluate(() => {
      const q = selector => document.querySelector(selector);
      const card = q(".history-trend").getBoundingClientRect();
      const inside = rect => rect.width > 0 && rect.left >= card.left - .5 && rect.right <= card.right + .5;
      const pageBox = q(".history").getBoundingClientRect();
      const inPage = rect => rect.width > 0 && rect.left >= pageBox.left - .5 && rect.right <= pageBox.right + .5;
      const rects = node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].filter(rect => rect.width > 0);
      };
      const textLines = node => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const tops = [];
        while (walker.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(walker.currentNode);
          for (const rect of range.getClientRects()) if (rect.width) tops.push(Math.round((rect.top + rect.height / 2) * 2) / 2);
        }
        return new Set(tops).size;
      };
      const weekdays = [...document.querySelectorAll(".heat-weekday")].map(label => {
        const leaf = [...label.children].find(node => getComputedStyle(node).display !== "none");
        const rect = leaf.getBoundingClientRect();
        return { text: leaf.textContent, full: label.title, lines: rects(leaf).length, inside: inside(rect), fits: leaf.scrollWidth <= leaf.clientWidth + 1 };
      });
      const times = [...document.querySelectorAll(".heat-time")].map(node => {
        const rect = node.getBoundingClientRect();
        return { text: node.textContent, lines: rects(node).length, inside: inside(rect), fits: node.scrollWidth <= node.clientWidth + 1 };
      });
      const controls = [q(".history-scope"), ...q("#history-range").shadowRoot.querySelectorAll("button")].map(button => {
        const rect = button.getBoundingClientRect();
        return { name: button.innerText, lines: textLines(button), inside: inPage(rect), fits: button.scrollWidth <= button.clientWidth + 1 };
      });
      const readout = q(".history-insight [role=status]");
      const help = q(".history-help");
      const cell = q(".heat-cell");
      return {
        compact: q(".history").clientWidth <= 359, coarse: matchMedia("(pointer: coarse)").matches,
        weekdays, times, controls, cellHeight: cell.offsetHeight,
        readout: { text: readout.textContent, lines: textLines(readout), inside: inside(readout.getBoundingClientRect()) },
        help: { text: help.innerText.trim(), showsLabel: getComputedStyle(help.querySelector("span")).display !== "none",
          inside: inPage(help.getBoundingClientRect()) },
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    const context = `${width}/${size}/${language} ${JSON.stringify(layout)}`;
    const long = language === "zh" ? ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const short = language === "zh" ? ["一", "二", "三", "四", "五", "六", "日"] : ["M", "T", "W", "T", "F", "S", "S"];
    assert.deepEqual(layout.weekdays.map(day => day.text), layout.compact ? short : long, context);
    assert.deepEqual(layout.weekdays.map(day => day.full), long, context);
    for (const day of layout.weekdays) {
      assert.equal(day.lines, 1, context);
      assert.ok(day.inside && day.fits, context);
    }
    assert.deepEqual(layout.times.map(time => time.text), ["00–04", "04–08", "08–12", "12–16", "16–20", "20–24"], context);
    for (const time of layout.times) {
      assert.equal(time.lines, 1, context);
      assert.ok(time.inside && time.fits, context);
    }
    assert.equal(layout.controls.length, 5, context);
    for (const control of layout.controls) {
      assert.equal(control.lines, 1, context);
      assert.ok(control.inside && control.fits, context);
    }
    assert.equal(layout.readout.lines, 1, context);
    assert.ok(layout.readout.inside, context);
    assert.match(layout.readout.text, language === "zh" ? /^08–12 时最多 · 37 项 · 38\.5%$/ : /^Busiest: 08–12 · 37 \(38\.5%\)$/, context);
    assert.equal(layout.coarse, true, context);
    assert.ok(layout.cellHeight >= 44, context);
    assert.ok(layout.help.inside, context);
    if (width === 320 && language === "en") assert.ok(layout.help.showsLabel && layout.help.text === "How it works", context);
    assert.equal(layout.overflow, 0, context);
  }
  assert.equal(await frame.locator(".heat-weekday").count(), 7);
  assert.equal(await frame.locator(".heat-cell").count(), 42);
  assert.equal(await frame.locator(".heat-cell").evaluateAll(nodes => nodes.reduce((sum, node) => sum + Number(node.textContent), 0)), 96);
  const hot = frame.locator(".heat-cell").nth(17);
  await hot.click();
  assert.equal(await frame.innerText(".history-heat [role=status]"), await hot.getAttribute("title"));
  await page.setViewportSize({ width: 320, height: 640 });
  await frame.evaluate(() => {
    mockNt.setContext({ language: "zh", layout: "narrow" });
    document.documentElement.style.setProperty("--nt-font-size", "20px");
  });
  await frame.waitForSelector(".history[lang=zh] .heat-cell");
  await breakdown("distribution");
  const distribution = await frame.evaluate(() => {
    const card = document.querySelector(".history-trend").getBoundingClientRect();
    const rows = [...document.querySelectorAll(".history-key")];
    return {
      names: rows.map(row => row.querySelector("bdi").textContent),
      fits: rows.every(row => {
        const rect = row.getBoundingClientRect();
        return rect.left >= card.left - .5 && rect.right <= card.right + .5 && row.scrollWidth <= row.clientWidth + 1;
      }),
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  assert.deepEqual(distribution.names, ["新版上线", "英语进阶", "健康管理", "年度阅读", "家庭旅行"]);
  assert.ok(distribution.fits);
  assert.equal(distribution.overflow, 0);
  assert.equal(await writes(frame), 0);
});

test("history y-axis ticks keep multi-digit numbers horizontal and aligned", async t => {
  const { frame, page } = await start(t, { contextOptions: { hasTouch: true } });
  await page.clock.setFixedTime(new Date("2026-12-30T14:30Z"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { rows, store } = dashboardFixture();
  // Raise one day from 9 to 30 completions so the scale includes 10, 20 and 30.
  for (let i = 0; i < 21; i++) {
    const id = `high-${i}`;
    rows.push({ ...task(id, "done"), title: `高值事项 ${i + 1}`, done_at: Date.parse("2026-12-24T10:00:00+08:00") });
    store[`link:${id}`] = { ...link(id), goalId: "g0" };
  }
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  await seed(frame, store);
  await native(frame, rows);
  await click(frame, "open-history");
  await frame.waitForSelector('.history-bar[data-day="2026-12-24"]');
  for (const [width, size, language] of [[320,16,"zh"],[320,20,"en"],[390,16,"zh"],[390,20,"zh"],[694,20,"en"],[1094,16,"zh"]]) {
    await page.setViewportSize({ width, height: 640 });
    await frame.evaluate(([size, language, wide]) => {
      mockNt.setContext({ language, layout: wide ? "wide" : "narrow" });
      document.documentElement.style.setProperty("--nt-font-size", `${size}px`);
    }, [size, language, width >= 600]);
    await frame.waitForSelector(`.history[lang="${language}"] .history-tick`);
    await frame.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const axis = await frame.evaluate(() => {
      const q = selector => document.querySelector(selector);
      const canvas = q("#history-chart").getBoundingClientRect();
      const plot = q(".history-plot").getBoundingClientRect();
      const ticks = [...document.querySelectorAll(".history-tick")].map(tick => {
        const label = tick.querySelector("span");
        const rect = label.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(label);
        const lines = [...range.getClientRects()].filter(row => row.width > 0);
        return {
          value: label.textContent, display: getComputedStyle(label).whiteSpace,
          lines: lines.length, width: rect.width, height: rect.height,
          right: rect.right, canvasLeft: canvas.left, left: rect.left, plotLeft: plot.left,
          clipped: label.scrollWidth > label.clientWidth + 1 || label.scrollHeight > label.clientHeight + 1,
        };
      });
      return { ticks, overflow: document.documentElement.scrollWidth - innerWidth,
        scale: q(".history-plot").style.getPropertyValue("--digits") };
    });
    const context = `${width}/${size}/${language} ${JSON.stringify(axis)}`;
    assert.deepEqual(axis.ticks.map(tick => tick.value), ["0", "10", "20", "30"], context);
    assert.equal(axis.scale, "2", context);
    for (const tick of axis.ticks) {
      assert.equal(tick.lines, 1, context);
      assert.equal(tick.display, "nowrap", context);
      if (tick.value.length > 1) assert.ok(tick.width >= axis.ticks[0].width * 1.5, context);
      // At 2x DPR, browser glyph bounds can round by up to one CSS pixel beyond the plot edge.
      assert.ok(tick.left >= axis.ticks[0].plotLeft - 1, context);
      assert.ok(tick.right <= tick.canvasLeft - 1, context);
      assert.ok(!tick.clipped, context);
    }
    assert.equal(axis.overflow, 0, context);
  }
  assert.equal(await writes(frame), 0);
});

test("history dashboard renders the same verified series across panes, touch views, themes and native return", async t => {
  const { frame, page } = await start(t);
  const out = process.env.GOALS_HISTORY_PREVIEWS;
  if (out) mkdirSync(out, { recursive: true });
  // Keep the normal high-DPI run. In capture mode use the same pixel grid
  // for screenshots and pointer events in the embedded host frame.
  const scale = out ? 1 : 2;
  const device = await page.context().newCDPSession(page);
  const resize = async (width, height) => {
    await device.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
    await frame.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h, [width,height]);
  };
  await page.clock.setFixedTime(new Date("2026-12-30T14:30Z"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { rows, store } = dashboardFixture();
  await frame.evaluate(() => mockNt.prefs({ fixed_time_zone: "Asia/Shanghai" }));
  await seed(frame, store);
  await native(frame, rows);
  async function theme(language = "zh", dark = false, base = "default", size = 16) {
    await frame.evaluate(([language, dark, base, size]) => {
      mockNt.setContext({ language, theme: { base, dark }, layout: innerWidth >= 600 ? "wide" : "narrow" });
      // Supply only the mock host's palette and system size, not page styles.
      const root = document.documentElement.style;
      root.setProperty("--nt-font-size", `${size}px`);
      root.setProperty("--nt-primary", dark ? "#bda5ff" : "#754cd8");
      root.setProperty("--nt-text", dark ? "#efedf8" : "#242334");
      root.setProperty("--nt-text-variant", dark ? "#c2bfd0" : "#635f75");
      root.setProperty("--nt-outline-variant", dark ? "#585461" : "#d8d6e4");
      root.setProperty("--nt-surface-container", dark ? "#383643" : "#eae9f1");
    }, [language, dark, base, size]);
    await page.evaluate(dark => document.body.style.background = dark ? "#17171b" : "#f8f8fc", dark);
  }
  const inspect = async (name = "") => {
    await page.mouse.move(1, 1);
    await frame.evaluate(async () => {
      window.scrollTo(0, 0);
      await document.fonts.ready;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    const layout = await frame.evaluate(() => {
      const q = selector => document.querySelector(selector);
      const boxes = [...document.querySelectorAll(".history, .history-body, .history-card, .history-head, .history-summary, .history-header, .history-stats>div, .history-filter, .history-selection, .history-insight, .history-plot, .history-heat-grid, .history-key, .history-breakdown, .history-source, .heat-cell, .history-pages, .history button, .history nt-segmented, .history-actions, .history-secondary")];
      const clipped = boxes.filter(n => n.offsetWidth && (n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > innerWidth + 1)).map(n => n.className || n.id);
      for (const group of document.querySelectorAll(".history nt-segmented")) {
        for (const b of group.shadowRoot.querySelectorAll("button")) {
          if (b.offsetWidth && b.scrollWidth > b.clientWidth + 1) clipped.push(`${group.id}: ${b.textContent}`);
        }
      }
      const ticks = [...document.querySelectorAll(".history-axis span")].map(n => n.getBoundingClientRect()).filter(r => r.width);
      const overlap = ticks.some((r,i) => i && ticks[i - 1].right > r.left);
      const cards = [...document.querySelectorAll(".history-card")].filter(n => n.offsetWidth).map(n => [n.classList[1], n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight]);
      const bar = q(".history-bar");
      return { clipped, overlap, cards, height: document.documentElement.scrollHeight, width: innerWidth,
        fill: getComputedStyle(bar).backgroundColor, plot: q("#history-chart").offsetHeight,
        pageWidth: document.documentElement.scrollWidth, invalid: /NaN|Infinity|undefined/.test(q(".history").textContent) };
    });
    if (name) t.diagnostic(`${name} ${JSON.stringify(layout)}`);
    assert.equal(layout.pageWidth, layout.width);
    assert.deepEqual(layout.clipped, [], JSON.stringify(layout));
    assert.ok(!layout.overlap && !layout.invalid, JSON.stringify(layout));
    if (name && out) {
      const size = await frame.evaluate(() => [innerWidth, innerHeight]);
      if (layout.height > size[1]) await resize(size[0], layout.height);
      await frame.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const capture = await device.send("Page.captureScreenshot", { format: "png", fromSurface: true });
      const bytes = Buffer.from(capture.data, "base64");
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [size[0] * scale, layout.height * scale]);
      writeFileSync(`${out}/${name}.png`, bytes);
      if (layout.height > size[1]) await resize(...size);
    }
    return layout;
  };
  await resize(1094, 530);
  await theme();
  await click(frame, "open-history");
  await frame.waitForSelector('.history-bar[data-day="2026-12-24"]');
  const values = () => frame.locator(".history-stats dd").allInnerTexts();
  assert.deepEqual(await values(), ["96 项", "23 天"]);
  assert.deepEqual(await frame.locator(".history-stats dt").allInnerTexts(), ["完成事项", "活跃天数"]);
  assert.equal(await frame.locator(".history-bar-value").count(), 0);
  assert.equal(await frame.innerText(".history-change"), "比前 30 天多 16 项");
  assert.equal(await frame.locator(".history-mini,.history-line,.history-ring,.history-secondary,.history-key,.heat-cell").count(), 0);
  const breakdown = value => frame.locator(`#history-breakdown-mode button[data-value="${value}"]`).click();
  const groupBy = value => frame.locator(`#history-mode button[data-value="${value}"]`).click();
  await click(frame, "history-more");
  assert.match(await frame.innerText(".history-secondary"), /4\.2 项.*9 项.*12月24日/s);
  assert.equal(await frame.innerText("#history-more"), "收起统计");
  assert.deepEqual(await frame.locator(".history-key b").allInnerTexts(), ["36", "24", "16", "12", "8"]);
  assert.deepEqual(await frame.locator(".history-share").allInnerTexts(), ["37.5%", "25%", "16.7%", "12.5%", "8.3%"]);
  assert.equal(await frame.locator(".history-track").first().evaluate(n => n.style.getPropertyValue("--share")), "37.5%");
  await breakdown("time");
  assert.equal(await frame.locator(".history-key").count(), 0);
  assert.equal(await frame.locator(".heat-cell").count(), 42);
  assert.equal(await frame.locator(".heat-cell").evaluateAll(nodes => nodes.reduce((sum,n) => sum + Number(n.textContent), 0)), 96);
  await breakdown("distribution");
  await click(frame, "history-more");
  const folded = await frame.locator(".history-extra").evaluate(n => ({ height: n.offsetHeight, inert: n.inert, animations: n.getAnimations().length }));
  assert.deepEqual(folded, { height: 0, inert: true, animations: 0 });
  const bar = frame.locator('.history-bar[data-day="2026-12-24"]');
  await bar.hover();
  assert.match(await frame.innerText(".history-bubble"), /12\/24 · 9 项/);
  await bar.click();
  const wide = await inspect("01-wide");
  assert.ok(wide.plot >= 120 && wide.fill !== "rgba(0, 0, 0, 0)");
  assert.deepEqual(wide.cards.map(c => c[0]), ["history-trend", "history-records"]);
  assert.ok(wide.cards[0][3] > 500 && wide.cards[0][2] === wide.cards[1][2] && wide.cards[0][1] < wide.cards[1][1]);
  assert.equal(await frame.innerText(".history-pages"), "1 / 2");
  await click(frame, "history-next");
  const ids = () => frame.locator(".history-source button").evaluateAll(nodes => nodes.map(n => n.id));
  const before = await ids();
  await click(frame, before[0]);
  await idle(frame);
  await resize(694, 820);
  assert.deepEqual(await ids(), before);
  assert.equal(await focus(frame), before[0]);
  await click(frame, "history-prev");
  const narrow = await inspect("02-narrow");
  assert.ok(narrow.cards[0][2] < narrow.cards[1][2] && narrow.cards[0][3] === narrow.cards[1][3]);
  await resize(1094, 620);
  await theme("zh", true);
  await inspect("06-dark");
  assert.match(await frame.getAttribute("#history-chart", "aria-valuetext"), /2026-12-24/);
  await bar.hover();
  assert.ok(await bar.evaluate(n => n.matches(":hover")));
  assert.match(await frame.innerText(".history-bubble"), /12\/24 · 9 项/);
  await bar.click();
  assert.equal(await frame.getAttribute("#history-chart", "aria-valuenow"), "0");
  await groupBy("week");
  await frame.waitForSelector(".history-bar");
  assert.equal(await frame.locator(".history-bar").count(), 5);
  assert.equal(await frame.locator(".history-bar-value:visible").count(), 5);
  assert.equal(await frame.locator(".history-bar-value").nth(3).innerText(), "30");
  await frame.locator(".history-bar").nth(3).click();
  assert.match(await frame.getAttribute("#history-chart", "aria-valuetext"), /2026-12-21 – 2026-12-27 · 30 项/);
  assert.equal(await frame.locator(".history-bar-value:visible").count(), 5);
  const readout = await frame.evaluate(() => {
    const tip = document.querySelector(".history-bubble").getBoundingClientRect();
    const summary = document.querySelector(".history-summary").getBoundingClientRect();
    const values = [...document.querySelectorAll(".history-bar-value")];
    return { summary: summary.bottom, top: tip.top, bottom: tip.bottom, values: values.map(n => n.getBoundingClientRect().top),
      singleLine: values.every(n => n.clientHeight <= parseFloat(getComputedStyle(n).lineHeight) + 1) };
  });
  assert.ok(readout.singleLine, JSON.stringify(readout));
  assert.ok(readout.top >= readout.summary && Math.min(...readout.values) >= readout.bottom, JSON.stringify(readout));
  assert.deepEqual(await values(), ["96 项", "23 天"]);
  assert.equal(await frame.innerText(".history-change"), "比前 30 天多 16 项");
  await frame.locator("#history-chart").press("Enter");
  assert.ok(await frame.locator(".history-records").evaluate(n => document.activeElement === n));
  assert.ok(await frame.evaluate(() => document.querySelector(".history-filter").getBoundingClientRect().top >=
    document.querySelector(".history-pages").getBoundingClientRect().bottom));
  await click(frame, "history-clear");
  assert.equal(await focus(frame), "history-chart");
  await groupBy("day");
  await click(frame, "history-more");
  await frame.locator(".history-key").nth(1).click();
  assert.equal(await frame.locator("#history-goal").evaluate(n => n.value), "g1");
  await click(frame, "history-more");
  assert.equal(await frame.locator(".history-ring").count(), 0);
  assert.equal(await frame.locator(".history-weekdays > div").count(), 7);
  assert.equal((await values())[0], "24 项");
  await chooseGoal(frame, ":all");
  await click(frame, "history-more");
  await frame.locator(".history-track").first().click();
  assert.equal((await values())[0], "36 项");
  await click(frame, "history-reset-goal");
  assert.equal(await focus(frame), "history-goal");
  assert.equal(await frame.locator("#history-goal").evaluate(node => node.value), ":all");
  assert.ok(await frame.isHidden("#history-reset-goal"));
  assert.deepEqual(await values(), ["96 项", "23 天"]);
  assert.equal(await frame.evaluate(() => mockNt.back()), true);
  // 390×844 device minus the host header/status and bottom navigation.
  await resize(390, 660);
  await theme();
  await click(frame, "open-history");
  await bar.click();
  const mobile = await inspect("03-overview");
  assert.deepEqual(mobile.cards.map(r => r[0]), ["history-trend", "history-records"]);
  assert.ok(mobile.cards[1][2] < 500);
  await click(frame, "history-more");
  await inspect("04-distribution");
  await breakdown("time");
  const hot = frame.locator(".heat-cell").nth(17);
  await hot.click();
  assert.equal(await frame.innerText(".history-heat [role=status]"), await hot.getAttribute("title"));
  await hot.press("ArrowRight");
  assert.equal(await frame.locator(".heat-cell").nth(18).getAttribute("aria-pressed"), "true");
  await click(frame, "history-more");
  await click(frame, "history-view-records");
  assert.ok(await frame.locator(".history-records").evaluate(n => n === document.activeElement && n.getBoundingClientRect().top < innerHeight / 2));
  assert.equal(await frame.locator(".history-source").count(), 8);
  await inspect("05-records");
  await click(frame, "history-forward");
  assert.match(await frame.innerText(".history-filter"), /12月26日/);
  await click(frame, "history-backward");
  await click(frame, "history-next");
  assert.equal(await frame.locator(".history-source").count(), 1);
  const id = (await ids())[0];
  await click(frame, id);
  await idle(frame);
  await frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  await frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await frame.waitForSelector(`#${id}`);
  assert.equal(await focus(frame), id);
  assert.equal(await frame.innerText(".history-pages"), "2 / 2");
  await click(frame, "history-reset");
  assert.equal(await frame.innerText(".history-pages"), "1 / 12");
  for (const [width, height, language, base, size] of [[320, 410, "en", "paper", 20], [360, 490, "zh", "glass", 18], [375, 600, "en", "plain", 16], [414, 630, "zh", "default", 16], [430, 700, "en", "glass", 16], [540, 460, "zh", "plain", 18], [694, 410, "en", "paper", 20], [940, 540, "en", "default", 18]]) {
    await resize(width, height);
    await theme(language, language === "en", base, size);
    await inspect();
    await click(frame, "history-more");
    await inspect();
    await breakdown(await frame.locator(".heat-cell").count() ? "distribution" : "time");
    await inspect();
    await click(frame, "history-more");
  }
  assert.equal(await writes(frame), 0);
});

test("history dense dates stay individually reachable; touch drag, complete legend and refreshed selection", async t => {
  const { frame, page } = await start(t);
  const device = await page.context().newCDPSession(page);
  await device.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await page.setViewportSize({ width: 360, height: 510 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date("2026-12-30T14:30Z"));
  const store = {};
  for (let i = 0; i < 8; i++) store[`goal:g${i}`] = { ...normal, id: `g${i}`, name: i === 6 ? longName : "同名", color: i ? "blue" : "#ffffff" };
  const rows = Array.from({ length: 1211 }, (_, i) => {
    const id = `dense${i}`;
    store[`link:${id}`] = { ...link(id), goalId: `g${i % 8}` };
    return { ...task(id, "done"), done_at: Date.UTC(2026, 11, 30 - (i < 1200 ? i : 15), 3) };
  });
  await seed(frame, store);
  await native(frame, rows);
  await click(frame, "open-history");
  await frame.waitForSelector(".history-bar");
  const chart = frame.locator("#history-chart");
  await chart.scrollIntoViewIfNeeded();
  const bounds = await chart.boundingBox();
  const drag = (type, index) => device.send("Input.dispatchTouchEvent", { type,
    touchPoints: index == null ? [] : [{ x: bounds.x + (index + .5) * bounds.width / 30, y: bounds.y + bounds.height / 2 }] });
  await drag("touchStart", 4);
  await drag("touchMove", 9);
  await drag("touchMove", 14);
  await drag("touchEnd");
  await frame.waitForFunction(() => document.querySelector("#history-chart").getAttribute("aria-valuenow") === "15");
  assert.equal(await chart.getAttribute("aria-valuetext"), "2026-12-15 · 12 项");
  assert.equal(await chart.evaluate(n => getComputedStyle(n).touchAction), "pan-y pinch-zoom");
  await click(frame, "history-view-records");
  await click(frame, "history-next");
  assert.equal(await frame.locator(".history-source").count(), 4);
  await native(frame, rows.slice(0, 1200).concat(rows.slice(1200).map(row => ({ ...row, status: "ready" }))));
  await waitText(frame, ".history-value", "30 项");
  assert.equal(await frame.locator(".history-source").count(), 1);
  assert.equal(await frame.locator(".history-pages").count(), 0);
  assert.equal(await frame.isVisible("#history-chart"), true);
  await chooseRange(frame, "all");
  assert.equal(await chart.getAttribute("aria-valuemax"), "1200");
  assert.ok(await frame.locator(".history-bar").count() < 120);
  await chart.press("End");
  await chart.press("ArrowLeft");
  assert.equal(await chart.getAttribute("aria-valuetext"), "2026-12-29 · 1 项");
  await chart.press("Escape");
  assert.equal(await chart.getAttribute("aria-valuenow"), "0");
  await click(frame, "history-more");
  assert.equal(await frame.locator(".history-key").count(), 5);
  const other = frame.locator(".history-key").last();
  assert.equal(await other.locator("bdi").innerText(), "其他");
  assert.equal(await other.locator("b").innerText(), "600");
  await other.click();
  assert.equal(await frame.locator(".history-key").count(), 8);
  assert.equal(new Set(await frame.locator(".history-key bdi").allInnerTexts()).size, 8);
  assert.ok(await frame.locator(".history-breakdown").evaluate(n => n.scrollWidth <= n.clientWidth + 1));
  await frame.locator(".history-key").first().click();
  assert.equal(await frame.locator("#history-goal").evaluate(n => n.value), "g0");
  await click(frame, "history-more");
  assert.equal(await frame.locator(".history-weekdays").count(), 1);
  assert.ok(await frame.locator(".history-weekdays i").evaluateAll(nodes => nodes.some(n => n.offsetHeight > 0)));
  assert.equal(await writes(frame), 0);
});

test("goal date fields use the wheel picker, clamp days and treat cancel and Escape as no-op", async t => {
  const host = await start(t);
  const form = await open(host);
  await editorContract(form);
  await form.fill("#name", "滚轮日期");
  await chooseDate(form, "start", "2027-01-31");
  await chooseDate(form, "due", "2027-05-01");
  const wheel = index => form.locator(".date-picker-wheel").nth(index);
  const setWheel = (index, value) => wheel(index).evaluate((node, value) => {
    node.value = value;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await click(form, "pick-start");
  await form.waitForSelector(".date-picker-viewport:not(.measuring)");
  await form.locator(".date-picker-sheet").evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
  const sheet = await form.evaluate(() => {
    const overlay = document.querySelector(".date-picker-overlay");
    const node = document.querySelector(".date-picker-sheet");
    const rect = node.getBoundingClientRect();
    const css = getComputedStyle(node);
    return {
      overlayBg: getComputedStyle(overlay).backgroundColor,
      bg: css.backgroundColor, radius: css.borderTopLeftRadius,
      width: Math.round(rect.width), bottom: Math.round(rect.bottom),
      viewport: innerWidth, viewportHeight: innerHeight,
      layout: overlay.dataset.layout,
      wheels: document.querySelectorAll(".date-picker-wheel").length,
      focused: node === document.activeElement,
    };
  });
  assert.notEqual(sheet.overlayBg, "rgba(0, 0, 0, 0)");
  assert.notEqual(sheet.bg, "rgba(0, 0, 0, 0)");
  assert.notEqual(sheet.radius, "0px");
  assert.equal(sheet.layout, "narrow");
  assert.equal(sheet.width, sheet.viewport);
  assert.equal(sheet.bottom, sheet.viewportHeight);
  assert.equal(sheet.wheels, 3);
  assert.equal(sheet.focused, true);
  assert.equal(await form.locator(".date-picker-wheel").count(), 3);
  await setWheel(0, "2028");
  await setWheel(1, "2");
  assert.equal(await wheel(2).evaluate(node => node.value), "29");
  await setWheel(2, "28");
  await form.locator(".date-picker-confirm").click();
  await form.waitForSelector(".date-picker-overlay", { state: "detached" });
  assert.equal(await dayText(form, "start"), dayLabel("2028-02-28"));
  const afterConfirm = await form.evaluate(() => ({
    tag: document.activeElement?.tagName,
    id: document.activeElement?.id,
    editable: document.activeElement?.matches("input, textarea"),
  }));
  assert.equal(afterConfirm.tag, "BUTTON");
  assert.equal(afterConfirm.id, "pick-start");
  assert.equal(afterConfirm.editable, false);
  await click(form, "pick-due");
  await form.waitForSelector(".date-picker-sheet");
  await form.locator(".date-picker-sheet").press("Escape");
  await form.waitForSelector(".date-picker-overlay", { state: "detached" });
  assert.equal(await dayText(form, "due"), dayLabel("2027-05-01"));
  await form.evaluate(() => mockNt.setContext({ language: "en" }));
  assert.equal(await dayText(form, "start"), dayLabel("2028-02-28", "en"));
  assert.equal(await dayText(form, "due"), dayLabel("2027-05-01", "en"));
  await click(form, "pick-due");
  await form.waitForSelector(".date-picker-sheet");
  assert.equal(await form.innerText(".date-picker-title"), "Choose due date");
  assert.equal(await form.locator(".date-picker-wheel").count(), 3);
  await form.locator(".date-picker-cancel").click();
  await form.waitForSelector(".date-picker-overlay", { state: "detached" });
  await form.locator(".field-row:has(#start) .field-main").click();
  await form.waitForSelector(".date-picker-sheet");
  await form.locator(".date-picker-sheet").press("Escape");
  await form.waitForSelector(".date-picker-overlay", { state: "detached" });
});

test("date dialog Back closes only the picker in goal and task dialogs", async t => {
  const host = await start(t);
  const form = await open(host);
  await form.fill("#name", "返回测试");
  const before = await dayText(form, "start");
  await click(form, "pick-start");
  await form.waitForSelector(".date-picker-viewport:not(.measuring)");
  assert.equal(await form.evaluate(() => mockNt.listeners.back), 1);
  await form.evaluate(() => mockNt.back());
  await form.waitForSelector(".date-picker-overlay", { state: "detached" });
  assert.equal(await form.evaluate(() => mockNt.listeners.back), 0);
  assert.equal(await form.locator("#fields").isVisible(), true);
  assert.equal(await dayText(form, "start"), before);
  await click(form, "pick-start");
  await form.waitForSelector(".date-picker-sheet");
  await form.locator(".date-picker-sheet").press("Escape");
  await form.waitForSelector(".date-picker-overlay", { state: "detached" });
  assert.equal(await form.evaluate(() => mockNt.listeners.back), 0);
  await click(form, "cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);

  await seed(host.frame, { "goal:g": normal });
  await click(host.frame, "goal-g");
  await click(host.frame, "linked-create");
  const create = await host.openCreate();
  await create.waitForSelector("#create-submit");
  assert.equal(await create.locator("#task-start").evaluate(node => node.tagName), "SPAN");
  assert.equal(await create.locator(".date-row input, .row-end").count(), 0);
  await click(create, "pick-due");
  await create.waitForSelector(".date-picker-viewport:not(.measuring)");
  assert.equal(await create.evaluate(() => mockNt.listeners.back), 1);
  await create.evaluate(() => mockNt.back());
  await create.waitForSelector(".date-picker-overlay", { state: "detached" });
  assert.equal(await create.evaluate(() => mockNt.listeners.back), 0);
  assert.equal(await create.locator("#create-submit").isVisible(), true);
  await click(create, "create-cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);
});

test("new task dialog drops its duplicate title and picks the due date with the wheel", async t => {
  const host = await start(t);
  await seed(host.frame, { "goal:g": normal });
  await click(host.frame, "goal-g");
  await click(host.frame, "linked-create");
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  assert.equal(await form.locator("h1").count(), 0);
  await click(form, "pick-due");
  await form.waitForSelector(".date-picker-sheet");
  const wheels = form.locator(".date-picker-wheel");
  const setWheel = (index, value) => wheels.nth(index).evaluate((node, value) => {
    node.value = value;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await setWheel(0, "2027");
  await setWheel(1, "12");
  await setWheel(2, "31");
  await form.locator(".date-picker-confirm").click();
  await form.waitForSelector(".date-picker-overlay", { state: "detached" });
  assert.equal(await dayText(form, "task-due"), dayLabel("2027-12-31"));
  assert.equal(await form.locator("#clear-due,#clear-start").count(), 0);
  assert.equal(await form.locator("#task-due").evaluate(node => node.tagName), "SPAN");
  assert.equal(await form.locator("#pick-due button, .row-end").count(), 0);
});

test("short editor validates the date range, keeps bilingual labels and saves with Enter", async t => {
  const host = await start(t);
  await host.page.setViewportSize({ width: 320, height: 180 });
  const form = await open(host);
  await editorContract(form);
  await form.fill("#name", "短屏目标");
  await chooseDate(form, "start", "2027-01-10");
  await chooseDate(form, "due", "2027-01-06");
  await click(form, "save");
  assert.equal(await focus(form), "pick-due");
  assert.equal(await form.innerText("#error"), "截止日期不能早于开始日期。");
  await chooseDate(form, "due", "2027-01-11");
  await form.evaluate(() => mockNt.setContext({ language: "en" }));
  await editorContract(form, "en");
  assert.equal(await form.locator("#name").evaluate(node => getComputedStyle(node).fontSize), "20px");
  assert.equal(await form.locator(".hero-tile").evaluate(node => node.offsetWidth), 52);
  assert.deepEqual(await form.locator("#fields .field-label").evaluateAll(nodes => nodes.map(node => node.scrollWidth > node.clientWidth + 1)), [false, false, false]);
  assert.equal(await form.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await form.press("#name", "Enter");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await idle(host.frame);
  const [saved] = Object.values(await snapshot(host.frame));
  assert.deepEqual([saved.version, saved.name, saved.start, saved.due], [3, "短屏目标", "2027-01-10", "2027-01-11"]);
  assert.equal(await host.frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("goal dates default for new goals and stay required when editing legacy goals", async t => {
  const host = await start(t);
  const form = await open(host);
  await editorContract(form);
  await form.fill("#name", "默认日期");
  await saveForm(host, form);
  const { today } = await localDays(host.frame);
  const [created] = Object.values(await snapshot(host.frame));
  assert.equal(created.start, today);
  assert.notEqual(created.due, "");
  assert.ok(created.due > created.start);

  const legacy = createGoal("legacy", { name: "旧目标", description: "", start: null, due: null, color: null }, 110);
  await seed(host.frame, { "goal:legacy": legacy });
  await host.frame.waitForSelector("#goal-legacy");
  await click(host.frame, "goal-legacy");
  const edit = await open(host, "edit");
  assert.equal(await dayText(edit, "start"), "");
  assert.equal(await dayText(edit, "due"), "");
  assert.equal(await edit.locator("#start").getAttribute("data-placeholder"), "请选择日期");
  assert.equal(await edit.locator("#start").evaluate(node => getComputedStyle(node).fontSize), "14px");
  await click(edit, "save");
  assert.equal(await focus(edit), "pick-start");
  assert.equal(await edit.innerText("#error"), "请选择开始日期。");
  await chooseDate(edit, "start", "2027-01-10");
  await click(edit, "save");
  assert.equal(await focus(edit), "pick-due");
  assert.equal(await edit.innerText("#error"), "请选择截止日期。");
  await chooseDate(edit, "due", "2027-01-09");
  await click(edit, "save");
  assert.equal(await focus(edit), "pick-due");
  assert.equal(await edit.innerText("#error"), "截止日期不能早于开始日期。");
  await chooseDate(edit, "due", "2027-01-11");
  await saveForm(host, edit);
  const saved = (await snapshot(host.frame))["goal:legacy"];
  assert.deepEqual([saved.start, saved.due], ["2027-01-10", "2027-01-11"]);
});

test("date rows are one button: the arrow has no separate highlight or focus ring", async t => {
  const host = await start(t);
  await host.page.setViewportSize({ width: 390, height: 844 });
  const form = await open(host);
  const row = await form.locator("#pick-start").evaluate(node => ({
    tag: node.tagName,
    button: node.matches("button.field-row"),
    nested: node.querySelectorAll("button").length,
    arrow: node.querySelectorAll(":scope > nt-icon[name=chevron-right]").length,
  }));
  assert.deepEqual(row, { tag: "BUTTON", button: true, nested: 0, arrow: 1 });
  const box = await form.locator("#pick-start").boundingBox();
  assert.ok(box);
  await host.page.mouse.move(box.x + box.width - 18, box.y + box.height / 2);
  await host.page.mouse.down();
  await form.waitForFunction(() => {
    const row = document.querySelector("#pick-start");
    return row && getComputedStyle(row, "::after").opacity === "1";
  }, null, { timeout: 2000 });
  const pressed = await form.evaluate(() => {
    const row = document.querySelector("#pick-start");
    return { press: getComputedStyle(row, "::after").opacity, outline: getComputedStyle(row).outlineStyle };
  });
  await host.page.mouse.up();
  await form.waitForSelector(".date-picker-overlay");
  assert.equal(pressed.press, "1");
  assert.equal(pressed.outline, "none");
  await form.locator(".date-picker-cancel").click();
  await form.waitForSelector(".date-picker-overlay", { state: "detached" });
  const after = await form.evaluate(() => ({
    id: document.activeElement?.id,
    focusVisible: document.querySelector("#pick-start")?.matches(":focus-visible"),
  }));
  assert.equal(after.id, "pick-start");
  assert.equal(after.focusVisible, false);
});

test("new task dates default to today and tomorrow; goal due today stays today", async t => {
  const host = await start(t);
  const { today, next } = await localDays(host.frame);
  const sameDay = createGoal("same", { name: "当天目标", description: "", start: today, due: today, color: null }, 101);
  await seed(host.frame, { "goal:same": sameDay });
  await host.frame.waitForSelector("#goal-same");
  await click(host.frame, "goal-same");
  await click(host.frame, "linked-create");
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  assert.equal(await dayText(form, "task-start"), dayLabel(today));
  assert.equal(await dayText(form, "task-due"), dayLabel(today));
  await click(form, "create-cancel");
  await host.page.waitForFunction(() => !window.mockHost.editor);

  await seed(host.frame, { "goal:g": normal });
  await host.frame.waitForSelector("#goal-g");
  await click(host.frame, "goal-g");
  await click(host.frame, "linked-create");
  const plain = await host.openCreate();
  await plain.waitForSelector("#create-submit");
  assert.equal(await dayText(plain, "task-start"), dayLabel(today));
  assert.equal(await dayText(plain, "task-due"), dayLabel(next));
  assert.equal(await plain.locator("#use-goal-dates").evaluate(node => node.tagName), "NT-SWITCH");
  assert.equal(await plain.locator("#use-goal-dates").evaluate(node => node.hasAttribute("disabled")), true);
  assert.equal(await plain.locator("#use-goal-dates").evaluate(node => node.closest(".field-row").classList.contains("is-static")), true);
});

test("new task starts in the root folder and submits without a folder_id", async t => {
  const host = await start(t);
  const { frame } = host;
  await seed(frame, { "goal:g": normal });
  await click(frame, "goal-g");
  await click(frame, "linked-create");
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  assert.equal((await form.locator("#task-folder").textContent()).trim(), "根目录");
  assert.equal(await form.locator("#task-folder").evaluate(node => node.classList.contains("muted")), false);
  assert.equal(await form.locator("#clear-folder").isHidden(), true);
  assert.equal(await form.locator("#pick-folder").getAttribute("aria-label"), "选择文件夹");
  const layout = await form.evaluate(() => {
    const card = document.querySelector("#folder-fields");
    const pick = document.querySelector("#pick-folder");
    const clear = document.querySelector("#clear-folder");
    return {
      cardPosition: getComputedStyle(card).position,
      cardRadius: getComputedStyle(card).borderRadius,
      rowTag: pick.tagName, rowRadius: getComputedStyle(pick).borderRadius,
      clearTag: clear.tagName, clearParent: clear.parentElement?.id,
      nested: pick.querySelectorAll("button").length,
    };
  });
  assert.deepEqual(layout, { cardPosition: "relative", cardRadius: "16px", rowTag: "BUTTON",
    rowRadius: "0px", clearTag: "BUTTON", clearParent: "folder-fields", nested: 0 });

  // Cancelling the unchanged host picker keeps the default root.
  const picks = await form.evaluate(() => mockNt.folderPicks());
  await form.evaluate(() => mockNt.pickFolder(null));
  await click(form, "pick-folder");
  await form.waitForFunction(before => mockNt.folderPicks() > before, picks);
  await form.evaluate(() => new Promise(resolve => setTimeout(resolve, 20)));
  assert.equal((await form.locator("#task-folder").textContent()).trim(), "根目录");
  assert.equal(await form.locator("#clear-folder").isHidden(), true);

  await form.fill("#task-title", "根目录事项");
  await click(form, "create-submit");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  const [[op]] = await frame.evaluate(() => mockNt.applied());
  assert.equal("folder_id" in op, false);
  assert.equal(op.title, "根目录事项");
  await idle(frame);
  assert.equal(await frame.getAttribute("#tasks-allTasks", "aria-pressed"), "true");
  await waitText(frame, `#open-${op.id}`, op.title);
  const keys = Object.keys(await snapshot(frame));
  assert.ok(keys.includes("link:" + op.id));
  assert.equal(keys.some(key => key.startsWith("create:")), false);
});

test("new task shows settled rows and keeps the verified folder during slow reads", async t => {
  const host = await start(t);
  const { frame, page } = host;
  const library = { id: "library", name: "图书馆", parent_id: null };
  const study = { id: "study", name: "自习室", parent_id: null };
  await seed(frame, { "goal:g": normal });
  await frame.evaluate(rows => mockNt.folders(rows), [library, study]);
  await click(frame, "goal-g");
  await page.evaluate(() => mockHost.holdNextDialogRead("get"));
  await click(frame, "linked-create");
  const form = await host.openCreate();
  const held = () => page.waitForFunction(() => mockHost.dialogReadHeld);
  const release = () => page.evaluate(() => mockHost.releaseDialogRead());
  const holdData = () => page.evaluate(() => mockHost.holdNextDialogRead("data"));
  await held();
  assert.equal(await form.isVisible("#create-loading"), true);
  assert.equal(await form.isVisible("#create-cancel"), true);
  for (const row of ["#pick-folder", "#pick-start", "#pick-due", "#create-error"]) assert.equal(await form.isVisible(row), false);
  await release();
  await form.waitForSelector("#create-submit");
  await form.fill("#task-title", "写读书笔记");
  const row = () => form.evaluate(() => ({ name: document.querySelector("#task-folder").textContent,
    clear: !document.querySelector("#clear-folder").hidden, top: document.querySelector("#folder-fields").offsetTop }));
  const root = await row();
  await form.evaluate(() => mockNt.pickFolder("library"));
  await holdData();
  await click(form, "pick-folder");
  await held();
  assert.deepEqual(await row(), root);
  assert.equal(await form.locator("#create-submit").getAttribute("disabled"), "");
  await form.press("#task-title", "Enter");
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
  await release();
  await waitText(form, "#task-folder", library.name);
  const chosen = { ...root, name: library.name, clear: true };
  assert.deepEqual(await row(), chosen);

  // Reselecting the original folder wins even when the other reply arrives last.
  await holdData();
  await form.evaluate(() => mockNt.pickFolder("study"));
  await click(form, "pick-folder");
  await held();
  assert.deepEqual(await row(), chosen);
  await form.evaluate(() => mockNt.pickFolder("library"));
  await click(form, "pick-folder");
  await form.waitForSelector("#create-submit:not([disabled])");
  await release();
  await form.evaluate(() => mockNt.snapshot());
  assert.deepEqual(await row(), chosen);

  // Keep the previous label while checking the new name; ignore a stale reply after clearing.
  await holdData();
  await form.evaluate(folder => mockNt.folders([folder]), { ...library, name: "新馆" });
  await held();
  assert.deepEqual(await row(), chosen);
  await release();
  await waitText(form, "#task-folder", "新馆");
  await holdData();
  await form.evaluate(() => mockNt.prefs({}));
  await held();
  await click(form, "clear-folder");
  await release();
  await form.evaluate(() => mockNt.snapshot());
  assert.deepEqual(await row(), root);

  // A newer permissions event supersedes even an in-flight first choice.
  await holdData();
  await form.evaluate(() => mockNt.pickFolder("library"));
  await click(form, "pick-folder");
  await held();
  await form.evaluate(folder => mockNt.folders([folder]), { ...library, plugin: { access: "view" } });
  await waitText(form, "#create-error", "不可写");
  await release();
  await form.evaluate(() => mockNt.snapshot());
  assert.deepEqual(await row(), root);
  assert.equal(await form.inputValue("#task-title"), "写读书笔记");
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);
  assert.equal(await writes(frame), 0);
});

test("a chosen folder shows a clear button that restores the root default", async t => {
  const host = await start(t);
  const { frame } = host;
  await seed(frame, { "goal:g": normal, "link:a": link("a") });
  await native(frame, [task("a", "done")]);
  await frame.evaluate(() => mockNt.folders([{ id: "library", name: "图书馆", parent_id: null }]));
  await click(frame, "goal-g");
  await click(frame, "tasks-ended");
  await click(frame, "linked-create");
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  await form.fill("#task-title", "图书馆事项");

  let picks = await form.evaluate(() => mockNt.folderPicks());
  await form.evaluate(() => mockNt.pickFolder("library"));
  await click(form, "pick-folder");
  await form.waitForFunction(before => mockNt.folderPicks() > before, picks);
  await waitText(form, "#task-folder", "图书馆");
  assert.equal(await form.locator("#clear-folder").isVisible(), true);
  assert.equal(await form.locator("#clear-folder").getAttribute("aria-label"), "清除所选文件夹，恢复为根目录");
  assert.equal(await form.locator("#pick-folder").getAttribute("aria-label"), "重新选择文件夹");
  assert.equal(await form.locator("#folder-fields").evaluate(node => node.classList.contains("has-folder")), true);

  const geometry = await form.evaluate(() => {
    const value = document.querySelector("#task-folder").getBoundingClientRect();
    const clear = document.querySelector("#clear-folder").getBoundingClientRect();
    const arrow = document.querySelector("#pick-folder > nt-icon[name=chevron-right]").getBoundingClientRect();
    const card = document.querySelector("#folder-fields").getBoundingClientRect();
    return {
      clear: [Math.round(clear.left), Math.round(clear.right)],
      arrow: [Math.round(arrow.left), Math.round(arrow.right)],
      inside: clear.left >= card.left && clear.right <= card.right && clear.top >= card.top && clear.bottom <= card.bottom,
      hit: [Math.round(clear.width), Math.round(clear.height)],
      overlapValue: Math.round(value.right) > Math.round(clear.left),
    };
  });
  assert.equal(geometry.inside, true);
  assert.deepEqual(geometry.hit, [44, 44]);
  assert.equal(geometry.overlapValue, false);
  assert.ok(geometry.clear[1] <= geometry.arrow[0] - 2);

  // Hovering and pressing the clear target does not light the whole row.
  const box = await form.locator("#clear-folder").boundingBox();
  assert.ok(box);
  await host.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await form.waitForFunction(() => {
    const clear = getComputedStyle(document.querySelector("#clear-folder")).backgroundColor;
    return clear !== "rgba(0, 0, 0, 0)" &&
      getComputedStyle(document.querySelector("#pick-folder"), "::after").opacity === "0";
  });
  const hover = await form.evaluate(() => ({
    row: getComputedStyle(document.querySelector("#pick-folder"), "::after").opacity,
    clear: getComputedStyle(document.querySelector("#clear-folder")).backgroundColor,
  }));
  assert.equal(hover.row, "0");
  assert.notEqual(hover.clear, "rgba(0, 0, 0, 0)");
  await host.page.mouse.down();
  const pressed = await form.evaluate(() => ({
    row: getComputedStyle(document.querySelector("#pick-folder"), "::after").opacity,
    clear: getComputedStyle(document.querySelector("#clear-folder")).backgroundColor,
  }));
  await host.page.mouse.up();
  assert.equal(pressed.row, "0");
  assert.notEqual(pressed.clear, "rgba(0, 0, 0, 0)");

  await form.waitForFunction(() => document.querySelector("#task-folder").textContent.trim() === "根目录");
  assert.equal(await form.locator("#clear-folder").isHidden(), true);
  assert.equal(await form.locator("#pick-folder").getAttribute("aria-label"), "选择文件夹");
  assert.equal(await form.locator("#folder-fields").evaluate(node => node.classList.contains("has-folder")), false);
  assert.equal(await form.evaluate(() => document.activeElement?.id), "pick-folder");
  assert.equal(await form.locator("#task-folder").evaluate(node => node.classList.contains("muted")), false);
  assert.deepEqual(await frame.evaluate(() => mockNt.applied()), []);

  // Choosing again and then cancelling the host picker keeps the chosen folder.
  picks = await form.evaluate(() => mockNt.folderPicks());
  await form.evaluate(() => mockNt.pickFolder("library"));
  await click(form, "pick-folder");
  await form.waitForFunction(before => mockNt.folderPicks() > before, picks);
  await waitText(form, "#task-folder", "图书馆");
  picks = await form.evaluate(() => mockNt.folderPicks());
  await form.evaluate(() => mockNt.pickFolder(null));
  await click(form, "pick-folder");
  await form.waitForFunction(before => mockNt.folderPicks() > before, picks);
  await form.evaluate(() => new Promise(resolve => setTimeout(resolve, 20)));
  assert.equal((await form.locator("#task-folder").textContent()).trim(), "图书馆");
  assert.equal(await form.locator("#clear-folder").isVisible(), true);

  await click(form, "create-submit");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  const [[op]] = await frame.evaluate(() => mockNt.applied());
  assert.equal(op.folder_id, "library");
  assert.equal(op.title, "图书馆事项");
  await idle(frame);
  assert.equal(await frame.getAttribute("#tasks-ended", "aria-pressed"), "true");
  assert.equal(await frame.innerText("#tasks-doable .filter-count"), "1");
  await click(frame, "tasks-doable");
  await waitText(frame, `#open-${op.id}`, op.title);
});

test("the use goal dates switch fills and locks both dates, then restores the draft", async t => {
  const host = await start(t);
  const dated = createGoal("d", { name: "阶段目标", description: "", start: "2032-01-01", due: "2032-02-29", color: null }, 102);
  await seed(host.frame, { "goal:d": dated });
  await host.frame.waitForSelector("#goal-d");
  await click(host.frame, "goal-d");
  await click(host.frame, "linked-create");
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  assert.equal(await form.locator("#use-goal-dates").evaluate(node => node.hasAttribute("disabled")), false);
  await chooseDate(form, "task-start", "2029-05-05");
  await chooseDate(form, "task-due", "2029-05-10");
  await form.locator("#use-goal-dates").click();
  assert.equal(await dayText(form, "task-start"), dayLabel("2032-01-01"));
  assert.equal(await dayText(form, "task-due"), dayLabel("2032-02-29"));
  assert.equal(await form.locator("#task-start").getAttribute("aria-disabled"), "true");
  assert.equal(await form.locator("#task-due").getAttribute("aria-disabled"), "true");
  assert.equal(await form.locator("#pick-start").isDisabled(), true);
  assert.equal(await form.locator("#pick-due").isDisabled(), true);
  assert.equal(await form.locator(".field-row.is-locked").count(), 2);
  await form.locator("#use-goal-dates").click();
  assert.equal(await dayText(form, "task-start"), dayLabel("2029-05-05"));
  assert.equal(await dayText(form, "task-due"), dayLabel("2029-05-10"));
  assert.equal(await form.locator("#task-start").getAttribute("aria-disabled"), null);
  assert.equal(await form.locator("#pick-start").isDisabled(), false);
  assert.equal(await form.locator(".field-row.is-locked").count(), 0);

  // Only the switch itself toggles; the row and its label stay inert.
  await form.locator("#goal-dates-label").click();
  await form.locator("#goal-dates-row").click({ position: { x: 24, y: 26 } });
  assert.equal(await form.locator("#use-goal-dates").evaluate(node => node.checked), false);
  assert.equal(await dayText(form, "task-start"), dayLabel("2029-05-05"));
  assert.equal(await dayText(form, "task-due"), dayLabel("2029-05-10"));
  assert.equal(await form.locator("#pick-start").isDisabled(), false);
  assert.equal(await form.locator("#pick-due").isDisabled(), false);
});

test("a goal missing a date leaves the switch disabled without extra copy", async t => {
  const host = await start(t);
  const undated = createGoal("u", { name: "旧目标", description: "", start: null, due: "2032-02-29", color: null }, 103);
  await seed(host.frame, { "goal:u": undated });
  await host.frame.waitForSelector("#goal-u");
  await click(host.frame, "goal-u");
  await click(host.frame, "linked-create");
  const form = await host.openCreate();
  await form.waitForSelector("#create-submit");
  assert.equal(await form.locator("#use-goal-dates").evaluate(node => node.hasAttribute("disabled")), true);
  assert.equal(await form.locator("#goal-dates-hint").count(), 0);
  await form.locator("#goal-dates-label").click();
  assert.equal(await form.locator("#use-goal-dates").evaluate(node => node.checked), false);
  assert.equal(await form.locator("#use-goal-dates").evaluate(node => node.hasAttribute("disabled")), true);
  const { today } = await localDays(form);
  assert.equal(await dayText(form, "task-start"), dayLabel(today));
  assert.equal(await form.locator("#pick-start").isDisabled(), false);
  assert.equal(await form.locator("#pick-due").isDisabled(), false);
});

test("control-only rows leave the press feedback to their host controls", async t => {
  const host = await start(t);
  await host.page.setViewportSize({ width: 390, height: 844 });
  const form = await open(host);
  await form.waitForSelector("#pace");
  const label = await form.locator("#pace-label").boundingBox();
  assert.ok(label);
  await host.page.mouse.move(label.x + 24, label.y + label.height / 2);
  await host.page.mouse.down();
  const labelPress = await form.evaluate(() => {
    const row = document.querySelector("#pace").closest(".field-row");
    return { opacity: getComputedStyle(row, "::after").opacity, staticRow: row.classList.contains("is-static") };
  });
  await host.page.mouse.up();
  assert.equal(labelPress.staticRow, true);
  assert.equal(labelPress.opacity, "0");

  const segmented = await form.locator("#pace").boundingBox();
  assert.ok(segmented);
  await host.page.mouse.move(segmented.x + segmented.width - 24, segmented.y + segmented.height / 2);
  await host.page.mouse.down();
  const controlPress = await form.evaluate(() => {
    const row = document.querySelector("#pace").closest(".field-row");
    return getComputedStyle(row, "::after").opacity;
  });
  await host.page.mouse.up();
  assert.equal(controlPress, "0");
});

test("link dialog directs users without goals to the localized plugin entry", async t => {
  const host = await start(t);
  await native(host.frame, [task("a")]);
  const form = await host.openMenu("a");
  await waitText(form, "#link-notice", `请前往「${manifest.name.zh}」`);
  assert.equal(await form.innerText("#link-notice"), `没有可关联的目标。请前往「${manifest.name.zh}」新建目标或重开已达成的目标。`);
  await form.evaluate(() => mockNt.setContext({ language: "en" }));
  await waitText(form, "#link-notice", `In ${manifest.name.en},`);
  assert.equal(await form.innerText("#link-notice"), `No goals available. In ${manifest.name.en}, create a goal or reopen a completed goal.`);
  assert.equal(await writes(host.frame), 0);
});

test("link dialog keeps its title and focus on refresh but clears inaccessible tasks", async t => {
  const host = await start(t);
  const { frame, page } = host;
  await seed(frame, { "goal:g": normal, "link:a": link("a") });
  await native(frame, [task("a")]);
  const form = await host.openMenu("a");
  await waitText(form, "#link-task", "原生-a");
  await form.focus("#link-goal");
  const y = await form.locator("#link-fields").evaluate(node => node.offsetTop);
  await page.evaluate(() => mockHost.holdNextDialogRead("data"));
  await native(frame, [{ ...task("a"), title: "已更新" }]);
  await page.waitForFunction(() => mockHost.dialogReadHeld);
  assert.equal(await form.innerText("#link-task"), "原生-a");
  assert.equal(await form.isVisible("#link-task"), true);
  assert.equal(await form.locator("#link-fields").evaluate(node => node.offsetTop), y);
  assert.equal(await form.getAttribute("#link-save", "disabled"), null);
  await page.evaluate(() => mockHost.releaseDialogRead());
  await waitText(form, "#link-task", "已更新");
  assert.equal(await focus(form), "link-goal");
  await page.evaluate(() => mockHost.holdNextDialogRead("data"));
  await native(frame, [], true);
  await page.waitForFunction(() => mockHost.dialogReadHeld);
  await click(form, "link-save");
  await page.evaluate(() => mockHost.releaseDialogRead());
  await waitText(form, "#link-notice", "无法查看");
  assert.equal(await form.textContent("#link-task"), "");
  assert.equal(await form.isVisible("#link-help"), false);
  assert.equal(await form.isVisible("#link-save"), false);
  assert.equal(await writes(frame), 0);
});

test("link dialog picks a goal with the shared row and host menu, including error recovery", async t => {
  const host = await start(t);
  const second = createGoal("h", { name: "第二个目标", description: "", start: "2027-01-01", due: "2027-02-01", color: null }, 103);
  await seed(host.frame, { "goal:g": normal, "goal:h": second });
  await native(host.frame, [task("a")]);
  const form = await host.openMenu("a");
  await form.waitForSelector("#link-goal");
  assert.equal(await form.locator("#link-goal").evaluate(node => node.tagName), "BUTTON");
  assert.equal(await form.locator("#link-goal.field-row").count(), 1);
  assert.equal(await form.locator("#link-goal nt-icon[name=chevron-right]").count(), 1);
  assert.equal(await form.innerText("#link-goal-name"), "选择目标");
  await form.evaluate(() => mockNt.failNext("choose", "forbidden"));
  await click(form, "link-goal");
  await waitText(form, "#link-error", "无法访问插件数据");
  await form.evaluate(() => mockNt.choose("h"));
  await click(form, "link-goal");
  await waitText(form, "#link-goal-name", "第二个目标");
  assert.equal(await form.locator("#link-preview,#next-link,#link-result,#link-role").count(), 0);
  assert.doesNotMatch(await form.innerText("body"), /保存后归属|Link after saving/);
  const expected = [{ value: "g", label: "阅读计划" }, { value: "h", label: "第二个目标" }];
  assert.deepEqual(await form.evaluate(() => mockNt.choiceCalls()), [{ options: expected, at: "link-goal" }]);
  await click(form, "link-save");
  await host.page.waitForFunction(() => !window.mockHost.editor);
  await host.frame.waitForSelector("#goal-h");
  await click(host.frame, "goal-h");
  await waitScore(host.frame, "0%");
  assert.equal((await snapshot(host.frame))["link:a"].goalId, "h");
});

test("background deadline marks remain read-only for task goals", async t => {
  const host = await start(t);
  const due = task("a", "ready", { date: "2028-02-29" });
  await seed(host.frame, { "goal:g": { ...normal, due: "2028-02-29" }, "link:a": link("a") });
  await native(host.frame, [due]);
  await host.openBackground();
  await host.page.waitForFunction(() => mockHost.marks.size >= 1);
  assert.equal(await writes(host.frame), 0);
});
