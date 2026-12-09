import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";

const enabled =
  process.env.BUDGETLY_DB_TEST === "1" && process.env.NODE_ENV !== "production";

test(
  "finance ownership, batch retries, and recurring generation on Postgres",
  { skip: !enabled },
  async () => {
    const { db } = await import("../src/lib/db");
    const { mutateFinance } = await import("../src/lib/finance/mutations");
    const {
      InvalidTransactionCursor,
      loadFinanceSnapshot,
      loadTransactionPage,
    } = await import("../src/lib/finance/snapshot");
    const { FinanceAccessError } = await import("../src/lib/finance/ownership");
    const { createRecurringForRule } = await import("../src/lib/finance/cron");
    const ownerIds = [randomUUID(), randomUUID()];
    const [alice, bob] = ownerIds;
    const aliceAccount = randomUUID();
    const bobAccount = randomUUID();
    const aliceCategory = randomUUID();
    const bobCategory = randomUUID();
    const entryId = randomUUID();
    const date = "2089-08-04";
    const entry = {
      type: "expense",
      accountId: aliceAccount,
      categoryId: aliceCategory,
      date,
      merchant: "Tenant merchant",
      amount: 2560,
    } as const;
    const fileFingerprint = "00".repeat(32);

    try {
      await db.user.createMany({
        data: ownerIds.map((id) => ({
          id,
          email: `finance-test-${id}@example.test`,
          name: "Finance test",
          passwordHash: randomBytes(48).toString("hex"),
        })),
      });
      await db.account.createMany({
        data: [
          {
            id: aliceAccount,
            userId: alice,
            name: "Alice bank",
            type: "bank",
            openingBalance: 10000,
          },
          {
            id: bobAccount,
            userId: bob,
            name: "Bob bank",
            type: "bank",
            openingBalance: 20000,
          },
        ],
      });
      await db.category.createMany({
        data: [
          {
            id: aliceCategory,
            userId: alice,
            name: "Alice category",
            type: "expense",
            color: "#4F46E5",
            icon: "shopping-bag",
          },
          {
            id: bobCategory,
            userId: bob,
            name: "Bob category",
            type: "expense",
            color: "#4F46E5",
            icon: "shopping-bag",
          },
        ],
      });
      await db.transaction.create({
        data: {
          id: entryId,
          userId: alice,
          accountId: aliceAccount,
          categoryId: aliceCategory,
          date: new Date(date),
          merchant: entry.merchant,
          amount: entry.amount,
          type: entry.type,
        },
      });

      const aliceSnapshot = await loadFinanceSnapshot(alice);
      const bobSnapshot = await loadFinanceSnapshot(bob);
      assert.equal(aliceSnapshot.transactions[0]?.id, entryId);
      assert.equal(aliceSnapshot.accounts[0]?.balance, 7440);
      assert.deepEqual(bobSnapshot.transactions, []);
      assert.deepEqual(
        bobSnapshot.categories.map(({ id }) => id),
        [bobCategory],
      );
      assert.deepEqual(
        bobSnapshot.accounts.map(({ id }) => id),
        [bobAccount],
      );
      assert.equal("passwordHash" in aliceSnapshot.user, false);

      await assert.rejects(
        mutateFinance(bob, {
          action: "transaction.update",
          ...entry,
          id: entryId,
          accountId: bobAccount,
          categoryId: bobCategory,
        }),
        FinanceAccessError,
      );
      await assert.rejects(
        mutateFinance(bob, { action: "transaction.delete", id: entryId }),
        FinanceAccessError,
      );
      await assert.rejects(
        mutateFinance(bob, { action: "transaction.create", ...entry }),
        FinanceAccessError,
      );
      await assert.rejects(
        mutateFinance(alice, {
          action: "transaction.create",
          ...entry,
          categoryId: bobCategory,
        }),
        FinanceAccessError,
      );
      await assert.rejects(
        mutateFinance(alice, {
          action: "transaction.create",
          ...entry,
          type: "transfer",
          categoryId: undefined,
          transferAccountId: bobAccount,
        }),
        FinanceAccessError,
      );
      await assert.rejects(
        mutateFinance(bob, {
          action: "transaction.import",
          fileFingerprint,
          rows: [{ ...entry, rowIndex: 0 }],
        }),
        FinanceAccessError,
      );

      const importRow = {
        ...entry,
        merchant: "Imported merchant",
        categoryId: undefined,
        amount: 3000,
      };
      await mutateFinance(alice, {
        action: "categoryRule.save",
        categoryId: aliceCategory,
        merchant: " imported   merchant ",
      });
      const batch = {
        action: "transaction.import" as const,
        fileFingerprint,
        rows: [
          { ...entry, rowIndex: 0 },
          { ...importRow, rowIndex: 1 },
          { ...importRow, rowIndex: 2, allowDuplicate: true },
          { ...importRow, rowIndex: 3 },
        ],
      };
      assert.deepEqual(await mutateFinance(alice, batch), {
        inserted: 2,
        duplicates: 2,
      });
      assert.deepEqual(
        await mutateFinance(alice, {
          ...batch,
          rows: [
            { ...batch.rows[2], note: "Remapped after retry", amount: 4000 },
            batch.rows[1],
          ],
        }),
        { inserted: 0, duplicates: 2 },
      );
      const imports = (await loadFinanceSnapshot(alice)).transactions.filter(
        (transaction) => transaction.source === "csv",
      );
      assert.equal(imports.length, 2);
      assert.ok(imports.every((transaction) => transaction.amount === 3000));
      const [imported] = imports;
      if (!imported) throw new Error("The imported transaction is missing.");
      assert.equal(imported.status, "pending");
      assert.equal(imported.categoryId, aliceCategory);
      assert.equal(
        (await loadFinanceSnapshot(alice)).accounts[0]?.balance,
        7440,
      );
      await mutateFinance(alice, {
        action: "transaction.approve",
        id: imported.id,
      });
      assert.equal(
        (await loadFinanceSnapshot(alice)).accounts[0]?.balance,
        4440,
      );
      const first = await loadFinanceSnapshot(alice, 2);
      assert.equal(first.transactions.length, 2);
      assert.equal(first.accounts[0]?.balance, 4440);
      if (!first.transactionCursor)
        throw new Error("The next ledger page is missing.");
      const second = await loadTransactionPage(
        alice,
        first.transactionCursor,
        2,
      );
      assert.equal(second.transactionCursor, null);
      assert.equal(second.transactions.length, 1);
      assert.equal(
        new Set(
          [...first.transactions, ...second.transactions].map(({ id }) => id),
        ).size,
        3,
      );
      assert.deepEqual(
        await loadTransactionPage(bob, first.transactionCursor, 2),
        { transactions: [], transactionCursor: null },
      );
      await assert.rejects(
        loadTransactionPage(alice, "not-a-date-or-id", 2),
        InvalidTransactionCursor,
      );

      const recurring = await mutateFinance(alice, {
        action: "rule.save",
        name: "Recurring tenant test",
        type: "expense",
        accountId: aliceAccount,
        categoryId: aliceCategory,
        amount: 500,
        frequency: "daily",
        startDate: "2089-08-05",
      });
      if (!("id" in recurring) || typeof recurring.id !== "string")
        throw new Error("The recurring rule is missing.");
      const ownership = { userId: alice, id: recurring.id };
      assert.equal(
        await createRecurringForRule(
          ownership,
          new Date("2089-08-05T10:00:00Z"),
        ),
        1,
      );
      assert.equal(
        await createRecurringForRule(
          ownership,
          new Date("2089-08-05T10:00:00Z"),
        ),
        0,
      );
      const generated = (await loadFinanceSnapshot(alice)).transactions.filter(
        (transaction) => transaction.source === "recurring",
      );
      assert.equal(generated.length, 1);
      assert.equal(generated[0].date, "2089-08-05T00:00:00.000Z");
      assert.equal(generated[0].status, "pending");
      assert.deepEqual((await loadFinanceSnapshot(bob)).transactions, []);
    } finally {
      await db.user.deleteMany({ where: { id: { in: ownerIds } } });
      await db.$disconnect();
    }
  },
);
