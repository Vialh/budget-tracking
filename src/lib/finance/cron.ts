import { createHash, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import {
  budgetKey,
  calculateBudgets,
  monthlyExpenseTotals,
} from "./budget-math";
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
      return (
        await tx.transaction.createMany({ data: entries, skipDuplicates: true })
      ).count;
    },
    { attempts: 2, timeout: 3500, maxWait: 1500 },
  );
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
        const [budgets, expenses, categories] = await db.$transaction(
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
              select: { categoryId: true, amount: true, date: true },
            }),
            db.category.findMany({
              where: { userId, type: "expense" },
              select: { id: true, name: true },
            }),
          ],
          { isolationLevel: "RepeatableRead" },
        );
        const totals = monthlyExpenseTotals(expenses);
        const categoryNames = new Map(
          categories.map((category) => [category.id, category.name]),
        );
        const alerts: Prisma.NotificationCreateManyInput[] = [];
        for (const budget of calculateBudgets(budgets, expenses)) {
          if (budget.month !== monthValue) continue;
          const total =
            totals.get(budgetKey(monthValue, budget.categoryId)) ?? 0;
          const label = budget.categoryId
            ? (categoryNames.get(budget.categoryId) ?? "Category")
            : "Monthly";
          for (const level of [50, 80, 100]) {
            if (total * 100 < budget.effectiveLimit * level) continue;
            alerts.push({
              userId,
              kind: "budget",
              dedupeKey: `budget:${monthValue}:${budget.categoryId ?? "total"}:${level}`,
              message: `${label} budget reached ${level}%.`,
            });
          }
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
  const [bills, budgets] = await Promise.all([
    createBillReminders(today),
    createBudgetAlerts(today),
  ]);
  return { bills, budgets };
}
