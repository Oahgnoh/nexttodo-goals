import { validDay } from "./periods.ts";

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Readable form date label matching Countdown: weekday included so the year is unambiguous. */
export function formatDayLabel(value: string, language: "zh" | "en"): string {
  const day = value.trim();
  if (!validDay(day)) return value;
  const [year, month, date] = day.split("-").map(Number);
  const when = new Date(2000, month - 1, date);
  when.setFullYear(year);
  const weekday = when.getDay();
  return language === "zh"
    ? `${year}年${month}月${date}日 ${WEEKDAYS_ZH[weekday]}`
    : `${WEEKDAYS_EN[weekday]}, ${MONTHS_EN[month - 1]} ${date}, ${year}`;
}
