import { el } from "./dom";
import type { Mode, ResultMode, Score } from "./progress";
import type { strings } from "./strings";

type Labels = typeof strings.zh;
type Position = Mode | ResultMode | null | undefined;

export function periodText(t: Labels, mode: Position, score: Score, frozen: boolean) {
  if (!mode || !("period" in mode) || !mode.period || !score.period) return "";
  const { current, total, achieved } = score.period;
  const unit = mode.kind === "frequency" ? t[mode.by] : mode.unit;
  const label = `${frozen ? t.savedPeriod : t[mode.period.unit]} ${current} / ${total} ${unit}`;
  return achieved ? `${label} · ${frozen ? t.savedMet : t.periodMet}` : label;
}

export function showPeriod(t: Labels, parent: HTMLElement, mode: Position, score: Score, frozen: boolean, info?: HTMLElement) {
  const text = periodText(t, mode, score, frozen);
  if (!text || !score.period || !mode) return;
  const { from, to } = score.period;
  const range = from === to ? from : `${from} – ${to}`;
  const source = mode.kind === "frequency" ? (mode.by === "times" ? t.timesBasis : t.daysBasis) : t.sumBasis;
  const row = el("div", "period-summary", el("b", "period-value", text), el("p", "period-range", range));
  row.dataset.tone = score.period.achieved ? "success" : "normal";
  const note = mode.kind === "frequency" ? `${source} · ${t.frequencyHint}` : source;
  (info ?? row).append(el("p", "period-source", note));
  parent.append(row);
}
