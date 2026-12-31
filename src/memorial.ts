import { clockIn } from "./entry-time.ts";
import { validDay } from "./periods.ts";

// Calendar days in the account's time zone, counted inclusively. A missing,
// invalid or later start date cannot support a duration claim.
export function confirmationDay(at: number, zone: string): string | undefined {
  if (!Number.isSafeInteger(at) || at < 0) return;
  try { return clockIn(zone)(at).slice(0, 10); }
  catch { return; }
}

export function memorialDays(start: string | null, at: number, zone: string): number | undefined {
  if (!start || !validDay(start)) return;
  const end = confirmationDay(at, zone);
  if (!end || !validDay(end) || start > end) return;
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;
}
