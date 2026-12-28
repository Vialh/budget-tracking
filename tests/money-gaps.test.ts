import assert from "node:assert/strict";
import { test } from "node:test";
import { spendableCash } from "../src/lib/finance/available";
import {
  calculateBudgets,
  categoryParents,
  monthlyExpenseTotals,
} from "../src/lib/finance/budget-math";
import { statementDates, statementOwed } from "../src/lib/finance/cards";
import { financeActionSchema } from "../src/lib/finance/contracts";
import { utcDate } from "../src/lib/finance/schedule";

test("statement and due dates handle month ends and closing day", () => {
  const dates = (statement: number, due: number, today: string) => {
    const result = statementDates(statement, due, utcDate(today));
    return [result.closed, result.due].map((date) =>
      date.toISOString().slice(0, 10),
    );
  };
  assert.deepEqual(dates(5, 26, "2026-12-20"), ["2026-12-05", "2026-12-26"]);
  assert.deepEqual(dates(20, 10, "2026-12-28"), ["2026-12-20", "2027-01-10"]);
  // Still open on the closing day itself.
  assert.deepEqual(dates(5, 26, "2026-12-05"), ["2026-11-05", "2026-11-26"]);
  assert.deepEqual(dates(31, 21, "2027-03-02"), ["2027-02-28", "2027-03-21"]);
  assert.deepEqual(dates(30, 31, "2027-03-01"), ["2027-02-28", "2027-03-31"]);
});

test("only the unpaid part of a closed statement is due", () => {
  assert.equal(statementOwed(-50000, 0), 50000);
  assert.equal(statementOwed(-50000, 20000), 30000);
  assert.equal(statementOwed(-20000, 20000), 0);
  assert.equal(statementOwed(1000, 0), 0);
});

test("free money leaves out savings, card debt and archived wallets", () => {
  const wallet = { type: "bank" as const, reserved: 0, archivedAt: null };
  assert.equal(
    spendableCash([
      { ...wallet, balance: 100000, reserved: 30000 },
      { ...wallet, type: "credit_card", balance: -20000 },
      { ...wallet, type: "credit_card", balance: 5000 },
      { ...wallet, balance: 999, archivedAt: "2026-01-01" },
    ]),
    50000,
  );
});

test("subcategory spending counts once in the total and rolls up to its parent", () => {
  const parents = categoryParents([
    { id: "food", parentId: null },
    { id: "coffee", parentId: "food" },
  ]);
  const expenses = [
    { date: new Date("2026-01-05"), amount: 300, categoryId: "food" },
    { date: new Date("2026-01-06"), amount: 200, categoryId: "coffee" },
  ];
  const totals = monthlyExpenseTotals(expenses, parents);
  assert.equal(totals.get("2026-01:food"), 500);
  assert.equal(totals.get("2026-01:coffee"), 200);
  assert.equal(totals.get("2026-01:total"), 500);
  const budget = { categoryId: "food", limit: 1000, rollover: true };
  const [, february] = calculateBudgets(
    [
      { ...budget, id: "jan", month: new Date("2026-01-01") },
      { ...budget, id: "feb", month: new Date("2026-02-01") },
    ],
    expenses,
    parents,
  );
  assert.equal(february.effectiveLimit, 1500);
});

test("a card needs both days or neither", () => {
  const card = {
    action: "account.save",
    name: "Card",
    type: "credit_card",
    openingBalance: 0,
  };
  const valid = (fields: object) =>
    financeActionSchema.safeParse({ ...card, ...fields }).success;
  assert.equal(valid({}), true);
  assert.equal(valid({ statementDay: 5, dueDay: 26 }), true);
  assert.equal(valid({ statementDay: 5 }), false);
  assert.equal(valid({ statementDay: 0, dueDay: 32 }), false);
});
