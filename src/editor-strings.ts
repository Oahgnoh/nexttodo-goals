import { common, form, goalFields } from "./shared-strings";

const zh = {
  ...common.zh, ...form.zh, ...goalFields.zh,
  placeholder: "例如：读完一本书", optional: "想补充的细节（选填）",
  createAction: "创建目标", saveAction: "保存修改",
  look: "选择图标和颜色", pick: "选择", clear: "清除",
  required: "请输入目标名称。", range: "截止日期不能早于开始日期。",
  saveFailed: "未能保存。输入已保留，请稍后重试。",
  optionalStart: "开始日期（选填）", optionalDue: "截止日期（选填）", modeLabel: "进度跟踪方式",
  paceLabel: "是否对照时间线", deadlines: "否，不评判快慢", evenPace: "是，提示领先/落后",
  paceHelp: "选择「是」时需设置开始日期和比它晚的截止日期，才会提示领先或落后。",
};

const en: typeof zh = {
  ...common.en, ...form.en, ...goalFields.en,
  placeholder: "For example, finish a book", optional: "Add details (optional)",
  createAction: "Create goal", saveAction: "Save changes",
  look: "Choose an icon and color", pick: "Choose ", clear: "Clear ",
  required: "Enter a goal name.", range: "The due date can't be before the start date.",
  saveFailed: "Couldn't save. Your changes are still here. Try again.",
  optionalStart: "Start date (optional)", optionalDue: "Due date (optional)", modeLabel: "Progress tracking",
  paceLabel: "Compare with timeline?", deadlines: "No, no pace judgment", evenPace: "Yes, show ahead/behind",
  paceHelp: "With Yes, set a start date and a later due date to show ahead or behind status.",
};

export const editorStrings = { zh, en };
export type EditorKey = keyof typeof zh;
