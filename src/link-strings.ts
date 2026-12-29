import { strings } from "./strings";

const zh = {
  title: "关联目标", current: "当前归属", destination: "保存后归属", unlinked: "尚未关联目标",
  goal: "目标", choose: "选择目标", result: "关键结果", root: "目标本身", role: "事项角色",
  count: "计入结果", action: "仅行动", unlink: "解除关联", untitled: "未命名事项",
  countHelp: "计入结果时，勾选和撤销都会更新进度。仅行动不计分。",
  actionHelp: "只有事项型目标或事项型结果才能按完成状态计分。",
  repeatHelp: "此处的重复事项仅作为行动。如要统计打卡，请选择「完成频次」目标或结果。",
  repeatNeeded: "这不是重复事项，只能作为行动。请先在 NextTodo 设置重复，再选择「计入结果」。",
  endedRepeat: "重复已结束，已有的有效完成记录仍计入统计。改为「仅行动」将不再计入这些记录。",
  frozen: "可以改绑或解除关联，已保存的摘要不会改变。",
  noGoals: "没有可选目标。请先在目标管理中新建目标，或恢复已归档、重开已完成的目标。",
  invalidRequest: "未能识别事项。请返回并重新选择事项。",
  invalidLink: "关联数据异常，已保留原记录。请检查插件版本后重试。",
  unavailable: "无法查看这条事项，请检查读取权限和可见范围。已有的关联不会自动解除。",
  deleted: "这条事项已删除，不能再关联。已有的关联可手动解除。",
  missingGoal: "原目标不可用", missingResult: "原结果不可用",
  staleLocation: "原归属已失效，可以重新选择目标或解除关联。",
  missing: "所选目标或结果不可用。请重新选择。",
  conflict: "关联或归属已更改。请重新读取后核对，再保存。",
  forbidden: "无法访问插件数据，请检查权限后重试。",
  failed: "无法读取关联，请重试。", saveFailed: "操作未完成，选择已保留。请核对后重试。",
  movePrompt: (from: string, to: string) => `确认更改关联？\n当前：${from}\n改为：${to}\n将重新计算相关目标的进度，不会修改原生事项或已保存的摘要。`,
  unlinkPrompt: (from: string) => `确认解除关联？\n当前：${from}\n将从该位置移除关联并重算进度，不会删除原生事项或修改已保存的摘要。`,
};

const en: typeof zh = {
  title: "Link to goal", current: "Current link", destination: "Link after saving", unlinked: "Not linked to a goal",
  goal: "Goal", choose: "Choose a goal", result: "Key result", root: "Goal itself", role: "Task role",
  count: "Count toward progress", action: "Action only", unlink: "Unlink", untitled: "Untitled task",
  countHelp: "Completing or undoing a counted task changes progress. Actions alone do not count.",
  actionHelp: "Only goals or results tracked by Tasks can count completed tasks.",
  repeatHelp: "Repeating tasks are actions here. Choose a Completion frequency goal or result to count them.",
  repeatNeeded: "Only repeating tasks can count here. Set up repetition in NextTodo first, then choose Count toward progress.",
  endedRepeat: "This task no longer repeats. Its past completions still count unless you switch to Action only.",
  frozen: "Changing or removing this link will not change the saved snapshot.",
  noGoals: "No goals available. In Goals, create a goal, restore an archived goal or reopen a completed goal.",
  invalidRequest: "Task not recognized. Go back and choose a task again.",
  invalidLink: "Invalid link data. The original was kept. Check the plugin version and try again.",
  unavailable: "This task is not visible. Check read access and its scope. Existing links are kept.",
  deleted: "This task was deleted. You can remove its link, but cannot link it again.",
  missingGoal: "Goal unavailable", missingResult: "Result unavailable",
  staleLocation: "The previous location is unavailable. Choose another goal or remove the link.",
  missing: "The selected goal or result is unavailable. Please choose again.",
  conflict: "The link or its location has changed. Reload and review it before saving.",
  forbidden: "Cannot access plugin data. Check permissions and try again.",
  failed: "Cannot load this link. Try again.", saveFailed: "Action not completed. Your selection was kept. Check and try again.",
  movePrompt: (from, to) => `Change this link?\nFrom: ${from}\nTo: ${to}\nAffected goals will recalculate. The task and saved snapshots will not change.`,
  unlinkPrompt: from => `Unlink from ${from}?\nProgress will be recalculated. The task and saved snapshots will not change.`,
};

export const linkStrings = { zh: { ...strings.zh, ...zh }, en: { ...strings.en, ...en } };
type Copy = typeof linkStrings.zh;
export type LinkText = { [K in keyof Copy]: Copy[K] extends string ? K : never }[keyof Copy];
