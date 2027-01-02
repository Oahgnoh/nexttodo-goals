import { clockIn } from "./entry-time.ts";
import { calendarDaysBetween, validDay } from "./periods.ts";

// Calendar days in the account's time zone, counted inclusively. A missing,
// invalid or later start date cannot support a duration claim.
export function confirmationDay(at: number, zone: string): string | undefined {
  if (!Number.isSafeInteger(at) || at < 0) return;
  try {
    const day = clockIn(zone)(at).split("T")[0];
    return validDay(day) ? day : undefined;
  }
  catch { return; }
}

export function memorialDays(start: string | null, at: number, zone: string): number | undefined {
  if (!start || !validDay(start)) return;
  const end = confirmationDay(at, zone);
  if (!end || start > end) return;
  return calendarDaysBetween(start, end) + 1;
}
