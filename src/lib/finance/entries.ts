import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { HttpError } from "@/lib/http";
import type { EntryType, FinanceAction } from "./contracts";
import {
  authorizeEntryReferences,
  FinanceAccessError,
  owned,
} from "./ownership";
import { merchantKey } from "./patterns";
import { utcDate } from "./schedule";

type EntryFields = {
  type: EntryType;
  amount: number;
  date: string;
  accountId: string;
  categoryId?: string | null;
  transferAccountId?: string | null;
  merchant?: string | null;
  note?: string | null;
};
type ImportAction = Extract<FinanceAction, { action: "transaction.import" }>;

export async function learnCategory(
  tx: Prisma.TransactionClient,
  userId: string,
  merchant: string,
  categoryId: string,
) {
  const key = merchantKey(merchant);
  if (!key) throw new HttpError(400, "Enter a merchant name.");
  const category = await tx.category.findFirst({
    where: owned(userId, categoryId),
    select: { id: true },
  });
  if (!category)
    throw new FinanceAccessError("Finance resource is unavailable.");
  const rule = await tx.categoryRule.upsert({
    where: { userId_merchant: { userId, merchant: key } },
    update: { categoryId },
    create: { userId, merchant: key, categoryId },
    select: { id: true },
  });
  return { id: rule.id };
}

export async function suggestedCategory(
  tx: Prisma.TransactionClient,
  userId: string,
  entry: Pick<EntryFields, "merchant" | "type" | "categoryId">,
) {
  if (entry.categoryId || !entry.merchant || entry.type === "transfer")
    return entry.categoryId ?? null;
  const rule = await tx.categoryRule.findFirst({
    where: {
      userId,
      merchant: merchantKey(entry.merchant),
      category: { userId, type: entry.type },
    },
    select: { categoryId: true },
  });
  return rule?.categoryId ?? null;
}

export function entryData(entry: EntryFields, categoryId: string | null) {
  return {
    type: entry.type,
    amount: entry.amount,
    date: utcDate(entry.date),
    accountId: entry.accountId,
    categoryId,
    transferAccountId: entry.transferAccountId ?? null,
    merchant: entry.merchant || null,
    note: entry.note || null,
  };
}

export async function saveEntry(
  tx: Prisma.TransactionClient,
  userId: string,
  action: Extract<
    FinanceAction,
    { action: "transaction.create" | "transaction.update" }
  >,
) {
  const previous =
    action.action === "transaction.update"
      ? await tx.transaction.findFirst({
          where: owned(userId, action.id),
          select: { accountId: true, transferAccountId: true },
        })
      : null;
  if (action.action === "transaction.update" && !previous)
    throw new FinanceAccessError("Finance resource is unavailable.");
  const categoryId =
    action.action === "transaction.create"
      ? await suggestedCategory(tx, userId, action)
      : (action.categoryId ?? null);
  await authorizeEntryReferences(
    tx,
    userId,
    { ...action, categoryId },
    previous ?? undefined,
  );
  const data = entryData(action, categoryId);
  if (action.action === "transaction.create") {
    return tx.transaction.create({
      data: {
        ...data,
        userId,
        source: action.source ?? "manual",
        status: "confirmed",
      },
      select: { id: true },
    });
  }
  const updated = await tx.transaction.updateMany({
    where: owned(userId, action.id),
    data,
  });
  if (!updated.count)
    throw new FinanceAccessError("Finance resource is unavailable.");
  if (action.rememberCategory && categoryId && action.merchant)
    await learnCategory(tx, userId, action.merchant, categoryId);
  return { id: action.id };
}

function contentKey(
  entry: Pick<
    EntryFields,
    "accountId" | "type" | "amount" | "date" | "merchant"
  >,
): string {
  return JSON.stringify([
    entry.accountId,
    entry.type,
    entry.amount,
    entry.date,
    merchantKey(entry.merchant ?? ""),
  ]);
}

export async function importEntries(
  tx: Prisma.TransactionClient,
  userId: string,
  { fileFingerprint, rows }: ImportAction,
) {
  const candidates = rows.map((row) => ({
    row,
    importKey: `csv-row:${createHash("sha256").update(`${fileFingerprint}:${row.accountId}:${row.rowIndex}`).digest("hex")}`,
  }));
  const accountIds = Array.from(new Set(rows.map((row) => row.accountId)));
  const categoryIds = Array.from(
    new Set(rows.flatMap((row) => (row.categoryId ? [row.categoryId] : []))),
  );
  const dates = Array.from(new Set(rows.map((row) => row.date))).map(utcDate);
  const merchants = Array.from(
    new Set(
      rows.flatMap((row) => (row.merchant ? [merchantKey(row.merchant)] : [])),
    ),
  );
  const rules = await tx.categoryRule.findMany({
    where: { userId, merchant: { in: merchants }, category: { userId } },
    select: { merchant: true, categoryId: true },
  });
  // Without a saved rule, reuse the latest category chosen for the merchant.
  const history = merchants.length
    ? await tx.transaction.findMany({
        where: {
          userId,
          status: "confirmed",
          categoryId: { not: null },
          merchant: { in: merchants, mode: "insensitive" },
        },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        take: 2000,
        select: { merchant: true, categoryId: true, type: true },
      })
    : [];
  const historyIds = new Map<string, string>();
  for (const { merchant, categoryId, type } of history) {
    const key = `${type}:${merchantKey(merchant ?? "")}`;
    if (categoryId && !historyIds.has(key)) historyIds.set(key, categoryId);
  }
  const [accounts, categories, entries] = await Promise.all([
    tx.account.findMany({
      where: { userId, id: { in: accountIds }, archivedAt: null },
      select: { id: true },
    }),
    tx.category.findMany({
      where: {
        userId,
        id: {
          in: [
            ...categoryIds,
            ...rules.map((rule) => rule.categoryId),
            ...historyIds.values(),
          ],
        },
      },
      select: { id: true, type: true },
    }),
    tx.transaction.findMany({
      where: {
        userId,
        OR: [
          { accountId: { in: accountIds }, date: { in: dates } },
          { importKey: { in: candidates.map(({ importKey }) => importKey) } },
        ],
      },
      select: {
        accountId: true,
        type: true,
        amount: true,
        date: true,
        merchant: true,
        importKey: true,
      },
    }),
  ]);
  if (accounts.length !== accountIds.length)
    throw new FinanceAccessError("Finance resource is unavailable.");
  const categoryTypes = new Map(
    categories.map((category) => [category.id, category.type]),
  );
  const ruleIds = new Map(
    rules.map((rule) => [rule.merchant, rule.categoryId]),
  );
  const imported = new Set(entries.map((entry) => entry.importKey));
  const matches = new Set(
    entries.map((entry) =>
      contentKey({ ...entry, date: entry.date.toISOString().slice(0, 10) }),
    ),
  );
  const data: Prisma.TransactionCreateManyInput[] = [];

  for (const { row, importKey } of candidates) {
    if (row.categoryId && categoryTypes.get(row.categoryId) !== row.type)
      throw new FinanceAccessError("Finance resource is unavailable.");
    if (imported.has(importKey)) continue;
    const key = contentKey(row);
    if (matches.has(key) && !row.allowDuplicate) continue;
    matches.add(key);
    const merchant = merchantKey(row.merchant ?? "");
    const categoryId =
      row.categoryId ??
      [ruleIds.get(merchant), historyIds.get(`${row.type}:${merchant}`)].find(
        (id) => id && categoryTypes.get(id) === row.type,
      ) ??
      null;
    data.push({
      ...entryData(row, categoryId),
      userId,
      source: "csv",
      status: "pending",
      importKey,
    });
  }

  const result = data.length
    ? await tx.transaction.createMany({ data, skipDuplicates: true })
    : { count: 0 };
  return { inserted: result.count, duplicates: rows.length - result.count };
}
