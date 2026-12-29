import { nextDay } from "./periods.ts";

function availableZone(timeZone?: string) {
  try {
    const name = new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone;
    // Some engines also accept numeric offsets, which are not IANA names.
    if (name && /^[a-z]/i.test(name)) return timeZone ?? name;
  } catch { /* Unsupported zone; let the caller fall back. */ }
}

export function calendarZone(fixed?: string): string {
  return (fixed && availableZone(fixed)) || availableZone() || "UTC";
}

export function clockIn(timeZone: string) {
  const format = new Intl.DateTimeFormat("en", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  return (at: number) => {
    const p = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
    return `${p.year.padStart(4, "0")}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
  };
}

export function localMinute(at: number, zone: string): { day: string; time: string } {
  const [day, time] = clockIn(zone)(at).split("T");
  return { day, time: time.slice(0, 5) };
}

// Most days begin at 00:00. If that wall time is skipped (e.g. Santiago),
// find the actual date change instead of leaving the previous period on screen.
export function nextDayStart(today: string, at: number, zone: string) {
  const midnight = effectiveTime(nextDay(today), "00:00", zone);
  if (midnight !== null && midnight > at) return midnight;
  const clock = clockIn(zone);
  let lo = at, hi = at + 48 * 3_600_000;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (clock(mid).startsWith(today)) lo = mid;
    else hi = mid;
  }
  return hi;
}

export function effectiveTime(day: string, time: string, zone: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const target = `${day}T${time}:00`;
  const wall = Date.parse(target + "Z");
  if (!Number.isFinite(wall)) return null;

  // Probe both sides of a possible transition. The old offset gives the earlier
  // instant in an overlap; exact round trips reject gaps and normalized dates.
  const clock = clockIn(zone);
  for (const probe of [wall - 86_400_000, wall + 86_400_000]) {
    const offset = Date.parse(clock(probe) + "Z") - probe;
    const at = wall - offset;
    if (at >= 0 && clock(at) === target) return at;
  }
  return null;
}
