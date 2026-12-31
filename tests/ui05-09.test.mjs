import assert from "node:assert/strict";
import test from "node:test";
import { addedReceipt } from "../src/entry-feedback.ts";
import { confirmationDay, memorialDays } from "../src/memorial.ts";
import { activityOf } from "../src/review.ts";

const active = (id, days) => ({ id, name: id, series: days.length ? [{ days: days.map(day => ({ day, value: 1 })) }] : [] });
const report = (unit, from, to, rows) => ({ period: { unit, from, to }, active: rows, withRecords: rows.filter(r => r.series.length).length, completed: rows.filter(r => r.completedOn).length, incomplete: false, readError: false });

test("UI05 receipt parser keeps only the new entry identity and rejects malformed acknowledgements", () => {
  const identity = { version: 1, goalId: "g", resultId: null, id: "e", updatedAt: 20 };
  assert.deepEqual(addedReceipt({ added: { ...identity, note: "private", value: 99 } }), identity);
  assert.deepEqual(addedReceipt({ added: { ...identity, resultId: "r" } }), { ...identity, resultId: "r" });
  for (const bad of [null, true, {}, { added: null }, { added: { ...identity, version: 2 } },
    { added: { ...identity, goalId: "" } }, { added: { ...identity, id: 7 } }, { added: { ...identity, resultId: "" } },
    { added: { ...identity, updatedAt: NaN } }]) assert.equal(addedReceipt(bad), undefined);
});

test("UI08 activity buckets deduplicate goals per day/month and omit confirmations, amounts and future dates", () => {
  const rows = [
    active("A", ["2026-02-01", "2026-02-01", "2026-02-02"]),
    active("B", ["2026-02-01"]),
    { ...active("C", []), completedOn: "2026-02-01" },
    { ...active("D", ["2026-03-01"]), missing: true },
  ];
  const year = report("year", "2026-01-01", "2026-12-31", rows);
  const months = activityOf(year, "2026-03-15");
  assert.deepEqual(months.map(b => [b.key, b.count]), [["2026-01", 0], ["2026-02", 2], ["2026-03", 1]]);
  assert.equal(months.some(b => b.key > "2026-03"), false);
  const february = activityOf(report("month", "2026-02-01", "2026-02-28", rows), "2026-03-15");
  assert.equal(february.length, 28);
  assert.deepEqual(february.filter(b => b.count).map(b => [b.key, b.count]), [["2026-02-01", 2], ["2026-02-02", 1]]);
  const week = activityOf(report("week", "2025-12-29", "2026-01-04", rows), "2026-01-01");
  assert.deepEqual(week.map(b => b.key), ["2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01"]);
  assert.deepEqual(activityOf(year, "2025-12-31"), []);
  assert.deepEqual(activityOf(report("month", "2024-02-01", "2024-02-29", []), "2024-03-01").at(-1),
    { key: "2024-02-29", from: "2024-02-29", to: "2024-02-29", count: 0 });
});

test("UI09 days use the account time zone and include both endpoints only with a valid start", () => {
  const at = Date.parse("2027-01-01T00:30:00Z");
  assert.equal(confirmationDay(at, "Asia/Shanghai"), "2027-01-01");
  assert.equal(confirmationDay(at, "America/Los_Angeles"), "2026-12-31");
  assert.equal(memorialDays("2026-12-30", at, "Asia/Shanghai"), 3);
  assert.equal(memorialDays("2026-12-30", at, "America/Los_Angeles"), 2);
  assert.equal(memorialDays(null, at, "Asia/Shanghai"), undefined);
  assert.equal(memorialDays("2027-01-02", at, "Asia/Shanghai"), undefined);
  assert.equal(memorialDays("2026-02-30", at, "Asia/Shanghai"), undefined);
});
