import type { Prisma } from "@/generated/prisma/client";
import { HttpError } from "@/lib/http";

// Call after the write inside the same serializable transaction. Throwing rolls
// back both sides of a transfer. Allow corrections that improve a legacy deficit.
export async function checkFunds(
  tx: Prisma.TransactionClient,
  userId: string,
  changes: Map<string, number>,
) {
  const ids = Array.from(changes)
    .filter(([, delta]) => delta < 0)
    .map(([id]) => id);
  if (!ids.length) return;
  const accounts = await tx.account.findMany({
    where: { userId, id: { in: ids }, type: { not: "credit_card" } },
    select: { id: true, name: true, openingBalance: true },
  });
  if (!accounts.length) return;
  const balances = await readBalances(tx, userId, accounts);
  for (const account of accounts) {
    if ((balances.get(account.id) ?? 0) < 0)
      throw new HttpError(
        422,
        "Insufficient funds in " +
          account.name +
          ". This change would leave a negative balance.",
      );
  }
}

export async function readBalances(
  tx: Prisma.TransactionClient,
  userId: string,
  accounts: { id: string; openingBalance: number }[],
) {
  const ids = accounts.map((a) => a.id);
  const totals = await tx.walletReconciliation.groupBy({
    by: ["accountId"],
    where: { userId, accountId: { in: ids } },
    _sum: { adjustment: true },
  });
  const balances = new Map<string, number>();
  const confirmed = { userId, status: "confirmed" } as const;
  const outgoing = await tx.transaction.groupBy({
    where: { ...confirmed, accountId: { in: ids } },
    by: ["accountId", "type"],
    _sum: { amount: true },
  });
  const incoming = await tx.transaction.groupBy({
    where: { ...confirmed, type: "transfer", transferAccountId: { in: ids } },
    by: ["transferAccountId"],
    _sum: { amount: true },
  });
  for (const account of accounts) {
    let balance = account.openingBalance;
    for (const row of outgoing)
      if (row.accountId === account.id)
        balance += (row.type === "income" ? 1 : -1) * (row._sum.amount ?? 0);
    for (const row of incoming)
      if (row.transferAccountId === account.id) balance += row._sum.amount ?? 0;
    const adjustment =
      totals.find((row) => row.accountId === account.id)?._sum.adjustment ?? 0;
    balances.set(account.id, balance + adjustment);
  }
  return balances;
}
