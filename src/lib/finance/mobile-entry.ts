import { balanceChanges } from "@/lib/finance/balance";
import { checkFunds } from "@/lib/finance/funds";
import { serializable } from "@/lib/finance/mutations";
import { db } from "@/lib/db";
import type { z } from "zod";
import type { Device, event } from "@/lib/mobile";
import { HttpError } from "@/lib/http";
import { daysAfter } from "./schedule";

export async function recordMobileEvent(
  device: Device,
  data: z.infer<typeof event>,
) {
  const { userId } = device;
  const { id, amount, at, wallet, type, label, entry } = data;
  if (at > Date.now() + 300000 || at < Date.now() - 31 * 86400000)
    throw new HttpError(422, "Invalid date.");
  const accountId = device.links.find(
    (item) => item.wallet === wallet,
  )?.accountId;
  if (
    !accountId ||
    !(await db.account.findFirst({
      where: { userId, id: accountId, archivedAt: null },
      select: { id: true },
    }))
  )
    throw new HttpError(403, "Wallet unavailable.");
  const name =
    entry?.category ??
    (label === "Food"
      ? "Food & Drink"
      : label === "Transport"
        ? "Transportation"
        : label);
  const category =
    entry ||
    (type === "expense" && ["Food", "Shopping", "Transport"].includes(label))
      ? await db.category.findFirst({
          where: { userId, type, name },
          select: { id: true },
        })
      : null;
  const date = new Date(
    entry?.date ?? new Date(at + 8 * 3600000).toISOString().slice(0, 10),
  );
  const result = await serializable(async (tx) => {
    const importKey =
      (entry ? "android-entry:" : "android:") + wallet + ":" + id;
    const existing = await tx.transaction.findUnique({
      where: { userId_importKey: { userId, importKey } },
      select: { status: true },
    });
    if (existing) return { count: 0, pending: existing.status === "pending" };
    // Ask before recording a second entry. Late alerts that match manual
    // entries are queued for review, without changing the balance.
    const possibleDuplicate = entry?.allowDuplicate
      ? false
      : await tx.transaction.findFirst({
          where: {
            userId,
            accountId,
            amount,
            type,
            OR: [
              entry
                ? { date }
                : {
                    date,
                    OR: [
                      { importKey: null },
                      { importKey: { startsWith: "android-entry:" } },
                    ],
                  },
              // A schedule may have recorded this bill on its due date, while
              // the wallet was charged a few days earlier or later.
              {
                source: "recurring",
                status: "confirmed",
                date: { gte: daysAfter(date, -3), lte: daysAfter(date, 3) },
              },
            ],
          },
          select: { id: true },
        });
    if (entry && possibleDuplicate)
      throw new HttpError(409, "Possible duplicate.");
    // An offline alert from before a balance check may already be included.
    const review =
      possibleDuplicate ||
      (await tx.walletReconciliation.findFirst({
        where: { userId, accountId, createdAt: { gte: new Date(at) } },
        select: { id: true },
      }));
    const inserted = await tx.transaction.createMany({
      data: [
        {
          userId,
          accountId,
          date,
          amount,
          type,
          categoryId: category?.id,
          source:
            entry?.source === "screenshot"
              ? "receipt"
              : (entry?.source ?? "manual"),
          merchant: entry?.merchant || wallet + " · " + label,
          note: possibleDuplicate
            ? "Possible duplicate of an existing transaction. Review before approving."
            : review
              ? "Earlier Android alert. Check if your reconciliation already includes this payment."
              : "Budgetly Android • " + wallet,
          importKey,
          status: review ? "pending" : "confirmed",
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count && !review)
      await checkFunds(
        tx,
        userId,
        balanceChanges(null, { accountId, type, amount }),
      );
    return { ...inserted, pending: !!review };
  });
  return { inserted: result.count, pending: result.pending };
}
