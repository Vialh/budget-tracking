import type { Prisma } from "@/generated/prisma/client";
import type { FinanceAction } from "./contracts";
import { HttpError } from "@/lib/http";
import { FinanceAccessError } from "./ownership";
import { readBalances } from "./funds";
import { saveEntry } from "./entries";

export async function reconcile(
  tx: Prisma.TransactionClient,
  userId: string,
  action: Extract<FinanceAction, { action: "account.reconcile" }>,
) {
  const { id, accountId, actual, expected, currency, mode, date } = action;
  const account = await tx.account.findFirst({
    where: { id: accountId, userId, archivedAt: null },
    select: {
      id: true,
      type: true,
      openingBalance: true,
      user: { select: { currency: true } },
    },
  });
  if (!account)
    throw new FinanceAccessError("Finance resource is unavailable.");
  if (account.type !== "credit_card" && actual < 0)
    throw new HttpError(400, "Enter a balance of zero or more.");
  const difference = actual - expected;
  if (!difference || Math.abs(difference) > 1_000_000_000)
    throw new HttpError(
      400,
      "Enter a different balance within the transaction limit.",
    );
  const adjustment = mode === "adjust" ? difference : 0;
  const previous = await tx.walletReconciliation.findFirst({
    where: { id, userId },
  });
  if (previous) {
    if (
      previous.accountId === account.id &&
      previous.actual === actual &&
      previous.difference === difference &&
      previous.adjustment === adjustment &&
      previous.currency === currency
    )
      return { id };
    throw new HttpError(409, "Start a new reconciliation.");
  }
  const balances = await readBalances(tx, userId, [account]);
  if (
    account.user.currency !== currency ||
    balances.get(account.id) !== expected
  )
    throw new HttpError(
      409,
      "Your wallet changed. Refresh Budgetly and check the new balance before trying again.",
    );
  await tx.walletReconciliation.create({
    data: { id, userId, accountId, actual, difference, adjustment, currency },
  });
  if (mode === "record") {
    await saveEntry(tx, userId, {
      action: "transaction.create",
      type: difference > 0 ? "income" : "expense",
      accountId,
      amount: Math.abs(difference),
      date,
      source: "manual",
      merchant: "Wallet reconciliation",
      note: "Recorded the difference between the tracked and actual wallet balances.",
    });
  }
  return { id };
}
