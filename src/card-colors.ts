import { GOAL_ACCENTS, goalAccent } from "./accent.ts";
import { mix } from "./cover-art.ts";
import { colorRoles, contrast, cssHex } from "./task-color.ts";

// Resolve the host's current accent when its appearance changes, not once at
// module load. Both frames use the same sRGB input, even for an unset look.
export function hostAccent() {
  const primary = getComputedStyle(document.documentElement).getPropertyValue("--nt-primary").trim();
  const hex = cssHex(primary);
  if (hex) return hex;
  // A theme may use short hex, hsl() or wide-gamut CSS. Convert to sRGB
  // locally rather than interpolating an arbitrary CSS token into the SVG.
  if (CSS.supports("color", primary)) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = primary;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      if (a) return cssHex(`rgb(${r},${g},${b})`)!;
    }
  }
  return GOAL_ACCENTS.indigo;
}

export function cardColors(goal: { color: string | null }, primary: string, dark: boolean) {
  const hue = goalAccent(goal) || primary;
  const roles = colorRoles(hue);
  const bar = dark ? roles.dark : roles.light;
  return { hue, bar };
}

// Start at the design's 62/67% tint. Move towards ink only as far as
// needed for legible small type on very pale, dark or neutral looks.
export function miniInk(hue: string, dark: boolean) {
  const ink = dark ? "#ffffff" : "#1b2030";
  const surface = dark ? "#30323a" : "#f8f6ef";
  for (let weight = dark ? .62 : .67; weight >= 0; weight -= .05) {
    const accent = mix(ink, hue, weight);
    if (contrast(accent, surface) >= 4.5) return accent;
  }
  return ink;
}
