import type { AccountType } from "./contracts";

type Wallet = {
  type: AccountType;
  balance: number;
  reserved: number;
  archivedAt: string | null;
};

// Money that is really free: wallets, less savings set aside and card debt.
export function spendableCash(accounts: Wallet[]): number {
  return accounts
    .filter((account) => !account.archivedAt)
    .reduce(
      (sum, account) =>
        sum +
        (account.type === "credit_card"
          ? Math.min(0, account.balance)
          : account.balance - Math.max(0, account.reserved)),
      0,
    );
}
