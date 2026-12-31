import assert from "node:assert/strict";
import test from "node:test";
import { isPending } from "../src/links.ts";
import { confirmationDay, memorialDays } from "../src/memorial.ts";
import { activityOf } from "../src/review.ts";

const active = (id, days) => ({ id, name: id, series: days.length ? [{ days: days.map(day => ({ day, value: 1 })) }] : [] });
const report = (unit, from, to, rows) => ({ period: { unit, from, to }, active: rows, withRecords: rows.filter(r => r.series.length).length, completed: rows.filter(r => r.completedOn).length, incomplete: false, readError: false });

test("UI05 only verified task journals can produce recovery feedback; stale receipts and private fields are rejected", () => {
  const link = { version: 1, goalId: "g", resultId: null, taskId: "t", role: "count", linkedAt: 20 };
  const receipt = { version: 1, operationId: "op", folderId: "f", step: "verify", link };
  assert.equal(isPending(receipt, "op"), true);
  assert.equal(isPending({ ...receipt, step: "link", link: { ...link, resultId: "r" } }, "op"), true);
  for (const bad of [null, true, {}, { added: link }, { ...receipt, operationId: "other" },
    { ...receipt, note: "private" }, { ...receipt, link: null }, { ...receipt, version: 2 }]) {
    assert.equal(isPending(bad, "op"), false);
  }
  for (const patch of [{ title: "private" }, { goalId: "" }, { taskId: 7 }, { resultId: "" }, { linkedAt: NaN }]) {
    assert.equal(isPending({ ...receipt, link: { ...link, ...patch } }, "op"), false);
  }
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
