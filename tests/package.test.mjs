import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright-core";
import { installMockNt } from "./mock-nt.ts";

const files = unzipSync(readFileSync("dist/plugin.zip"));
const manifest = JSON.parse(strFromU8(files["plugin.json"]));
const html = strFromU8(files[manifest.pages[0].file]);

test("ZIP contains only the local Goals page, icon, manifest and user guides", () => {
  assert.deepEqual(Object.keys(files).sort(), ["README.en.md", "README.md", "icon.svg", "index.html", "plugin.json"]);
  assert.deepEqual(manifest, JSON.parse(readFileSync("plugin.json", "utf8")));
  assert.deepEqual(manifest.name, { zh: "目标管理", en: "Goals" });
  assert.equal(manifest.api, "1.2");
  assert.deepEqual(manifest.permissions, []);
  assert.deepEqual(manifest.pages, [{ id: "goals", title: manifest.name, icon: "icon.svg", file: "index.html" }]);
  assert.match(html, /<script type="module">/);
  assert.match(html, /<style>/);
  assert.doesNotMatch(html, /\b(?:src|href)=|mockNt|\/src\//i);
  for (const bytes of Object.values(files)) {
    assert.doesNotMatch(strFromU8(bytes), /今天截止|Due today|事序|task-order|nexttodo-plugin-template|开发进度|会话提示词|开发文档/i);
  }
});

test("the packaged page follows context in one sandboxed iframe", async (t) => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH }
    : { channel: "msedge" });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
  // Give the sandbox a parent site (not an initial about:blank), entirely in memory.
  await page.route("https://host.invalid/", (route) => route.fulfill({
    contentType: "text/html", body: "<!doctype html><body></body>",
  }));
  await page.goto("https://host.invalid/");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => errors.push(request.url()));
  const initial = { language: "zh", layout: "narrow", theme: { base: "default", dark: false } };
  const bootstrap = `<script>(${installMockNt})(${JSON.stringify(initial)})</script>`;
  await page.evaluate(async (srcdoc) => {
    const iframe = document.createElement("iframe");
    iframe.sandbox.add("allow-scripts");
    iframe.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
    iframe.srcdoc = srcdoc;
    const loaded = new Promise((resolve) => iframe.addEventListener("load", resolve, { once: true }));
    document.body.append(iframe);
    await loaded;
  }, html.replace("<head>", () => `<head>${bootstrap}`));
  assert.deepEqual(errors, []);
  const frame = page.frames()[1];
  const status = frame.getByRole("status");
  await status.waitFor({ state: "visible", timeout: 5000 });
  const empty = await status.elementHandle();
  assert.equal(await frame.title(), "目标管理");
  assert.equal(await empty.getAttribute("icon"), "target");
  assert.equal(await frame.locator("#message").innerText(), "还没有目标");

  for (const [width, height, layout] of [[320, 568, "narrow"], [360, 800, "narrow"], [1280, 800, "wide"]]) {
    await page.setViewportSize({ width, height });
    await frame.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
    for (const base of ["default", "plain", "paper", "glass"]) {
      for (const dark of [false, true]) {
        for (const language of ["zh", "en"]) {
          const context = { layout, language, theme: { base, dark } };
          const result = await empty.evaluate((element, next) => {
            window.mockNt.setContext(next);
            const main = document.querySelector("main");
            const message = element.querySelector("#message");
            const root = document.documentElement;
            return {
              sameNode: element === document.querySelector("nt-empty"),
              title: document.title, lang: root.lang, message: message.innerText,
              hint: element.querySelector('[slot="sub"]').innerText,
              theme: main.dataset.theme, scheme: getComputedStyle(main).colorScheme,
              tinted: getComputedStyle(message).color === root.style.getPropertyValue("--nt-text"),
              transparent: [root, document.body, main].every((node) => getComputedStyle(node).backgroundColor === "rgba(0, 0, 0, 0)"),
              padding: getComputedStyle(main).paddingLeft,
              fits: root.scrollWidth <= innerWidth && root.scrollHeight <= innerHeight,
              subscriptions: window.mockNt.subscriptions,
            };
          }, context);
          assert.deepEqual(result, {
            sameNode: true, title: manifest.name[language], lang: language,
            message: language === "zh" ? "还没有目标" : "No goals yet",
            hint: language === "zh" ? "你的目标和进度会显示在这里。" : "Your goals and progress will appear here.",
            theme: base, scheme: dark ? "dark" : "light",
            tinted: true, transparent: true,
            padding: layout === "wide" ? "32px" : "16px", fits: true, subscriptions: 1,
          }, JSON.stringify({ width, height, context }));
        }
      }
    }
  }

  // Change layout at a fixed viewport; the host's layout, not a media query, wins.
  const state = await frame.evaluate(() => {
    const { mockNt } = window;
    mockNt.setContext({ ...nt.context, layout: "narrow" });
    const padding = getComputedStyle(document.querySelector("main")).paddingLeft;
    const keys = ["Tab", "Escape"].map((key) => document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    const hidden = mockNt.subscriptions;
    mockNt.setContext({ ...nt.context, language: "zh" });
    const before = document.title;
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    return { padding, keys, hidden, before, after: document.title, restored: mockNt.subscriptions,
      noFocus: document.activeElement === document.body, unexpected: mockNt.unexpected };
  });
  assert.deepEqual(state, { padding: "16px", keys: [true, true], hidden: 0, before: "Goals",
    after: "目标管理", restored: 1, noFocus: true, unexpected: [] });

  await page.setViewportSize({ width: 320, height: 568 });
  await frame.waitForFunction(() => innerWidth === 320);
  const overflow = await frame.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--nt-font-size", "24px");
    document.querySelector('[slot="sub"]').textContent = "超长文本".repeat(80) + "LongText".repeat(60);
    window.scrollTo(0, root.scrollHeight);
    return { horizontal: root.scrollWidth > innerWidth, scrollable: scrollY > 0,
      endVisible: document.querySelector('[slot="sub"]').getBoundingClientRect().bottom <= innerHeight };
  });
  assert.deepEqual(overflow, { horizontal: false, scrollable: true, endVisible: true });
  assert.deepEqual(errors, []);
  t.diagnostic(`Chromium ${browser.version()} · 48 simulated contexts · no reload, network or data access`);
});
