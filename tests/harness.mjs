import { chromium } from "playwright-core";
import { installMockNt } from "./mock-nt.ts";

// Runs in the parent document. The plugin frames have opaque origins and share
// neither globals nor DOM. Storage and dialog results cross by structured clone.
function installHost({ html, editorHtml, inject }) {
  const store = new Map();
  let writes = 0, failure, main, editor, finishDialog;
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
    finishDialog(result);
    finishDialog = undefined;
  }
  function notify() {
    for (const view of [main, editor]) view?.frame.contentWindow.postMessage({ event: "data", writes }, "*");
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
        if (!fromMain || first !== "editor" || !editorHtml) return reply(undefined, "invalid");
        if (editor) return reply(null);
        finishDialog = reply;
        editor = mount(editorHtml, { ...context, place: "dialog", id: first, args: second.args });
        editor.frame.title = second.title;
        return;
      }
      case "close": if (!fromMain) closeEditor(first); return;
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
    reload() {
      closeEditor();
      main?.frame.remove();
      main = mount(html, context);
      return main.loaded;
    },
  };
  return window.mockHost.reload();
}

export async function launch(t, html, editorHtml) {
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
  // Out-of-process srcdoc frames can finish loading before Playwright receives
  // their navigation event. Never hand the caller an unnamed about:blank frame.
  async function ready(name) {
    const frame = page.frame({ name }) ?? await page.waitForEvent("framenavigated", {
      predicate: frame => frame.name() === name, timeout: 5000,
    });
    await frame.waitForFunction(() => !!window.mockNt && document.readyState === "complete", null, { timeout: 5000 });
    return frame;
  }
  await page.evaluate(installHost, { html, editorHtml, inject: installMockNt.toString() });
  let main = await ready("goals");
  return {
    page, errors,
    get frame() { return main; },
    async openEditor() {
      await page.waitForFunction(() => !!window.mockHost.editor, null, { timeout: 5000 });
      await page.evaluate(() => window.mockHost.editor.loaded);
      return ready("editor");
    },
    closeEditor: () => page.evaluate(() => window.mockHost.closeEditor()),
    async reload() {
      await page.evaluate(() => window.mockHost.reload());
      main = await ready("goals");
      return main;
    },
  };
}
