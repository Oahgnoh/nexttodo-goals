import { common, form, goalFields } from "./shared-strings";

const zh = {
  ...common.zh, ...form.zh, ...goalFields.zh,
  placeholder: "例如：读完一本书", optional: "想补充的细节（选填）",
  createAction: "创建目标", saveAction: "保存修改",
  look: "选择图标和颜色", pick: "选择",
  required: "请输入目标名称。", startRequired: "请选择开始日期。", dueRequired: "请选择截止日期。",
  dateUnset: "请选择日期", range: "截止日期不能早于开始日期。",
  saveFailed: "未能保存。输入已保留，请稍后重试。",
  modeLabel: "进度跟踪方式",
  paceLabel: "对照时间线", deadlines: "关闭", evenPace: "开启",
  paceHelp: "开启后按开始日期和截止日期对照时间进度，提示当前偏快还是偏慢。",
};

const en: typeof zh = {
  ...common.en, ...form.en, ...goalFields.en,
  placeholder: "For example, finish a book", optional: "Add details (optional)",
  createAction: "Create goal", saveAction: "Save changes",
  look: "Choose an icon and color", pick: "Choose ",
  required: "Enter a goal name.", startRequired: "Choose a start date.", dueRequired: "Choose a due date.",
  dateUnset: "Choose a date", range: "The due date can't be before the start date.",
  saveFailed: "Couldn't save. Your changes are still here. Try again.",
  modeLabel: "Progress tracking",
  paceLabel: "Pace check", deadlines: "Off", evenPace: "On",
  paceHelp: "When on, compares the start and due dates with elapsed time to show whether you are ahead or behind.",
};

export const editorStrings = { zh, en };
export type EditorKey = keyof typeof zh;
