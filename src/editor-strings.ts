import { strings } from "./strings";

const zh = {
  optionalStart: "开始日期（选填）", optionalDue: "截止日期（选填）", modeLabel: "进度跟踪方式",
  paceLabel: "进度评估方式", deadlines: "只看期限", evenPace: "按时间判断进度",
  paceHelp: "请设置开始日期和比它晚的截止日期，才能比较实际进度和时间进度。",
  draftTooLarge: "草稿太长，无法切换到模板。内容已保留，请缩短后再试。",
};

const en: typeof zh = {
  optionalStart: "Start date (optional)", optionalDue: "Due date (optional)", modeLabel: "Progress tracking",
  paceLabel: "Progress assessment", deadlines: "Deadlines only", evenPace: "Compare with elapsed time",
  paceHelp: "Set a start date and a later due date to compare progress with elapsed time.",
  draftTooLarge: "This draft is too long to switch to templates. Your changes are still here. Shorten it and try again.",
};

export const editorStrings = { zh: { ...strings.zh, ...zh }, en: { ...strings.en, ...en } };
type Copy = typeof editorStrings.zh;
export type EditorKey = { [K in keyof Copy]: Copy[K] extends string ? K : never }[keyof Copy];
