import { chromium } from "playwright-core";
import { installMockNt } from "./mock-nt.ts";

// Runs in the parent document. The plugin frames have opaque origins and share
// neither globals nor DOM. Storage and dialog results cross by structured clone.
function installHost({ html, editorHtml, linkHtml, inject }) {
  const store = new Map();
  let writes = 0, failure, main, editor, finishDialog;
  let tasks = [], denied = false, pickedTask = null;
  let context = { id: "goals", place: "page", language: "zh", layout: "narrow", theme: { base: "default", dark: false } };

  function mount(source, initial) {
    const frame = document.createElement("iframe");
    frame.name = initial.id;
    frame.sandbox.add("allow-scripts");
    frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
    const args = JSON.stringify(initial).replaceAll("<", "\\u003c");
    const bootstrap = `<script>(${inject})(${args},${writes})</script>`;
    frame.srcdoc = source.replace(/<head\b[^>]*>/i, head => head + bootstrap);
    const loaded = new Promise(resolve => frame.addEventListener("load", () => resolve(), { once: true }));
    document.body.append(frame);
    return { frame, loaded };
  }
  function closeEditor(result = null) {
    if (!editor) return;
    editor.frame.remove();
    editor = undefined;
    finishDialog?.(result); // A task menu was opened by the host, not by a dialog caller.
    finishDialog = undefined;
  }
  function broadcast(message) {
    for (const view of [main, editor]) view?.frame.contentWindow.postMessage(message, "*");
  }
  function notify() {
    broadcast({ event: "data", writes });
  }
  window.addEventListener("message", ({ source, data }) => {
    const fromMain = source === main.frame.contentWindow;
    if (!fromMain && source !== editor?.frame.contentWindow) return;
    const { id, method, args: [first, second] } = data;
    const reply = (value, error) => source.postMessage({ id, value, error }, "*");
    if (failure?.method === method) {
      reply(undefined, failure.code);
      failure = undefined;
      return;
    }
    switch (method) {
      case "context": if (fromMain) context = first; return;
      case "dialog": {
        const sourceHtml = first === "editor" ? editorHtml : first === "link" ? linkHtml : null;
        if (!fromMain || !sourceHtml) return reply(undefined, "invalid");
        if (editor) return reply(null);
        finishDialog = reply;
        editor = mount(sourceHtml, { ...context, place: "dialog", id: first, args: second.args });
        editor.frame.title = second.title;
        return;
      }
      case "close": if (!fromMain) closeEditor(first); return;
      case "data": return denied ? reply(undefined, "forbidden") : reply({ tasks, folders: [], dependencies: [],
        completions: [], shares: [], people: [], attachments: [] });
      case "open": return reply();
      case "pickTask": {
        const choice = pickedTask;
        pickedTask = null;
        return reply(choice);
      }
      // Test controls only. Native changes never pass through the plugin write counter.
      case "chooseTask": pickedTask = first; break;
      case "native":
        tasks = first;
        denied = second;
        notify();
        break;
      case "deleted": {
        const task = tasks.find(t => t.id === first);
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
      case "failNext": failure = { method: first, code: second }; break;
      case "notify": notify(); break;
      default: return reply(undefined, "forbidden");
    }
    reply();
  });
  window.mockHost = {
    closeEditor,
    get editor() { return editor; },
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
  return window.mockHost.reload();
}

export async function launch(t, html, editorHtml, linkHtml) {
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
  // Reopening a named dialog or reloading Goals can briefly leave two frames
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
  await page.evaluate(installHost, { html, editorHtml, linkHtml, inject: installMockNt.toString() });
  let main = await ready("goals");
  return {
    page, errors,
    get frame() { return main; },
    openEditor: () => dialog("editor"),
    openLink: () => dialog("link"),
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
