import type { FinanceBudget } from "./contracts";
import { monthAt } from "./schedule";

type BudgetExpense = { categoryId: string | null; amount: number; date: Date };
type BudgetRecord = Omit<FinanceBudget, "month" | "effectiveLimit"> & {
  month: Date;
};

export const budgetKey = (month: string, categoryId: string | null) =>
  `${month}:${categoryId ?? "total"}`;
const monthString = (date: Date) => date.toISOString().slice(0, 7);

export function monthlyExpenseTotals(expenses: BudgetExpense[]) {
  const totals = new Map<string, number>();
  for (const expense of expenses) {
    const month = monthString(expense.date);
    const totalKey = budgetKey(month, null);
    totals.set(totalKey, (totals.get(totalKey) ?? 0) + expense.amount);
    if (expense.categoryId) {
      const categoryKey = budgetKey(month, expense.categoryId);
      totals.set(categoryKey, (totals.get(categoryKey) ?? 0) + expense.amount);
    }
  }
  return totals;
}

export function calculateBudgets(
  records: BudgetRecord[],
  expenses: BudgetExpense[],
): FinanceBudget[] {
  const totals = monthlyExpenseTotals(expenses);
  const previous = new Map<string, FinanceBudget>();
  return [...records]
    .sort((a, b) => a.month.getTime() - b.month.getTime())
    .map((budget) => {
      const month = monthString(budget.month);
      const lastMonth = monthString(monthAt(budget.month, -1));
      const previousKey = budgetKey(lastMonth, budget.categoryId);
      const last = previous.get(previousKey);
      const carried = last?.rollover
        ? Math.max(last.effectiveLimit - (totals.get(previousKey) ?? 0), 0)
        : 0;
      const result = {
        ...budget,
        month,
        effectiveLimit: budget.limit + carried,
      };
      previous.set(budgetKey(month, budget.categoryId), result);
      return result;
    });
}
