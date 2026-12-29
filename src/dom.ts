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
