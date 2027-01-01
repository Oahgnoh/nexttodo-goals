import { common, form, goalFields } from "./shared-strings";

const zh = {
  ...common.zh, ...form.zh, ...goalFields.zh,
  placeholder: "例如：读完一本书", optional: "想补充的细节（选填）",
  createAction: "创建目标", saveAction: "保存修改",
  look: "选择图标和颜色", pick: "选择", clear: "清除",
  required: "请输入目标名称。", range: "截止日期不能早于开始日期。",
  saveFailed: "未能保存。输入已保留，请稍后重试。",
  optionalStart: "开始日期", optionalDue: "截止日期", optionalTag: "（选填）", modeLabel: "进度跟踪方式",
  paceLabel: "对照时间线", deadlines: "不评判", evenPace: "提示快慢",
  paceHelp: "开启对照后按开始日期与更晚的截止日期提示进度快慢，两者都填写才会生效。",
};

const en: typeof zh = {
  ...common.en, ...form.en, ...goalFields.en,
  placeholder: "For example, finish a book", optional: "Add details (optional)",
  createAction: "Create goal", saveAction: "Save changes",
  look: "Choose an icon and color", pick: "Choose ", clear: "Clear ",
  required: "Enter a goal name.", range: "The due date can't be before the start date.",
  saveFailed: "Couldn't save. Your changes are still here. Try again.",
  optionalStart: "Start date", optionalDue: "Due date", optionalTag: " (optional)", modeLabel: "Progress tracking",
  paceLabel: "Pace check", deadlines: "No hints", evenPace: "Pace hints",
  paceHelp: "Pace hints compare the timeline from a start date to a later due date; both are needed.",
};

export const editorStrings = { zh, en };
export type EditorKey = keyof typeof zh;
