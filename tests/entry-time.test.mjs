import assert from "node:assert/strict";
import test from "node:test";
import { calendarZone, effectiveTime, localMinute } from "../src/entry-time.ts";

test("prefer the fixed IANA zone, then the device, then UTC", (t) => {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  assert.equal(calendarZone("Asia/Shanghai"), "Asia/Shanghai");
  assert.equal(calendarZone("America/New_York"), "America/New_York");
  for (const fixed of [undefined, "", "Mars/Olympus", "+08:00"]) assert.equal(calendarZone(fixed), device);
  t.mock.method(Intl.DateTimeFormat.prototype, "resolvedOptions", () => ({}));
  assert.equal(calendarZone(), "UTC");
});

test("local midnight crosses the year boundary without rounding up seconds", () => {
  const at = Date.parse("2025-12-31T16:00:00Z");
  assert.deepEqual(localMinute(at - 1, "Asia/Shanghai"), { day: "2025-12-31", time: "23:59" });
  assert.deepEqual(localMinute(at, "Asia/Shanghai"), { day: "2026-01-01", time: "00:00" });
  assert.deepEqual(localMinute(at, "America/Los_Angeles"), { day: "2025-12-31", time: "08:00" });
  assert.equal(effectiveTime("2026-01-01", "00:00", "Asia/Shanghai"), at);
});

test("a leap day in a quarter-hour zone starts on the previous UTC day", () => {
  const at = Date.parse("2024-02-28T18:15:00Z");
  assert.equal(effectiveTime("2024-02-29", "00:00", "Asia/Kathmandu"), at);
  assert.deepEqual(localMinute(at, "Asia/Kathmandu"), { day: "2024-02-29", time: "00:00" });
});

test("reject malformed and impossible dates and times instead of normalizing", () => {
  for (const day of ["", "2024-2-09", "2024-01-00", "2024-04-31", "2023-02-29", "2100-02-29", "2024-13-01"]) {
    assert.equal(effectiveTime(day, "12:34", "UTC"), null, day);
  }
  for (const time of ["", " 09:00", "9:00", "12:3", "12:00:00", "24:00", "23:60"]) {
    assert.equal(effectiveTime("2024-02-29", time, "UTC"), null, time);
  }
});

test("reject negative instants, not local days before 1970", () => {
  assert.equal(effectiveTime("1969-12-31", "19:00", "America/New_York"), 0);
  assert.equal(effectiveTime("1969-12-31", "18:59", "America/New_York"), null);
  assert.equal(effectiveTime("1970-01-01", "07:59", "Asia/Shanghai"), null);
});

test("DST rejects the spring gap and chooses the earlier instant in a fall overlap", () => {
  const zone = "America/New_York";
  assert.equal(effectiveTime("2024-03-10", "02:30", zone), null);
  assert.equal(effectiveTime("2024-03-10", "03:00", zone), Date.parse("2024-03-10T07:00:00Z"));
  const first = Date.parse("2024-11-03T05:30:00Z");
  assert.deepEqual(localMinute(first, zone), localMinute(first + 3_600_000, zone));
  assert.equal(effectiveTime("2024-11-03", "01:30", zone), first);
});

test("offset changes need not be one hour", () => {
  assert.equal(effectiveTime("2024-10-06", "02:15", "Australia/Lord_Howe"), null);
  assert.equal(effectiveTime("2024-04-07", "01:45", "Australia/Lord_Howe"), Date.parse("2024-04-06T14:45:00Z"));
  assert.equal(effectiveTime("2011-12-30", "12:00", "Pacific/Apia"), null);
});
