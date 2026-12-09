import type { Frequency } from "./contracts";

export function utcDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function dayAt(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

export function daysAfter(date: Date, days: number): Date {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate() + days,
    ),
  );
}

export function monthAt(date: Date, offset = 0): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1),
  );
}

export function advanceOccurrence(
  date: Date,
  startDate: Date,
  frequency: Frequency,
): Date {
  if (frequency === "daily") return daysAfter(date, 1);
  if (frequency === "weekly") return daysAfter(date, 7);

  const nextMonth = monthAt(date, frequency === "monthly" ? 1 : 12);
  const lastDay = daysAfter(monthAt(nextMonth, 1), -1).getUTCDate();
  return daysAfter(nextMonth, Math.min(startDate.getUTCDate(), lastDay) - 1);
}

export function nextOccurrence(
  startDate: Date,
  frequency: Frequency,
  today: Date,
): Date {
  if (startDate >= today) return startDate;
  const dayMs = 86_400_000;
  if (frequency === "daily" || frequency === "weekly") {
    const interval = frequency === "daily" ? 1 : 7;
    const intervals = Math.ceil(
      (today.getTime() - startDate.getTime()) / (interval * dayMs),
    );
    return daysAfter(startDate, intervals * interval);
  }
  const elapsedMonths =
    (today.getUTCFullYear() - startDate.getUTCFullYear()) * 12 +
    today.getUTCMonth() -
    startDate.getUTCMonth();
  const interval = frequency === "monthly" ? 1 : 12;
  const jumps = Math.floor(elapsedMonths / interval);
  if (jumps === 0) return advanceOccurrence(startDate, startDate, frequency);
  const previousMonth = monthAt(startDate, (jumps - 1) * interval);
  const candidate = advanceOccurrence(previousMonth, startDate, frequency);
  return candidate < today
    ? advanceOccurrence(candidate, startDate, frequency)
    : candidate;
}
