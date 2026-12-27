import assert from "node:assert/strict";
import { test } from "node:test";
import type { FinanceTransaction } from "../src/lib/finance/contracts";
import { monthOutlook } from "../src/lib/finance/forecast";
import {
  categoryFromHistory,
  detectRecurring,
  hasLookalike,
} from "../src/lib/finance/patterns";
import { utcDate } from "../src/lib/finance/schedule";

let sequence = 0;
const entry = (
  date: string,
  fields: Partial<FinanceTransaction> = {},
): FinanceTransaction => ({
  id: String(++sequence),
  type: "expense",
  amount: 54900,
  merchant: "Netflix",
  note: null,
  date: date + "T00:00:00.000Z",
  categoryId: "fun",
  accountId: "wallet",
  transferAccountId: null,
  source: "manual",
  status: "confirmed",
  ...fields,
});
const today = "2026-12-20";

test("repeating payments need even gaps, similar amounts and recent activity", () => {
  const monthly = ["2026-10-15", "2026-11-15", "2026-12-15"];
  const [found] = detectRecurring(
    monthly.map((date) => entry(date)),
    [],
    today,
  );
  assert.equal(found.frequency, "monthly");
  assert.equal(found.nextDate, "2027-01-15");
  const weekly = ["2026-12-04", "2026-12-11", "2026-12-18"];
  assert.equal(
    detectRecurring(
      weekly.map((date) => entry(date)),
      [],
      today,
    )[0].frequency,
    "weekly",
  );
  const none = (items: FinanceTransaction[], rules = [] as never[]) =>
    assert.deepEqual(detectRecurring(items, rules, today), []);
  // Same price in three months, but bought at uneven intervals.
  none(["2026-10-02", "2026-11-28", "2026-12-01"].map((date) => entry(date)));
  none(monthly.map((date, i) => entry(date, { amount: 10000 * (i + 1) })));
  none(["2026-06-15", "2026-07-15", "2026-08-15"].map((date) => entry(date)));
  none(monthly.map((date) => entry(date, { status: "pending" })));
  assert.deepEqual(
    detectRecurring(
      monthly.map((date) => entry(date)),
      [{ name: "netflix ", merchant: null }],
      today,
    ),
    [],
  );
});

test("category suggestions prefer saved rules, then the latest entry of that type", () => {
  const categories = [
    { id: "fun", type: "expense" },
    { id: "bills", type: "expense" },
    { id: "pay", type: "income" },
  ];
  const history = [
    entry("2026-11-01", { categoryId: "bills" }),
    entry("2026-12-01"),
    entry("2026-12-02", { categoryId: "bills", status: "pending" }),
  ];
  const suggest = (
    type: "expense" | "income",
    rules = [] as { merchant: string; categoryId: string }[],
  ) => categoryFromHistory(" NETFLIX ", type, history, rules, categories);
  assert.equal(suggest("expense"), "fun");
  assert.equal(
    suggest("expense", [{ merchant: "netflix", categoryId: "bills" }]),
    "bills",
  );
  assert.equal(suggest("income"), null);
});

test("lookalikes match the same payment within three days", () => {
  const item = entry("2026-12-10", { status: "pending" });
  assert.equal(hasLookalike(item, [item, entry("2026-12-13")]), true);
  assert.equal(hasLookalike(item, [item, entry("2026-12-14")]), false);
  assert.equal(
    hasLookalike(item, [entry("2026-12-10", { accountId: "other" })]),
    false,
  );
});

test("month outlook counts each bill once and ignores one-off purchases in the pace", () => {
  const dated = (items: FinanceTransaction[]) =>
    items.map((item) => ({ ...item, date: new Date(item.date) }));
  const rule = {
    type: "expense" as const,
    amount: 5000,
    active: true,
    frequency: "weekly" as const,
    startDate: utcDate("2026-12-01"),
    nextRunAt: utcDate("2026-12-15"),
    endDate: null,
  };
  const daily = Array.from({ length: 10 }, (_, i) =>
    entry("2026-12-" + String(i + 1).padStart(2, "0"), { amount: 1000 }),
  );
  const outlook = monthOutlook(
    dated([
      ...daily,
      entry("2026-12-01", { amount: 900000 }),
      entry("2026-12-08", {
        amount: 5000,
        source: "recurring",
        status: "pending",
      }),
      entry("2026-11-30", { amount: 777 }),
    ]),
    [rule, { ...rule, active: false }, { ...rule, type: "income" }],
    utcDate("2026-12-10"),
  );
  assert.equal(outlook.spent, 910000);
  // One pending bill plus the 15th, 22nd and 29th.
  assert.equal(outlook.upcoming, 20000);
  assert.equal(outlook.daysLeft, 21);
  assert.equal(outlook.projected, 910000 + 20000 + 21000);
  assert.equal(
    monthOutlook(dated(daily), [], utcDate("2026-12-05")).projected,
    null,
  );
});
