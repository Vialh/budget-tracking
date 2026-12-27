import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test(
  "changes that collide are retried without losing or overspending money",
  {
    skip:
      process.env.BUDGETLY_DB_TEST !== "1" ||
      process.env.NODE_ENV === "production",
  },
  async () => {
    const { db } = await import("../src/lib/db");
    const { isWriteConflict, mutateFinance } =
      await import("../src/lib/finance/mutations");
    const { loadFinanceSnapshot } = await import("../src/lib/finance/snapshot");
    const [userId, accountId] = [randomUUID(), randomUUID()];
    const conflict = new Error("TransactionWriteConflict");
    conflict.name = "DriverAdapterError";
    assert.equal(isWriteConflict(conflict), true);
    assert.equal(isWriteConflict(new Error("TransactionWriteConflict")), false);
    try {
      await db.user.create({
        data: {
          id: userId,
          email: userId + "@example.test",
          name: "Conflict test",
          passwordHash: randomUUID(),
          accounts: {
            create: {
              id: accountId,
              name: "Wallet",
              type: "ewallet",
              openingBalance: 10000,
            },
          },
        },
      });
      const spend = (amount: number) =>
        mutateFinance(userId, {
          action: "transaction.create",
          type: "expense",
          accountId,
          amount,
          date: "2026-12-01",
        });
      for (let round = 0; round < 10; round += 1)
        await Promise.all([spend(100), spend(100)]);
      assert.equal(
        (await loadFinanceSnapshot(userId)).accounts[0].balance,
        8000,
      );
      const results = await Promise.allSettled([spend(5000), spend(5000)]);
      const rejected = results.filter((item) => item.status === "rejected");
      assert.equal(rejected.length, 1);
      assert.match(String(rejected[0].reason), /Insufficient/);
    } finally {
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    }
  },
);
