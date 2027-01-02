// Match NextTodo's Next list (v1.10.1596, views/drag.ts). The plugin frame has
// one scrolling document; each status group is its own drop target.
const slop = 8;
const holdMs = 450;
const edge = 56;
const step = 8;

function preview(group: HTMLElement, row: HTMLElement, down: PointerEvent, cancel: () => void) {
  const rows = [...group.children] as HTMLElement[];
  const from = rows.indexOf(row);
  const boxes = rows.map(node => node.getBoundingClientRect());
  const box = boxes[from];
  const start = group.getBoundingClientRect().top;
  const touch = down.pointerType !== "mouse";
  const pulse = (ms: number) => {
    if (touch && nt.context.can?.vibrate) void nt.device.vibrate(ms).catch(() => {});
  };

  // A fixed child of the glass card would scroll with its backdrop filter.
  // Keep the copy in the page instead, with the card's theme and container queries.
  const card = group.closest<HTMLElement>(".linked-tasks")!;
  const divider = card.querySelector(".task-divider");
  const below = divider?.nextElementSibling === group;
  const ghost = document.createElement("ul");
  ghost.className = "linked-tasks task-drag-ghost";
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.dataset.controls = card.dataset.controls;
  ghost.dataset.motion = group.dataset.motion;
  ghost.style.setProperty("--hero-color", getComputedStyle(card).getPropertyValue("--hero-color"));
  ghost.style.top = `${box.top}px`;
  ghost.style.left = `${box.left}px`;
  ghost.style.width = `${box.width}px`;
  ghost.append(row.cloneNode(true));
  for (const node of ghost.querySelectorAll("[id]")) node.removeAttribute("id");
  const main = group.closest("main")!;
  main.append(ghost);
  group.classList.add("reordering");
  row.dataset.lifted = "";
  pulse(10);

  let x = down.clientX, y = down.clientY;
  let held = touch, to = from;
  function layout() {
    const boundary = divider?.getBoundingClientRect();
    const across = !!boundary && (below ? y < boundary.bottom : y > boundary.top);
    ghost.toggleAttribute("data-blocked", across);
    const outside = x < 0 || x > innerWidth;
    const width = outside ? Math.min(220, box.width) : box.width;
    const dx = x - down.clientX, dy = y - down.clientY;
    ghost.style.width = `${width}px`;
    ghost.style.left = `${outside ? Math.max(box.left, down.clientX - width + 24) : box.left}px`;
    ghost.style.transform = `translate(${dx}px, ${dy}px)`;

    // Cross a neighbour when the leading edge passes its original midpoint.
    // Use untransformed measurements even while a previous shift is animating.
    const shift = dy + start - group.getBoundingClientRect().top;
    let target = from;
    if (!held && !outside && !across) {
      if (shift < 0) {
        while (target > 0 && box.top + shift <= boxes[target - 1].top + boxes[target - 1].height / 2) target--;
      } else {
        while (target < rows.length - 1 && box.bottom + shift > boxes[target + 1].top + boxes[target + 1].height / 2) target++;
      }
    }
    if (target === to) return;
    to = target;
    pulse(5);
    rows.forEach((node, i) => {
      const by = i >= to && i < from ? box.height : i > from && i <= to ? -box.height : 0;
      node.style.transform = by ? `translateY(${by}px)` : "";
    });
  }

  const heights = new Map<Element, number>(rows.map((node, i) => [node, boxes[i].height]));
  const resized = new ResizeObserver(entries => {
    if (entries.some(entry => Math.abs(entry.borderBoxSize[0].blockSize - heights.get(entry.target)!) > .5)) cancel();
  });
  for (const node of rows) resized.observe(node, { box: "border-box" });
  function scroll() {
    if (!group.isConnected) return cancel();
    if (!held && !ghost.hasAttribute("data-blocked") && x >= 0 && x <= innerWidth) {
      if (y < edge) window.scrollBy(0, -step);
      else if (y > innerHeight - edge) window.scrollBy(0, step);
    }
    layout();
    frame = requestAnimationFrame(scroll);
  }
  let frame = requestAnimationFrame(scroll);
  return {
    move(event: PointerEvent) {
      x = event.clientX;
      y = event.clientY;
      if (Math.hypot(x - down.clientX, y - down.clientY) > slop) held = false;
      layout();
    },
    finish(drop: boolean, commit: Move) {
      cancelAnimationFrame(frame);
      resized.disconnect();
      ghost.remove();
      group.classList.remove("reordering");
      delete row.dataset.lifted;
      for (const node of rows) node.style.transform = "";
      if (!drop || from === to || !group.isConnected || group.closest('[aria-busy="true"]')) return;
      if (rows.some((node, i) => Math.abs(node.getBoundingClientRect().height - boxes[i].height) > .5)) return;
      commit(from, to);
    },
  };
}

type Move = (from: number, to: number) => void;

export function enableTaskDrag(group: HTMLElement, move: Move) {
  group.dataset.motion = nt.context.theme.motion ?? nt.context.theme.base;
  let pending = false, spent = false;
  let lifted: ReturnType<typeof preview> | undefined;
  const busy = () => group.closest('[aria-busy="true"]') || group.parentElement?.querySelector("[data-leaving]");
  function commit(from: number, to: number) {
    // Settle immediately; the regular board redraw reconciles success or restores a rejected drop.
    const focus = document.activeElement;
    const row = group.children[from];
    group.insertBefore(row, group.children[to + Number(to > from)] ?? null);
    if (focus instanceof HTMLElement && row.contains(focus)) focus.focus({ preventScroll: true });
    move(from, to);
  }
  group.addEventListener("keydown", event => {
    if (!event.altKey || event.ctrlKey || event.metaKey || pending || busy()) return;
    if (!(event.target instanceof Element) || !event.target.matches("button.task-open")) return;
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const from = [...group.children].indexOf(event.target.closest(".task-row")!);
    if (group.children[from + step]) commit(from, from + step);
  });
  // Let a normal swipe scroll. Only after a long press does the finger own the row.
  group.addEventListener("touchmove", event => { if (lifted) event.preventDefault(); }, { passive: false });
  group.oncontextmenu = event => { if (pending) event.preventDefault(); };
  group.addEventListener("click", event => {
    if (spent && event.detail) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  group.onpointerdown = down => {
    if (pending || !down.isPrimary) return;
    spent = false;
    if (down.button !== 0 || down.ctrlKey || busy() || !(down.target instanceof Element)) return;
    if (down.target.closest(".task-check, .task-manage")) return;
    const row = down.target.closest<HTMLElement>(".task-row");
    if (!row || !row.querySelector("button.task-open")) return;
    pending = true;
    const controller = new AbortController();
    const { signal } = controller;
    const capture = { signal, capture: true };
    const mouse = down.pointerType === "mouse";
    function end(drop: boolean) {
      window.clearTimeout(timer);
      controller.abort();
      pending = false;
      lifted?.finish(drop, commit);
      lifted = undefined;
    }
    const cancel = () => end(false);
    const lift = () => {
      if (!group.isConnected || busy()) return cancel();
      row.setPointerCapture(down.pointerId);
      spent = true;
      lifted = preview(group, row, down, cancel);
    };
    const timer = mouse ? undefined : window.setTimeout(lift, holdMs);
    window.addEventListener("pointerdown", e => { if (!e.isPrimary) cancel(); }, capture);
    window.addEventListener("pointermove", event => {
      if (event.pointerId !== down.pointerId) return;
      if (!lifted && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > slop) {
        if (!mouse) return cancel();
        lift();
      }
      if (lifted) {
        event.stopPropagation();
        lifted.move(event);
      }
    }, capture);
    window.addEventListener("pointerup", e => { if (e.pointerId === down.pointerId) end(true); }, capture);
    window.addEventListener("pointercancel", e => { if (e.pointerId === down.pointerId) cancel(); }, capture);
    row.addEventListener("lostpointercapture", e => {
      if (e.target === row && e.pointerId === down.pointerId) cancel();
    }, { signal });
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    }, capture);
    window.addEventListener("blur", cancel, { signal });
    window.addEventListener("pagehide", cancel, { signal });
    window.addEventListener("resize", cancel, { signal });
  };
}
