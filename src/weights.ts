import type { Result, Score } from "./progress.ts";

// Percentages stay readable in storage. Use hundredths of a percentage point
// for input checks and the numerator of the exact progress calculation.
export type Weights = Record<string, number>;
export type ResultsMode = { kind: "results"; weights?: Weights };
export const fullWeight = 10_000;

export function weightUnits(text: string): number | undefined {
  const value = text.trim();
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return;
  const units = Math.round(Number(value) * 100);
  if (units > 0 && units <= fullWeight) return units;
}

export function validWeights(weights: unknown): weights is Weights {
  if (!weights || typeof weights !== "object" || Array.isArray(weights)) return false;
  let sum = 0;
  for (const [id, value] of Object.entries(weights)) {
    const units = typeof value === "number" && weightUnits(String(value));
    if (!id.trim() || id.includes(":") || !units) return false;
    sum += units;
  }
  return sum === fullWeight;
}

// A synced result can arrive before its allocation. Never redistribute an
// unmatched share or silently fall back to equal weights.
export function matchesWeights(mode: ResultsMode, items: readonly Result[]) {
  const { weights } = mode;
  return !weights || (Object.keys(weights).length === items.length && items.every(r => Object.hasOwn(weights, r.id)));
}

export function share(mode: ResultsMode, result: Result, count: number) {
  return mode.weights ? mode.weights[result.id] : 100 / count;
}

// Presentation only. Summing these rounded labels would make a different score.
export function contributionLabel(part: Score, percent: number) {
  if (part.state === "incomplete") return "—";
  const points = (part.ratio ?? 0) * percent;
  const rounded = Math.round(points * 100) / 100;
  if (points > 0 && rounded === 0) return "<0.01";
  if (!part.achieved && rounded >= percent && percent > 0) return `<${Number(percent.toFixed(2))}`;
  return String(rounded);
}
