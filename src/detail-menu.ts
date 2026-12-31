// Native menus own their overlay, keyboard handling and focus return.
let generation = 0;
let openTrigger: HTMLElement | undefined;
export function closeDetailMenu() {
  generation++;
  openTrigger?.setAttribute("aria-expanded", "false");
  openTrigger = undefined;
}

export function attachMenu(_page: HTMLElement, trigger: HTMLElement, items: HTMLElement[]) {
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
  trigger.dataset.menuItems = items.map((item, index) => item.id || `menu-item-${index}`).join(" ");
  trigger.onclick = async () => {
    const token = ++generation;
    openTrigger = trigger;
    const options = items.map((item) => {
      const value = item.id || `menu-item-${items.indexOf(item)}`;
      if (!item.id) item.id = value;
      return { value, label: item.textContent?.trim() ?? "" };
    });
    const checked = items.find(item => item.getAttribute("aria-checked") === "true");
    trigger.setAttribute("aria-expanded", "true");
    try {
      const chosen = await nt.ui.choose(options, { at: trigger, ...(checked && { value: checked.id }) });
      if (token !== generation) return;
      if (chosen === null || chosen === undefined) return;
      const item = items.find(candidate => candidate.id === chosen);
      item?.click();
    } catch {
      // The page remains usable when the native menu service is unavailable.
    } finally {
      if (openTrigger === trigger) {
        openTrigger = undefined;
        trigger.setAttribute("aria-expanded", "false");
      }
    }
  };
}
