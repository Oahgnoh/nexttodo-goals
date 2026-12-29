import type { Context, Nt } from "@nexttodo/plugin";
import { goalStore } from "./goals";

// Only the appearance fields supported by API 1.2. No account or task access.
export type Appearance = Pick<Context, "language" | "layout"> & {
  theme: Pick<Context["theme"], "base" | "dark">;
};

// The only SDK boundary. Neither frame has a reason to read or modify tasks.
export const ui: Pick<Nt["ui"], "dialog" | "close" | "onBack" | "confirm" | "pickLook" | "pickDate"> = nt.ui;
export const store = goalStore(nt.storage);
export const newId = () => nt.id();
export const dialogArgs = () => nt.context.args;
export const formatDate = (value: string) => nt.format.date(value).catch(() => value);

export function connect(main: HTMLElement, render: (view: Appearance) => void, refresh?: () => void) {
  function update({ language, layout, theme }: Appearance) {
    document.documentElement.lang = language;
    main.dataset.layout = layout;
    main.dataset.theme = theme.base;
    main.style.colorScheme = theme.dark ? "dark" : "light";
    render({ language, layout, theme: { base: theme.base, dark: theme.dark } });
  }
  function mount() {
    update(nt.context);
    const offContext = nt.on("context", update);
    const offData = refresh && nt.on("data", refresh);
    refresh?.();
    window.addEventListener("pagehide", () => {
      offContext();
      offData?.();
    }, { once: true });
  }
  mount();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) mount();
  });
}

export function errorKey(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? error.code : null;
  switch (code) {
    case "conflict": return "conflict";
    case "not_found": return "missing";
    case "forbidden": return "forbidden";
    case "too_fast": return "slowDown";
    case "unsupported": return "unsupported";
    case "quota":
    case "invalid": return "capacity";
    default: return "failed";
  };
}
