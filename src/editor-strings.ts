import { common, form, goalFields } from "./shared-strings";

const zh = {
  ...common.zh, ...form.zh, ...goalFields.zh,
  placeholder: "例如：读完一本书", optional: "想补充的细节（选填）",
  createAction: "创建目标", saveAction: "保存修改",
  look: "选择颜色", pick: "选择",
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
  look: "Choose a color", pick: "Choose ",
  required: "Enter a goal name.", startRequired: "Choose a start date.", dueRequired: "Choose a due date.",
  dateUnset: "Choose a date", range: "The due date can't be before the start date.",
  saveFailed: "Couldn't save. Your changes are still here. Try again.",
  modeLabel: "Progress tracking",
  paceLabel: "Pace check", deadlines: "Off", evenPace: "On",
  paceHelp: "When on, compares the start and due dates with elapsed time to show whether you are ahead or behind.",
};

export const editorStrings = { zh, en };
export type EditorKey = keyof typeof zh;

export const editorColorStrings = {
  zh: {
    title: "选择颜色", defaultColor: "默认颜色", customColor: "自定义颜色",
    names: {
      red: "红色", orange: "橙色", amber: "琥珀色", yellow: "黄色",
      lime: "青柠色", green: "绿色", teal: "蓝绿色", cyan: "青色",
      blue: "蓝色", indigo: "靛蓝色", purple: "紫色", pink: "粉色",
      brown: "棕色", gray: "灰色",
    },
  },
  en: {
    title: "Choose a color", defaultColor: "Default color", customColor: "Custom color",
    names: {
      red: "Red", orange: "Orange", amber: "Amber", yellow: "Yellow",
      lime: "Lime", green: "Green", teal: "Teal", cyan: "Cyan",
      blue: "Blue", indigo: "Indigo", purple: "Purple", pink: "Pink",
      brown: "Brown", gray: "Gray",
    },
  },
};
