import type { Appearance, PageHost } from "../src/host";

// Injected before the page module, as a host would do. No user or task fixtures.
export function installMockNt(initial: Appearance) {
  let context = initial;
  const listeners = new Set<(value: Appearance) => void>();
  const unexpected: string[] = [];
  const host: PageHost = {
    get context() { return context; },
    on(event, listener) {
      if (event !== "context") throw new Error(`Unexpected subscription: ${event}`);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  function applyTheme() {
    const style = document.documentElement.style;
    const shade = { default: 24, plain: 0, paper: 48, glass: 32 }[context.theme.base];
    const tone = context.theme.dark ? 255 - shade : shade;
    style.setProperty("--nt-text", `rgb(${tone}, ${tone}, ${tone})`);
    style.setProperty("--nt-text-variant", context.theme.dark ? "rgb(204, 204, 204)" : "rgb(80, 80, 80)");
  }

  Object.assign(window, {
    nt: new Proxy(host, {
      get(target, key) {
        if (key === "context" || key === "on") return target[key];
        unexpected.push(String(key));
        throw Object.assign(new Error(`Unexpected API: ${String(key)}`), { code: "forbidden" });
      },
    }),
    mockNt: {
      unexpected,
      get subscriptions() { return listeners.size; },
      setContext(next: Appearance) {
        context = next;
        applyTheme();
        for (const listener of listeners) listener(context);
      },
    },
  });

  // Approximate the iframe defaults and the two slots, not the client's artwork or palettes.
  customElements.define("nt-empty", class extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML = `
        <style>
          :host { display: block; padding: 48px var(--nt-space); text-align: center; }
          :host([icon])::before { content: ''; display: block; height: 40px; margin-bottom: 12px; }
        </style>
        <div><slot></slot></div><div><slot name="sub"></slot></div>`;
    }
  });
  document.addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent = `
      :root { --nt-space: 16px; --nt-font-size: 16px; --nt-title-weight: 600; font-size: var(--nt-font-size); }
      body { margin: 0; }
      * { box-sizing: border-box; }`;
    document.head.prepend(style);
    applyTheme();
  });
}
