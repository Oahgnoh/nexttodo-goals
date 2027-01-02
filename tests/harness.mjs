import { chromium } from "playwright-core";
import { installMockNt } from "./mock-nt.ts";

// Runs in the parent document. The plugin frames have opaque origins and share
// neither globals nor DOM. Storage and dialog results cross by structured clone.
function installHost({ html, editorHtml, linkHtml, createHtml, detailHtml, backgroundHtml, folderHtml, inject, sidebarSwipe }) {
  const store = new Map();
  const device = new Map(); // Survives a page reload; never part of shared goal data.
  const failures = new Map(), attempts = [], usedIds = new Set();
  let writes = 0, main, editor, detail, background, finishDialog;
  let holdDialogRead, heldReply;
  let tasks = [], denied = false, pickedTask = null;
  let folders = [], shares = [], prefs = {}, pickedFolder = null, pickedChoice = null;
  let layer = 0;
  const choiceCalls = [];
  const badges = new Map(), marks = new Map(), cards = new Map();
  let context = { id: "goals", place: "page", user: "me", language: "zh", layout: "narrow", theme: { base: "default", dark: false } };

  function mount(source, initial, name = initial.id ?? "background") {
    const frame = document.createElement("iframe");
    frame.name = name;
    frame.sandbox.add("allow-scripts");
    // Dialogs and panels are opaque-origin frames over the page. Give each
    // mounted surface an explicit layer so Chromium hit-tests the newest one,
    // even while a transformed child in the page underneath is animating.
    frame.style.cssText = `position:fixed;inset:0;width:100%;height:100%;border:0;z-index:${++layer}`;
    if (initial.place === "background") frame.style.display = "none";
    const args = JSON.stringify(initial).replaceAll("<", "\\u003c");
    const bootstrap = `<script>(${inject})(${args},${writes},${sidebarSwipe})</script>`;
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
    for (const view of [main, editor, detail]) view?.frame.contentWindow.postMessage(message, "*");
  }
  function notify() {
    broadcast({ event: "data", writes });
  }
  // Simulate just the S05 write contract. Fixture changes never authorize other operations.
  function createTask(ops) {
    if (!Array.isArray(ops) || ops.length !== 1 || ops[0]?.op !== "task.create") return "forbidden";
    const op = ops[0];
    if (Object.keys(op).some(k => !["op", "id", "title", "folder_id", "start", "due"].includes(k)) ||
        ![op.id, op.title].every(value => typeof value === "string" && value.trim()) ||
        ("folder_id" in op && (typeof op.folder_id !== "string" || !op.folder_id.trim()))) return "invalid";
    if ("start" in op && (typeof op.start !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(op.start) ||
        !Number.isFinite(Date.parse(op.start)) || new Date(op.start).toISOString().slice(0, 10) !== op.start)) return "invalid";
    if ("due" in op) {
      const date = op.due?.date;
      if (typeof date !== "string" || Object.keys(op.due).length !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return "invalid";
    }
    if (denied) return "forbidden";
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
    tasks.push({ id: op.id, title: op.title, folder_id: op.folder_id ?? null, due: op.due ?? null, status: "ready",
      description: "", start: op.start ?? null, done_at: null, dropped: false, assignees: [], created_by: context.user });
    notify();
  }
  function updateTask(ops, allowed) {
    if (!allowed || !Array.isArray(ops) || ops.length !== 1) return "forbidden";
    const op = ops[0];
    if (!op || op.op !== "task.update") return "forbidden";
    const keys = Object.keys(op);
    if (!keys.includes("id") || !keys.includes("done") ||
        keys.some(key => !["op", "id", "done", "today", "occurrence"].includes(key)) ||
        typeof op.id !== "string" || !op.id.trim() || typeof op.done !== "boolean") return "invalid";
    const task = tasks.find(row => row.id === op.id);
    if (!task) return "not_found";
    if (denied) return "forbidden";
    if (task.paused || task.status === "dropped") return "invalid";
    if (!op.done) {
      if ("today" in op || "occurrence" in op) return "invalid";
      if (task.status === "done") { task.status = "ready"; task.done_at = null; notify(); }
      return;
    }
    if (task.status === "done") return;
    if (task.due?.repeat) {
      if (typeof op.today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(op.today) ||
          !Number.isFinite(Date.parse(op.today)) || new Date(op.today).toISOString().slice(0, 10) !== op.today ||
          !op.occurrence || typeof op.occurrence !== "object" ||
          Object.keys(op.occurrence).some(key => !["due", "completions"].includes(key))) return "invalid";
      if (op.occurrence.due !== task.due.date || op.occurrence.completions !== (task.completions?.count ?? 0)) return;
      task.completions = { ...(task.completions ?? {}), count: (task.completions?.count ?? 0) + 1, last: op.today };
    } else {
      if ("occurrence" in op) return "invalid";
      // The SDK accepts the device day on any completion; one-off tasks may use
      // it to evaluate due-after dates. The fixture does not model those dates.
      if ("today" in op && (typeof op.today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(op.today) ||
          !Number.isFinite(Date.parse(op.today)) || new Date(op.today).toISOString().slice(0, 10) !== op.today)) return "invalid";
      task.status = "done";
      task.done_at = Date.now();
    }
    notify();
  }
  window.addEventListener("message", ({ source, data }) => {
    const fromMain = source === main.frame.contentWindow;
    const fromDialog = source === editor?.frame.contentWindow;
    const fromDetail = source === detail?.frame.contentWindow;
    const fromBackground = source === background?.frame.contentWindow;
    if (!fromMain && !fromDialog && !fromDetail && !fromBackground) return;
    const { id, method, args: [first, second] } = data;
    const reply = (value, error) => {
      const send = () => source.postMessage({ id, value, error }, "*");
      if (fromDialog && method === holdDialogRead) {
        holdDialogRead = undefined;
        heldReply = send;
      } else send();
    };
    if (method === "apply") attempts.push(first);
    if (failures.has(method)) {
      reply(undefined, failures.get(method));
      failures.delete(method);
      return;
    }
    switch (method) {
      case "context":
        if (fromMain) context = first;
        if (fromDetail) detail.task = first.task;
        return;
      case "dialog": {
        const sourceHtml = { editor: editorHtml, link: linkHtml, "create-task": createHtml }[first];
        if ((!fromMain && !fromDetail) || !sourceHtml) return reply(undefined, "invalid");
        if (editor) return reply(null);
        finishDialog = reply;
        editor = mount(sourceHtml, { ...context, place: "dialog", id: first, args: second.args, task: fromDetail ? detail.task : undefined });
        editor.frame.title = second.title;
        // NextTodo v1.8.1491 plugins/host.tsx focuses a newly drawn dialog's
        // sandbox, not a field. Each form chooses its own initial control.
        if (first === "editor") editor.frame.addEventListener("load", event => {
          event.currentTarget.focus({ preventScroll: true });
        }, { once: true });
        return;
      }
      case "close": if (fromDialog) closeEditor(first); return;
      case "data": return denied ? reply(undefined, "forbidden") : reply({ user: { id: context.user }, tasks, folders, shares,
        prefs, dependencies: [], completions: [], people: [], attachments: [] });
      case "apply": {
        const error = first?.[0]?.op === "task.update" ? updateTask(first, fromMain) : createTask(first);
        if (error) return reply(undefined, error);
        if (fromDialog && editor.frame.name === "create-task" && failures.delete("exitAfterApply")) return closeEditor();
        break;
      }
      case "open": return reply();
      case "go": {
        if (first === "page" && second?.id === "goals") {
          context = { ...context, place: "page", id: "goals", item: second.item };
          main.frame.contentWindow.postMessage({ event: "context", value: context }, "*");
        }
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
      case "choose": {
        choiceCalls.push({ options: first, at: second?.at ?? "", ...(second?.value !== undefined ? { value: second.value } : {}) });
        const choice = pickedChoice;
        pickedChoice = null;
        return reply(choice);
      }
      case "chooseCalls": return reply(choiceCalls);
      // Test controls only. Native changes never pass through the plugin write counter.
      case "applied": return reply(attempts);
      case "folders": folders = first; shares = second; notify(); break;
      case "prefs": prefs = first; notify(); break;
      case "chooseFolder": pickedFolder = first; break;
      case "chooseTask": pickedTask = first; break;
      case "chooseValue": pickedChoice = first; break;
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
      case "device.keys": return reply([...device.keys()]);
      case "device.get": return reply(device.get(first));
      case "device.set": device.set(first, second); return reply();
      case "device.remove": device.delete(first); return reply();
      case "keys": return reply([...store.keys()]);
      case "get": return reply(store.get(first));
      case "set":
      case "remove":
        if (method === "remove") store.delete(first);
        else if (second == null) return reply(undefined, "invalid");
        else store.set(first, second);
        writes++;
        notify();
        break;
      case "seed":
        store.clear();
        for (const [key, value] of Object.entries(first)) store.set(key, value);
        notify();
        break;
      case "snapshot": return reply(Object.fromEntries(store));
      case "failNext": failures.set(first, second); break;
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
        notify();
        return reply();
      }
      case "badges.list": return reply([...badges].map(([task, badge]) => ({ task, badge })));
      case "badges.set": {
        // Badge writes are valid from action pages as well as the background
        // reconciliation page. The latter remains the only periodic writer.
        if (!first || !Object.keys(first).length || Object.keys(first).length > 1000) {
          throw new Error("Invalid badge writer or batch");
        }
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
    closeEditor, marks, cards,
    deviceSnapshot() { return Object.fromEntries(device); },
    reloadGoals() {
      main.frame.remove();
      main = mount(html, context);
      return main.loaded;
    },
    // Hold one snapshot, not the request: later changes can overtake it.
    holdNextDialogRead(method) { holdDialogRead = method; },
    get dialogReadHeld() { return !!heldReply; },
    releaseDialogRead() { heldReply(); heldReply = undefined; },
    badgeSnapshot() { return Object.fromEntries(badges); },
    get editor() { return editor; },
    openDetail(task) {
      if (!detailHtml || editor) throw new Error("Detail unavailable");
      detail?.frame.remove();
      detail = mount(detailHtml, { ...context, place: "panel", id: "task-goal", task }, "task-goal");
      return detail.loaded;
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
    openFolder(folder) {
      if (!folderHtml || editor) throw new Error("Folder panel unavailable");
      editor = mount(folderHtml, { ...context, place: "panel", id: "folder-goals", folder });
      return editor.loaded;
    },
  };
  main = mount(html, context);
  return main.loaded;
}

export async function launch(t, html, editorHtml, linkHtml, createHtml, detailHtml, backgroundHtml, folderHtml, { sidebarSwipe = false } = {}) {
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
  // Reopening a named dialog can briefly leave two frames
  // with the same name in Playwright. Resolve through the attached DOM instead.
  async function ready(name) {
    const root = await page.frameLocator(`iframe[name="${name}"]`).locator("main").elementHandle({ timeout: 5000 });
    const frame = await root.ownerFrame();
    await root.dispose();
    await frame.waitForFunction(() => !!window.mockNt && document.readyState === "complete", null, { timeout: 5000 });
    return frame;
  }
  async function dialog(name) {
    await page.waitForFunction(id => window.mockHost.editor?.frame.name === id, name, { timeout: 5000 });
    await page.evaluate(() => window.mockHost.editor.loaded);
    return ready(name);
  }
  await page.evaluate(installHost, { html, editorHtml, linkHtml, createHtml, detailHtml, backgroundHtml, folderHtml, inject: installMockNt.toString(), sidebarSwipe });
  return {
    page, errors, frame: await ready("goals"),
    async reloadGoals() {
      await page.evaluate(() => window.mockHost.reloadGoals());
      return ready("goals");
    },
    openEditor: () => dialog("editor"),
    openLink: () => dialog("link"),
    openCreate: () => dialog("create-task"),
    async openDetail(taskId) {
      await page.evaluate(id => window.mockHost.openDetail(id), taskId);
      return ready("task-goal");
    },
    async openBackground() {
      await page.evaluate(() => window.mockHost.openBackground());
      return (await page.locator('iframe[name="background"]').elementHandle()).contentFrame();
    },
    async openMenu(taskId) {
      await page.evaluate(id => window.mockHost.openMenu(id), taskId);
      return ready("link-menu");
    },
    async openFolder(folder) {
      await page.evaluate(id => window.mockHost.openFolder(id), folder);
      return ready("folder-goals");
    },
    closeEditor: () => page.evaluate(() => window.mockHost.closeEditor()),
  };
}
