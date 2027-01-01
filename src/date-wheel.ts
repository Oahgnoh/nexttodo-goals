import { el, icon, ntButton } from "./dom";
import { ui } from "./host";
import { validDay } from "./periods";
import "./date-wheel.css";

export type DateWheelText = {
  title: string;
  year: string;
  month: string;
  day: string;
  cancel: string;
  confirm: string;
};

export type DateWheelOptions = {
  value: string;
  language: "zh" | "en";
  dark?: boolean;
  layout?: "narrow" | "wide";
  text: DateWheelText;
  trigger?: HTMLElement | null;
};

type Choice = { value: string; label: string };
type WheelHost = HTMLElement & { value: string };
type Wheel = { node: HTMLElement; set(options: Choice[], value: string): void };

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (value: number) => String(value).padStart(2, "0");

function daysIn(year: number, month: number) {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31;
}

function parse(value: string) {
  const trimmed = value.trim();
  if (!validDay(trimmed)) return null;
  const [year, month, day] = trimmed.split("-").map(Number);
  return { year, month, day };
}

function toOption(choice: Choice) {
  const option = document.createElement("option");
  option.value = choice.value;
  option.label = choice.label;
  option.textContent = choice.label;
  return option;
}

function makeColumn(label: string, onChange: (value: string) => void): Wheel {
  if (customElements.get("nt-wheel")) {
    const node = document.createElement("nt-wheel") as WheelHost;
    node.className = "date-picker-wheel";
    node.setAttribute("aria-label", label);
    node.addEventListener("change", () => onChange(node.value));
    return {
      node,
      set(options, value) {
        node.replaceChildren(...options.map(toOption));
        node.setAttribute("value", value);
      },
    };
  }
  const node = el("select", "date-picker-select") as HTMLSelectElement;
  node.setAttribute("aria-label", label);
  node.addEventListener("change", () => onChange(node.value));
  return {
    node,
    set(options, value) {
      node.replaceChildren(...options.map(toOption));
      node.value = value;
    },
  };
}

// The picker lives inside the dialog's iframe. It covers the whole frame so
// the host's scroll position cannot push the sheet off screen.
let dismissActive: (() => void) | null = null;

export function pickDateWheel({ value, language, dark = false, layout = "narrow", text, trigger }: DateWheelOptions): Promise<string | null> {
  if (dismissActive) return Promise.resolve(null);
  const today = new Date();
  const state = parse(value) ?? { year: today.getFullYear(), month: today.getMonth() + 1, day: today.getDate() };
  const minYear = Math.min(1900, state.year);
  const maxYear = Math.max(2100, state.year);

  const overlay = el("div", "date-picker-overlay");
  overlay.dataset.scheme = dark ? "dark" : "light";
  overlay.dataset.layout = layout;
  const viewport = el("div", "date-picker-viewport");
  viewport.classList.add("measuring");
  const sheet = el("section", "date-picker-sheet");
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "date-picker-title");
  sheet.tabIndex = -1;

  const head = el("div", "date-picker-head");
  const heading = el("h2", "date-picker-title", text.title);
  heading.id = "date-picker-title";
  const closeButton = el("button", "date-picker-close", icon("x")) as HTMLButtonElement;
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", text.cancel);
  head.append(heading, closeButton);

  const body = el("div", "date-picker-body");
  const wheels = el("div", "date-picker-wheels");
  body.append(wheels);

  const actions = el("div", "date-picker-actions");
  const cancelButton = ntButton("text", text.cancel);
  cancelButton.className = "date-picker-cancel";
  const confirmButton = ntButton("filled", text.confirm);
  confirmButton.className = "date-picker-confirm";
  actions.append(cancelButton, confirmButton);

  sheet.append(head, body, actions);
  viewport.append(sheet);
  overlay.append(viewport);

  const yearChoices: Choice[] = [];
  for (let year = minYear; year <= maxYear; year++) {
    yearChoices.push({ value: String(year), label: language === "zh" ? `${year}年` : String(year) });
  }
  const monthChoices: Choice[] = MONTHS_EN.map((name, index) => {
    const month = index + 1;
    return { value: String(month), label: language === "zh" ? `${month}月` : name };
  });
  const dayChoices = (max: number): Choice[] => Array.from({ length: max }, (_, index) => {
    const day = index + 1;
    return { value: String(day), label: language === "zh" ? `${day}日` : String(day) };
  });

  const columns: { year?: Wheel; month?: Wheel; day?: Wheel } = {};
  function syncDay(maxBefore: number) {
    const max = daysIn(state.year, state.month);
    if (max === maxBefore) return;
    state.day = Math.min(state.day, max);
    columns.day?.set(dayChoices(max), String(state.day));
  }
  columns.year = makeColumn(text.year, value => {
    const year = Math.trunc(Number(value));
    if (!Number.isFinite(year)) return;
    const maxBefore = daysIn(state.year, state.month);
    state.year = Math.min(maxYear, Math.max(minYear, year));
    syncDay(maxBefore);
  });
  columns.month = makeColumn(text.month, value => {
    const month = Math.trunc(Number(value));
    if (!Number.isFinite(month)) return;
    const maxBefore = daysIn(state.year, state.month);
    state.month = Math.min(12, Math.max(1, month));
    syncDay(maxBefore);
  });
  columns.day = makeColumn(text.day, value => {
    const day = Math.trunc(Number(value));
    if (!Number.isFinite(day)) return;
    state.day = Math.min(daysIn(state.year, state.month), Math.max(1, day));
  });
  wheels.append(columns.year.node, columns.month.node, columns.day.node);
  columns.year.set(yearChoices, String(state.year));
  columns.month.set(monthChoices, String(state.month));
  columns.day.set(dayChoices(daysIn(state.year, state.month)), String(state.day));

  const main = document.querySelector<HTMLElement>("main");
  return new Promise(resolve => {
    let settled = false;
    let observer: IntersectionObserver | undefined;
    let releaseBack: (() => void) | null = null;
    let viaKeyboard = false;

    function finish(result: string | null) {
      if (settled) return;
      settled = true;
      if (dismissActive === dismiss) dismissActive = null;
      if (releaseBack) {
        const release = releaseBack;
        releaseBack = null;
        try { release(); } catch {}
      }
      observer?.disconnect();
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      if (main) main.inert = false;
      if (trigger) {
        try { trigger.focus({ preventScroll: true, focusVisible: viaKeyboard } as FocusOptions); }
        catch { trigger.focus({ preventScroll: true }); }
      }
      resolve(result);
    }
    const dismiss = () => finish(null);
    function onKey(event: KeyboardEvent) {
      viaKeyboard = true;
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    }
    function finishFit() {
      viewport.classList.remove("measuring");
      sheet.focus({ preventScroll: true });
    }
    function fit() {
      if (typeof IntersectionObserver === "undefined") {
        finishFit();
        return;
      }
      observer = new IntersectionObserver((entries, current) => {
        if (current !== observer) return;
        const frame = entries.find(entry => entry.target === overlay);
        if (!frame) {
          if (entries.some(entry => entry.boundingClientRect.height - entry.intersectionRect.height > 1)) {
            current.unobserve(overlay);
            current.observe(overlay);
          }
          return;
        }
        if (!frame.intersectionRect.height) return;
        const top = Math.ceil(frame.intersectionRect.top - frame.boundingClientRect.top);
        const bottom = Math.ceil(frame.boundingClientRect.bottom - frame.intersectionRect.bottom);
        viewport.style.top = `${top}px`;
        viewport.style.bottom = `${bottom}px`;
        if (viewport.classList.contains("measuring")) {
          finishFit();
          current.observe(viewport);
        }
      }, { threshold: Array.from({ length: 201 }, (_, index) => index / 200) });
      observer.observe(overlay);
    }

    dismissActive = dismiss;
    closeButton.onclick = dismiss;
    cancelButton.onclick = dismiss;
    confirmButton.onclick = () => finish(`${String(state.year).padStart(4, "0")}-${pad(state.month)}-${pad(state.day)}`);
    overlay.addEventListener("pointerdown", () => { viaKeyboard = false; }, true);
    overlay.addEventListener("click", event => {
      if (event.target === overlay || event.target === viewport) dismiss();
    });
    document.addEventListener("keydown", onKey, true);
    if (typeof ui.onBack === "function") {
      try {
        releaseBack = ui.onBack(() => {
          // The host already consumed this back level; don't release it again.
          releaseBack = null;
          dismiss();
        });
      } catch { releaseBack = null; }
    }
    if (main) main.inert = true;
    document.body.append(overlay);
    fit();
  });
}
