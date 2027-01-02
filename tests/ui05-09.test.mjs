import assert from "node:assert/strict";
import test from "node:test";
import { isPending } from "../src/links.ts";
import { confirmationDay, memorialDays } from "../src/memorial.ts";

test("UI05 only verified task journals can produce recovery feedback; stale receipts and private fields are rejected", () => {
  const link = { version: 2, goalId: "g", taskId: "t", role: "count", linkedAt: 20 };
  const receipt = { version: 1, operationId: "op", folderId: "f", step: "verify", link };
  assert.equal(isPending(receipt, "op"), true);
  assert.equal(isPending({ ...receipt, folderId: null, step: "link", link: { ...link, role: "action" } }, "op"), true);
  for (const bad of [null, true, {}, { added: link }, { ...receipt, operationId: "other" },
    { ...receipt, folderId: "" }, { ...receipt, folderId: 7 },
    { ...receipt, note: "private" }, { ...receipt, link: null }, { ...receipt, version: 2 }]) {
    assert.equal(isPending(bad, "op"), false);
  }
  for (const patch of [{ title: "private" }, { goalId: "" }, { taskId: 7 }, { version: 9 }, { role: "" }, { linkedAt: NaN }]) {
    assert.equal(isPending({ ...receipt, link: { ...link, ...patch } }, "op"), false);
  }
});

test("UI09 days use the account time zone and include both endpoints only with a valid start", () => {
  const at = Date.parse("2027-01-01T00:30:00Z");
  assert.equal(confirmationDay(at, "Asia/Shanghai"), "2027-01-01");
  assert.equal(confirmationDay(at, "America/Los_Angeles"), "2026-12-31");
  assert.equal(confirmationDay(8.64e15, "UTC"), undefined);
  assert.equal(memorialDays("2026-12-30", at, "Asia/Shanghai"), 3);
  assert.equal(memorialDays("2026-12-30", at, "America/Los_Angeles"), 2);
  assert.equal(memorialDays(null, at, "Asia/Shanghai"), undefined);
  assert.equal(memorialDays("2027-01-02", at, "Asia/Shanghai"), undefined);
  assert.equal(memorialDays("2026-02-30", at, "Asia/Shanghai"), undefined);
});
