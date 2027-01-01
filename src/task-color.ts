// NextTodo folder-colour rules: the nearest folder owns the accent, and only
// the check borrows it. Built-in presets and custom #rrggbb values share the
// same light/dark legibility calculation as the host's task list.
export type ColorFolder = { id: string; parent_id?: string | null; color?: string | null };
export type CheckColor = { accent: string; on: string; source: string };

type Rgb = [number, number, number];
type Hex = `#${string}`;
const WHITE: Hex = "#ffffff";
const DARK_ICON: Hex = "#171d1a";
const DARK_PAGE: Hex = "#1b2122";
const ON_LIGHT = 2.2;
const ON_DARK = 3;
// The same presets as NextTodo's folder-colour dialog (src/domain/color.ts).
const PRESETS: Record<string, Hex> = {
  red: "#f52027", orange: "#fb7c05", amber: "#f1a201", yellow: "#e5d513",
  lime: "#96d507", green: "#05b047", teal: "#0eb09e", cyan: "#03b5e4",
  blue: "#2071f3", indigo: "#5e44e6", purple: "#a23de4", pink: "#f43d99",
  brown: "#8c5c3a", gray: "#868686",
};
export const COLOR_KEYS = Object.keys(PRESETS);

function hexOf(rgb: Rgb): Hex {
  return `#${rgb.map(value => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

export function parseHex(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(raw) ? `#${raw.toLowerCase()}` : null;
}

export function cssHex(value: string): string | null {
  const input = value.trim();
  const hex = parseHex(input);
  if (hex) return hex;
  const rgb = /^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)/i.exec(input);
  if (!rgb || rgb.slice(1).some(part => Number(part) > 255)) return null;
  return hexOf(rgb.slice(1).map(Number) as Rgb);
}

export function rgb(hex: string): Rgb {
  const normalized = parseHex(hex);
  if (!normalized) throw new Error(`Expected a hex colour, received ${hex}`);
  return [1, 3, 5].map(i => parseInt(normalized.slice(i, i + 2), 16)) as Rgb;
}

const linear = (channel: number) => channel / 255 <= 0.04045
  ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4;
const encoded = (value: number, round: (n: number) => number) =>
  round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055));
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// `on` is the glyph on the raw folder colour; light/dark mix the accent toward
// black or white in linear light when it would be too faint on that page.
export function colorRoles(hex: string): { light: string; dark: string; on: string } {
  const normalized = parseHex(hex);
  if (!normalized) throw new Error(`Expected a hex colour, received ${hex}`);
  const y = luminance(normalized);
  const [r, g, b] = rgb(normalized).map(linear);
  const most = (luminance(WHITE) + 0.05) / ON_LIGHT - 0.05;
  const least = ON_DARK * (luminance(DARK_PAGE) + 0.05) - 0.05;
  const toward = (target: number, to: number) => {
    const t = (target - y) / (to - y);
    const mix = (channel: number) => encoded(channel + (to - channel) * t, to ? Math.ceil : Math.floor);
    return hexOf([mix(r), mix(g), mix(b)]);
  };
  return {
    on: contrast(normalized, WHITE) < ON_LIGHT ? DARK_ICON : WHITE,
    light: y > most ? toward(most, 0) : normalized,
    dark: y < least ? toward(least, 1) : normalized,
  };
}

export function checkColor(folderId: string | null | undefined, folders: readonly ColorFolder[], options: {
  dark?: boolean; presetColors?: ReadonlyMap<string, string>;
} = {}): CheckColor | null {
  if (!folderId) return null;
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const seen = new Set<string>();
  let id: string | null | undefined = folderId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const folder = byId.get(id);
    if (!folder) return null;
    const key = folder.color?.trim();
    if (key) {
      const official = PRESETS[key];
      const supplied = options.presetColors?.get(key);
      const suppliedHex = supplied ? parseHex(supplied) : null;
      const raw = official ?? parseHex(key);
      if (raw) {
        const roles = colorRoles(raw);
        const accent = suppliedHex && suppliedHex !== (options.dark ? roles.dark : roles.light)
          ? suppliedHex : options.dark ? roles.dark : roles.light;
        return {
          accent, source: key,
          // A plugin theme may replace a preset's raw colour. Only its public,
          // scheme-adjusted value reaches plugins, so choose the readable glyph for that value.
          on: suppliedHex && suppliedHex !== (options.dark ? roles.dark : roles.light)
            ? (contrast(suppliedHex, WHITE) < ON_LIGHT ? DARK_ICON : WHITE) : roles.on,
        };
      }
    }
    id = folder.parent_id;
  }
  return null;
}
