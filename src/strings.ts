const zh = {
  title: "目标管理", overview: "我的目标", details: "目标详情", back: "返回总览",
  create: "新建目标", edit: "编辑", editTitle: "编辑目标", save: "保存", saving: "正在保存…", cancel: "取消", close: "关闭",
  empty: "还没有目标", hint: "写下你想达成的事，从第一个目标开始。",
  active: "进行中", paused: "已暂停", completed: "已完成", archived: "已归档",
  noActive: "没有进行中的目标", noPaused: "没有暂停的目标", noCompleted: "没有已完成的目标", noArchived: "没有归档的目标",
  pause: "暂停", resume: "恢复进行", archive: "归档", restore: "还原", remove: "删除目标",
  archiveNote: "还原后将回到归档前的状态。",
  confirm: (name: string) => `删除「${name}」？\n目标和说明将永久删除，无法撤销。不会删除 NextTodo 中的事项。`,
  progress: "进度", unconfigured: "未设置进度", noDue: "无截止日期", none: "未设置",
  name: "目标名称", placeholder: "例如：读完一本书", description: "说明", optional: "想补充的细节（选填）",
  look: "选择图标和颜色", start: "开始日期", due: "截止日期", pick: "选择", clear: "清除",
  required: "请输入目标名称。", badDate: "请输入有效日期，格式为 YYYY-MM-DD。", range: "截止日期不能早于开始日期。",
  loading: "正在读取目标…", retry: "重试", failed: "操作失败，请重试。", saveFailed: "未能保存。输入已保留，请稍后重试。",
  invalid: (n: number) => `有 ${n} 个目标格式异常或需要更新版本，已保留原数据。`,
  capacity: "数据过大或存储空间不足，请检查后重试。", forbidden: "暂时无法访问插件数据，请检查权限后重试。",
  missing: "找不到这个目标，请返回总览重新选择。", conflict: "目标已更改，请重新打开查看。未覆盖已有内容。",
  slowDown: "操作太频繁，请稍后重试。", unsupported: "此设备暂不支持这项操作。", saved: "已保存，请关闭此窗口。",
};

const en: typeof zh = {
  title: "Goals", overview: "My goals", details: "Goal details", back: "All goals",
  create: "New goal", edit: "Edit", editTitle: "Edit goal", save: "Save", saving: "Saving…", cancel: "Cancel", close: "Close",
  empty: "No goals yet", hint: "Start with something you want to achieve.",
  active: "Active", paused: "Paused", completed: "Completed", archived: "Archived",
  noActive: "No active goals", noPaused: "No paused goals", noCompleted: "No completed goals", noArchived: "No archived goals",
  pause: "Pause", resume: "Resume", archive: "Archive", restore: "Restore", remove: "Delete goal",
  archiveNote: "Restoring returns this goal to its previous status.",
  confirm: (name) => `Delete “${name}”?\nThe goal and its notes will be permanently deleted. Your NextTodo tasks won't change.`,
  progress: "Progress", unconfigured: "Progress not set", noDue: "No due date", none: "Not set",
  name: "Goal name", placeholder: "For example, finish a book", description: "Notes", optional: "Add details (optional)",
  look: "Choose an icon and color", start: "Start date", due: "Due date", pick: "Choose ", clear: "Clear ",
  required: "Enter a goal name.", badDate: "Enter a valid date in YYYY-MM-DD format.", range: "The due date can't be before the start date.",
  loading: "Loading goals…", retry: "Retry", failed: "Something went wrong. Try again.", saveFailed: "Couldn't save. Your changes are still here. Try again.",
  invalid: (n) => `${n} unavailable (invalid data or newer version). Original data kept.`,
  capacity: "Check the size of your entry and available storage, then try again.", forbidden: "Can't access plugin data. Check permissions and try again.",
  missing: "Goal not found. Go back and select another goal.", conflict: "This goal changed. Reopen it to see the latest version. Nothing was overwritten.",
  slowDown: "Too many changes. Try again later.", unsupported: "This action isn't supported on this device.", saved: "Saved. You can close this window.",
};

export const strings = { zh, en };
export type TextKey = Exclude<keyof typeof zh, "invalid" | "confirm">;
