import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { event, type Device } from "../src/lib/mobile";

const form = {
  category: "Food & Drink",
  source: "screenshot",
  date: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
  merchant: "Jollibee",
  allowDuplicate: false,
};
const payment = {
  amount: 12550,
  label: "Payment",
  type: "expense",
  at: Date.now(),
  wallet: "GCash",
  id: "a".repeat(64),
  entry: form,
};

test("mobile editor accepts reviewed details but not images, raw messages or bad dates", () => {
  for (const source of ["screenshot", "receipt", "paste", "manual"])
    assert.equal(
      event.safeParse({ ...payment, entry: { ...form, source } }).success,
      true,
    );
  for (const extra of [
    { date: "2026-02-30" },
    { raw: "hello" },
    { photo: "bytes" },
    { merchant: "a".repeat(101) },
    { category: "invalid" },
    { accountId: randomUUID() },
  ])
    assert.equal(
      event.safeParse({ ...payment, entry: { ...form, ...extra } }).success,
      false,
    );
});

test(
  "mobile posting preserves scope, handles duplicates and protects wallet balances",
  {
    skip:
      process.env.BUDGETLY_DB_TEST !== "1" ||
      process.env.NODE_ENV === "production",
  },
  async () => {
    const { db } = await import("../src/lib/db");
    const { recordMobileEvent } =
      await import("../src/lib/finance/mobile-entry");
    const { loadFinanceSnapshot } = await import("../src/lib/finance/snapshot");
    const userId = randomUUID(),
      accountId = randomUUID();
    const device: Device = {
      userId,
      version: 0,
      generation: randomUUID(),
      links: [{ accountId, wallet: "GCash" }],
    };
    const send = (fields: object = {}) =>
      recordMobileEvent(device, event.parse({ ...payment, ...fields }));
    try {
      await db.user.create({
        data: {
          id: userId,
          email: userId + "@example.test",
          name: "Mobile Test",
          passwordHash: randomUUID(),
          currency: "PHP",
          accounts: {
            create: {
              id: accountId,
              name: "GCash",
              type: "ewallet",
              openingBalance: 30000,
            },
          },
        },
      });
      await assert.rejects(send({ wallet: "Maya" }), /unavailable/);
      assert.equal((await send()).inserted, 1);
      assert.equal((await send()).inserted, 0);
      assert.equal(
        (await loadFinanceSnapshot(userId)).accounts[0].balance,
        17450,
      );
      await assert.rejects(send({ id: "b".repeat(64) }), /duplicate/);
      assert.equal(
        (
          await send({
            id: "b".repeat(64),
            entry: { ...form, allowDuplicate: true },
          })
        ).inserted,
        1,
      );
      await assert.rejects(
        send({ id: "c".repeat(64), amount: 4901 }),
        /Insufficient/,
      );
      const alert = await send({ entry: undefined, id: "d".repeat(64) });
      assert.equal(alert.pending, true);
      assert.equal(
        (await loadFinanceSnapshot(userId)).accounts[0].balance,
        4900,
      );
    } finally {
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    }
  },
);
