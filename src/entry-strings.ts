import { strings } from "./strings";

const zh = {
  increase: "本次增加", reading: "当前读数",
  after: "保存后预览", wouldReach: "预计达标，保存后等待确认。",
  changeTime: "修改时间", addNote: "添加备注", editNote: "修改备注", nowValue: "现在是多少？",
  earlier: "这是较早的读数，最新值不会改变。", notLatest: "这笔不是最新读数，以较新的读数为准。",
  overflow: "记录后的数值超出范围，请检查本次输入。", zoneChanged: "账户时区或数据已变化，预览已更新。请再次确认后保存。",
  increaseHelp: "只填这一次增加的数量，不是累计总数。",
  readingHelp: "填写当时的实际读数。补录更早的读数不会改变当前值。",
  effectiveDay: "生效日期", time: "生效时间", pickDay: "选择生效日期", pickTime: "选择生效时间",
  note: "备注（选填，最多 120 个字符）", longNote: "备注不能超过 120 个字符。",
  badNumber: "请输入有限数值。", positive: "本次增加的数值必须大于 0。",
  badTime: "请输入有效时间，格式为 HH:MM（24 小时制）。",
  skippedTime: "当前时区无法使用这个日期和时间，请调整后重试。",
  manual: "此设备不支持选择器，请手动输入。",
  pausedGoal: "目标已暂停。请先恢复进行，再添加记录。", revoked: "这条记录已撤销，请先恢复再编辑。",
  missing: "找不到目标、子目标或记录，请返回重新选择。",
  conflict: "目标、子目标或记录已更改，请重新打开查看。未覆盖已有内容。",
};

const en: typeof zh = {
  increase: "Amount to add", reading: "Current reading",
  after: "Preview after saving", wouldReach: "Would reach the target. Confirm after saving.",
  changeTime: "Change time", addNote: "Add note", editNote: "Edit note", nowValue: "What is the value now?",
  earlier: "This earlier reading will not change the latest value.", notLatest: "A later reading takes precedence over this entry.",
  overflow: "The resulting value is out of range. Check your input.", zoneChanged: "The account time zone or data changed. The preview is updated; confirm again to save.",
  increaseHelp: "Enter only the amount added this time, not the running total.",
  readingHelp: "Enter the reading at that time. An earlier reading won't replace a newer one.",
  effectiveDay: "Effective date", time: "Effective time", pickDay: "Choose effective date", pickTime: "Choose effective time",
  note: "Note (optional, up to 120 characters)", longNote: "Keep the note to 120 characters or fewer.",
  badNumber: "Enter a finite number.", positive: "The amount to add must be greater than 0.",
  badTime: "Enter a valid time in HH:MM format (24-hour clock).",
  skippedTime: "That date and time aren't available in this time zone. Choose another time.",
  manual: "The picker isn't available on this device. Enter the value manually.",
  pausedGoal: "Resume this goal before adding an entry.", revoked: "This entry was undone. Restore it before editing.",
  missing: "Goal, subgoal or entry not found. Go back and select it again.",
  conflict: "The goal, subgoal or entry changed. Reopen it to review the changes. Nothing was overwritten.",
};

export const entryStrings = { zh: { ...strings.zh, ...zh }, en: { ...strings.en, ...en } };
type Copy = typeof entryStrings.zh;
export type EntryKey = { [K in keyof Copy]: Copy[K] extends string ? K : never }[keyof Copy];
