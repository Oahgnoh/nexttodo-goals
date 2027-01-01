export function el(tag: string, cls = "", ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

export function icon(name: string) {
  const node = el("nt-icon");
  node.setAttribute("name", name);
  node.setAttribute("size", "18");
  node.setAttribute("aria-hidden", "true");
  return node;
}

export function ntButton(variant: "filled" | "tonal" | "text" | "danger", ...content: (Node | string)[]) {
  const button = el("nt-button", "", ...content);
  if (variant !== "filled") button.setAttribute("variant", variant);
  return button;
}

export type NtSelect = HTMLElement & { value: string };
export type NtSegmented = HTMLElement & { value: string };

// NextTodo focuses the inner button on Tab, but its closed shadow root does
// not delegate focus() after a redraw. Only make the host a focus target
// while returning to it; a permanent tabindex would change the tab order.
export function focusControl(node: HTMLElement | null, options: FocusOptions = { preventScroll: true }) {
  if (!node || node.hasAttribute("disabled") || node === document.activeElement) return;
  if (node.matches("nt-button, nt-chip, nt-row[clickable]")) {
    node.tabIndex = -1;
    const activate = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat && !node.hasAttribute("disabled")) node.click();
    };
    // nt-row already handles Enter and Space on the host itself.
    if (!node.matches("nt-row")) node.addEventListener("keydown", activate);
    const reset = () => {
      node.removeAttribute("tabindex");
      node.removeEventListener("keydown", activate);
    };
    node.focus(options);
    if (node.matches(":focus")) node.addEventListener("blur", reset, { once: true });
    else reset();
  } else node.focus(options);
}

export function progressBar(percent: number) {
  const bar = el("nt-progress", "track");
  bar.setAttribute("max", "100");
  bar.setAttribute("value", String(percent));
  bar.setAttribute("aria-hidden", "true"); // The adjacent value is already labelled.
  return bar;
}
