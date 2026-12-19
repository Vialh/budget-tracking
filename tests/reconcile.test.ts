import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { financeActionSchema } from "../src/lib/finance/contracts";

function request(
  accountId: string,
  expected: number,
  actual: number,
  mode: "record" | "adjust" = "adjust",
) {
  return {
    action: "account.reconcile" as const,
    id: randomUUID(),
    accountId,
    expected,
    actual,
    mode,
    date: "2026-12-14",
    currency: "PHP",
  };
}
test("reconciliation accepts exact minor units and rejects untrusted fields", () => {
  const body = request(randomUUID(), 1000, 0);
  assert.ok(financeActionSchema.safeParse(body).success);
  for (const field of [
    { mode: "override" },
    { userId: randomUUID() },
    { actual: 1.01 },
    { expected: 1.05 },
    { date: "2026-02-31" },
  ]) {
    assert.equal(
      financeActionSchema.safeParse({ ...body, ...field }).success,
      false,
    );
  }
});
test(
  "reconciliation respects confirmed balances, ownership, stale previews, retries and overdraft checks",
  {
    skip:
      process.env.BUDGETLY_DB_TEST !== "1" ||
      process.env.NODE_ENV === "production",
  },
  async () => {
    const { db } = await import("../src/lib/db");
    const { mutateFinance } = await import("../src/lib/finance/mutations");
    const { loadFinanceSnapshot } = await import("../src/lib/finance/snapshot");
    const userId = randomUUID(),
      a = randomUUID(),
      b = randomUUID();
    const snapshot = async () =>
      (await loadFinanceSnapshot(userId)).accounts.find((x) => x.id === a)!;
    try {
      await db.user.create({
        data: {
          id: userId,
          email: userId + "@example.test",
          name: "Reconcile test",
          passwordHash: randomUUID(),
          currency: "PHP",
          accounts: {
            create: [
              { id: a, name: "GCash", type: "ewallet", openingBalance: 500000 },
              { id: b, name: "Bank", type: "bank", openingBalance: 5000 },
            ],
          },
        },
      });
      const first = request(a, 500000, 475000);
      await assert.rejects(mutateFinance(randomUUID(), first), /unavailable/);
      await assert.rejects(
        mutateFinance(userId, request(a, 500000, -1)),
        /zero/,
      );
      await mutateFinance(userId, first);
      await mutateFinance(userId, first);
      assert.equal((await snapshot()).balance, 475000);
      assert.equal((await snapshot()).openingBalance, 500000);
      assert.equal(await db.transaction.count({ where: { userId } }), 0);
      const pay = {
        action: "transaction.create" as const,
        type: "expense" as const,
        amount: 475001,
        date: first.date,
        accountId: a,
      };
      await assert.rejects(mutateFinance(userId, pay), /Insufficient funds/);
      await mutateFinance(userId, {
        ...pay,
        type: "transfer",
        accountId: b,
        transferAccountId: a,
        amount: 2500,
      });
      await assert.rejects(
        mutateFinance(userId, request(a, 475000, 300000)),
        /changed/,
      );
      await mutateFinance(userId, request(a, 477500, 480000, "record"));
      assert.equal((await snapshot()).balance, 480000);
      await mutateFinance(userId, request(a, 480000, 470000, "record"));
      assert.equal((await snapshot()).balance, 470000);
      assert.equal(
        await db.transaction.count({
          where: { userId, type: "income", amount: 2500 },
        }),
        1,
      );
      assert.equal(
        await db.transaction.count({
          where: { userId, type: "expense", amount: 10000 },
        }),
        1,
      );
      await mutateFinance(userId, request(a, 470000, 0));
      const result = await snapshot();
      assert.equal(result.balance, 0);
      assert.equal(result.reconciliations?.length, 3);
      assert.equal(
        await db.walletReconciliation.count({ where: { userId } }),
        4,
      );
      await mutateFinance(userId, { action: "account.archive", id: a });
      await assert.rejects(
        mutateFinance(userId, request(a, 0, 1)),
        /unavailable/,
      );
    } finally {
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    }
  },
);
