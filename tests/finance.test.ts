import assert from "node:assert/strict";
import { test } from "node:test";
import {
  financeActionSchema,
  reportSchema,
} from "../src/lib/finance/contracts";
import { authorizeEntryReferences } from "../src/lib/finance/ownership";
import { advanceOccurrence } from "../src/lib/finance/schedule";
import { csvCell } from "../src/lib/finance/export";
import { calculateBudgets } from "../src/lib/finance/budget-math";

const accountId = "37ec2ab6-cbd5-4e88-b555-c25035b6c6b1";
const otherAccountId = "957244c1-92b4-447c-aad4-d1822ccea53e";
const categoryId = "4a1d61f6-dd7c-47a1-aa78-fca05c614520";
const expense = {
  action: "transaction.create",
  amount: 12345,
  date: "2026-12-09",
  type: "expense",
  accountId,
};

test("a transaction cannot override its tenant, status, or import source", () => {
  assert.ok(financeActionSchema.safeParse(expense).success);
  for (const fields of [
    { userId: "other" },
    { status: "confirmed" },
    { source: "recurring" },
  ]) {
    assert.equal(
      financeActionSchema.safeParse({ ...expense, ...fields }).success,
      false,
    );
  }
});

test("transaction amount and date reject invalid or lossy values", () => {
  for (const amount of [0, -1, 0.25, 2 ** 31, "100"]) {
    assert.equal(
      financeActionSchema.safeParse({ ...expense, amount }).success,
      false,
    );
  }
  for (const date of ["2026-02-30", "2026-12-09T00:00:00Z", "9999-99-99"]) {
    assert.equal(
      financeActionSchema.safeParse({ ...expense, date }).success,
      false,
    );
  }
});

test("a transfer needs two different accounts and has no category", () => {
  const transfer = {
    ...expense,
    type: "transfer",
    transferAccountId: otherAccountId,
  };
  assert.ok(financeActionSchema.safeParse(transfer).success);
  assert.equal(
    financeActionSchema.safeParse({ ...transfer, transferAccountId: accountId })
      .success,
    false,
  );
  assert.equal(
    financeActionSchema.safeParse({ ...transfer, transferAccountId: undefined })
      .success,
    false,
  );
  assert.equal(
    financeActionSchema.safeParse({ ...transfer, categoryId }).success,
    false,
  );
});

test("statement import accepts at most 200 validated entries per request", () => {
  const action = {
    action: "transaction.import",
    fileFingerprint: "5f".repeat(32),
  };
  const row = {
    amount: 1,
    accountId,
    date: "2026-12-09",
    type: "expense",
    rowIndex: 1,
  };
  assert.ok(
    financeActionSchema.safeParse({
      ...action,
      rows: Array.from({ length: 200 }, (_, rowIndex) => ({
        ...row,
        rowIndex,
      })),
    }).success,
  );
  assert.equal(
    financeActionSchema.safeParse({ ...action, rows: Array(201).fill(row) })
      .success,
    false,
  );
  assert.equal(
    financeActionSchema.safeParse({
      ...action,
      rows: [{ ...row, source: "manual" }],
    }).success,
    false,
  );
  assert.equal(
    financeActionSchema.safeParse({
      ...action,
      fileFingerprint: "x".repeat(64),
      rows: [row],
    }).success,
    false,
  );
  assert.equal(
    financeActionSchema.safeParse({
      ...action,
      rows: [{ ...row, rowIndex: 5000 }],
    }).success,
    false,
  );
  assert.equal(
    financeActionSchema.safeParse({ ...action, rows: [row, row] }).success,
    false,
  );
});

test("a tenant can use only their own current accounts and matching categories", async () => {
  const accounts = [
    { id: accountId, userId: "owner", archivedAt: null },
    { id: otherAccountId, userId: "other", archivedAt: null },
  ];
  const categories = [
    { id: categoryId, userId: "owner", type: "income" },
  ] as const;
  const store = {
    account: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; userId: string; archivedAt?: null };
      }) =>
        accounts.find(
          (record) =>
            record.id === where.id &&
            record.userId === where.userId &&
            (where.archivedAt === undefined ||
              record.archivedAt === where.archivedAt),
        ) ?? null,
    },
    category: {
      findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
        categories.find(
          (record) => record.id === where.id && record.userId === where.userId,
        ) ?? null,
    },
  };
  await authorizeEntryReferences(store, "owner", {
    type: "income",
    accountId,
    categoryId,
  });
  await assert.rejects(
    authorizeEntryReferences(store, "other", {
      type: "income",
      accountId,
      categoryId,
    }),
  );
  await assert.rejects(
    authorizeEntryReferences(store, "owner", {
      type: "transfer",
      accountId,
      transferAccountId: otherAccountId,
    }),
  );
  await assert.rejects(
    authorizeEntryReferences(store, "owner", {
      type: "expense",
      accountId,
      categoryId,
    }),
  );
});

test("monthly and yearly rules recover their original day after a short month", () => {
  const january = new Date("2026-01-31");
  const february = advanceOccurrence(january, january, "monthly");
  assert.equal(february.toISOString(), "2026-02-28T00:00:00.000Z");
  assert.equal(
    advanceOccurrence(february, january, "monthly").toISOString(),
    "2026-03-31T00:00:00.000Z",
  );
  const leapDay = new Date("2024-02-29");
  assert.equal(
    advanceOccurrence(leapDay, leapDay, "yearly").toISOString(),
    "2025-02-28T00:00:00.000Z",
  );
});

test("report export rejects reversed date ranges and escapes formula cells", () => {
  assert.equal(
    reportSchema.safeParse({
      format: "csv",
      from: "2026-12-09",
      to: "2026-11-09",
    }).success,
    false,
  );
  for (const cell of ["=1+1", "+1", "-1", "@x", "\t=2", "\r=3", "  =5"]) {
    assert.equal(csvCell(cell), `"'${cell}"`);
  }
  assert.equal(csvCell('Shop, "One"'), '"Shop, ""One"""');
});

test("budget rollover carries unused funds only across consecutive matching budgets", () => {
  const january = new Date("2026-01-01");
  const february = new Date("2026-02-01");
  const april = new Date("2026-04-01");
  const budgets = [
    { id: "feb", month: february, categoryId, limit: 1000, rollover: true },
    { id: "jan", month: january, categoryId, limit: 1000, rollover: true },
    {
      id: "feb-total",
      month: february,
      categoryId: null,
      limit: 2000,
      rollover: true,
    },
    { id: "april", month: april, categoryId, limit: 1000, rollover: true },
  ];
  const expenses = [
    { date: new Date("2026-01-15"), amount: 400, categoryId },
    { date: new Date("2026-01-15"), amount: 100, categoryId: null },
  ];
  const effective = Object.fromEntries(
    calculateBudgets(budgets, expenses).map((budget) => [
      budget.id,
      budget.effectiveLimit,
    ]),
  );
  assert.deepEqual(effective, {
    jan: 1000,
    feb: 1600,
    "feb-total": 2000,
    april: 1000,
  });
});
