import type { Mode, ResultMode } from "./progress.ts";

export type Method = Mode["kind"] | ResultMode["kind"] | "";
const shared = ["tasks", "sum", "latest", "frequency"] as const;
export const methodsFor = (subgoal: boolean): Method[] => subgoal
  ? ["milestone", ...shared] : [...shared, "results", ""];

export const symbols: Record<Method, string> = {
  tasks: "check", sum: "plus", latest: "pencil", frequency: "calendar",
  results: "files", "": "clock", milestone: "flag",
};

// The editor reuses the same inputs. Keep one raw draft per method, including
// incomplete values, so changing cards never turns a reading into an amount.
export const measured = (kind: Method) => kind === "sum" || kind === "latest" || kind === "frequency";

export function measurementDrafts(progress: Mode | ResultMode | null) {
  const blank = { baseline: "", target: "", unit: "", whole: false, period: "", quota: "", countBy: "times" };
  const drafts = { sum: { ...blank, baseline: "0" }, latest: { ...blank }, frequency: { ...blank, period: "week" } };
  if (progress && "target" in progress) {
    const draft = drafts[progress.kind];
    draft.target = String(progress.target);
    if (progress.kind === "frequency") draft.countBy = progress.by;
    else {
      draft.baseline = String(progress.start);
      draft.unit = progress.unit;
      draft.whole = !!progress.wholeUnits;
    }
    if (progress.period) {
      draft.period = progress.period.unit;
      draft.quota = String(progress.period.target);
    }
  }
  return drafts;
}
