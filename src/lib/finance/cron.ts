import { createHash, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import {
  budgetKey,
  calculateBudgets,
  categoryParents,
  monthlyExpenseTotals,
} from "./budget-math";
import { statementDates, statementOwed } from "./cards";
import { monthOutlook } from "./forecast";
import { readBalances } from "./funds";
import { serializable } from "./mutations";
import { owned } from "./ownership";
import { advanceOccurrence, dayAt, daysAfter, monthAt } from "./schedule";
import { budgetFields } from "./snapshot";

const dayString = (date: Date) => date.toISOString().slice(0, 10);
const digest = (value: string) => createHash("sha256").update(value).digest();

export function cron(handler: () => Promise<Record<string, number>>) {
  return async (request: Request) => {
    const headers = { "Cache-Control": "no-store" };
    try {
      const received = request.headers.get("authorization") ?? "";
      if (
        !timingSafeEqual(
          digest(received),
          digest(`Bearer ${env().CRON_SECRET}`),
        )
      ) {
        return Response.json(
          { error: "Unauthorized." },
          { status: 401, headers },
        );
      }
      if (new URL(request.url).search)
        return Response.json(
          { error: "Unexpected query parameters." },
          { status: 400, headers },
        );
      return Response.json(await handler(), { headers });
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "finance_cron_error",
          name: error instanceof Error ? error.name : "UnknownError",
        }),
      );
      return Response.json(
        { error: "Something went wrong." },
        { status: 500, headers },
      );
    }
  };
}

export async function createRecurringTransactions(now = new Date()) {
  const today = dayAt(now);
  const deadline = performance.now() + 40_000;
  const processed = new Set<string>();
  let cursor: { id: string; nextRunAt: Date } | undefined;
  let created = 0;
  let failed = 0;

  while (performance.now() < deadline) {
    const where: Prisma.RecurringRuleWhereInput = {
      active: true,
      nextRunAt: { lte: today },
    };
    if (cursor) {
      where.OR = [
        { nextRunAt: { gt: cursor.nextRunAt } },
        { nextRunAt: cursor.nextRunAt, id: { gt: cursor.id } },
      ];
    }
    const pending = await db.recurringRule.findMany({
      where,
      orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
      take: 64,
      select: { id: true, userId: true, nextRunAt: true },
    });
    if (!pending.length) break;
    cursor = pending.at(-1);

    const concurrency = 3;
    for (
      let offset = 0;
      offset < pending.length && performance.now() < deadline;
      offset += concurrency
    ) {
      const batch = pending
        .slice(offset, offset + concurrency)
        .filter(({ id }) => !processed.has(id));
      for (const { id } of batch) processed.add(id);
      const results = await Promise.allSettled(
        batch.map((record) => createRecurringForRule(record, today)),
      );
      for (const result of results) {
        if (result.status === "fulfilled") created += result.value;
        else failed += 1;
      }
    }
  }

  if (failed)
    console.error(
      JSON.stringify({
        event: "finance_recurring_rule_failures",
        failed,
        processed: processed.size,
      }),
    );
  return { created, failed, processed: processed.size };
}

export async function createRecurringForRule(
  record: { id: string; userId: string },
  now: Date,
) {
  const today = dayAt(now);
  return serializable(
    async (tx) => {
      const where = owned(record.userId, record.id);
      const rule = await tx.recurringRule.findFirst({
        where: { ...where, active: true, nextRunAt: { lte: today } },
      });
      if (!rule) return 0;

      const accountIds = rule.transferAccountId
        ? [rule.accountId, rule.transferAccountId]
        : [rule.accountId];
      const activeAccounts = await tx.account.count({
        where: {
          userId: record.userId,
          id: { in: accountIds },
          archivedAt: null,
        },
      });
      if (activeAccounts !== accountIds.length) {
        await tx.recurringRule.updateMany({ where, data: { active: false } });
        return 0;
      }

      const entries: Prisma.TransactionCreateManyInput[] = [];
      let nextRunAt = rule.nextRunAt;
      let lastRunAt = rule.lastRunAt;
      while (
        nextRunAt <= today &&
        (!rule.endDate || nextRunAt <= rule.endDate) &&
        entries.length < 90
      ) {
        entries.push({
          userId: rule.userId,
          date: nextRunAt,
          amount: rule.amount,
          type: rule.type,
          merchant: rule.merchant,
          note: rule.note,
          categoryId: rule.categoryId,
          accountId: rule.accountId,
          transferAccountId: rule.transferAccountId,
          recurringRuleId: rule.id,
          source: "recurring",
          status: "pending",
          importKey: `recurring:${rule.id}:${dayString(nextRunAt)}`,
        });
        lastRunAt = nextRunAt;
        nextRunAt = advanceOccurrence(
          nextRunAt,
          rule.startDate,
          rule.frequency,
        );
      }
      const updated = await tx.recurringRule.updateMany({
        where: { ...where, active: true, nextRunAt: rule.nextRunAt },
        data: {
          nextRunAt,
          lastRunAt,
          active: !rule.endDate || nextRunAt <= rule.endDate,
        },
      });
      if (!updated.count || !entries.length) return 0;
      const { count } = await tx.transaction.createMany({
        data: entries,
        skipDuplicates: true,
      });
      if (rule.autoConfirm && count) await confirmScheduled(tx, rule, entries);
      return count;
    },
    { attempts: 8, timeout: 3500, maxWait: 1500 },
  );
}

type ScheduledRule = {
  id: string;
  userId: string;
  name: string;
  type: "income" | "expense" | "transfer";
  amount: number;
  accountId: string;
  transferAccountId: string | null;
};

// Record a scheduled entry without asking only when it is safe. Anything already
// entered, already covered by a balance check, or short of funds stays pending.
async function confirmScheduled(
  tx: Prisma.TransactionClient,
  rule: ScheduledRule,
  entries: Prisma.TransactionCreateManyInput[],
) {
  const { userId } = rule;
  const accountIds = [rule.accountId, rule.transferAccountId].filter(
    (id) => id !== null,
  );
  const account =
    rule.type === "income"
      ? null
      : await tx.account.findFirst({
          where: {
            ...owned(userId, rule.accountId),
            type: { not: "credit_card" },
          },
          select: { id: true, openingBalance: true },
        });
  let available = account
    ? ((await readBalances(tx, userId, [account])).get(account.id) ?? 0)
    : Infinity;
  const safe: string[] = [];
  for (const entry of entries) {
    const date = new Date(entry.date);
    const [match, checked] = await Promise.all([
      tx.transaction.findFirst({
        where: {
          userId,
          accountId: rule.accountId,
          type: rule.type,
          amount: rule.amount,
          status: "confirmed",
          OR: [
            { recurringRuleId: null },
            { recurringRuleId: { not: rule.id } },
          ],
          date: { gte: daysAfter(date, -3), lte: daysAfter(date, 3) },
        },
        select: { id: true },
      }),
      tx.walletReconciliation.findFirst({
        where: {
          userId,
          accountId: { in: accountIds },
          createdAt: { gte: date },
        },
        select: { id: true },
      }),
    ]);
    if (match || checked || available < rule.amount) continue;
    available -= rule.amount;
    if (entry.importKey) safe.push(entry.importKey);
  }
  if (safe.length)
    await tx.transaction.updateMany({
      where: { userId, importKey: { in: safe }, status: "pending" },
      data: { status: "confirmed" },
    });
  if (safe.length === entries.length) return;
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { notificationsEnabled: true },
  });
  const last = entries.at(-1);
  if (user?.notificationsEnabled && last)
    await tx.notification.createMany({
      data: {
        userId,
        kind: "review",
        dedupeKey: `review:${rule.id}:${dayString(new Date(last.date))}`,
        message: `${rule.name} was not recorded automatically. Check it under Needs review.`,
      },
      skipDuplicates: true,
    });
}

// Carry budgets into a new month once. A month the user already started, or
// cleared on purpose, is left alone.
export async function carryBudgets(now = new Date()) {
  const month = monthAt(now);
  const deadline = performance.now() + 10_000;
  let copied = 0;
  let failed = 0;
  let cursor: string | undefined;
  while (performance.now() < deadline) {
    const users = await db.user.findMany({
      where: {
        id: cursor ? { gt: cursor } : undefined,
        autoBudget: true,
        OR: [{ budgetMonth: null }, { budgetMonth: { lt: month } }],
        budgets: { some: { month: monthAt(month, -1) } },
      },
      orderBy: { id: "asc" },
      take: 64,
      select: { id: true },
    });
    if (!users.length) break;
    cursor = users.at(-1)?.id;
    for (let offset = 0; offset < users.length; offset += 3) {
      const results = await Promise.allSettled(
        users
          .slice(offset, offset + 3)
          .map(({ id }) => carryBudgetsForUser(id, month)),
      );
      for (const result of results) {
        if (result.status === "fulfilled") copied += result.value;
        else failed += 1;
      }
    }
  }
  if (failed)
    console.error(
      JSON.stringify({ event: "finance_budget_carry_failures", failed }),
    );
  return copied;
}

export function carryBudgetsForUser(userId: string, month: Date) {
  return serializable(
    async (tx) => {
      const claimed = await tx.user.updateMany({
        where: {
          id: userId,
          autoBudget: true,
          OR: [{ budgetMonth: null }, { budgetMonth: { lt: month } }],
        },
        data: { budgetMonth: month },
      });
      if (!claimed.count) return 0;
      if (await tx.budget.count({ where: { userId, month } })) return 0;
      const previous = await tx.budget.findMany({
        where: { userId, month: monthAt(month, -1) },
        select: { scope: true, categoryId: true, limit: true, rollover: true },
      });
      if (!previous.length) return 0;
      return (
        await tx.budget.createMany({
          data: previous.map((budget) => ({ ...budget, userId, month })),
          skipDuplicates: true,
        })
      ).count;
    },
    { attempts: 8, timeout: 3500, maxWait: 1500 },
  );
}

export async function runDailyFinance(now = new Date()) {
  const budgets = await carryBudgets(now);
  return { ...(await createRecurringTransactions(now)), budgets };
}

async function createBillReminders(today: Date): Promise<number> {
  const notifications: Prisma.NotificationCreateManyInput[] = [];
  const upcoming = await db.recurringRule.findMany({
    where: {
      type: "expense",
      user: { notificationsEnabled: true },
      OR: [
        { active: true, nextRunAt: { gte: today, lte: daysAfter(today, 30) } },
        { lastRunAt: today },
      ],
    },
    select: {
      id: true,
      userId: true,
      name: true,
      nextRunAt: true,
      lastRunAt: true,
      remindDays: true,
      active: true,
    },
  });
  for (const rule of upcoming) {
    const dueDates = new Set<Date>();
    if (rule.lastRunAt?.getTime() === today.getTime())
      dueDates.add(rule.lastRunAt);
    if (
      rule.active &&
      rule.nextRunAt >= today &&
      rule.nextRunAt <= daysAfter(today, rule.remindDays)
    )
      dueDates.add(rule.nextRunAt);
    for (const due of dueDates) {
      notifications.push({
        userId: rule.userId,
        kind: "bill",
        dedupeKey: `bill:${rule.id}:${dayString(due)}`,
        message: `${rule.name} is due ${dayString(due) === dayString(today) ? "today" : `on ${dayString(due)}`}.`,
      });
    }
  }
  return writeNotifications(notifications);
}

// Warn before a scheduled bill is due when its wallet cannot cover it.
async function createFundsWarnings(today: Date): Promise<number> {
  const rules = await db.recurringRule.findMany({
    where: {
      active: true,
      type: "expense",
      nextRunAt: { gt: today, lte: daysAfter(today, 30) },
      account: { archivedAt: null, type: { not: "credit_card" } },
      user: { notificationsEnabled: true },
    },
    orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      userId: true,
      name: true,
      amount: true,
      nextRunAt: true,
      remindDays: true,
      account: { select: { id: true, name: true, openingBalance: true } },
    },
  });
  const wallets = new Map<string, typeof rules>();
  for (const rule of rules) {
    if (rule.nextRunAt > daysAfter(today, rule.remindDays)) continue;
    const group = wallets.get(rule.account.id);
    if (group) group.push(rule);
    else wallets.set(rule.account.id, [rule]);
  }
  const notifications: Prisma.NotificationCreateManyInput[] = [];
  const groups = Array.from(wallets.values());
  for (let offset = 0; offset < groups.length; offset += 8) {
    await Promise.all(
      groups.slice(offset, offset + 8).map(async (group) => {
        const { userId, account } = group[0];
        let left =
          (await readBalances(db, userId, [account])).get(account.id) ?? 0;
        for (const rule of group) {
          left -= rule.amount;
          if (left >= 0) continue;
          const due = dayString(rule.nextRunAt);
          notifications.push({
            userId,
            kind: "funds",
            dedupeKey: `funds:${rule.id}:${due}`,
            message: `${account.name} may not cover ${rule.name}, due on ${due}.`,
          });
        }
      }),
    );
  }
  return writeNotifications(notifications);
}

async function createCardReminders(today: Date): Promise<number> {
  const cards = await db.account.findMany({
    where: {
      type: "credit_card",
      archivedAt: null,
      statementDay: { not: null },
      dueDay: { not: null },
      user: { notificationsEnabled: true },
    },
    select: {
      id: true,
      userId: true,
      name: true,
      openingBalance: true,
      statementDay: true,
      dueDay: true,
      user: { select: { currency: true, locale: true } },
    },
  });
  const notifications: Prisma.NotificationCreateManyInput[] = [];
  for (let offset = 0; offset < cards.length; offset += 8) {
    await Promise.all(
      cards.slice(offset, offset + 8).map(async (card) => {
        const { id, userId, statementDay, dueDay, user } = card;
        if (!statementDay || !dueDay) return;
        const { closed, due } = statementDates(statementDay, dueDay, today);
        if (due > daysAfter(today, 5)) return;
        const [balances, charges] = await Promise.all([
          readBalances(db, userId, [card]),
          db.transaction.aggregate({
            where: {
              userId,
              accountId: id,
              type: { not: "income" },
              status: "confirmed",
              date: { gt: closed },
            },
            _sum: { amount: true },
          }),
        ]);
        const owed = statementOwed(
          balances.get(id) ?? 0,
          charges._sum.amount ?? 0,
        );
        if (!owed) return;
        const format = new Intl.NumberFormat(user.locale, {
          style: "currency",
          currency: user.currency,
        });
        const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
        const late = due < today;
        const day = dayString(due);
        notifications.push({
          userId,
          kind: "card",
          dedupeKey: `card:${id}:${day}:${late ? "late" : "due"}`,
          message: `${card.name} payment of ${format.format(owed / 10 ** digits)} ${late ? "was" : "is"} due ${day === dayString(today) ? "today" : `on ${day}`}.`,
        });
      }),
    );
  }
  return writeNotifications(notifications);
}

async function writeNotifications(
  notifications: Prisma.NotificationCreateManyInput[],
) {
  let created = 0;
  for (let offset = 0; offset < notifications.length; offset += 250) {
    const records = notifications.slice(offset, offset + 250);
    created += (
      await db.notification.createMany({ data: records, skipDuplicates: true })
    ).count;
  }
  return created;
}

async function createBudgetAlerts(today: Date): Promise<number> {
  const month = monthAt(today);
  const monthValue = dayString(month).slice(0, 7);
  const users = await db.user.findMany({
    where: { notificationsEnabled: true, budgets: { some: { month } } },
    select: { id: true },
  });
  let created = 0;
  for (let offset = 0; offset < users.length; offset += 8) {
    const owners = users.slice(offset, offset + 8);
    const pending = await Promise.all(
      owners.map(async ({ id: userId }) => {
        const [budgets, expenses, categories, rules] = await db.$transaction(
          [
            db.budget.findMany({
              where: { userId, month: { lte: month } },
              select: budgetFields,
            }),
            db.transaction.findMany({
              where: {
                userId,
                date: { lt: monthAt(today, 1) },
                type: "expense",
                status: "confirmed",
              },
              select: {
                categoryId: true,
                amount: true,
                date: true,
                type: true,
                status: true,
                source: true,
              },
            }),
            db.category.findMany({
              where: { userId, type: "expense" },
              select: { id: true, name: true, parentId: true },
            }),
            db.recurringRule.findMany({
              where: { userId, active: true, type: "expense" },
              select: {
                type: true,
                amount: true,
                active: true,
                frequency: true,
                startDate: true,
                nextRunAt: true,
                endDate: true,
              },
            }),
          ],
          { isolationLevel: "RepeatableRead" },
        );
        const parents = categoryParents(categories);
        const totals = monthlyExpenseTotals(expenses, parents);
        const categoryNames = new Map(
          categories.map((category) => [category.id, category.name]),
        );
        const alerts: Prisma.NotificationCreateManyInput[] = [];
        for (const budget of calculateBudgets(budgets, expenses, parents)) {
          if (budget.month !== monthValue) continue;
          const total =
            totals.get(budgetKey(monthValue, budget.categoryId)) ?? 0;
          const label = budget.categoryId
            ? (categoryNames.get(budget.categoryId) ?? "Category")
            : "Monthly";
          // One large expense can pass several levels. Report the highest only.
          const level = [100, 80, 50].find(
            (value) => total * 100 >= budget.effectiveLimit * value,
          );
          if (level)
            alerts.push({
              userId,
              kind: "budget",
              dedupeKey: `budget:${monthValue}:${budget.categoryId ?? "total"}:${level}`,
              message: `${label} budget reached ${level}%.`,
            });
          if (budget.categoryId || total >= budget.effectiveLimit) continue;
          const { projected } = monthOutlook(expenses, rules, today);
          if (projected && projected > budget.effectiveLimit * 1.05)
            alerts.push({
              userId,
              kind: "pace",
              dedupeKey: `pace:${monthValue}`,
              message: `At this pace you may go ${Math.round((projected / budget.effectiveLimit - 1) * 100)}% over your monthly budget.`,
            });
        }
        return alerts;
      }),
    );
    created += await writeNotifications(pending.flat());
  }
  return created;
}

export async function sendFinanceReminders(now = new Date()) {
  const today = dayAt(now);
  const [bills, budgets, funds, cards] = await Promise.all([
    createBillReminders(today),
    createBudgetAlerts(today),
    createFundsWarnings(today),
    createCardReminders(today),
  ]);
  return { bills, budgets, funds, cards };
}
