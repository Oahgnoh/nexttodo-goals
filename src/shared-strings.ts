// Each entry is bundled separately. Only the goal page needs the full page dictionary.
export const common = {
  zh: {
    active: "进行中", paused: "已暂停", completed: "已完成", archived: "已归档",
    unset: "暂无进度", incomplete: "数据不完整",
    countRole: "完成后更新进度", actionRole: "仅关联，不影响进度",
    loading: "正在读取目标…", retry: "重试",
    close: "关闭",
    failed: "操作失败，请重试。",
    unavailable: "事项不可用，请检查读取范围或重新选择。",
    unfinished: "该目标有未处理的新建事项，请先完成或放弃恢复。",
    capacity: "数据过大或存储空间不足，请检查后重试。", forbidden: "暂时无法访问插件数据，请检查权限后重试。",
    missing: "找不到这个目标，请返回总览重新选择。", conflict: "目标已更改，请重新打开查看。未覆盖已有内容。",
    slowDown: "操作太频繁，请稍后重试。", unsupported: "此设备暂不支持这项操作。",
  },
  en: {
    active: "Active", paused: "Paused", completed: "Completed", archived: "Archived",
    unset: "No progress yet", incomplete: "Incomplete data",
    countRole: "Counts toward progress", actionRole: "Linked only",
    loading: "Loading goals…", retry: "Retry",
    close: "Close",
    failed: "Something went wrong. Try again.",
    unavailable: "Task unavailable. Check access or select another task.",
    unfinished: "Resolve or dismiss the pending task for this goal first.",
    capacity: "Check the size of your entry and available storage, then try again.",
    forbidden: "Can't access plugin data. Check permissions and try again.",
    missing: "Goal not found. Go back and select another goal.",
    conflict: "This goal changed. Reopen it to see the latest version. Nothing was overwritten.",
    slowDown: "Too many changes. Try again later.", unsupported: "This action isn't supported on this device.",
  },
};

export const goalFields = {
  zh: {
    create: "新建目标", editTitle: "编辑目标",
    name: "目标名称", description: "说明",
    start: "开始日期", due: "截止日期",
    tasks: "完成事项",
  },
  en: {
    create: "New goal", editTitle: "Edit goal",
    name: "Goal name", description: "Notes",
    start: "Start date", due: "Due date",
    tasks: "Complete tasks",
  },
};

export const form = {
  zh: {
    save: "保存", saving: "正在保存…", cancel: "取消",
    saved: "已保存，请关闭此窗口。",
    badDate: "请输入有效日期，格式为 YYYY-MM-DD。",
  },
  en: {
    save: "Save", saving: "Saving…", cancel: "Cancel",
    saved: "Saved. You can close this window.",
    badDate: "Enter a valid date in YYYY-MM-DD format.",
  },
};

export const steps = {
  zh: {
    ...common.zh,
    hiddenTask: "事项不可见", waiting: "等待中",
    openTask: "打开原生详情",
    nextStep: "下一步",
    focused: "重点目标",
    focusPrerequisite: "等待前置事项完成", focusScheduled: "还未到可做时间",
    overdue: "已逾期", today: "今天", upcoming: "截止",
    noDue: "无截止日期",
    prerequisites: "等前置", notStarted: "未到可做时间", notLinked: "尚未关联事项",
    noneReady: "暂无可做事项", taskPaused: "事项已暂停", assignedAway: "由他人负责", readOnly: "文件夹只读",
    folderArchived: "文件夹已归档", notListed: "不在可做列表中",
    ready: "已达标，等待确认",
  },
  en: {
    ...common.en,
    hiddenTask: "Task not visible", waiting: "Waiting",
    openTask: "Open in NextTodo",
    nextStep: "Next step",
    focused: "Focus goal",
    focusPrerequisite: "Waiting for a prerequisite", focusScheduled: "Not yet available",
    overdue: "Overdue", today: "Today", upcoming: "Due",
    noDue: "No due date",
    prerequisites: "Waiting for", notStarted: "Available from", notLinked: "No tasks linked",
    noneReady: "No tasks ready", taskPaused: "Task paused", assignedAway: "Assigned to someone else", readOnly: "Read-only folder",
    folderArchived: "Archived folder", notListed: "Not listed in Next",
    ready: "Target reached. Confirm to finish.",
  },
};

export const panels = {
  zh: {
    ...steps.zh,
    nextGoals: "目标下一步", taskGoal: "事项目标", viewGoal: "查看目标",
    folderGoals: "关联目标", localCount: (n: number) => `本文件夹关联 ${n} 项`, overall: "整体进度",
    progress: "进度",
  },
  en: {
    ...steps.en,
    nextGoals: "Next steps for goals", taskGoal: "Task goal", viewGoal: "View goal",
    folderGoals: "Linked goals", localCount: (n: number) => `${n} linked in this folder`, overall: "Overall progress",
    progress: "Progress",
  },
};

export const roles = {
  zh: { role: "完成后会怎样？", count: common.zh.countRole, action: common.zh.actionRole },
  en: { role: "What happens on completion?", count: common.en.countRole, action: common.en.actionRole },
};
