import { el, icon, ntButton } from "./dom";
import "./folder-picker.css";

export type FolderPickerText = {
  title: string;
  root: string;
  cancel: string;
  empty: string;
};

export type FolderPickerFolder = {
  id: string;
  name: string;
  path: string;
};

export type FolderPickerResult = { id: string | null };

export type FolderPickerOptions = {
  folders: FolderPickerFolder[];
  value?: string | null;
  trigger?: HTMLElement | null;
  text: FolderPickerText;
};

let dismissActive: (() => void) | null = null;

// A full-page opaque dialog for choosing a task's folder, including the root.
export function pickFolderSheet({ folders, value, trigger, text }: FolderPickerOptions): Promise<FolderPickerResult | null> {
  if (dismissActive) return Promise.resolve(null);

  const overlay = el("div", "folder-picker-overlay");
  const sheet = el("section", "folder-picker-sheet");
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "folder-picker-title");
  sheet.tabIndex = -1;

  const head = el("div", "folder-picker-head");
  const heading = el("h2", "folder-picker-title", text.title);
  heading.id = "folder-picker-title";
  const closeButton = el("button", "folder-picker-close", icon("x")) as HTMLButtonElement;
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", text.cancel);
  head.append(heading, closeButton);

  const body = el("div", "folder-picker-body");
  const list = el("div", "fields folder-picker-list");
  let pick: (result: FolderPickerResult | null) => void = () => {};

  function addRow(id: string | null, symbol: string, label: string) {
    const row = el("button", "field-row folder-choice") as HTMLButtonElement;
    row.type = "button";
    if (id === null) row.dataset.root = "";
    else row.dataset.folder = id;
    const main = el("span", "field-main");
    const badge = el("span", "field-icon");
    const glyph = icon(symbol);
    glyph.setAttribute("size", "20");
    badge.append(glyph);
    const name = el("span", "field-label", label);
    main.append(badge, name);
    row.append(main);
    row.setAttribute("aria-pressed", String(id === value));
    if (id === value) {
      row.classList.add("selected");
      const mark = icon("check");
      mark.setAttribute("size", "20");
      row.append(mark);
    }
    row.onclick = () => pick({ id });
    list.append(row);
  }

  addRow(null, "house", text.root);
  for (const item of folders) addRow(item.id, "folder", item.path || item.name);
  if (!folders.length) list.append(el("p", "group-note folder-picker-empty", text.empty));
  body.append(list);

  const actions = el("div", "folder-picker-actions");
  const cancelButton = ntButton("text", text.cancel);
  cancelButton.className = "cancel folder-picker-cancel";
  actions.append(cancelButton);

  sheet.append(head, body, actions);
  overlay.append(sheet);

  const main = document.querySelector<HTMLElement>("main");
  return new Promise(resolve => {
    let settled = false;
    function finish(result: FolderPickerResult | null) {
      if (settled) return;
      settled = true;
      if (dismissActive === dismiss) dismissActive = null;
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      if (main) main.inert = false;
      trigger?.focus({ preventScroll: true });
      resolve(result);
    }
    const dismiss = () => finish(null);
    pick = finish;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    }
    dismissActive = dismiss;
    closeButton.onclick = dismiss;
    cancelButton.onclick = dismiss;
    document.addEventListener("keydown", onKey, true);
    if (main) main.inert = true;
    document.body.append(overlay);
    sheet.focus({ preventScroll: true });
  });
}
