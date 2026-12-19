import assert from "node:assert/strict";
import { test } from "node:test";
import { event, links } from "../src/lib/mobile";

const valid = {
  wallet: "GCash",
  amount: 25000,
  type: "expense",
  label: "Food",
  at: Date.now(),
  id: "a".repeat(64),
};
test("phone events carry only a small normalized record", () => {
  assert.equal(event.safeParse(valid).success, true);
  for (const field of [
    { raw: "private text" },
    { accountId: "override" },
    { userId: "override" },
    { wallet: "unknown" },
    { type: "transfer" },
    { amount: 0 },
    { amount: 1.99 },
    { amount: 1_000_000_001 },
    { id: "raw reference" },
    { label: "unrestricted" },
  ]) {
    assert.equal(event.safeParse({ ...valid, ...field }).success, false);
  }
});
test("pairing requires one distinct mapping per enabled provider", () => {
  const link = {
    wallet: "GCash",
    accountId: "a4fcf61b-dcec-46da-9316-c29a6e886425",
  };
  assert.equal(links.safeParse([link]).success, true);
  for (const invalid of [
    [],
    [link, link],
    [{ ...link, accountId: "bad" }],
    [{ ...link, wallet: "SMS" }],
  ])
    assert.equal(links.safeParse(invalid).success, false);
});
