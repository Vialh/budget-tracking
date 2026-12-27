import type { EntryType, FinanceTransaction, Frequency } from "./contracts";
import { advanceOccurrence, utcDate } from "./schedule";

const dayMs = 86_400_000;
const day = (value: string) => utcDate(value.slice(0, 10));

export function merchantKey(name: string): string {
  return Array.from(
    name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase(),
  )
    .slice(0, 120)
    .join("");
}

type Categorized = Pick<
  FinanceTransaction,
  "merchant" | "categoryId" | "status" | "date"
> & { type: EntryType };

// A saved rule wins. Otherwise reuse the category of the latest confirmed entry.
export function categoryFromHistory(
  merchant: string,
  type: EntryType,
  transactions: Categorized[],
  rules: { merchant: string; categoryId: string }[],
  categories: { id: string; type: string }[],
): string | null {
  const key = merchantKey(merchant);
  if (!key || type === "transfer") return null;
  const usable = new Set(
    categories.filter((item) => item.type === type).map((item) => item.id),
  );
  const rule = rules.find(
    (item) => item.merchant === key && usable.has(item.categoryId),
  );
  if (rule) return rule.categoryId;
  let latest: Categorized | undefined;
  for (const item of transactions) {
    if (
      item.type === type &&
      item.status === "confirmed" &&
      item.categoryId &&
      usable.has(item.categoryId) &&
      item.merchant &&
      merchantKey(item.merchant) === key &&
      (!latest || item.date > latest.date)
    )
      latest = item;
  }
  return latest?.categoryId ?? null;
}

export type RecurringCandidate = {
  transaction: FinanceTransaction;
  frequency: Extract<Frequency, "weekly" | "monthly">;
  nextDate: string;
};

// Look for at least three evenly spaced payments of a similar amount. Regular
// shopping at one store has uneven gaps, so it is not reported as a bill.
export function detectRecurring(
  transactions: FinanceTransaction[],
  rules: { merchant: string | null; name: string }[],
  today: string,
): RecurringCandidate[] {
  const known = new Set(
    rules.flatMap((rule) => [
      merchantKey(rule.name),
      merchantKey(rule.merchant ?? ""),
    ]),
  );
  const groups = new Map<string, FinanceTransaction[]>();
  for (const item of transactions) {
    if (
      item.type === "transfer" ||
      item.status !== "confirmed" ||
      item.source === "recurring" ||
      !item.merchant ||
      item.date.slice(0, 10) > today
    )
      continue;
    const name = merchantKey(item.merchant);
    if (!name || known.has(name)) continue;
    const key = item.type + ":" + name;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const found: RecurringCandidate[] = [];
  for (const group of groups.values()) {
    if (group.length < 3) continue;
    const recent = group
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 4);
    const [latest] = recent;
    if (
      recent.some(
        (item) => Math.abs(item.amount - latest.amount) > latest.amount * 0.1,
      )
    )
      continue;
    const gaps = recent
      .slice(1)
      .map(
        (item, index) =>
          (day(recent[index].date).getTime() - day(item.date).getTime()) /
          dayMs,
      );
    const frequency = gaps.every((gap) => gap >= 6 && gap <= 8)
      ? "weekly"
      : gaps.every((gap) => gap >= 26 && gap <= 35)
        ? "monthly"
        : null;
    if (!frequency) continue;
    const last = day(latest.date);
    const age = (utcDate(today).getTime() - last.getTime()) / dayMs;
    if (age > (frequency === "weekly" ? 11 : 46)) continue;
    found.push({
      transaction: latest,
      frequency,
      nextDate: advanceOccurrence(last, last, frequency)
        .toISOString()
        .slice(0, 10),
    });
  }
  return found.sort((a, b) => b.transaction.amount - a.transaction.amount);
}

type Comparable = Pick<
  FinanceTransaction,
  "id" | "accountId" | "type" | "amount" | "date" | "status"
>;

// Bulk approval skips anything that resembles an entry already in the balance.
export function hasLookalike(item: Comparable, entries: Comparable[]): boolean {
  return entries.some(
    (entry) =>
      entry.id !== item.id &&
      entry.status === "confirmed" &&
      entry.accountId === item.accountId &&
      entry.type === item.type &&
      entry.amount === item.amount &&
      Math.abs(day(entry.date).getTime() - day(item.date).getTime()) <=
        3 * dayMs,
  );
}
