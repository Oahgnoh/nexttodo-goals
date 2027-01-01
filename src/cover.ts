import { artwork, paletteFor } from "./cover-art";
import { coverScene } from "./cover-icons";

// Each img has its own SVG document: even identical scene IDs on the same
// page cannot bind to a neighbour's gradients. Only cache resolved colours
// and preset scenes, never goal names, IDs or other user data.
const sources = new Map<string, string>();

export function coverImage(icon: string | null, hue: string) {
  const scene = coverScene(icon);
  const key = scene + hue;
  let src = sources.get(key);
  if (!src) {
    src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(artwork(scene, hue));
    if (sources.size >= 64) sources.delete(sources.keys().next().value!);
    sources.set(key, src);
  }
  const art = document.createElement("img");
  art.className = "art";
  art.alt = "";
  art.setAttribute("aria-hidden", "true");
  art.draggable = false;
  art.src = src;
  return art;
}

// Carry the illustration's near-white paper and dark ink into the foreground
// rather than relying on the host's primary button text against a custom hue.
export function coverColors(cover: HTMLElement, hue: string) {
  const { ink, snow } = paletteFor(hue);
  cover.style.setProperty("--cover-ink", ink);
  cover.style.setProperty("--cover-paper", snow);
}
