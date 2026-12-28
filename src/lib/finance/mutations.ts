import { randomInt } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { Prisma } from "@/generated/prisma/client";
import { balanceChanges } from "@/lib/finance/balance";
import { checkFunds, readBalances } from "@/lib/finance/funds";
import { db } from "@/lib/db";
import { reconcile } from "./reconcile";
import { HttpError } from "@/lib/http";
import type { FinanceAction } from "./contracts";
import { importEntries, learnCategory, saveEntry } from "./entries";
import {
  authorizeEntryReferences,
  FinanceAccessError,
  owned,
} from "./ownership";
import { dayAt, daysAfter, monthAt, nextOccurrence, utcDate } from "./schedule";

type Action<Name extends FinanceAction["action"]> = Extract<
  FinanceAction,
  { action: Name }
>;
type Tx = Prisma.TransactionClient;

const categories = [
  { name: "Shopping", type: "expense", color: "#4F46E5", icon: "shopping-bag" },
  { name: "Food & Drink", type: "expense", color: "#34A878", icon: "utensils" },
  { name: "Subscription", type: "expense", color: "#EAB308", icon: "repeat" },
  {
    name: "Education",
    type: "expense",
    color: "#E66149",
    icon: "graduation-cap",
  },
  { name: "Transportation", type: "expense", color: "#38A7DF", icon: "bus" },
  { name: "Other", type: "expense", color: "#8190A5", icon: "other" },
  { name: "Salary", type: "income", color: "#34A878", icon: "briefcase" },
  { name: "Investment", type: "income", color: "#4F46E5", icon: "landmark" },
  { name: "Other income", type: "income", color: "#8190A5", icon: "other" },
] satisfies Pick<
  Prisma.CategoryCreateManyInput,
  "name" | "type" | "color" | "icon"
>[];

function requireUpdated(result: { count: number }): void {
  if (!result.count)
    throw new FinanceAccessError("Finance resource is unavailable.");
}

// Postgres can report a conflict during a query (P2034) or only at commit, where
// the driver adapter throws its own error. Both are safe to run again.
export function isWriteConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError)
    return error.code === "P2034";
  return (
    error instanceof Error &&
    error.name === "DriverAdapterError" &&
    (error.message === "TransactionWriteConflict" ||
      (error.cause as { kind?: unknown } | undefined)?.kind ===
        "TransactionWriteConflict")
  );
}

export async function serializable<T>(
  work: (tx: Tx) => Promise<T>,
  {
    attempts = 8,
    timeout = 12_000,
    maxWait,
  }: { attempts?: number; timeout?: number; maxWait?: number } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await db.$transaction(work, {
        isolationLevel: "Serializable",
        timeout,
        maxWait,
      });
    } catch (error) {
      if (!isWriteConflict(error) || attempt + 1 >= attempts) throw error;
      // Wait a little longer each time so the same changes do not collide again.
      await wait(randomInt(10, Math.min(500, 40 * 2 ** attempt)));
    }
  }
}

async function saveCategory(
  tx: Tx,
  userId: string,
  action: Action<"category.save">,
) {
  const { id, name, type, color, icon, parentId } = action;
  if (parentId) {
    if (parentId === id)
      throw new HttpError(400, "A category cannot contain itself.");
    const parent = await tx.category.findFirst({
      where: { ...owned(userId, parentId), type },
      select: { parentId: true },
    });
    if (!parent)
      throw new FinanceAccessError("Finance resource is unavailable.");
    if (
      parent.parentId ||
      (id && (await tx.category.count({ where: { userId, parentId: id } })))
    ) {
      throw new HttpError(409, "Subcategories can only be one level deep.");
    }
  }

  const data = { name, type, color, icon, parentId: parentId ?? null };
  if (!id)
    return tx.category.create({
      data: { ...data, userId },
      select: { id: true },
    });
  const existing = await tx.category.findFirst({
    where: owned(userId, id),
    select: { type: true },
  });
  if (!existing)
    throw new FinanceAccessError("Finance resource is unavailable.");
  if (existing.type !== type) {
    const linked = await Promise.all([
      tx.category.count({ where: { userId, parentId: id } }),
      tx.transaction.count({ where: { userId, categoryId: id } }),
      tx.recurringRule.count({ where: { userId, categoryId: id } }),
      tx.budget.count({ where: { userId, categoryId: id } }),
      tx.categoryRule.count({ where: { userId, categoryId: id } }),
    ]);
    if (linked.some(Boolean))
      throw new HttpError(409, "Choose a new category to change the type.");
  }
  requireUpdated(
    await tx.category.updateMany({ where: owned(userId, id), data }),
  );
  return { id };
}

async function deleteCategory(tx: Tx, userId: string, id: string) {
  if (
    !(await tx.category.findFirst({
      where: owned(userId, id),
      select: { id: true },
    }))
  ) {
    throw new FinanceAccessError("Finance resource is unavailable.");
  }
  const where = { userId, categoryId: id };
  await tx.category.updateMany({
    where: { userId, parentId: id },
    data: { parentId: null },
  });
  await tx.transaction.updateMany({ where, data: { categoryId: null } });
  await tx.recurringRule.updateMany({ where, data: { categoryId: null } });
  await tx.budget.deleteMany({ where });
  await tx.categoryRule.deleteMany({ where });
  requireUpdated(await tx.category.deleteMany({ where: owned(userId, id) }));
}

async function saveBudget(
  tx: Tx,
  userId: string,
  action: Action<"budget.save">,
) {
  const categoryId = action.categoryId ?? null;
  if (
    categoryId &&
    !(await tx.category.findFirst({
      where: { ...owned(userId, categoryId), type: "expense" },
      select: { id: true },
    }))
  ) {
    throw new FinanceAccessError("Finance resource is unavailable.");
  }
  const month = utcDate(`${action.month}-01`);
  const scope = categoryId ?? "total";
  const values = { limit: action.limit, rollover: action.rollover };
  return tx.budget.upsert({
    where: { userId_month_scope: { userId, month, scope } },
    create: { userId, month, categoryId, scope, ...values },
    update: values,
    select: { id: true },
  });
}

async function copyBudget(tx: Tx, userId: string, monthValue: string) {
  const month = utcDate(`${monthValue}-01`);
  const previous = await tx.budget.findMany({
    where: { userId, month: monthAt(month, -1) },
    select: { scope: true, categoryId: true, limit: true, rollover: true },
  });
  const inserted = previous.length
    ? await tx.budget.createMany({
        data: previous.map((budget) => ({ ...budget, userId, month })),
        skipDuplicates: true,
      })
    : { count: 0 };
  return { copied: inserted.count };
}

async function reservedIn(tx: Tx, userId: string, accountId: string) {
  const { _sum } = await tx.goalContribution.aggregate({
    where: { userId, accountId },
    _sum: { amount: true },
  });
  return _sum.amount ?? 0;
}

// Savings stay in the wallet, so they can only use money not already set aside.
async function requireUnreserved(
  tx: Tx,
  userId: string,
  accountId: string,
  amount: number,
) {
  const account = await tx.account.findFirst({
    where: { ...owned(userId, accountId), archivedAt: null },
    select: { id: true, name: true, type: true, openingBalance: true },
  });
  if (!account)
    throw new FinanceAccessError("Finance resource is unavailable.");
  if (account.type === "credit_card")
    throw new HttpError(400, "Choose a wallet that is not a credit card.");
  const balances = await readBalances(tx, userId, [account]);
  const free =
    (balances.get(account.id) ?? 0) -
    (await reservedIn(tx, userId, account.id));
  if (free < amount)
    throw new HttpError(
      422,
      `${account.name} does not have enough money that is not already set aside.`,
    );
}

async function linkGoal(tx: Tx, userId: string, action: Action<"goal.link">) {
  const where = { userId, goalId: action.id, accountId: null };
  if (
    !(await tx.savingsGoal.findFirst({
      where: owned(userId, action.id),
      select: { id: true },
    }))
  )
    throw new FinanceAccessError("Finance resource is unavailable.");
  const { _sum } = await tx.goalContribution.aggregate({
    where,
    _sum: { amount: true },
  });
  await requireUnreserved(tx, userId, action.accountId, _sum.amount ?? 0);
  await tx.goalContribution.updateMany({
    where,
    data: { accountId: action.accountId },
  });
  return { id: action.id };
}

async function saveAccount(
  tx: Tx,
  userId: string,
  action: Action<"account.save">,
) {
  const { id, name, type, openingBalance } = action;
  const card = type === "credit_card";
  const data = {
    name,
    type,
    openingBalance,
    statementDay: card ? (action.statementDay ?? null) : null,
    dueDay: card ? (action.dueDay ?? null) : null,
  };
  if (!id)
    return tx.account.create({
      data: { ...data, userId },
      select: { id: true },
    });
  if (card && (await reservedIn(tx, userId, id)) > 0)
    throw new HttpError(
      409,
      "This wallet holds savings. Withdraw them from your goals first.",
    );
  requireUpdated(
    await tx.account.updateMany({ where: owned(userId, id), data }),
  );
  return { id };
}

async function fundGoal(tx: Tx, userId: string, action: Action<"goal.fund">) {
  const accountId = action.accountId ?? null;
  const where = { userId, goalId: action.id, accountId };
  const goal = await tx.savingsGoal.findFirst({
    where: owned(userId, action.id),
    select: { id: true },
  });
  if (!goal) throw new FinanceAccessError("Finance resource is unavailable.");
  const today = dayAt(new Date());
  const date = action.date ? utcDate(action.date) : today;
  if (date > today)
    throw new HttpError(400, "Choose today or an earlier date.");
  if (action.amount < 0) {
    const balance = await tx.goalContribution.aggregate({
      where,
      _sum: { amount: true },
    });
    if ((balance._sum.amount ?? 0) + action.amount < 0)
      throw new HttpError(409, "This goal has insufficient savings.");
  } else if (accountId)
    await requireUnreserved(tx, userId, accountId, action.amount);
  return tx.goalContribution.create({
    data: { ...where, amount: action.amount, date },
    select: { id: true },
  });
}

async function saveRule(tx: Tx, userId: string, action: Action<"rule.save">) {
  await authorizeEntryReferences(tx, userId, action);
  const startDate = utcDate(action.startDate);
  const endDate = action.endDate ? utcDate(action.endDate) : null;
  const current = action.id
    ? await tx.recurringRule.findFirst({
        where: owned(userId, action.id),
        select: {
          frequency: true,
          startDate: true,
          lastRunAt: true,
          nextRunAt: true,
          active: true,
        },
      })
    : null;
  if (action.id && !current)
    throw new FinanceAccessError("Finance resource is unavailable.");
  const today = dayAt(new Date());
  const afterLatestRun = current?.lastRunAt
    ? daysAfter(current.lastRunAt, 1)
    : today;
  const active = action.active ?? current?.active ?? true;
  const scheduleUnchanged =
    current &&
    current.frequency === action.frequency &&
    current.startDate.getTime() === startDate.getTime();
  const nextRunAt =
    scheduleUnchanged && (current.active || !active)
      ? current.nextRunAt
      : nextOccurrence(
          startDate,
          action.frequency,
          afterLatestRun > today ? afterLatestRun : today,
        );
  const data = {
    name: action.name,
    type: action.type,
    amount: action.amount,
    accountId: action.accountId,
    categoryId: action.categoryId ?? null,
    transferAccountId: action.transferAccountId ?? null,
    merchant: action.merchant || null,
    note: action.note || null,
    startDate,
    endDate,
    frequency: action.frequency,
    nextRunAt,
    active: active && (!endDate || nextRunAt <= endDate),
    remindDays: action.remindDays,
    autoConfirm: action.autoConfirm,
  };
  if (!action.id)
    return tx.recurringRule.create({
      data: { ...data, userId },
      select: { id: true },
    });
  requireUpdated(
    await tx.recurringRule.updateMany({
      where: owned(userId, action.id),
      data,
    }),
  );
  return { id: action.id };
}

async function onboard(
  tx: Tx,
  userId: string,
  action: Action<"onboarding.complete">,
) {
  const claimed = await tx.user.updateMany({
    where: { id: userId, onboarded: false },
    data: {
      incomePreference: action.incomePreference,
      currency: action.currency,
      locale: action.locale,
      onboarded: true,
      onboardedAt: new Date(),
    },
  });
  if (!claimed.count) return {};
  const { name, type, openingBalance } = action.account;
  await tx.account.create({
    data: { userId, name, type, openingBalance },
    select: { id: true },
  });
  const selectedCategories = action.categories ?? categories;
  if (selectedCategories.length)
    await tx.category.createMany({
      data: selectedCategories.map((category) => ({
        userId,
        name: category.name,
        type: category.type,
        color: category.color,
        icon: category.icon,
      })),
    });
  await ensureIncomeCategories(
    tx,
    userId,
    action.incomePreference ?? "employee",
  );
  if (action.monthlyBudget) {
    const month = monthAt(new Date());
    await tx.budget.createMany({
      data: {
        userId,
        month,
        scope: "total",
        categoryId: null,
        limit: action.monthlyBudget,
      },
      skipDuplicates: true,
    });
  }
  return {};
}

async function ensureIncomeCategories(
  tx: Tx,
  userId: string,
  preference: string,
) {
  const names =
    preference === "student"
      ? ["Allowance"]
      : preference === "both"
        ? ["Allowance", "Salary"]
        : ["Salary"];
  for (const name of names) {
    if (
      !(await tx.category.findFirst({
        where: { userId, name, type: "income" },
      }))
    ) {
      await tx.category.create({
        data: {
          userId,
          name,
          type: "income",
          color: "#34A878",
          icon: name === "Salary" ? "briefcase" : "wallet",
        },
      });
    }
  }
}

async function saveSettings(
  tx: Tx,
  userId: string,
  action: Action<"settings.save">,
) {
  if (action.currency) {
    const current = await tx.user.findUnique({
      where: { id: userId },
      select: { currency: true },
    });
    if (!current)
      throw new FinanceAccessError("Finance resource is unavailable.");
    const decimalPlaces = (currency: string) =>
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits;
    if (decimalPlaces(current.currency) !== decimalPlaces(action.currency)) {
      const records = await Promise.all([
        tx.account.findFirst({
          where: { userId, openingBalance: { not: 0 } },
          select: { id: true },
        }),
        tx.transaction.findFirst({ where: { userId }, select: { id: true } }),
        tx.walletReconciliation.findFirst({
          where: { userId },
          select: { id: true },
        }),
        tx.budget.findFirst({ where: { userId }, select: { id: true } }),
        tx.savingsGoal.findFirst({ where: { userId }, select: { id: true } }),
        tx.recurringRule.findFirst({ where: { userId }, select: { id: true } }),
      ]);
      if (records.some(Boolean))
        throw new HttpError(
          409,
          "Choose a currency with the same number of decimal places to preserve existing amounts.",
        );
    }
  }
  requireUpdated(
    await tx.user.updateMany({
      where: { id: userId },
      data: {
        incomePreference: action.incomePreference,
        name: action.name,
        currency: action.currency,
        locale: action.locale,
        theme: action.theme,
        notificationsEnabled: action.notificationsEnabled,
        autoBudget: action.autoBudget,
      },
    }),
  );
  if (action.incomePreference)
    await ensureIncomeCategories(tx, userId, action.incomePreference);
  return {};
}

async function approveMany(tx: Tx, userId: string, requested: string[]) {
  const ids = Array.from(new Set(requested.map((id) => id.toLowerCase())));
  const entries = await tx.transaction.findMany({
    where: { userId, id: { in: ids } },
    select: {
      id: true,
      amount: true,
      type: true,
      accountId: true,
      transferAccountId: true,
      status: true,
    },
  });
  if (entries.length !== ids.length)
    throw new FinanceAccessError("Finance resource is unavailable.");
  const pending = entries.filter((entry) => entry.status === "pending");
  const { count } = await tx.transaction.updateMany({
    where: {
      userId,
      id: { in: pending.map((entry) => entry.id) },
      status: "pending",
    },
    data: { status: "confirmed" },
  });
  const changes = new Map<string, number>();
  for (const entry of pending) {
    const effect = balanceChanges(null, { ...entry, status: "confirmed" });
    for (const [id, delta] of effect)
      changes.set(id, (changes.get(id) ?? 0) + delta);
  }
  await checkFunds(tx, userId, changes);
  return { approved: count };
}

async function applyFinanceAction(
  tx: Tx,
  userId: string,
  action: FinanceAction,
) {
  switch (action.action) {
    case "transaction.create":
    case "transaction.update":
      return saveEntry(tx, userId, action);
    case "transaction.import":
      return importEntries(tx, userId, action);
    case "transaction.delete":
      requireUpdated(
        await tx.transaction.deleteMany({ where: owned(userId, action.id) }),
      );
      return {};
    case "transaction.approve":
      requireUpdated(
        await tx.transaction.updateMany({
          where: owned(userId, action.id),
          data: { status: "confirmed" },
        }),
      );
      return {};
    case "transaction.approveMany":
      return approveMany(tx, userId, action.ids);
    case "account.reconcile":
      return reconcile(tx, userId, action);
    case "account.save":
      return saveAccount(tx, userId, action);
    case "account.archive":
      if ((await reservedIn(tx, userId, action.id)) > 0)
        throw new HttpError(
          409,
          "This wallet holds savings. Withdraw them from your goals first.",
        );
      requireUpdated(
        await tx.account.updateMany({
          where: owned(userId, action.id),
          data: { archivedAt: new Date() },
        }),
      );
      await tx.recurringRule.updateMany({
        where: {
          userId,
          OR: [{ accountId: action.id }, { transferAccountId: action.id }],
        },
        data: { active: false },
      });
      return {};
    case "category.save":
      return saveCategory(tx, userId, action);
    case "category.delete":
      await deleteCategory(tx, userId, action.id);
      return {};
    case "budget.save":
      return saveBudget(tx, userId, action);
    case "budget.copy":
      return copyBudget(tx, userId, action.month);
    case "budget.delete":
      requireUpdated(
        await tx.budget.deleteMany({ where: owned(userId, action.id) }),
      );
      return {};
    case "goal.save": {
      const data = {
        name: action.name,
        target: action.target,
        deadline: action.deadline ? utcDate(action.deadline) : null,
        icon: action.icon,
      };
      if (!action.id)
        return tx.savingsGoal.create({
          data: { ...data, userId },
          select: { id: true },
        });
      requireUpdated(
        await tx.savingsGoal.updateMany({
          where: owned(userId, action.id),
          data,
        }),
      );
      return { id: action.id };
    }
    case "goal.delete":
      requireUpdated(
        await tx.savingsGoal.deleteMany({ where: owned(userId, action.id) }),
      );
      return {};
    case "goal.fund":
      return fundGoal(tx, userId, action);
    case "goal.link":
      return linkGoal(tx, userId, action);
    case "rule.save":
      return saveRule(tx, userId, action);
    case "rule.delete": {
      const where = owned(userId, action.id);
      if (!(await tx.recurringRule.findFirst({ where, select: { id: true } })))
        throw new FinanceAccessError("Finance resource is unavailable.");
      await tx.transaction.updateMany({
        where: { userId, recurringRuleId: action.id },
        data: { recurringRuleId: null },
      });
      requireUpdated(await tx.recurringRule.deleteMany({ where }));
      return {};
    }
    case "categoryRule.save":
      return learnCategory(tx, userId, action.merchant, action.categoryId);
    case "categoryRule.delete":
      requireUpdated(
        await tx.categoryRule.deleteMany({ where: owned(userId, action.id) }),
      );
      return {};
    case "notification.read":
      requireUpdated(
        await tx.notification.updateMany({
          where: owned(userId, action.id),
          data: { readAt: new Date() },
        }),
      );
      return {};
    case "notification.readAll":
      await tx.notification.updateMany({
        where: { userId, readAt: null },
        data: { readAt: new Date() },
      });
      return {};
    case "settings.save":
      return saveSettings(tx, userId, action);
    case "onboarding.complete":
      return onboard(tx, userId, action);
  }
}

export function mutateFinance(userId: string, action: FinanceAction) {
  return serializable(async (tx) => {
    if (action.action === "transaction.create") {
      const result = await applyFinanceAction(tx, userId, action);
      await checkFunds(tx, userId, balanceChanges(null, action));
      return result;
    }
    if (
      action.action === "transaction.update" ||
      action.action === "transaction.delete" ||
      action.action === "transaction.approve"
    ) {
      const before = await tx.transaction.findFirst({
        where: owned(userId, action.id),
        select: {
          amount: true,
          type: true,
          accountId: true,
          transferAccountId: true,
          status: true,
        },
      });
      if (!before)
        throw new FinanceAccessError("Finance resource is unavailable.");
      const result = await applyFinanceAction(tx, userId, action);
      const after =
        action.action === "transaction.delete"
          ? null
          : action.action === "transaction.approve"
            ? { ...before, status: "confirmed" as const }
            : { ...action, status: before.status };
      await checkFunds(tx, userId, balanceChanges(before, after));
      return result;
    }
    return applyFinanceAction(tx, userId, action);
  });
}
