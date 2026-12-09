import type { EntryType } from "./contracts";

type OwnerLookup = { id: string; userId: string };
type EntryReferenceStore = {
  account: {
    findFirst(args: {
      where: OwnerLookup & { archivedAt?: null };
    }): PromiseLike<{ id: string } | null>;
  };
  category: {
    findFirst(args: {
      where: OwnerLookup;
    }): PromiseLike<{ type: "income" | "expense" } | null>;
  };
};

export class FinanceAccessError extends Error {}

export function owned(userId: string, id: string): OwnerLookup {
  return { userId, id };
}

export async function authorizeEntryReferences(
  store: EntryReferenceStore,
  userId: string,
  entry: {
    type: EntryType;
    accountId: string;
    categoryId?: string | null;
    transferAccountId?: string | null;
  },
  previous?: { accountId: string; transferAccountId: string | null },
): Promise<void> {
  const [account, transferAccount, category] = await Promise.all([
    store.account.findFirst({
      where: {
        ...owned(userId, entry.accountId),
        archivedAt: previous?.accountId === entry.accountId ? undefined : null,
      },
    }),
    entry.transferAccountId
      ? store.account.findFirst({
          where: {
            ...owned(userId, entry.transferAccountId),
            archivedAt:
              previous?.transferAccountId === entry.transferAccountId
                ? undefined
                : null,
          },
        })
      : null,
    entry.categoryId
      ? store.category.findFirst({ where: owned(userId, entry.categoryId) })
      : null,
  ]);
  if (
    !account ||
    (entry.transferAccountId && !transferAccount) ||
    (entry.categoryId && category?.type !== entry.type)
  ) {
    throw new FinanceAccessError("Finance resource is unavailable.");
  }
}
