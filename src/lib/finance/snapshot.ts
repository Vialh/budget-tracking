import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { calculateBudgets, categoryParents } from "./budget-math";
import {
  financeDate,
  type FinanceSnapshot,
  type FinanceTransactionPage,
} from "./contracts";
import { FinanceAccessError } from "./ownership";

const transactionFields = {
  id: true,
  type: true,
  amount: true,
  merchant: true,
  note: true,
  date: true,
  categoryId: true,
  accountId: true,
  transferAccountId: true,
  source: true,
  status: true,
  createdAt: true,
} satisfies Prisma.TransactionSelect;

type TransactionRecord = Prisma.TransactionGetPayload<{
  select: typeof transactionFields;
}>;
const pageSize = 500;
const transactionOrder = [
  { date: "desc" },
  { createdAt: "desc" },
  { id: "asc" },
] satisfies Prisma.TransactionOrderByWithRelationInput[];
const cursorFields = z.tuple([
  financeDate,
  z.iso.datetime({ precision: 3 }),
  z.uuid(),
]);

export class InvalidTransactionCursor extends Error {}

function decodeCursor(cursor: string) {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(cursor))
    throw new InvalidTransactionCursor();
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const [date, createdAt, id] = cursorFields.parse(value);
    return { date: new Date(date), createdAt: new Date(createdAt), id };
  } catch {
    throw new InvalidTransactionCursor();
  }
}

function toTransactionPage(
  entries: TransactionRecord[],
  limit: number,
): FinanceTransactionPage {
  const page = entries.slice(0, limit);
  const last = entries.length > limit ? page.at(-1) : undefined;
  return {
    transactions: page.map(({ createdAt: _createdAt, date, ...fields }) => ({
      ...fields,
      date: date.toISOString(),
    })),
    transactionCursor: last
      ? Buffer.from(
          JSON.stringify([
            last.date.toISOString().slice(0, 10),
            last.createdAt.toISOString(),
            last.id,
          ]),
        ).toString("base64url")
      : null,
  };
}

function readTransactionPage(userId: string, limit: number, cursor?: string) {
  const where: Prisma.TransactionWhereInput = { userId };
  if (cursor !== undefined) {
    const { date, createdAt, id } = decodeCursor(cursor);
    where.OR = [
      { date: { lt: date } },
      { date, createdAt: { lt: createdAt } },
      { date, createdAt, id: { gt: id } },
    ];
  }
  return db.transaction.findMany({
    where,
    orderBy: transactionOrder,
    take: limit + 1,
    select: transactionFields,
  });
}

export async function loadTransactionPage(
  userId: string,
  cursor: string,
  limit = pageSize,
) {
  return toTransactionPage(
    await readTransactionPage(userId, limit, cursor),
    limit,
  );
}

const ruleFields = {
  id: true,
  name: true,
  type: true,
  amount: true,
  merchant: true,
  note: true,
  categoryId: true,
  accountId: true,
  transferAccountId: true,
  frequency: true,
  startDate: true,
  nextRunAt: true,
  endDate: true,
  active: true,
  remindDays: true,
  autoConfirm: true,
} satisfies Prisma.RecurringRuleSelect;

export const budgetFields = {
  id: true,
  month: true,
  categoryId: true,
  limit: true,
  rollover: true,
} satisfies Prisma.BudgetSelect;

export async function loadFinanceSnapshot(
  userId: string,
  limit = pageSize,
): Promise<FinanceSnapshot> {
  const where = { userId };
  const confirmed = { userId, status: "confirmed" } as const;
  const [
    user,
    accounts,
    categories,
    entries,
    budgets,
    goals,
    contributions,
    notifications,
    rules,
    categoryRules,
    adjustments,
    accountActivity,
    accountIncoming,
    expenseGroups,
  ] = await db.$transaction(
    [
      db.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          currency: true,
          locale: true,
          theme: true,
          incomePreference: true,
          onboarded: true,
          onboardedAt: true,
          notificationsEnabled: true,
          autoBudget: true,
        },
      }),
      db.account.findMany({
        where,
        orderBy: [
          { archivedAt: { sort: "asc", nulls: "first" } },
          { createdAt: "asc" },
        ],
        select: {
          id: true,
          name: true,
          type: true,
          openingBalance: true,
          statementDay: true,
          dueDay: true,
          reconciliations: {
            where: { userId },
            orderBy: { createdAt: "desc" },
            take: 3,
            select: {
              currency: true,
              actual: true,
              difference: true,
              adjustment: true,
              createdAt: true,
            },
          },
          archivedAt: true,
        },
      }),
      db.category.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          name: true,
          type: true,
          color: true,
          icon: true,
          parentId: true,
        },
      }),
      readTransactionPage(userId, limit),
      db.budget.findMany({
        where,
        orderBy: [{ month: "asc" }, { scope: "asc" }],
        select: budgetFields,
      }),
      db.savingsGoal.findMany({
        where,
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          name: true,
          target: true,
          deadline: true,
          icon: true,
        },
      }),
      db.goalContribution.groupBy({
        where,
        by: ["goalId", "accountId"],
        orderBy: [{ goalId: "asc" }, { accountId: "asc" }],
        _sum: { amount: true },
      }),
      db.notification.findMany({
        where,
        take: 100,
        orderBy: [
          { readAt: { sort: "desc", nulls: "first" } },
          { createdAt: "desc" },
        ],
        select: {
          id: true,
          kind: true,
          message: true,
          readAt: true,
          createdAt: true,
        },
      }),
      db.recurringRule.findMany({
        where,
        orderBy: { nextRunAt: "asc" },
        select: ruleFields,
      }),
      db.categoryRule.findMany({
        where,
        orderBy: { merchant: "asc" },
        select: { id: true, merchant: true, categoryId: true },
      }),
      db.walletReconciliation.groupBy({
        where,
        by: ["accountId"],
        orderBy: { accountId: "asc" },
        _sum: { adjustment: true },
      }),
      db.transaction.groupBy({
        where: confirmed,
        by: ["accountId", "type"],
        orderBy: [{ accountId: "asc" }, { type: "asc" }],
        _sum: { amount: true },
      }),
      db.transaction.groupBy({
        where: {
          ...confirmed,
          type: "transfer",
          transferAccountId: { not: null },
        },
        by: ["transferAccountId"],
        orderBy: { transferAccountId: "asc" },
        _sum: { amount: true },
      }),
      db.transaction.groupBy({
        where: { ...confirmed, type: "expense" },
        by: ["categoryId", "date"],
        orderBy: [{ categoryId: "asc" }, { date: "asc" }],
        _sum: { amount: true },
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  if (!user) throw new FinanceAccessError("Finance resource is unavailable.");

  const balances = new Map(
    accounts.map((account) => [account.id, account.openingBalance]),
  );
  for (const item of adjustments)
    balances.set(
      item.accountId,
      (balances.get(item.accountId) ?? 0) + (item._sum?.adjustment ?? 0),
    );
  const goalWallets = new Map<
    string,
    { accountId: string | null; amount: number }[]
  >();
  const reserved = new Map<string, number>();
  for (const { goalId, accountId, _sum } of contributions) {
    const amount = _sum?.amount ?? 0;
    if (!amount) continue;
    goalWallets.set(goalId, [
      ...(goalWallets.get(goalId) ?? []),
      { accountId, amount },
    ]);
    if (accountId)
      reserved.set(accountId, (reserved.get(accountId) ?? 0) + amount);
  }
  for (const entry of accountActivity) {
    const amount = entry._sum?.amount ?? 0;
    balances.set(
      entry.accountId,
      (balances.get(entry.accountId) ?? 0) +
        (entry.type === "income" ? amount : -amount),
    );
  }
  for (const entry of accountIncoming) {
    if (entry.transferAccountId) {
      balances.set(
        entry.transferAccountId,
        (balances.get(entry.transferAccountId) ?? 0) +
          (entry._sum?.amount ?? 0),
      );
    }
  }
  return {
    user: { ...user, onboardedAt: user.onboardedAt?.toISOString() ?? null },
    accounts: accounts.map((account) => ({
      ...account,
      reconciliations: account.reconciliations.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      archivedAt: account.archivedAt?.toISOString() ?? null,
      balance: balances.get(account.id) ?? 0,
      reserved: reserved.get(account.id) ?? 0,
    })),
    categories,
    ...toTransactionPage(entries, limit),
    budgets: calculateBudgets(
      budgets,
      expenseGroups.map(({ date, categoryId, _sum }) => ({
        date,
        categoryId,
        amount: _sum?.amount ?? 0,
      })),
      categoryParents(categories),
    ),
    goals: goals.map((goal) => ({
      ...goal,
      deadline: goal.deadline?.toISOString() ?? null,
      balance: (goalWallets.get(goal.id) ?? []).reduce(
        (sum, item) => sum + item.amount,
        0,
      ),
      wallets: goalWallets.get(goal.id) ?? [],
    })),
    notifications: notifications.map((notification) => ({
      ...notification,
      readAt: notification.readAt?.toISOString() ?? null,
      createdAt: notification.createdAt.toISOString(),
    })),
    rules: rules.map((rule) => ({
      ...rule,
      startDate: rule.startDate.toISOString(),
      nextRunAt: rule.nextRunAt.toISOString(),
      endDate: rule.endDate?.toISOString() ?? null,
    })),
    categoryRules,
  };
}
