import { strings } from "./strings";

const zh = {
  paceLabel: "推进节奏", deadlines: "只看期限", evenPace: "均匀推进",
  paceHelp: "默认只看目标和里程碑的期限。选择均匀推进并设置不同的起止日，才会比较结果和时间进度。",
  wholeUnits: "每日建议按整单位向上取整（如页、次）",
  resultName: "结果名称",
  resultPlaceholder: "例如：提交书评", resultRequired: "请输入结果名称。",
  resultMissing: "找不到这个结果，请返回目标详情重新选择。",
  modeLabel: "进度方式", targetValue: "目标值", unitLabel: "单位",
  help: {
    "": "", tasks: "按一次性计分事项的完成比例计算。重复事项仅作为行动。",
    sum: "从起点累加每次增加的数值，目标值必须高于起点。",
    latest: "按生效时间取最新读数，目标值可以低于起点。",
    results: "保存后在目标详情中添加结果。每项结果占比相同。",
    milestone: "在目标详情中手动标记达成或撤销。",
  },
  lockGoal: "如需更换进度方式，请另建目标。", lockResult: "如需更换进度方式，请另建结果。",
  lockGoalScale: "如需更换进度方式、起点或单位，请另建目标。",
  lockResultScale: "如需更换进度方式、起点或单位，请另建结果。",
  badNumber: "请输入有限数值。", equalTarget: "目标值不能与起点相同。",
  increasing: "累加的目标值必须大于起点。", unitRequired: "请输入计量单位。",
  impact: (from: string, to: string, current: string, before: string, after: string) =>
    `目标值：${from} → ${to}\n当前值：${current}\n进度：${before} → ${after}`,
  confirmTarget: (preview: string) => `确认调整目标值并重新计算进度？\n${preview}`,
};

const en: typeof zh = {
  paceLabel: "Pace", deadlines: "Deadlines only", evenPace: "Even pace",
  paceHelp: "By default, only goal and milestone deadlines are checked. Choose Even pace and set different start and due dates to compare progress with time.",
  wholeUnits: "Round daily suggestions up to whole units (e.g. pages)",
  resultName: "Result name",
  resultPlaceholder: "For example, submit a book review", resultRequired: "Enter a result name.",
  resultMissing: "Result not found. Go back to the goal and select another result.",
  modeLabel: "Tracking method", targetValue: "Target", unitLabel: "Unit",
  help: {
    "": "", tasks: "Based on the share of scored one-off tasks completed. Repeating tasks are actions only.",
    sum: "Add each positive amount to the start value. The target must be higher.",
    latest: "Use the most recent effective reading. The target can be lower.",
    results: "After saving, add results in goal details. Each counts equally.",
    milestone: "Mark or undo this milestone in goal details.",
  },
  lockGoal: "To change how progress is tracked, create a new goal.",
  lockResult: "To change how progress is tracked, create a new result.",
  lockGoalScale: "To change the tracking method, start value or unit, create a new goal.",
  lockResultScale: "To change the tracking method, start value or unit, create a new result.",
  badNumber: "Enter a finite number.", equalTarget: "The target must differ from the start value.",
  increasing: "The target must be higher than the start value.", unitRequired: "Enter a unit.",
  impact: (from, to, current, before, after) => `Target: ${from} → ${to}\nCurrent: ${current}\nProgress: ${before} → ${after}`,
  confirmTarget: preview => `Change the target and recalculate progress?\n${preview}`,
};

export const editorStrings = { zh: { ...strings.zh, ...zh }, en: { ...strings.en, ...en } };
type Copy = typeof editorStrings.zh;
export type EditorKey = { [K in keyof Copy]: Copy[K] extends string ? K : never }[keyof Copy];
