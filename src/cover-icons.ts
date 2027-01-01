import type { FolderIcon } from "@nexttodo/plugin";
import type { CoverScene } from "./cover-art.ts";

// pickLook returns folder presets, not arbitrary nt-icon names. Keep aliases
// together and have the SDK flag new presets for review on an upgrade.
const sceneByIcon: Readonly<Record<string, CoverScene>> = {
  book: "reading",
  dumbbell: "summit", bike: "summit",
  plane: "flight", car: "flight", "map-pin": "flight",
  "graduation-cap": "study", flask: "study", calculator: "study",
  briefcase: "work", file: "work",
  wallet: "savings", "piggy-bank": "savings",
  heart: "health", "heart-pulse": "health", pill: "health",
  house: "home", baby: "home", paw: "home", wrench: "home", users: "home",
  palette: "art", pen: "art",
  laptop: "code", code: "code",
  camera: "photo",
  music: "sound",
  leaf: "garden",
  rocket: "launch", lightbulb: "launch",
  target: "target", flag: "target", trophy: "target",
  cart: "orbit", utensils: "orbit", coffee: "orbit", shirt: "orbit",
  gift: "orbit", gamepad: "orbit", star: "orbit",
} satisfies Record<FolderIcon, CoverScene>;

export function coverScene(icon: string | null | undefined): CoverScene {
  if (!icon) return "target";
  return Object.hasOwn(sceneByIcon, icon) ? sceneByIcon[icon] : "orbit";
}
