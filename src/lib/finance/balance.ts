import type { FinanceTransaction } from "./contracts";

type Posting = Pick<FinanceTransaction, "type" | "accountId" | "amount"> & {
  transferAccountId?: string | null;
  status?: FinanceTransaction["status"];
};

// Reverse the original entry before applying the replacement. Only confirmed
// entries affect balances. A transfer credits the destination independently.
export function balanceChanges(
  before?: Posting | null,
  after?: Posting | null,
) {
  const changes = new Map<string, number>();
  function add(id: string, amount: number) {
    const key = id.toLowerCase();
    changes.set(key, (changes.get(key) ?? 0) + amount);
  }
  function apply(entry: Posting | null | undefined, sign: number) {
    if (!entry || entry.status === "pending") return;
    const value = sign * entry.amount;
    add(entry.accountId, entry.type === "income" ? value : -value);
    if (entry.type === "transfer" && entry.transferAccountId)
      add(entry.transferAccountId, value);
  }
  apply(before, -1);
  apply(after, 1);
  return changes;
}
