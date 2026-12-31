import type { Context, Data, ErrorCode, Events, FolderId, Json, Nt, PluginOp, TaskId } from "@nexttodo/plugin";

type Appearance = Pick<Context, "language" | "layout"> & { theme: Pick<Context["theme"], "base" | "dark"> };
type FrameContext = Appearance & Pick<Context, "place" | "id" | "args" | "task" | "folder" | "user" | "item">;
type MockUi = Pick<Nt["ui"], "confirm" | "pickDate" | "pickTime" | "pickLook" | "pickTask" | "pickFolder" | "open" | "toast" | "onBack" | "dialog" | "close" | "go" | "choose">;
type FixtureTask = Pick<Data["tasks"][number], "id" | "title" | "status"> & Record<string, unknown>;
type FixtureFolder = Pick<Data["folders"][number], "id" | "name"> & Partial<Data["folders"][number]>;
type FailureSite = keyof Nt["storage"] | "open" | "data" | "pickTask" | "pickFolder" | "apply" | "afterApply" | "go" | "badges.set" |
  "linkWrite" | "countWrite" | "pendingRemove" | "exitAfterApply" | "entryReply" | "copyChild" | "copyCommit" | "copyReply" | "templateReply" |
  "marks.list" | "marks.set" | "cards.list" | "cards.set" | "files.save";

// Serialized into each sandbox before its module. Only the parent owns shared state.
export function installMockNt(initial: FrameContext, writes = 0) {
  // Edge may emit a real online event when a sandboxed dialog disappears,
  // even in an offline context. Only simulated connectivity drives this host.
  if (initial.place === "background") window.addEventListener("online", event => {
    if (event.isTrusted) event.stopImmediatePropagation();
  });
  let context = initial;
  const contexts = new Set<(value: FrameContext) => void>();
  const changes = new Set<() => void>();
  const deletions = new Set<(task: Events["task.deleted"]) => void>();
  const signals = new Map<string, Set<() => void>>();
  let cardsEnabled = true;
  const backs: Array<() => void> = [];
  const menus: Array<{
    options: Array<{ value: string; label: string }>;
    value: string | undefined;
    at: string;
    resolve: (value: string | null) => void;
  }> = [];
  const unexpected: string[] = [], toasts: string[] = [], confirms: string[] = [], opened: string[] = [];
  let confirmed = false, date: string | null = null, time: string | null = null;
  let look: Awaited<ReturnType<MockUi["pickLook"]>> = null;

  let sequence = 0;
  const pending = new Map<number, (value: unknown, error?: ErrorCode) => void>();
  function call<T = void>(method: string, ...args: unknown[]) {
    return new Promise<T>((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, (value, error) => error
        ? reject(Object.assign(new Error(error), { code: error }))
        : resolve(value as T));
      parent.postMessage({ id, method, args }, "*");
    });
  }
  window.addEventListener("message", ({ source, data }) => {
    if (source !== parent) return;
    if (data.event === "data") {
      writes = data.writes;
      for (const listener of [...changes]) listener();
    } else if (data.event === "context") {
      context = data.value;
      for (const listener of [...contexts]) listener(context);
    } else if (data.event === "task.deleted") {
      for (const listener of [...deletions]) listener(data.task);
    } else if (signals.has(data.event)) {
      for (const listener of signals.get(data.event)!) listener();
    } else {
      pending.get(data.id)?.(data.value, data.error);
      pending.delete(data.id);
    }
  });

  function forbidden(name: string): never {
    unexpected.push(name);
    throw Object.assign(new Error(`Unexpected API: ${name}`), { code: "forbidden" });
  }
  function guarded<T extends object>(target: T, prefix = "") {
    return new Proxy(target, {
      get(object, key) {
        if (!Object.hasOwn(object, key)) return forbidden(prefix + String(key));
        return Reflect.get(object, key);
      },
    });
  }
  const storage: Nt["storage"] = {
    keys: () => call("keys"), get: key => call("get", key),
    set: (key, value) => call("set", key, value), remove: key => call("remove", key),
  };
  const ui: MockUi = {
    async toast(text) { toasts.push(text); },
    async confirm(text) { confirms.push(text); const answer = confirmed; confirmed = false; return answer; },
    async pickDate() { const answer = date; date = null; return answer; },
    async pickTime({ at }) { if (!(at instanceof Element)) return forbidden("ui.pickTime.at"); const answer = time; time = null; return answer; },
    async pickLook() { const answer = look; look = null; return answer; },
    async choose(options, how) {
      if (!(how?.at instanceof Element)) return forbidden("ui.choose.at");
      return new Promise<string | null>(resolve => {
        menus.push({ options: options.map(option => ({ ...option })), value: how.value, at: how.at.id, resolve });
      });
    },
    pickTask: () => call<TaskId | null>("pickTask"),
    pickFolder: () => call<FolderId | null>("pickFolder"),
    open(id) { opened.push(id); return call("open", id); },
    go(...to) { return call("go", ...to); },
    onBack(back) {
      backs.push(back);
      return () => { const at = backs.lastIndexOf(back); if (at >= 0) backs.splice(at, 1); };
    },
    dialog: (id, options) => call("dialog", id, options),
    async close(result = null) { parent.postMessage({ method: "close", args: [result] }, "*"); },
  };
  const host = {
    get context() { return context; },
    data: () => call<Data>("data"),
    apply: (ops: PluginOp[]) => call("apply", ops),
    on(...args: ["context", (value: FrameContext) => void] | ["data", () => void] |
      ["changed" | "task.updated" | "task.completed", () => void] |
      ["task.deleted", (task: Events["task.deleted"]) => void]) {
      const [event, listener] = args;
      if (event === "context") {
        contexts.add(listener);
        return () => contexts.delete(listener);
      }
      if (event === "task.deleted") {
        deletions.add(listener);
        return () => deletions.delete(listener);
      }
      if (event === "changed" || event === "task.updated" || event === "task.completed") {
        const set = signals.get(event) ?? new Set<() => void>();
        set.add(listener);
        signals.set(event, set);
        return () => set.delete(listener);
      }
      if (event !== "data") return forbidden(`on.${event}`);
      changes.add(listener);
      return () => changes.delete(listener);
    },
    id() {
      const ms = Date.now().toString(16).padStart(12, "0");
      const random = Array.from(crypto.getRandomValues(new Uint8Array(9)), b => b.toString(16).padStart(2, "0")).join("");
      return `${ms.slice(0, 8)}-${ms.slice(8)}-7${random.slice(0, 3)}-8${random.slice(3, 6)}-${random.slice(6)}`;
    },
    badges: guarded({
      list: () => call("badges.list"),
      set: (value: Record<string, unknown>) => call("badges.set", value),
    }, "badges."),
    marks: guarded({
      list: (from: string, to: string) => call("marks.list", from, to),
      set: (value: Record<string, unknown>) => call("marks.set", value),
    }, "marks."),
    get cards() {
      return cardsEnabled ? guarded({
        list: () => call("cards.list"),
        set: (name: string, value: unknown) => call("cards.set", name, value),
      }, "cards.") : undefined;
    },
    storage: guarded(storage, "storage."), ui: guarded(ui, "ui."),
    files: guarded({
      save(file, name) {
        // This Chromium fixture only simulates the save call during a real
        // button gesture. An awaited operation beforehand loses that gesture.
        if (!window.event?.isTrusted || window.event.type !== "click") return forbidden("files.save outside click");
        return call("files.save", file, name);
      },
    } satisfies Pick<Nt["files"], "save">, "files."),
    format: guarded({
      async date(day: string) {
        return new Intl.DateTimeFormat(context.language, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(day));
      },
    }, "format."),
  };
  const mockNt = {
    unexpected, toasts, confirms, opened,
    get writes() { return writes; },
    get subscriptions() { return contexts.size + changes.size; },
    get listeners() { return { context: contexts.size, data: changes.size, back: backs.length }; },
    get deletionListeners() { return deletions.size; },
    get nativeListeners() { return [...signals.values()].reduce((n, listeners) => n + listeners.size, deletions.size); },
    get pendingMenus() {
      return menus.map(menu => ({ options: menu.options, value: menu.value, at: menu.at }));
    },
    async choose(value: string | null) {
      const menu = menus.shift();
      if (!menu) return false;
      menu.resolve(value);
      await Promise.resolve();
      await Promise.resolve();
      if (!value) document.getElementById(menu.at)?.focus({ preventScroll: true });
      return true;
    },
    cardsEnabled(enabled: boolean) { cardsEnabled = enabled; },
    confirm(answer: boolean) { confirmed = answer; },
    pickDate(answer: string | null) { date = answer; },
    pickTime(answer: string | null) { time = answer; },
    prefs: (values: Data["prefs"]) => call("prefs", values),
    pickLook(answer: typeof look) { look = answer; },
    pickTask: (id: TaskId | null) => call("chooseTask", id),
    pickFolder: (id: FolderId | null) => call("chooseFolder", id),
    folders: (folders: FixtureFolder[], shares: Data["shares"] = []) => call("folders", folders, shares),
    writable: (enabled: boolean) => call("writable", enabled),
    applied: () => call<PluginOp[][]>("applied"),
    dependencies: (edges: Data["dependencies"]) => call("dependencies", edges),
    completions: (rows: Data["completions"]) => call("completions", rows),
    native: (tasks: FixtureTask[], denied = false) => call("native", tasks, denied),
    deleted: (id: TaskId) => call("deleted", id),
    back() {
      const callback = backs.pop();
      if (callback) callback();
      else if (context.place === "dialog" || context.place === "menu") void ui.close();
      return !!callback;
    },
    seed: (values: Record<string, Json>, replace = false) => call("seed", values, replace),
    notify: () => call("notify"),
    snapshot: () => call<Record<string, Json>>("snapshot"),
    failNext: (method: FailureSite, code: ErrorCode = "failed") => call("failNext", method, code),
    setContext(next: Partial<Pick<FrameContext, "language" | "layout" | "task" | "folder" | "item">> & { theme?: Partial<Appearance["theme"]> }) {
      context = { ...context, ...next, theme: { ...context.theme, ...next.theme } };
      applyTheme();
      if (context.place === "page" || context.id === "task-goal") parent.postMessage({ method: "context", args: [context] }, "*");
      for (const listener of [...contexts]) listener(context);
    },
  };
  Object.assign(window, { nt: guarded(host), mockNt });

  // Fixture-only palette and component metrics. Leave the plugin's own layout untouched.
  function applyTheme() {
    const root = document.documentElement;
    const { base, dark } = context.theme;
    const shade = { default: 24, plain: 0, paper: 48, glass: 32 }[base];
    const tone = dark ? 255 - shade : shade;
    root.dataset.ntTheme = base;
    root.dataset.ntScheme = root.style.colorScheme = dark ? "dark" : "light";
    root.style.setProperty("--nt-text", `rgb(${tone}, ${tone}, ${tone})`);
    root.style.setProperty("--nt-text-variant", dark ? "rgb(204, 204, 204)" : "rgb(80, 80, 80)");
  }
  const style = document.createElement("style");
  style.textContent = `
    :root {
      --nt-space: 16px; --nt-font-size: 16px; --nt-title-weight: 600; --nt-font-weight: 400;
      --nt-font: system-ui, sans-serif; --nt-title-font: var(--nt-font); --nt-line-height: 1.45;
      --nt-radius: 16px; --nt-radius-small: 8px; --nt-radius-button: 20px; --nt-card-margin: 16px;
      --nt-primary: #285ba0; --nt-on-primary: white; --nt-primary-container: #d6e6ff;
      --nt-on-primary-container: #142d58; --nt-error: #b42123; --nt-group: white;
      --nt-surface: #f8f8fa; --nt-surface-high: #e4e6eb; --nt-outline-variant: #ccc; --nt-outline: #777;
      --nt-surface-container: var(--nt-surface-high); --nt-press: #80808018;
      font: var(--nt-font-weight) var(--nt-font-size)/var(--nt-line-height) var(--nt-font); color: var(--nt-text);
    }
    :root[data-nt-scheme=dark] { --nt-group: #242428; --nt-surface: #17171b; --nt-primary: #abcaff;
      --nt-on-primary: #142d58; --nt-primary-container: #25436c; --nt-on-primary-container: white;
      --nt-error: #ffb4ad; --nt-surface-high: #33353b; --nt-outline-variant: #555; --nt-outline: #aaa; }
    :root[data-nt-theme=plain] { --nt-radius: 0; --nt-card-margin: 0px; --nt-radius-button: 4px; }
    :root[data-nt-theme=paper] { --nt-radius: 4px; --nt-radius-button: 6px; --nt-card-edge: 0 0 0 1px var(--nt-outline-variant); }
    :root[data-nt-theme=glass] { --nt-card-backdrop: blur(12px); --nt-group: color-mix(in srgb,var(--nt-surface) 68%,transparent); }
    body { margin: 0; } * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    input, textarea { min-width: 0; max-width: 100%; min-height: 48px; padding: 0 14px; font: inherit;
      color: var(--nt-text); background: var(--nt-group); border: 1px solid var(--nt-outline-variant); border-radius: var(--nt-radius-small); }
    textarea { padding-block: 10px; }
    button { min-height: 40px; padding: 0 20px; border: 0; border-radius: var(--nt-radius-button); white-space: nowrap;
      font: inherit; font-size: 14px; font-weight: 600; color: var(--nt-on-primary); background: var(--nt-primary); }
  `;
  document.head.prepend(style);
  applyTheme();
  function component(name: string, template: string, attrs: string[] = [], update?: (host: HTMLElement, root: ShadowRoot) => void) {
    customElements.define(name, class extends HTMLElement {
      static observedAttributes = attrs;
      constructor() {
        super();
        this.attachShadow({ mode: "open" }).innerHTML = template;
      }
      connectedCallback() { this.attributeChangedCallback(); }
      attributeChangedCallback() { update?.(this, this.shadowRoot!); }
    });
  }
  component("nt-empty", `
    <style>
      :host { display:block; padding:48px var(--nt-space); text-align:center; color:var(--nt-text-variant) }
      :host([icon])::before { content:''; display:block; height:40px; margin-bottom:12px }
      div { font-size:17px; color:var(--nt-text) } div+div { margin-top:4px; font-size:14px; color:inherit }
    </style><div><slot></slot></div><div><slot name="sub"></slot></div>`);
  component("nt-card", `
    <style>
      :host { display:block; margin-inline:var(--nt-card-margin) }
      :host([label])::before { content:attr(label); display:block; overflow-wrap:anywhere; font-size:14px; padding-block:8px; }
      div { position:relative; overflow:clip; background:var(--nt-group); border-radius:var(--nt-radius);
        box-shadow:var(--nt-card-edge); backdrop-filter:var(--nt-card-backdrop) }
    </style><div><slot></slot></div><slot name="note"></slot>`);
  const keyedButtons = new WeakSet<HTMLElement>();
  component("nt-button", `
    <style>
      :host { display:inline-flex }
      button { display:inline-flex; align-items:center; justify-content:center; flex:auto; gap:8px; min-height:40px;
        padding:0 20px; border:0; border-radius:var(--nt-radius-button); font:inherit; font-size:14px; font-weight:600;
        white-space:nowrap; color:var(--nt-on-primary); background:var(--nt-primary) }
      :host([variant=tonal]) button { color:var(--nt-on-primary-container); background:var(--nt-primary-container) }
      :host(:is([variant=text],[variant=danger])) button { padding:0 14px; color:var(--nt-primary); background:none }
      :host([variant=danger]) button { color:var(--nt-error) } button:disabled { opacity:.45 }
    </style><button tabindex="-1"><slot></slot></button>`, ["disabled", "aria-label"], (host, root) => {
      const button = root.querySelector("button")!;
      button.disabled = host.hasAttribute("disabled");
      const label = host.getAttribute("aria-label");
      if (label) button.setAttribute("aria-label", label);
      else button.removeAttribute("aria-label");
      host.tabIndex = host.hasAttribute("disabled") ? -1 : 0;
      if (!keyedButtons.has(host)) {
        keyedButtons.add(host);
        host.addEventListener("keydown", event => {
          if (host.hasAttribute("disabled") || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          host.click();
        });
      }
    });
  for (const name of ["nt-icon", "nt-glyph"]) {
    component(name, `<style>:host { display:inline-flex; vertical-align:middle }</style><span></span>`, ["size"], (host, root) => {
      const icon = root.querySelector("span")!;
      icon.style.width = icon.style.height = `${Number(host.getAttribute("size")) || 20}px`;
    });
  }

  // Option children live in the light DOM for host components. Mirror them into
  // the shadow control so plugin code can use the documented value / change and
  // disabled contracts just as it does in NextTodo.
  const optionsOf = (host: HTMLElement) => [...host.children].filter(child => child.tagName === "OPTION") as HTMLOptionElement[];

  class MockSelect extends HTMLElement {
    static observedAttributes = ["value", "disabled"];
    private select: HTMLSelectElement;
    private syncing = false;
    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `<style>
        :host { display:inline-flex; min-width:0; max-width:100%; vertical-align:middle }
        select { min-width:0; width:100%; min-height:44px; padding:0 12px; font:inherit; color:var(--nt-text);
          background:var(--nt-group); border:1px solid var(--nt-outline-variant); border-radius:var(--nt-radius-small) }
      </style><select tabindex="-1"></select>`;
      this.select = root.querySelector("select")!;
      this.select.addEventListener("change", () => {
        this.setAttribute("value", this.select.value);
        this.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    connectedCallback() {
      this.sync();
      if (this.id) this.select.id = this.id;
      if (!this.hasAttribute("tabindex")) this.tabIndex = 0;
    }
    get value() { this.sync(); return this.select.value; }
    set value(value: string) {
      this.sync();
      this.select.value = value ?? "";
      if (this.getAttribute("value") !== this.select.value) this.setAttribute("value", this.select.value);
    }
    get disabled() { return this.hasAttribute("disabled"); }
    set disabled(value: boolean) { this.toggleAttribute("disabled", !!value); }
    attributeChangedCallback(name: string) {
      if (name === "disabled") {
        this.select.disabled = this.disabled;
        if (this.disabled) this.removeAttribute("tabindex");
        else if (!this.hasAttribute("tabindex")) this.tabIndex = 0;
      }
      else if (name === "value" && !this.syncing) this.sync();
    }
    private sync() {
      if (!this.select || this.syncing) return;
      this.syncing = true;
      const options = optionsOf(this);
      const key = options.map(option => `${option.value}\u0000${option.textContent}\u0000${option.disabled}\u0000${option.selected}`).join("\u0001");
      if (key !== (this.select.dataset.sync ?? "")) {
        const previous = this.select.value;
        const remembered = this.getAttribute("value");
        const chosen = options.some(option => option.value === previous) ? previous
          : remembered !== null && options.some(option => option.value === remembered) ? remembered
          : options.find(option => option.selected)?.value ?? options[0]?.value ?? "";
        this.select.replaceChildren(...options.map(option => {
          const copy = document.createElement("option");
          copy.value = option.value;
          copy.textContent = option.textContent;
          copy.disabled = option.disabled;
          return copy;
        }));
        this.select.value = chosen;
        this.select.dataset.sync = key;
      }
      this.select.disabled = this.disabled;
      this.syncing = false;
    }
  }
  customElements.define("nt-select", MockSelect);

  class MockSegmented extends HTMLElement {
    static observedAttributes = ["value", "disabled"];
    private current = "";
    private rendering = false;
    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `<style>
        :host { display:inline-flex; max-width:100%; min-width:0 }
        .track { display:flex; max-width:100%; padding:3px; gap:2px; background:var(--nt-surface-high);
          border-radius:var(--nt-radius-button) }
        ::slotted(option) { appearance:none; flex:1 1 0; min-width:0; min-height:36px; padding:6px 12px;
          display:inline-flex; align-items:center; justify-content:center; text-align:center; white-space:nowrap;
          overflow:hidden; text-overflow:ellipsis; font:inherit; font-size:14px; color:var(--nt-text-variant); cursor:pointer }
        ::slotted(option[aria-selected=true]) { background:var(--nt-primary-container); color:var(--nt-on-primary-container); font-weight:600 }
        :host([disabled]) ::slotted(option) { cursor:default; opacity:.5 }
      </style><div class="track" role="group"><slot></slot></div>`;
      this.addEventListener("click", event => {
        const target = event.target instanceof Element ? event.target.closest("option") : null;
        if (!target || !this.contains(target) || this.hasAttribute("disabled")) return;
        this.value = (target as HTMLOptionElement).value;
        this.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    connectedCallback() {
      this.sync();
      if (!this.hasAttribute("role")) this.setAttribute("role", "group");
      if (!this.hasAttribute("tabindex") && !this.hasAttribute("disabled")) this.setAttribute("tabindex", "0");
    }
    get value() { this.sync(); return this.current; }
    set value(value: string) {
      this.sync();
      const options = optionsOf(this);
      const next = options.some(option => option.value === value) ? value : "";
      this.current = next;
      this.render(options);
      if (this.getAttribute("value") !== next) this.setAttribute("value", next);
    }
    attributeChangedCallback(name: string) {
      if (this.rendering) return;
      if (name === "value") {
        const options = optionsOf(this);
        const wanted = this.getAttribute("value") ?? "";
        if (options.some(option => option.value === wanted)) {
          this.current = wanted;
          this.render(options);
        }
      }
    }
    private render(options: HTMLOptionElement[]) {
      this.rendering = true;
      for (const option of options) {
        if (option.value === this.current) option.setAttribute("aria-selected", "true");
        else option.removeAttribute("aria-selected");
      }
      this.rendering = false;
    }
    private sync() {
      if (this.rendering) return;
      const options = optionsOf(this);
      let next = this.current;
      if (!options.some(option => option.value === next)) {
        const wanted = this.getAttribute("value");
        next = wanted !== null && options.some(option => option.value === wanted) ? wanted
          : options.find(option => option.selected || option.hasAttribute("selected"))?.value ?? options[0]?.value ?? "";
      }
      this.current = next;
      this.render(options);
    }
  }
  customElements.define("nt-segmented", MockSegmented);

  component("nt-progress", `
    <style>
      :host { display:block; height:6px; overflow:hidden; border-radius:999px; background:var(--nt-surface-high) }
      div { height:100%; width:var(--mock-progress, 0%); border-radius:inherit; background:var(--nt-primary); transition:width .2s }
    </style><div></div>`, ["value", "max"], (host, root) => {
      const max = Number(host.getAttribute("max")) || 1;
      const value = Math.max(0, Math.min(max, Number(host.getAttribute("value")) || 0));
      root.querySelector<HTMLElement>("div")!.style.setProperty("--mock-progress", `${value / max * 100}%`);
    });

  class MockChip extends HTMLElement {
    static observedAttributes = ["disabled", "selected", "role"];
    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `<style>
        :host { display:inline-flex; align-items:center; justify-content:center; min-height:36px; padding:0 12px;
          border-radius:var(--nt-radius-button); color:var(--nt-text-variant); background:var(--nt-surface-high);
          font-size:14px; cursor:pointer; user-select:none; outline-offset:2px }
        :host([selected]) { color:var(--nt-on-primary-container); background:var(--nt-primary-container); font-weight:600 }
        :host([disabled]) { opacity:.45; cursor:default }
        :host(:focus-visible) { outline:2px solid var(--nt-primary) }
      </style><slot></slot>`;
      this.addEventListener("keydown", event => {
        if (event.defaultPrevented || this.hasAttribute("disabled") || this.getAttribute("role") === "checkbox") return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        this.click();
      });
    }
    connectedCallback() { this.reflect(); }
    attributeChangedCallback() { this.reflect(); }
    private reflect() {
      if (this.hasAttribute("disabled")) this.removeAttribute("tabindex");
      else if (!this.hasAttribute("tabindex") && this.getAttribute("role") !== "checkbox") this.tabIndex = 0;
    }
  }
  customElements.define("nt-chip", MockChip);

  component("nt-badge", `
    <style>
      :host { display:inline-flex; align-items:center; min-height:22px; padding:0 8px; border-radius:999px;
        font-size:12px; font-weight:600; color:var(--nt-text-variant); background:var(--nt-surface-high) }
    </style><slot></slot>`);

  const keyedRows = new WeakSet<HTMLElement>();
  component("nt-row", `
    <style>
      :host { display:flex; align-items:center; gap:12px; min-height:56px; padding:10px 0; position:relative }
      :host([clickable]) { cursor:pointer }
      .copy { display:flex; flex-direction:column; gap:2px; flex:1 1 auto; min-width:0 }
      ::slotted([slot=sub]) { display:block; color:var(--nt-text-variant); font-size:.86rem; overflow-wrap:anywhere }
      ::slotted([slot=end]) { flex:none; margin-inline-start:auto }
    </style><div class="copy"><slot></slot><slot name="sub"></slot></div><slot name="end"></slot>`, [], host => {
      if (keyedRows.has(host)) return;
      keyedRows.add(host);
      host.addEventListener("keydown", event => {
        if (!host.hasAttribute("clickable") || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        host.click();
      });
    });

}
