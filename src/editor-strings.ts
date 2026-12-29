import { strings } from "./strings";

const zh = {
  paceLabel: "推进节奏", deadlines: "只看期限", evenPace: "均匀推进",
  paceHelp: "默认只看目标和里程碑的期限。选择均匀推进并设置不同的起止日，才会比较结果和时间进度。",
  wholeUnits: "每日建议按整单位向上取整（如页、次）",
  countBy: "统计方式（保存后不可更换）", countTimes: "计次 · 同日两次算 2 次", countDays: "计天 · 同日多次算 1 天",
  periodLabel: "统计周期", noPeriod: "仅长期", perDay: "每天", perWeek: "每周", perMonth: "每月",
  periodTarget: "每期目标", lifetimeTarget: "长期目标值", periodHelp: "每期只看本期记录。起点只计入长期，达成本期目标不会结束长期目标。",
  positiveTarget: "请输入大于 0 的每期目标。", integerTarget: "次数或天数须是正整数。",
  daysLimit: "计天时，每天最多 1 天，每周最多 7 天，每月最多 31 天。", requiredPeriod: "请选择日、周或月。",
  resultName: "结果名称",
  resultPlaceholder: "例如：提交书评", resultRequired: "请输入结果名称。",
  resultMissing: "找不到这个结果，请返回目标详情重新选择。",
  modeLabel: "进度方式", targetValue: "目标值", unitLabel: "单位",
  help: {
    "": "", tasks: "按一次性计分事项的完成比例计算。重复事项仅作为行动。",
    sum: "只统计手动记录的增量，长期目标值必须高于起点。可另设日、周或月目标。",
    frequency: "只统计关联重复事项的有效完成记录，含历史。事项在哪天出现由 NextTodo 安排，与统计周期无关。",
    latest: "按生效时间取最新读数，目标值可以低于起点。",
    results: "保存后在目标详情中添加结果。默认等权，也可在「结果权重」中分配百分比。",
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
  countBy: "Counting method (fixed after saving)", countTimes: "Count every completion", countDays: "Count distinct days",
  periodLabel: "Period", noPeriod: "Lifetime only", perDay: "Daily", perWeek: "Weekly", perMonth: "Monthly",
  periodTarget: "Target per period", lifetimeTarget: "Lifetime target", periodHelp: "Only this period's records count here. The baseline applies only to the lifetime total. Meeting a period target does not end the goal.",
  positiveTarget: "Enter a period target above zero.", integerTarget: "Enter a positive whole number of completions or days.",
  daysLimit: "Count at most 1 day per day, 7 per week or 31 per month.", requiredPeriod: "Choose a day, week or month.",
  resultName: "Result name",
  resultPlaceholder: "For example, submit a book review", resultRequired: "Enter a result name.",
  resultMissing: "Result not found. Go back to the goal and select another result.",
  modeLabel: "Tracking method", targetValue: "Target", unitLabel: "Unit",
  help: {
    "": "", tasks: "Based on the share of scored one-off tasks completed. Repeating tasks are actions only.",
    sum: "Only manual increments count. The lifetime target must exceed the start value. A daily, weekly or monthly target is optional.",
    frequency: "Only valid completion records from linked repeating tasks count, including past records. NextTodo schedules occurrences independently of the period.",
    latest: "Use the most recent effective reading. The target can be lower.",
    results: "Add results in goal details. They count equally by default. Use Result weights to assign percentages.",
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
