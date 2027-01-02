import type { Context, Data, ErrorCode, Events, FolderId, Json, Nt, PluginOp, TaskId } from "@nexttodo/plugin";

type Appearance = Pick<Context, "language" | "layout"> & {
  theme: Pick<Context["theme"], "base" | "dark"> & Partial<Pick<Context["theme"], "controls" | "motion">>;
};
type FrameContext = Appearance & Pick<Context, "place" | "id" | "args" | "task" | "folder" | "user" | "item">;
type MockUi = Pick<Nt["ui"], "confirm" | "pickDate" | "pickLook" | "pickTask" | "pickFolder" | "choose" | "open" | "toast" | "onBack" | "dialog" | "close" | "go">
  & { sound(name: string): Promise<void> };
type FixtureTask = Pick<Data["tasks"][number], "id" | "title" | "status"> & Record<string, unknown>;
type FixtureFolder = Pick<Data["folders"][number], "id" | "name"> & Partial<Data["folders"][number]>;
type FailureSite = keyof Nt["storage"] | "exitAfterApply";

// Serialized into each sandbox before its module. Only the parent owns shared state.
export function installMockNt(initial: FrameContext, writes = 0, supportsSidebarSwipe = false) {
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
  const backs: Array<() => void> = [];
  const toasts: string[] = [];
  const sounds: string[] = [];
  const sidebarSwipes: boolean[] = [];
  let confirmed = false;

  let sequence = 0;
  let folderPicks = 0;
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
  const deviceStorage: Nt["storage"] = {
    keys: () => call("device.keys"), get: key => call("device.get", key),
    set: (key, value) => call("device.set", key, value), remove: key => call("device.remove", key),
  };
  const ui: MockUi = {
    async toast(text) { toasts.push(text); },
    async sound(name) { sounds.push(name); },
    async confirm() { const answer = confirmed; confirmed = false; return answer; },
    async pickDate() { return null; },
    async pickLook() { return null; },
    pickTask: () => call<TaskId | null>("pickTask"),
    pickFolder: () => { folderPicks++; return call<FolderId | null>("pickFolder"); },
    choose: (options, how) => call<string | null>("choose", options, { at: how.at?.id ?? "", value: how.value }),
    open: id => call("open", id),
    go(...to) { return call("go", ...to); },
    ...(supportsSidebarSwipe && { sidebarSwipe(on: boolean) { sidebarSwipes.push(on); } }),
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
    cards: guarded({
      list: () => call("cards.list"),
      set: (name: string, value: unknown) => call("cards.set", name, value),
    }, "cards."),
    storage: guarded(storage, "storage."), ui: guarded(ui, "ui."),
    device: guarded({ storage: guarded(deviceStorage, "device.storage.") }, "device."),
    format: guarded({
      async date(day: string) {
        return new Intl.DateTimeFormat(context.language, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(day));
      },
    }, "format."),
  };
  const mockNt = {
    toasts,
    sidebarSwipes,
    sounds: () => [...sounds],
    get writes() { return writes; },
    get listeners() { return { context: contexts.size, data: changes.size, back: backs.length }; },
    confirm(answer: boolean) { confirmed = answer; },
    pickTask: (id: TaskId | null) => call("chooseTask", id),
    pickFolder: (id: FolderId | null) => call("chooseFolder", id),
    folderPicks: () => folderPicks,
    choose: (value: string | null) => call("chooseValue", value),
    choiceCalls: () => call<{ options: { value: string; label: string }[]; at: string; value?: string }[]>("chooseCalls"),
    folders: (folders: FixtureFolder[], shares: Data["shares"] = []) => call("folders", folders, shares),
    prefs: (prefs: Data["prefs"]) => call("prefs", prefs),
    applied: () => call<PluginOp[][]>("applied"),
    native: (tasks: FixtureTask[], denied = false) => call("native", tasks, denied),
    deleted: (id: TaskId) => call("deleted", id),
    back() {
      const callback = backs.pop();
      if (callback) callback();
      else if (context.place === "dialog" || context.place === "menu") void ui.close();
      return !!callback;
    },
    seed: (values: Record<string, Json>) => call("seed", values),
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
    const controls = context.theme.controls ?? base;
    root.dataset.ntTheme = base;
    root.dataset.ntControls = controls;
    root.dataset.ntScheme = root.style.colorScheme = dark ? "dark" : "light";
    root.style.setProperty("--mock-check-size", `${controls === "plain" ? 22 : controls === "paper" ? 17 : 24}px`);
    root.style.setProperty("--mock-check-radius", controls === "plain" ? "4px" : controls === "paper" ? "2.5px" : "50%");
    root.style.setProperty("--mock-check-margin", controls === "plain" ? "0 1px" : controls === "paper" ? "0 2px 0 3px" : "0");
    root.style.setProperty("--mock-check-border", controls === "plain" ? "1.5px" : controls === "paper" ? "1.3px" : "2px");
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
  component("nt-button", `
    <style>
      :host { display:inline-flex }
      button { display:inline-flex; align-items:center; justify-content:center; flex:auto; gap:8px; min-height:40px;
        padding:0 20px; border:0; border-radius:var(--nt-radius-button); font:inherit; font-size:14px; font-weight:600;
        white-space:nowrap; color:var(--nt-on-primary); background:var(--nt-primary) }
      :host([variant=tonal]) button { color:var(--nt-on-primary-container); background:var(--nt-primary-container) }
      :host(:is([variant=text],[variant=danger])) button { padding:0 14px; color:var(--nt-primary); background:none }
      :host([variant=danger]) button { color:var(--nt-error) } button:disabled { opacity:.45 }
      button:focus-visible { outline:2px solid var(--nt-primary); outline-offset:2px }
    </style><button><slot></slot></button>`, ["disabled", "aria-label"], (host, root) => {
      const button = root.querySelector("button")!;
      button.disabled = host.hasAttribute("disabled");
      if (host.hasAttribute("aria-label")) button.setAttribute("aria-label", host.getAttribute("aria-label")!);
      else button.removeAttribute("aria-label");
    });
  component("nt-chip", `
    <style>:host{display:inline-flex}button{min-width:0;flex:auto;border:0;border-radius:var(--nt-radius-button);
      padding:0 14px;font:inherit;color:var(--nt-text);background:var(--nt-surface-container)}
      :host([selected]) button{background:var(--nt-primary-container);color:var(--nt-on-primary-container)}</style>
    <button><slot></slot></button>`, ["selected", "disabled"], (host, root) => {
      const button = root.querySelector("button")!;
      button.disabled = host.hasAttribute("disabled");
      button.setAttribute("aria-pressed", String(host.hasAttribute("selected")));
    });
  component("nt-progress", `
    <style>:host{display:block;height:6px}div{height:100%;border-radius:var(--nt-radius-button);background:var(--nt-press)}
      .fill{background:var(--nt-primary);transition:width .3s}@media(prefers-reduced-motion:reduce){.fill{transition:none}}</style>
    <div role="progressbar"><div class="fill"></div></div>`, ["value", "max"], (host, root) => {
      const max = Number(host.getAttribute("max")) || 1;
      const value = Math.max(0, Math.min(max, Number(host.getAttribute("value")) || 0));
      root.querySelector<HTMLElement>(".fill")!.style.width = `${100 * value / max}%`;
    });
  component("nt-badge", `<style>:host{display:inline-flex;padding:2px 8px;font-size:13px}</style><slot></slot>`);
  component("nt-row", `
    <style>:host{display:block} .row{display:flex;align-items:center;min-height:52px;box-sizing:border-box;padding:8px var(--nt-space);gap:12px}
      .copy{flex:1;min-width:0}small{display:block;color:var(--nt-text-variant)}:host([chevron]) .row:after{content:'›'}</style>
    <div class="row"><div class="copy"><slot></slot><small><slot name="sub"></slot></small></div><slot name="end"></slot></div>`, ["clickable"], (host, root) => {
      const row = root.querySelector<HTMLElement>(".row")!;
      row.tabIndex = host.hasAttribute("clickable") ? 0 : -1;
      if (host.hasAttribute("clickable")) row.setAttribute("role", "button");
      host.onkeydown = event => {
        if (host.hasAttribute("clickable") && ["Enter", " "].includes(event.key)) { event.preventDefault(); host.click(); }
      };
    });
  // A local picker stands in for the host's menu. Only the documented value,
  // disabled, focus and change contract crosses the component boundary.
  customElements.define("nt-select", class extends HTMLElement {
    static observedAttributes = ["value", "disabled", "aria-label"];
    get value() { return this.getAttribute("value") ?? ""; }
    set value(value: string) { this.setAttribute("value", value); }
    constructor() {
      super();
      this.attachShadow({ mode: "open", delegatesFocus: true }).innerHTML = `<style>:host{display:inline-flex}
        select{flex:auto;min-width:0;height:48px;font:inherit;padding:0 14px;border:1px solid var(--nt-outline-variant);
        background:var(--nt-group);color:var(--nt-text);border-radius:var(--nt-radius-small)}</style><select></select>`;
      const select = this.shadowRoot!.querySelector("select")!;
      select.onchange = () => {
        this.value = select.value;
        this.dispatchEvent(new Event("change", { bubbles: true }));
      };
      new MutationObserver(() => this.syncOptions()).observe(this, { childList: true, subtree: true, characterData: true });
    }
    connectedCallback() { this.syncOptions(); }
    syncOptions() {
      this.shadowRoot!.querySelector("select")!.replaceChildren(...[...this.querySelectorAll("option")].map(o => o.cloneNode(true)));
      this.attributeChangedCallback();
    }
    attributeChangedCallback() {
      const select = this.shadowRoot!.querySelector("select")!;
      select.value = this.value;
      select.disabled = this.hasAttribute("disabled");
      select.setAttribute("aria-label", this.getAttribute("aria-label") ?? "");
    }
  });
  // Segmented control matching the host contract: light options in, value and change out,
  // buttons drawn in a shadow root the way NextTodo draws its own.
  customElements.define("nt-segmented", class extends HTMLElement {
    static observedAttributes = ["value"];
    seg: HTMLElement;
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML = `<style>
        :host { display:inline-flex; min-width:0 }
        .seg { position:relative; flex:1; display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr);
          padding:2px; border-radius:10px; background:var(--nt-surface-container) }
        .seg::before { content:""; position:absolute; top:2px; bottom:2px; left:2px; width:calc((100% - 4px) / var(--n));
          border-radius:8px; background:var(--nt-group); box-shadow:0 1px 2px rgb(0 0 0 / .12);
          transform:translateX(calc(var(--i) * 100%)); transition:transform .25s cubic-bezier(.2,0,0,1) }
        .seg:not(:has(.on))::before { opacity:0 }
        button { position:relative; min-width:0; min-height:30px; padding:0 14px; border:0; border-radius:8px;
          font:inherit; font-size:14px; font-weight:500; line-height:1.2; overflow:hidden; text-overflow:ellipsis;
          white-space:nowrap; color:var(--nt-text-variant); background:none; cursor:pointer; transition:color .2s }
        button.on { color:var(--nt-text) }
        button:focus-visible { outline:2px solid var(--nt-primary); outline-offset:1px }
        @media (prefers-reduced-motion:reduce) { .seg::before, button { transition:none } }
      </style><div class="seg"></div>`;
      this.seg = this.shadowRoot!.querySelector<HTMLElement>(".seg")!;
      this.seg.addEventListener("click", event => {
        const button = (event.target as Element).closest("button");
        if (!button || button.dataset.value === this.value) return;
        this.value = button.dataset.value!;
        this.dispatchEvent(new Event("change", { bubbles: true }));
      });
      new MutationObserver(() => this.draw()).observe(this, { childList:true, subtree:true, characterData:true, attributes:true });
    }
    get value() { return this.getAttribute("value") ?? ""; }
    set value(value: string) { this.setAttribute("value", value); }
    connectedCallback() { this.draw(); }
    attributeChangedCallback() { this.sync(); }
    draw() {
      const options = [...this.querySelectorAll("option")];
      const buttons = [...this.seg.querySelectorAll("button")];
      if (buttons.length === options.length && buttons.every((button, index) =>
        button.dataset.value === options[index].value && button.textContent === (options[index].textContent ?? ""))) {
        this.sync();
        return;
      }
      this.seg.innerHTML = options.map(option => `<button type="button" data-value="${option.value}">${option.textContent ?? ""}</button>`).join("");
      this.seg.style.setProperty("--n", String(options.length));
      this.sync();
    }
    sync() {
      const buttons = [...this.seg.querySelectorAll("button")];
      buttons.forEach(button => {
        const on = button.dataset.value === this.value;
        button.classList.toggle("on", on);
        button.setAttribute("aria-pressed", String(on));
      });
      this.seg.style.setProperty("--i", String(Math.max(0, buttons.findIndex(button => button.dataset.value === this.value))));
    }
  });
  // Wheel column matching the host contract: value, change, and clickable rows.
  customElements.define("nt-wheel", class extends HTMLElement {
    static observedAttributes = ["value"];
    col: HTMLElement;
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML = `<style>
        :host{display:inline-block;position:relative;min-width:64px;vertical-align:middle}
        .band{position:absolute;left:0;right:0;top:80px;height:40px;border-radius:10px;background:var(--nt-primary);opacity:.12;pointer-events:none}
        .col{height:200px;overflow-y:auto;display:flex;flex-direction:column;scroll-snap-type:y mandatory;overscroll-behavior:contain;scrollbar-width:none;
          -webkit-mask-image:linear-gradient(transparent,currentColor 30%,currentColor 70%,transparent);
          mask-image:linear-gradient(transparent,currentColor 30%,currentColor 70%,transparent)}
        .col::-webkit-scrollbar{display:none}
        .col::before,.col::after{content:"";flex:none;height:80px}
        button{flex:none;height:40px;padding:0 12px;border:0;border-radius:10px;scroll-snap-align:center;font:inherit;font-size:17px;
          font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--nt-text-variant);background:none;cursor:pointer;outline:none}
        button.on{color:var(--nt-primary);font-weight:600}
      </style><div class="band"></div><div class="col" role="group"></div>`;
      this.col = this.shadowRoot!.querySelector<HTMLElement>(".col")!;
      new MutationObserver(() => this.draw()).observe(this, { childList: true, subtree: true, characterData: true });
    }
    get value() { return this.getAttribute("value") ?? ""; }
    set value(value: string) { this.setAttribute("value", value); }
    connectedCallback() { this.draw(); }
    attributeChangedCallback() { this.sync(); }
    draw() {
      this.col.replaceChildren(...[...this.querySelectorAll("option")].map(option => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.value = option.value;
        button.textContent = option.label || option.textContent;
        button.addEventListener("click", () => {
          this.value = option.value;
          this.dispatchEvent(new Event("change", { bubbles: true }));
        });
        return button;
      }));
      this.sync();
    }
    sync() {
      const buttons = [...this.col.querySelectorAll("button")];
      const at = buttons.findIndex(button => button.dataset.value === this.value);
      for (const button of buttons) {
        const on = button.dataset.value === this.value;
        button.classList.toggle("on", on);
        button.setAttribute("aria-pressed", String(on));
      }
      if (at >= 0) this.col.scrollTop = at * 40;
    }
  });
  // Host switch contract: checked attribute/property, disabled, change on user toggle.
  customElements.define("nt-switch", class extends HTMLElement {
    static observedAttributes = ["checked", "disabled", "aria-label"];
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML = `<style>
        :host { display:inline-flex; align-items:center; flex:0 0 auto }
        button { position:relative; width:48px; height:28px; min-height:0; padding:0; border:0; border-radius:999px;
          background:var(--nt-outline-variant); cursor:pointer; transition:background .18s }
        button::after { content:""; position:absolute; top:3px; left:3px; width:22px; height:22px; border-radius:50%;
          background:var(--nt-group); box-shadow:0 1px 2px rgb(0 0 0 / .25); transition:transform .18s }
        :host([checked]) button { background:var(--nt-primary) }
        :host([checked]) button::after { transform:translateX(20px) }
        :host([disabled]) button { opacity:.45; cursor:default }
        button:focus-visible { outline:2px solid var(--nt-primary); outline-offset:2px }
        @media (prefers-reduced-motion:reduce) { button, button::after { transition:none } }
      </style><button type="button" role="switch"></button>`;
      const button = this.shadowRoot!.querySelector("button")!;
      button.onclick = () => {
        if (this.hasAttribute("disabled")) return;
        this.checked = !this.checked;
        this.dispatchEvent(new Event("change", { bubbles: true }));
      };
    }
    get checked() { return this.hasAttribute("checked"); }
    set checked(value: boolean) { this.toggleAttribute("checked", !!value); }
    connectedCallback() { this.attributeChangedCallback(); }
    attributeChangedCallback() {
      const button = this.shadowRoot!.querySelector("button")!;
      button.disabled = this.hasAttribute("disabled");
      button.setAttribute("aria-checked", String(this.checked));
      const label = this.getAttribute("aria-label");
      if (label) button.setAttribute("aria-label", label); else button.removeAttribute("aria-label");
    }
  });
  for (const name of ["nt-icon", "nt-glyph"]) {
    component(name, `<style>:host { display:inline-flex; vertical-align:middle }</style><span></span>`, ["size"], (host, root) => {
      const icon = root.querySelector("span")!;
      icon.style.width = icon.style.height = `${Number(host.getAttribute("size")) || 20}px`;
    });
  }
  customElements.define("nt-task", class extends HTMLElement {
    static observedAttributes = ["task"];
    cleanup: (() => void) | undefined;
    token = 0;
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML = `<style>
        :host { display:flex; align-items:center; gap:12px; box-sizing:border-box; min-height:48px; padding:8px var(--nt-space);
          color:var(--nt-text); background:var(--nt-group); font:var(--nt-font-weight) var(--nt-font-size)/var(--nt-line-height) var(--nt-font) }
        .check { display:grid; place-items:center; flex:none; box-sizing:border-box; width:var(--mock-check-size,24px); height:var(--mock-check-size,24px);
          margin:var(--mock-check-margin,0); border:var(--mock-check-border,2px) solid var(--nt-outline); border-radius:var(--mock-check-radius,50%);
          color:var(--nt-on-primary); background:var(--nt-group); font-size:14px; font-weight:700; line-height:1 }
        .check.ready { border-color:var(--nt-primary) }
        .check.waiting { border-style:dashed }
        .check.paused { border-radius:4px; color:var(--nt-text-variant) }
        .check.done { color:var(--nt-on-primary); border-color:var(--nt-primary); background:var(--nt-primary) }
        .check.dropped { color:var(--nt-text-variant); background:transparent }
        .title { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
        .due { flex:none; font-size:14px; color:var(--nt-text-variant) }
      </style><span class="check"></span><span class="title"></span><span class="due"></span>`;
      this.addEventListener("click", () => {
        const id = this.getAttribute("task");
        if (id && !this.inert) void nt.ui.open(id);
      });
    }
    connectedCallback() {
      this.cleanup = nt.on("data", () => void this.draw());
      void this.draw();
    }
    disconnectedCallback() { this.cleanup?.(); this.cleanup = undefined; }
    attributeChangedCallback(name: string) { if (name === "task" && this.isConnected) void this.draw(); }
    async draw() {
      const id = this.getAttribute("task");
      const token = ++this.token;
      if (!id) return;
      let tasks: Data["tasks"];
      try { tasks = (await nt.data()).tasks; } catch { return; }
      if (token !== this.token || !this.isConnected) return;
      const task = tasks.find(row => row.id === id);
      if (!task) return;
      const root = this.shadowRoot!;
      const check = root.querySelector<HTMLElement>(".check")!;
      check.className = `check ${task.status}`;
      check.textContent = task.status === "done" ? "✓" : task.status === "dropped" ? "×" : task.paused ? "Ⅱ" : "";
      root.querySelector(".title")!.textContent = task.title;
      root.querySelector(".due")!.textContent = task.due?.date ?? "";
    }
  });
}
