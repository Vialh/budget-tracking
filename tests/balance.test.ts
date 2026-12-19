import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { balanceChanges } from "../src/lib/finance/balance";

test("editing a confirmed expense only charges the difference", () => {
  const expense = { type: "expense" as const, accountId: "a", amount: 200 };
  assert.equal(
    balanceChanges(expense, { ...expense, amount: 300 }).get("a"),
    -100,
  );
  assert.equal(
    balanceChanges({ ...expense, status: "pending" }, expense).get("a"),
    -200,
  );
  assert.equal(balanceChanges(null, { ...expense, status: "pending" }).size, 0);
  assert.equal(
    balanceChanges(expense, { ...expense, amount: 100 }).get("a"),
    100,
  );
});
test("a transfer reversal also checks the destination", () => {
  const transfer = {
    type: "transfer" as const,
    accountId: "a",
    transferAccountId: "b",
    amount: 500,
  };
  const changes = balanceChanges(transfer, {
    ...transfer,
    transferAccountId: "c",
  });
  assert.equal(changes.get("a"), 0);
  assert.equal(changes.get("b"), -500);
  assert.equal(changes.get("c"), 500);
});

test(
  "wallet overdrafts roll back without changing balances or pending status",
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
      b = randomUUID(),
      card = randomUUID();
    const expense = {
      action: "transaction.create" as const,
      type: "expense" as const,
      accountId: a,
      amount: 10000,
      date: "2026-01-01",
    };
    const rejected = (work: Promise<unknown>) =>
      assert.rejects(work, /Insufficient funds/);
    try {
      await db.user.create({
        data: {
          id: userId,
          name: "Balance test",
          email: userId + "@example.test",
          passwordHash: randomUUID(),
          accounts: {
            create: [
              { id: a, name: "GCash", type: "ewallet", openingBalance: 10000 },
              { id: b, name: "Bank", type: "bank", openingBalance: 0 },
              {
                id: card,
                name: "Credit",
                type: "credit_card",
                openingBalance: 0,
              },
            ],
          },
        },
      });
      await rejected(mutateFinance(userId, { ...expense, amount: 10001 }));
      await rejected(
        mutateFinance(userId, {
          ...expense,
          type: "transfer",
          transferAccountId: b,
          amount: 10001,
        }),
      );
      await mutateFinance(userId, {
        ...expense,
        type: "transfer",
        transferAccountId: b,
      });
      const transfer = await db.transaction.findFirstOrThrow({
        where: { userId, type: "transfer" },
      });
      await mutateFinance(userId, { ...expense, accountId: b, amount: 9900 });
      const spent = await db.transaction.findFirstOrThrow({
        where: { userId, type: "expense" },
      });
      await mutateFinance(userId, {
        ...expense,
        action: "transaction.update",
        accountId: b,
        id: spent.id,
      });
      await rejected(
        mutateFinance(userId, {
          ...expense,
          action: "transaction.update",
          accountId: b,
          id: spent.id,
          amount: 10001,
        }),
      );
      await rejected(
        mutateFinance(userId, {
          action: "transaction.delete",
          id: transfer.id,
        }),
      );
      const pending = await db.transaction.create({
        data: {
          userId,
          accountId: a,
          date: new Date(),
          type: "expense",
          amount: 1,
          status: "pending",
        },
      });
      await rejected(
        mutateFinance(userId, {
          action: "transaction.approve",
          id: pending.id,
        }),
      );
      await mutateFinance(userId, { ...expense, accountId: card });
      const snapshot = await loadFinanceSnapshot(userId);
      assert.equal(snapshot.accounts.find((x) => x.id === a)?.balance, 0);
      assert.equal(snapshot.accounts.find((x) => x.id === b)?.balance, 0);
      assert.equal(
        snapshot.accounts.find((x) => x.id === card)?.balance,
        -10000,
      );
      assert.equal(
        (await db.transaction.findUniqueOrThrow({ where: { id: pending.id } }))
          .status,
        "pending",
      );
    } finally {
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    }
  },
);
