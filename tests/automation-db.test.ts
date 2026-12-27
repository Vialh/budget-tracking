import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { event } from "../src/lib/mobile";

test(
  "daily automation records safe entries, carries budgets and warns early",
  {
    skip:
      process.env.BUDGETLY_DB_TEST !== "1" ||
      process.env.NODE_ENV === "production",
  },
  async () => {
    const { db } = await import("../src/lib/db");
    const { mutateFinance } = await import("../src/lib/finance/mutations");
    const { loadFinanceSnapshot } = await import("../src/lib/finance/snapshot");
    const { FinanceAccessError } = await import("../src/lib/finance/ownership");
    const { recordMobileEvent } =
      await import("../src/lib/finance/mobile-entry");
    const {
      carryBudgetsForUser,
      createRecurringForRule,
      sendFinanceReminders,
    } = await import("../src/lib/finance/cron");
    const [userId, otherId, wallet, food] = Array.from({ length: 4 }, () =>
      randomUUID(),
    );
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const at = (offset: number) => new Date(day(offset) + "T01:10:00Z");
    const balance = async () =>
      (await loadFinanceSnapshot(userId)).accounts[0].balance;
    const addRule = async (amount: number, name: string, startOffset = 1) => {
      const saved = await mutateFinance(userId, {
        action: "rule.save",
        name,
        merchant: name,
        type: "expense",
        accountId: wallet,
        amount,
        frequency: "monthly",
        startDate: day(startOffset),
        remindDays: 5,
        autoConfirm: true,
      });
      return { userId, id: (saved as { id: string }).id };
    };
    const statusOf = async (rule: { id: string }) =>
      (
        await db.transaction.findFirstOrThrow({
          where: { recurringRuleId: rule.id },
        })
      ).status;
    try {
      for (const id of [userId, otherId])
        await db.user.create({
          data: {
            id,
            email: id + "@example.test",
            name: "Automation test",
            passwordHash: randomUUID(),
            currency: "PHP",
          },
        });
      await db.account.create({
        data: {
          id: wallet,
          userId,
          name: "GCash",
          type: "ewallet",
          openingBalance: 100000,
        },
      });
      await db.category.create({
        data: {
          id: food,
          userId,
          name: "Food & Drink",
          type: "expense",
          color: "#34A878",
          icon: "utensils",
        },
      });

      // A funded bill is recorded once. An unaffordable one waits for review.
      const internet = await addRule(30000, "Internet");
      assert.equal(await createRecurringForRule(internet, at(1)), 1);
      assert.equal(await createRecurringForRule(internet, at(1)), 0);
      assert.equal(await statusOf(internet), "confirmed");
      assert.equal(await balance(), 70000);
      const rent = await addRule(70001, "Rent");
      await createRecurringForRule(rent, at(1));
      assert.equal(await statusOf(rent), "pending");
      assert.equal(await balance(), 70000);
      assert.equal(
        await db.notification.count({ where: { userId, kind: "review" } }),
        1,
      );

      // A bill already typed in by hand is not taken from the wallet twice.
      await mutateFinance(userId, {
        action: "transaction.create",
        type: "expense",
        accountId: wallet,
        amount: 12000,
        date: day(0),
        merchant: "Electric company",
        categoryId: food,
      });
      const electric = await addRule(12000, "Electricity");
      await createRecurringForRule(electric, at(1));
      assert.equal(await statusOf(electric), "pending");
      assert.equal(await balance(), 58000);

      // The phone alert for an automatically recorded bill is held.
      const alert = await recordMobileEvent(
        {
          userId,
          version: 0,
          generation: randomUUID(),
          links: [{ wallet: "GCash", accountId: wallet }],
        },
        event.parse({
          wallet: "GCash",
          id: "e".repeat(64),
          amount: 30000,
          type: "expense",
          at: Date.now(),
          label: "Payment",
        }),
      );
      assert.equal(alert.pending, true);
      assert.equal(await balance(), 58000);

      // Imports reuse the last category, then bulk approval checks the total.
      const rows = [1000, 2000].map((amount, rowIndex) => ({
        type: "expense" as const,
        amount,
        accountId: wallet,
        date: day(-20),
        merchant: "ELECTRIC company",
        rowIndex,
      }));
      await mutateFinance(userId, {
        action: "transaction.import",
        fileFingerprint: "ab".repeat(32),
        rows,
      });
      const imported = await db.transaction.findMany({
        where: { userId, source: "csv" },
      });
      assert.ok(imported.every((item) => item.categoryId === food));
      const ids = imported.map((item) => item.id);
      await assert.rejects(
        mutateFinance(otherId, { action: "transaction.approveMany", ids }),
        FinanceAccessError,
      );
      const rentEntry = await db.transaction.findFirstOrThrow({
        where: { recurringRuleId: rent.id },
      });
      await assert.rejects(
        mutateFinance(userId, {
          action: "transaction.approveMany",
          ids: [...ids, rentEntry.id],
        }),
        /Insufficient/,
      );
      assert.equal(await balance(), 58000);
      const approve = { action: "transaction.approveMany" as const, ids };
      assert.deepEqual(await mutateFinance(userId, approve), { approved: 2 });
      assert.deepEqual(await mutateFinance(userId, approve), { approved: 0 });
      assert.equal(await balance(), 55000);

      // Budgets carry over once, and stay removed if the user deletes them.
      const month = (offset: number) => {
        const now = new Date();
        return new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1),
        );
      };
      await db.budget.create({
        data: { userId, month: month(0), scope: "total", limit: 13000 },
      });
      assert.equal(await carryBudgetsForUser(userId, month(1)), 1);
      await db.budget.deleteMany({ where: { userId, month: month(1) } });
      assert.equal(await carryBudgetsForUser(userId, month(1)), 0);
      await mutateFinance(userId, {
        action: "settings.save",
        autoBudget: false,
      });
      await db.budget.create({
        data: { userId, month: month(1), scope: "total", limit: 13000 },
      });
      assert.equal(await carryBudgetsForUser(userId, month(2)), 0);

      // One alert for the highest level, plus an early low-balance warning.
      await addRule(60000, "Insurance", 3);
      await sendFinanceReminders(new Date());
      await sendFinanceReminders(new Date());
      const notes = await db.notification.findMany({ where: { userId } });
      const budget = notes.filter((item) => item.kind === "budget");
      assert.deepEqual(
        budget.map((item) => item.message),
        ["Monthly budget reached 100%."],
      );
      const funds = notes.filter((item) => item.kind === "funds");
      assert.equal(funds.length, 1);
      assert.match(funds[0].message, /GCash may not cover Insurance/);
    } finally {
      await db.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
      await db.$disconnect();
    }
  },
);
