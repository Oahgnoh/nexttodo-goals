import { chromium } from "playwright-core";
import { installMockNt } from "./mock-nt.ts";

// Runs in the parent document. The plugin frames have opaque origins and share
// neither globals nor DOM. Storage and dialog results cross by structured clone.
function installHost({ html, editorHtml, linkHtml, createHtml, entryHtml, panelHtml, detailHtml, backgroundHtml, weightsHtml, templateHtml, folderHtml, doneHtml, reviewHtml, inject }) {
  const store = new Map();
  const failures = new Map(), attempts = [], usedIds = new Set();
  let writes = 0, main, editor, detail, done, background, finishDialog;
  let tasks = [], dependencies = [], completions = [], denied = false, pickedTask = null;
  let folders = [], shares = [], writable = true, pickedFolder = null;
  let prefs = {};
  const badges = new Map(), badgeBatches = [], goes = [], backgroundCalls = [];
  const marks = new Map(), markBatches = [];
  const cards = new Map(), cardWrites = [];
  let context = { id: "goals", place: "page", user: "me", language: "zh", layout: "narrow", theme: { base: "default", dark: false } };

  function mount(source, initial, name = initial.id ?? "background") {
    const frame = document.createElement("iframe");
    frame.name = name;
    frame.sandbox.add("allow-scripts");
    frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
    if (initial.place === "background") frame.style.display = "none";
    const args = JSON.stringify(initial).replaceAll("<", "\\u003c");
    const bootstrap = `<script>(${inject})(${args},${writes})</script>`;
    frame.srcdoc = source.replace(/<head\b[^>]*>/i, head => head + bootstrap);
    const loaded = new Promise(resolve => frame.addEventListener("load", () => resolve(), { once: true }));
    document.body.append(frame);
    return { frame, loaded, task: initial.task };
  }
  function closeEditor(result = null) {
    if (!editor) return;
    editor.frame.remove();
    editor = undefined;
    finishDialog?.(result); // A task menu was opened by the host, not by a dialog caller.
    finishDialog = undefined;
  }
  function broadcast(message) {
    for (const view of [main, editor, detail, done]) view?.frame.contentWindow.postMessage(message, "*");
  }
  function notify() {
    broadcast({ event: "data", writes });
  }
  // Simulate just the S05 write contract. Fixture changes never authorize other operations.
  function createTask(ops) {
    if (!Array.isArray(ops) || ops.length !== 1 || ops[0]?.op !== "task.create") return "forbidden";
    const op = ops[0];
    if (Object.keys(op).some(k => !["op", "id", "title", "folder_id", "due"].includes(k)) ||
        ![op.id, op.title, op.folder_id].every(value => typeof value === "string" && value.trim())) return "invalid";
    if ("due" in op) {
      const date = op.due?.date;
      if (typeof date !== "string" || Object.keys(op.due).length !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return "invalid";
    }
    if (denied || !writable) return "forbidden";
    if (usedIds.has(op.id)) return "conflict";
    const seen = new Set();
    for (let id = op.folder_id; id != null;) {
      if (seen.has(id)) return "conflict";
      seen.add(id);
      const folder = folders.find(row => row.id === id);
      if (!folder) return "not_found";
      if (folder.archived_at != null || (folder.plugin && folder.plugin.access !== "edit")) return "forbidden";
      const share = shares.find(row => row.folder_id === id);
      if (share && share.owner !== context.user &&
          (!share.members?.includes(context.user) || share.viewers?.includes(context.user))) return "forbidden";
      id = folder.parent_id;
    }
    usedIds.add(op.id);
    tasks.push({ id: op.id, title: op.title, folder_id: op.folder_id, due: op.due ?? null, status: "ready",
      description: "", start: null, done_at: null, dropped: false, assignees: [], created_by: context.user });
    notify();
  }
  window.addEventListener("message", ({ source, data }) => {
    const fromMain = source === main.frame.contentWindow;
    const fromDialog = source === editor?.frame.contentWindow;
    const fromDetail = source === detail?.frame.contentWindow;
    const fromDone = source === done?.frame.contentWindow;
    const fromBackground = source === background?.frame.contentWindow;
    if (!fromMain && !fromDialog && !fromDetail && !fromDone && !fromBackground) return;
    const { id, method, args: [first, second] } = data;
    if (fromBackground) backgroundCalls.push(method);
    const reply = (value, error) => source.postMessage({ id, value, error }, "*");
    function failAt(site) {
      if (!failures.has(site)) return false;
      reply(undefined, failures.get(site));
      failures.delete(site);
      return true;
    }
    if (method === "apply") attempts.push(first);
    if (failAt(method)) return;
    if (method === "set" && first.startsWith("link:") && failAt("linkWrite")) return;
    if (method === "set" && first.startsWith("link:") && second.role === "count" && failAt("countWrite")) return;
    const copyWrite = method === "set" && fromDialog && editor.frame.name === "template";
    if (copyWrite && first.startsWith("result:") && failAt("copyChild")) return;
    const committing = copyWrite && first.startsWith("goal:") && second.version === 2;
    if (committing && failAt("copyCommit")) return;
    if (method === "remove" && first.startsWith("create:") && failAt("pendingRemove")) return;
    switch (method) {
      case "context":
        if (fromMain) context = first;
        if (fromDetail) detail.task = first.task;
        return;
      case "dialog": {
        const sourceHtml = { editor: editorHtml, link: linkHtml, "create-task": createHtml, entry: entryHtml, weights: weightsHtml, template: templateHtml, review: reviewHtml }[first];
        if ((!fromMain && !fromDetail && !fromDone) || !sourceHtml) return reply(undefined, "invalid");
        if (editor) return reply(null);
        finishDialog = reply;
        editor = mount(sourceHtml, { ...context, place: "dialog", id: first, args: second.args, task: fromDetail ? detail.task : undefined });
        editor.frame.title = second.title;
        // NextTodo v1.8.1491 plugins/host.tsx focuses a newly drawn dialog's
        // sandbox, not a field. Each form chooses its own initial control.
        if (first === "entry" || first === "editor") editor.frame.addEventListener("load", event => {
          event.currentTarget.focus({ preventScroll: true });
        }, { once: true });
        return;
      }
      case "close": if (fromDialog) closeEditor(first); return;
      case "files.save":
        if (!fromDialog || editor.frame.name !== "review" || !(first instanceof Blob)) return reply(undefined, "invalid");
        // Saving and cancelling the native sheet both return void. Keep the
        // request in memory for assertions, never write a file to disk.
        window.mockHost.saves.push({ file: first, name: second });
        return reply();
      case "data": return denied ? reply(undefined, "forbidden") : reply({ user: { id: context.user }, tasks, folders, prefs,
        dependencies, completions, shares, people: [], attachments: [] });
      case "apply": {
        const error = createTask(first);
        if (error) return reply(undefined, error);
        if (fromDialog && editor.frame.name === "create-task" && failures.delete("exitAfterApply")) return closeEditor();
        if (failAt("afterApply")) return;
        break;
      }
      case "open": return reply();
      case "go": {
        if (first === "page" && second?.id === "goals") {
          context = { ...context, place: "page", id: "goals", item: second.item };
          main.frame.contentWindow.postMessage({ event: "context", value: context }, "*");
        }
        goes.push([first, second]);
        return reply();
      }
      case "pickFolder": {
        const choice = pickedFolder;
        pickedFolder = null;
        return reply(choice);
      }
      case "pickTask": {
        const choice = pickedTask;
        pickedTask = null;
        return reply(choice);
      }
      // Test controls only. Native changes never pass through the plugin write counter.
      case "applied": return reply(attempts);
      case "prefs": prefs = first; notify(); break;
      case "folders": folders = first; shares = second; notify(); break;
      case "chooseFolder": pickedFolder = first; break;
      case "writable": writable = first; notify(); break;
      case "chooseTask": pickedTask = first; break;
      case "dependencies": dependencies = first; notify(); break;
      case "completions": completions = first; notify(); break;
      case "native":
        tasks = first;
        for (const task of tasks) usedIds.add(task.id);
        denied = second;
        notify();
        break;
      case "deleted": {
        const task = tasks.find(t => t.id === first);
        usedIds.add(first);
        tasks = tasks.filter(t => t.id !== first);
        broadcast({ event: "task.deleted", task: denied || !task ? { id: first } : task });
        notify();
        break;
      }
      case "keys": return reply([...store.keys()]);
      case "get": return reply(store.get(first));
      case "set":
      case "remove":
        if (method === "remove") store.delete(first);
        else if (second == null) return reply(undefined, "invalid");
        else store.set(first, second);
        writes++;
        notify();
        if (method === "set" && first.startsWith("entry:") && failAt("entryReply")) return;
        if (committing && failAt("copyReply")) return;
        if (copyWrite && first.startsWith("template:") && failAt("templateReply")) return;
        break;
      case "seed":
        if (second) store.clear();
        for (const [key, value] of Object.entries(first)) {
          if (value === null) store.delete(key);
          else store.set(key, value);
        }
        notify();
        break;
      case "snapshot": return reply(Object.fromEntries(store));
      case "failNext": failures.set(first, second); break;
      case "notify": notify(); break;
      case "cards.list": return reply([...cards].map(([name, card]) => ({ name, card })));
      case "cards.set": {
        if (!fromBackground || first !== "focus") throw new Error("Unexpected card writer or name");
        if (second === null) cards.delete(first);
        else {
          const { title, text, value, progress, html } = second;
          if (!title.trim() || [...title].length > 20 || /[\n\r]/.test(title) || !text.trim() || [...text].length > 200 ||
              (value !== undefined && (!value.trim() || [...value].length > 12 || /[\r\n]/.test(value))) ||
              (progress !== undefined && !(progress >= 0 && progress <= 1)) || new TextEncoder().encode(html).length > 16384) {
            throw new Error("Invalid card");
          }
          cards.set(first, second);
        }
        cardWrites.push(second);
        notify();
        return reply();
      }
      case "marks.list": return reply([...marks].filter(([day]) => day >= first && day <= second).map(([day, mark]) => ({ day, mark })));
      case "marks.set": {
        if (!fromBackground || !first || !Object.keys(first).length || Object.keys(first).length > 1000) {
          throw new Error("Invalid mark writer or batch");
        }
        for (const [day, mark] of Object.entries(first)) {
          if (mark === null) marks.delete(day);
          else {
            if (!mark.text || [...mark.text].length > 4 || !["primary", "warn", "neutral", "error"].includes(mark.color)) {
              throw new Error("Invalid mark");
            }
            marks.set(day, mark);
            if (marks.size > 2000) throw new Error("Too many calendar days");
          }
        }
        markBatches.push(first);
        notify();
        return reply();
      }
      case "badges.list": return reply([...badges].map(([task, badge]) => ({ task, badge })));
      case "badges.set": {
        if (!fromBackground || !first || !Object.keys(first).length || Object.keys(first).length > 1000) {
          throw new Error("Invalid badge writer or batch");
        }
        badgeBatches.push(first);
        for (const [task, badge] of Object.entries(first)) {
          if (badge === null) badges.delete(task); else badges.set(task, badge);
        }
        notify(); // Like the host: writing a badge also invalidates visible frames.
        return reply();
      }
      default: return reply(undefined, "forbidden");
    }
    reply();
  });
  window.mockHost = {
    closeEditor, saves: [],
    restrictSilently() { tasks = []; }, // A scope change before the next data notification.
    get editor() { return editor; },
    get background() { return background; },
    get detail() { return detail; },
    openPanel() {
      if (!panelHtml || editor) throw new Error("Panel unavailable");
      editor = mount(panelHtml, { ...context, place: "panel", id: "goal-next" });
      return editor.loaded;
    },
    openFolder(folder) {
      if (!folderHtml || editor) throw new Error("Folder panel unavailable");
      editor = mount(folderHtml, { ...context, place: "panel", id: "folder-goals", folder });
      return editor.loaded;
    },
    openDone() {
      if (!doneHtml || editor || done) throw new Error("Done panel unavailable");
      done = mount(doneHtml, { ...context, place: "panel", id: "goal-review" });
      return done.loaded;
    },
    closeDone() {
      done?.frame.remove();
      done = undefined;
    },
    openDetail(task) {
      if (!detailHtml || editor) throw new Error("Detail unavailable");
      detail?.frame.remove();
      detail = mount(detailHtml, { ...context, place: "panel", id: "task-goal", task }, "task-goal");
      return detail.loaded;
    },
    closeDetail() {
      detail?.frame.remove();
      detail = undefined;
    },
    openBackground() {
      if (!backgroundHtml) throw new Error("Background unavailable");
      background?.frame.remove();
      background = mount(backgroundHtml, { ...context, place: "background", id: undefined }, "background");
      return background.loaded;
    },
    openMenu(task) {
      if (!linkHtml || editor) throw new Error("Cannot open task menu without link HTML or while another dialog is open");
      editor = mount(linkHtml, { ...context, place: "menu", id: "link-menu", task });
      return editor.loaded;
    },
    reload() {
      closeEditor();
      main?.frame.remove();
      main = mount(html, context);
      return main.loaded;
    },
  };
  window.mockHost.badges = badges;
  window.mockHost.badgeBatches = badgeBatches;
  window.mockHost.marks = marks;
  window.mockHost.markBatches = markBatches;
  window.mockHost.cards = cards;
  window.mockHost.cardWrites = cardWrites;
  window.mockHost.signal = event => background.frame.contentWindow.postMessage({ event }, "*");
  window.mockHost.goes = goes;
  window.mockHost.backgroundCalls = backgroundCalls;
  return window.mockHost.reload();
}

export async function launch(t, html, editorHtml, linkHtml, createHtml, entryHtml, panelHtml, detailHtml, backgroundHtml, weightsHtml, templateHtml, folderHtml, doneHtml, reviewHtml) {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH }
    : { channel: "msedge" });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
  // Chromium needs a parent site other than its initial about:blank. Never go online.
  await page.route("https://host.invalid/", route => route.fulfill({
    contentType: "text/html", body: "<!doctype html><body></body>",
  }));
  await page.goto("https://host.invalid/");
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => errors.push(request.url()));
  // NextTodo's native controls expose value/change on the custom element host,
  // while Playwright's input helpers only accept intrinsic form controls.
  // Adapt only those native controls here; ordinary inputs keep native checks.
  const enhancedFrames = new WeakSet();
  function enhance(frame) {
    if (!frame || enhancedFrames.has(frame)) return frame;
    enhancedFrames.add(frame);
    const nativeInputValue = frame.inputValue.bind(frame);
    const nativeSelectOption = frame.selectOption.bind(frame);
    const nativeIsDisabled = frame.isDisabled.bind(frame);
    const custom = selector => frame.locator(selector).first().evaluate(node => node.matches("nt-select, nt-segmented")).catch(() => false);
    frame.inputValue = async (selector, options) => {
      if (await custom(selector)) {
        return frame.locator(selector).first().evaluate(node => node.value);
      }
      return nativeInputValue(selector, options);
    };
    frame.selectOption = async (selector, values, options) => {
      if (await custom(selector)) {
        const requested = Array.isArray(values) ? values : [values];
        if (!requested.length) return [];
        const wanted = requested.map(value => typeof value === "string" ? value : value.value);
        const picked = await frame.locator(selector).first().evaluate((node, wanted) => {
          if (node.hasAttribute("disabled")) return { error: "disabled" };
          const options = [...node.children].filter(child => child.tagName === "OPTION");
          const selected = wanted.map(value => options.find(option => option.value === value));
          if (selected.some(option => !option)) return { error: "missing" };
          if (selected.some(option => option.disabled)) return { error: "option disabled" };
          node.value = selected.at(-1).value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
          return { value: node.value };
        }, wanted);
        if (picked.error) throw new Error(`Cannot select ${wanted.join(", ")} in ${selector}: ${picked.error}`);
        return wanted;
      }
      return nativeSelectOption(selector, values, options);
    };
    frame.isDisabled = async (selector, options) => {
      const nativeControl = await frame.locator(selector).first().evaluate(node => node.matches("nt-select, nt-segmented, nt-button")).catch(() => false);
      if (nativeControl) {
        return frame.locator(selector).first().evaluate(node => node.hasAttribute("disabled"));
      }
      return nativeIsDisabled(selector, options);
    };
    return frame;
  }
  // Reopening a named dialog or reloading Goals can briefly leave two frames
  // with the same name in Playwright. Resolve through the attached DOM instead.
  async function ready(name) {
    const root = await page.frameLocator(`iframe[name="${name}"]`).locator("main").elementHandle({ timeout: 5000 });
    const frame = await root.ownerFrame();
    await root.dispose();
    await frame.waitForFunction(() => !!window.mockNt && document.readyState === "complete", null, { timeout: 5000 });
    return enhance(frame);
  }
  async function dialog(name) {
    await page.waitForFunction(id => window.mockHost.editor?.frame.name === id, name, { timeout: 5000 });
    await page.evaluate(() => window.mockHost.editor.loaded);
    return ready(name);
  }
  await page.evaluate(installHost, { html, editorHtml, linkHtml, createHtml, entryHtml, panelHtml, detailHtml, backgroundHtml, weightsHtml, templateHtml, folderHtml, doneHtml, reviewHtml, inject: installMockNt.toString() });
  let main = await ready("goals");
  return {
    page, errors,
    get frame() { return main; },
    openEditor: () => dialog("editor"),
    openLink: () => dialog("link"),
    openCreate: () => dialog("create-task"),
    openEntry: () => dialog("entry"),
    openWeights: () => dialog("weights"),
    openTemplate: () => dialog("template"),
    openReview: () => dialog("review"),
    async openDone() {
      await page.evaluate(() => window.mockHost.openDone());
      return ready("goal-review");
    },
    closeDone: () => page.evaluate(() => window.mockHost.closeDone()),
    async openPanel() {
      await page.evaluate(() => window.mockHost.openPanel());
      return ready("goal-next");
    },
    async openFolder(folder) {
      await page.evaluate(id => window.mockHost.openFolder(id), folder);
      return ready("folder-goals");
    },
    async openDetail(taskId) {
      await page.evaluate(id => window.mockHost.openDetail(id), taskId);
      return ready("task-goal");
    },
    closeDetail: () => page.evaluate(() => window.mockHost.closeDetail()),
    async openBackground() {
      await page.evaluate(() => window.mockHost.openBackground());
      const background = await (await page.locator('iframe[name="background"]').elementHandle()).contentFrame();
      return enhance(background);
    },
    async openMenu(taskId) {
      await page.evaluate(id => window.mockHost.openMenu(id), taskId);
      return ready("link-menu");
    },
    closeEditor: () => page.evaluate(() => window.mockHost.closeEditor()),
    async reload() {
      await page.evaluate(() => window.mockHost.reload());
      main = await ready("goals");
      return main;
    },
  };
}
