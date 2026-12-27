import type { EntryType, FinanceTransaction, Frequency } from "./contracts";
import { advanceOccurrence, daysAfter, monthAt } from "./schedule";

type Entry = Pick<FinanceTransaction, "amount" | "source" | "status"> & {
  type: EntryType;
  date: Date;
};
type Rule = {
  type: EntryType;
  amount: number;
  active: boolean;
  frequency: Frequency;
  startDate: Date;
  nextRunAt: Date;
  endDate: Date | null;
};

export type MonthOutlook = {
  spent: number;
  upcoming: number;
  daysLeft: number;
  projected: number | null;
};

function billsUntil(rules: Rule[], from: Date, end: Date): number {
  let total = 0;
  for (const rule of rules) {
    if (!rule.active || rule.type !== "expense") continue;
    let due = rule.nextRunAt;
    while (due < end && (!rule.endDate || due <= rule.endDate)) {
      if (due >= from) total += rule.amount;
      due = advanceOccurrence(due, rule.startDate, rule.frequency);
    }
  }
  return total;
}

// Known bills are added once. Only everyday spending is extended to month end,
// so paying rent on the 1st does not multiply the forecast.
export function monthOutlook(
  entries: Entry[],
  rules: Rule[],
  today: Date,
): MonthOutlook {
  const start = monthAt(today);
  const end = monthAt(today, 1);
  const month = entries.filter(
    (item) => item.type === "expense" && item.date >= start && item.date < end,
  );
  const confirmed = month.filter((item) => item.status === "confirmed");
  const spent = confirmed.reduce((sum, item) => sum + item.amount, 0);
  const awaiting = month
    .filter((item) => item.status === "pending" && item.source === "recurring")
    .reduce((sum, item) => sum + item.amount, 0);
  const upcoming = awaiting + billsUntil(rules, start, end);
  const daysLeft = daysAfter(end, -1).getUTCDate() - today.getUTCDate();
  const elapsed = today.getUTCDate();

  const everyday = confirmed
    .filter((item) => item.source !== "recurring" && item.date <= today)
    .map((item) => item.amount)
    .sort((a, b) => a - b);
  if (elapsed < 7 || everyday.length < 5)
    return { spent, upcoming, daysLeft, projected: null };
  const median = everyday[Math.floor(everyday.length / 2)];
  const usual = everyday
    .filter((amount) => amount <= median * 5)
    .reduce((sum, amount) => sum + amount, 0);
  return {
    spent,
    upcoming,
    daysLeft,
    projected: spent + upcoming + Math.round((usual / elapsed) * daysLeft),
  };
}
