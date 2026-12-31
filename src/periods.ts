export type Calendar = { today: string; weekStart: "monday" | "sunday" };

export function validDay(value: string | null) {
  if (value === null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && day > 0 && day <= days[month - 1];
}

// Work on the host's local *date keys*, not instants or 24-hour intervals.
function key(date: Date) {
  return [String(date.getUTCFullYear()).padStart(4, "0"), String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0")].join("-");
}

export function shiftDay(today: string, offset: number) {
  const date = new Date(today + "T00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return key(date);
}

export const nextDay = (today: string) => shiftDay(today, 1);

export function periodRange(unit: "week" | "month", { today, weekStart }: Calendar) {
  const date = new Date(today + "T00:00Z");
  if (unit === "month") {
    date.setUTCMonth(date.getUTCMonth() + 1, 0);
    return { from: today.slice(0, 8) + "01", to: key(date) };
  }
  const offset = (date.getUTCDay() + (weekStart === "sunday" ? 0 : 6)) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  const from = key(date);
  date.setUTCDate(date.getUTCDate() + 6);
  return { from, to: key(date) };
}
