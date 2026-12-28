import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test(
  "goals reserve wallet money, cards remind and parent budgets include subcategories",
  {
    skip:
      process.env.BUDGETLY_DB_TEST !== "1" ||
      process.env.NODE_ENV === "production",
  },
  async () => {
    const { db } = await import("../src/lib/db");
    const { mutateFinance } = await import("../src/lib/finance/mutations");
    const { loadFinanceSnapshot } = await import("../src/lib/finance/snapshot");
    const { sendFinanceReminders } = await import("../src/lib/finance/cron");
    const { FinanceAccessError } = await import("../src/lib/finance/ownership");
    const [userId, otherId, wallet, card, otherWallet, goalId, food, coffee] =
      Array.from({ length: 8 }, () => randomUUID());
    const state = async () => {
      const snapshot = await loadFinanceSnapshot(userId);
      return {
        wallet: snapshot.accounts.find((item) => item.id === wallet)!,
        goal: snapshot.goals[0],
      };
    };
    const fund = (amount: number, accountId?: string) =>
      mutateFinance(userId, {
        action: "goal.fund",
        id: goalId,
        amount,
        accountId,
      });
    const account = { type: "ewallet" as const, openingBalance: 100000 };
    try {
      for (const id of [userId, otherId])
        await db.user.create({
          data: {
            id,
            email: id + "@example.test",
            name: "Money test",
            passwordHash: randomUUID(),
            currency: "PHP",
            locale: "en-PH",
          },
        });
      await db.account.createMany({
        data: [
          { ...account, id: wallet, userId, name: "GCash" },
          { ...account, id: otherWallet, userId: otherId, name: "Other" },
          {
            id: card,
            userId,
            name: "BPI card",
            type: "credit_card",
            openingBalance: -45000,
          },
        ],
      });
      // Savings recorded before wallets were supported.
      await db.savingsGoal.create({
        data: {
          id: goalId,
          userId,
          name: "Laptop",
          target: 500000,
          icon: "target",
          contributions: {
            create: { amount: 20000, date: new Date("2026-01-01") },
          },
        },
      });
      let now = await state();
      assert.equal(now.goal.balance, 20000);
      assert.equal(now.wallet.reserved, 0);

      await fund(70000, wallet);
      now = await state();
      assert.equal(now.wallet.balance, 100000);
      assert.equal(now.wallet.reserved, 70000);
      assert.equal(now.goal.balance, 90000);
      await assert.rejects(fund(30001, wallet), /not already set aside/);
      await assert.rejects(fund(100, card), /not a credit card/);
      await assert.rejects(fund(100, otherWallet), FinanceAccessError);
      await assert.rejects(fund(-70001, wallet), /insufficient/);

      const link = (accountId: string) =>
        mutateFinance(userId, { action: "goal.link", id: goalId, accountId });
      await assert.rejects(link(otherWallet), FinanceAccessError);
      await link(wallet);
      now = await state();
      assert.equal(now.wallet.reserved, 90000);
      assert.deepEqual(now.goal.wallets, [
        { accountId: wallet, amount: 90000 },
      ]);

      const archive = { action: "account.archive" as const, id: wallet };
      await assert.rejects(mutateFinance(userId, archive), /holds savings/);
      await assert.rejects(
        mutateFinance(userId, {
          action: "account.save",
          id: wallet,
          name: "GCash",
          type: "credit_card",
          openingBalance: 0,
        }),
        /holds savings/,
      );
      await fund(-90000, wallet);
      assert.equal((await state()).wallet.reserved, 0);

      // Far-future dates keep reminder runs in other test files out of these counts.
      const today = new Date("2089-12-20T01:30:00Z");
      await mutateFinance(userId, {
        action: "account.save",
        id: card,
        name: "BPI card",
        type: "credit_card",
        openingBalance: -45000,
        statementDay: 19,
        dueDay: 23,
      });
      await db.category.create({
        data: {
          id: food,
          userId,
          name: "Food",
          type: "expense",
          color: "#34A878",
          icon: "utensils",
        },
      });
      await db.category.create({
        data: {
          id: coffee,
          userId,
          parentId: food,
          name: "Coffee",
          type: "expense",
          color: "#34A878",
          icon: "utensils",
        },
      });
      await db.budget.create({
        data: {
          userId,
          month: new Date("2089-12-01"),
          scope: food,
          categoryId: food,
          limit: 10000,
        },
      });
      await mutateFinance(userId, {
        action: "transaction.create",
        type: "expense",
        accountId: card,
        categoryId: coffee,
        amount: 8500,
        date: "2089-12-20",
      });
      await sendFinanceReminders(today);
      await sendFinanceReminders(today);
      const notes = await db.notification.findMany({ where: { userId } });
      assert.deepEqual(
        notes.filter((item) => item.kind === "budget").map((n) => n.message),
        ["Food budget reached 80%."],
      );
      const reminders = notes.filter((item) =>
        item.dedupeKey.includes(":2089-12-23:"),
      );
      assert.equal(reminders.length, 1);
      assert.match(reminders[0].message, /450\.00 is due on 2089-12-23/);

      // Paying the statement stops the overdue notice.
      await mutateFinance(userId, {
        action: "transaction.create",
        type: "transfer",
        accountId: wallet,
        transferAccountId: card,
        amount: 45000,
        date: "2089-12-21",
      });
      await sendFinanceReminders(new Date("2089-12-24T01:30:00Z"));
      assert.equal(
        await db.notification.count({
          where: { userId, dedupeKey: { contains: ":2089-12-23:" } },
        }),
        1,
      );
    } finally {
      await db.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
      await db.$disconnect();
    }
  },
);
