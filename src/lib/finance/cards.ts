import { daysAfter, monthAt } from "./schedule";

function dayInMonth(month: Date, day: number): Date {
  const last = daysAfter(monthAt(month, 1), -1).getUTCDate();
  return daysAfter(monthAt(month), Math.min(day, last) - 1);
}

// A statement closes at the end of its day, so today's purchases belong to it.
export function statementDates(
  statementDay: number,
  dueDay: number,
  today: Date,
) {
  const current = dayInMonth(today, statementDay);
  const closed =
    current < today ? current : dayInMonth(monthAt(today, -1), statementDay);
  const sameMonth = dayInMonth(closed, dueDay);
  return {
    closed,
    due:
      sameMonth > closed ? sameMonth : dayInMonth(monthAt(closed, 1), dueDay),
  };
}

// A card balance is negative when money is owed. Purchases made after the
// statement closed are not due yet; every payment reduces what is due.
export function statementOwed(balance: number, chargesSince: number): number {
  return Math.max(0, -balance - chargesSince);
}
