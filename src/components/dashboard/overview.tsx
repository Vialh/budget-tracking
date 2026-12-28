"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  CircleAlert,
  Clock3,
  CreditCard,
  Plus,
  Target,
  Wallet,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  accountIcons,
  BadgeIcon,
  Card,
  categoryColors,
  dateLabel,
  Empty,
  financeFile,
  localDay,
  monthLabel,
  monthTransactions,
  progress,
  totals,
  type Budget,
  type Goal,
  type Money,
  type Snapshot,
  type Transaction,
} from "./ui";
import { ReconcileBalance } from "./reconcile";
import { monthOutlook, type MonthOutlook } from "@/lib/finance/forecast";
import { detectRecurring } from "@/lib/finance/patterns";
import { utcDate } from "@/lib/finance/schedule";
import type { Mutate } from "./ui";
import { TransactionRows, type TransactionPreset } from "./transactions";
import { spendableCash } from "@/lib/finance/available";
import { categoryParents } from "@/lib/finance/budget-math";
import { statementDates, statementOwed } from "@/lib/finance/cards";

function categorySpend(snapshot: Snapshot, month: string) {
  const amounts = new Map<string | null, number>();
  for (const transaction of monthTransactions(snapshot, month)) {
    if (transaction.type === "expense")
      amounts.set(
        transaction.categoryId,
        (amounts.get(transaction.categoryId) ?? 0) + transaction.amount,
      );
  }
  return Array.from(amounts, ([id, value], index) => {
    const category = snapshot.categories.find((item) => item.id === id);
    return {
      id,
      value,
      name: category?.name ?? "Uncategorized",
      color: category?.color ?? categoryColors[index % categoryColors.length],
    };
  }).sort((a, b) => b.value - a.value);
}

function budgetFor(snapshot: Snapshot, month: string) {
  const budgets = snapshot.budgets.filter((item) => item.month === month);
  const parents = categoryParents(snapshot.categories);
  const budgeted = new Set(budgets.map((item) => item.categoryId));
  // A subcategory limit is already part of its parent's limit.
  return (
    budgets.find((item) => item.categoryId === null)?.effectiveLimit ??
    budgets
      .filter((item) => !budgeted.has(parents.get(item.categoryId ?? "") ?? ""))
      .reduce((sum, item) => sum + item.effectiveLimit, 0)
  );
}

function cardsDue(snapshot: Snapshot, today: string) {
  return snapshot.accounts
    .flatMap((card) => {
      if (
        card.type !== "credit_card" ||
        card.archivedAt ||
        !card.statementDay ||
        !card.dueDay
      )
        return [];
      const { closed, due } = statementDates(
        card.statementDay,
        card.dueDay,
        utcDate(today),
      );
      const charges = snapshot.transactions
        .filter(
          (item) =>
            item.accountId === card.id &&
            item.type !== "income" &&
            item.status === "confirmed" &&
            new Date(item.date) > closed,
        )
        .reduce((sum, item) => sum + item.amount, 0);
      const owed = statementOwed(card.balance, charges);
      return owed ? [{ card, owed, due: due.toISOString() }] : [];
    })
    .sort((a, b) => a.due.localeCompare(b.due));
}

function MonthPicker({
  month,
  locale,
  onChange,
}: {
  month: string;
  locale: string;
  onChange: (month: string) => void;
}) {
  return (
    <label className="bd-month-picker">
      <CalendarDays size={16} aria-hidden="true" />
      <span>{monthLabel(month, undefined, locale)}</span>
      <ChevronDown size={14} aria-hidden="true" />
      <input
        type="month"
        aria-label="Report month"
        min="1900-01"
        max="2100-12"
        value={month}
        onChange={(event) => {
          if (event.target.value) onChange(event.target.value);
        }}
      />
    </label>
  );
}

function monthDate(month: string, offset = 0) {
  return new Date(
    Number(month.slice(0, 4)),
    Number(month.slice(5, 7)) - 1 + offset,
    1,
  );
}

function chartSeries(
  snapshot: Snapshot,
  month: string,
  period: string,
  source?: string,
) {
  const items = snapshot.transactions.filter(
    (transaction) =>
      transaction.status === "confirmed" &&
      (!source || transaction.categoryId === source),
  );
  const date = monthDate(month);
  const firstDay = localDay(date);
  if (period === "Weekly") {
    const today = localDay();
    const end =
      month === today.slice(0, 7)
        ? Number(today.slice(8))
        : new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return Array.from({ length: Math.ceil(end / 7) }, (_, index) => {
      const start = 1 + index * 7;
      const last = Math.min(end, start + 6);
      return {
        label: start + "–" + last,
        ...totals(
          items.filter(
            (item) =>
              item.date.slice(0, 10) >=
                firstDay.slice(0, 8) + String(start).padStart(2, "0") &&
              item.date.slice(0, 10) <=
                firstDay.slice(0, 8) + String(last).padStart(2, "0"),
          ),
        ),
      };
    });
  }
  if (period === "Yearly") {
    return Array.from({ length: 5 }, (_, index) => {
      const year = String(date.getFullYear() - 4 + index);
      return {
        label: year,
        ...totals(items.filter((item) => item.date.startsWith(year + "-"))),
      };
    });
  }
  return Array.from({ length: 6 }, (_, index) => {
    const monthKey = localDay(monthDate(month, index - 5)).slice(0, 7);
    return {
      label: monthLabel(monthKey, { month: "short" }, snapshot.user.locale),
      ...totals(items.filter((item) => item.date.startsWith(monthKey))),
    };
  });
}

function CashFlowChart({
  snapshot,
  month,
  money,
  series = "both",
  source,
}: {
  snapshot: Snapshot;
  month: string;
  money: Money;
  series?: "income" | "expense" | "both";
  source?: string;
}) {
  const [period, setPeriod] = useState("Monthly");
  const rows = chartSeries(snapshot, month, period, source);
  const metric = series === "both" ? "income" : series;
  const current = rows.at(-1)?.[metric] ?? 0;
  const prior = rows.at(-2)?.[metric] ?? 0;
  const change = prior ? Math.round(((current - prior) / prior) * 100) : null;
  const hasData = rows.some((item) =>
    series === "both" ? item.income || item.expense : item[metric],
  );
  return (
    <Card
      title={
        series === "both"
          ? "Cash flow"
          : series === "income"
            ? "Income analytics"
            : "Spending trend"
      }
      subtitle={series === "both" ? "Income and expenses over time" : undefined}
      action={
        <select
          className="bd-select-inline"
          value={period}
          onChange={(event) => setPeriod(event.target.value)}
          aria-label="Chart interval"
        >
          <option>Monthly</option>
          <option>Weekly</option>
          <option>Yearly</option>
        </select>
      }
    >
      {series === "both" ? (
        <div className="bd-chart-key">
          <span>
            <i />
            Income
          </span>
          <span>
            <i />
            Expenses
          </span>
        </div>
      ) : (
        <div className="bd-chart-total">
          {money(current)}
          {change !== null && (
            <span className={change >= 0 ? "bd-income" : "bd-expense"}>
              {change >= 0 ? "+" : ""}
              {change}%
            </span>
          )}
        </div>
      )}
      {hasData ? (
        <div
          className="bd-flow-chart"
          role="img"
          aria-label={
            series === "both"
              ? "Income and expenses by period"
              : series + " by period"
          }
        >
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            {series === "expense" ? (
              <AreaChart
                data={rows}
                margin={{ top: 12, right: 10, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient
                    id="bd-outcome-fill"
                    x1="0"
                    x2="0"
                    y1="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="#5750ee" stopOpacity=".28" />
                    <stop offset="100%" stopColor="#5750ee" stopOpacity=".02" />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  vertical={false}
                  stroke="var(--bd-line)"
                  strokeDasharray="4 5"
                />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={10}
                  tick={{ fill: "var(--bd-muted)", fontSize: 12 }}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={72}
                  tickFormatter={money}
                  tick={{ fill: "var(--bd-muted)", fontSize: 11 }}
                />
                <Tooltip
                  formatter={(value) => [money(Number(value)), "Expenses"]}
                  contentStyle={{
                    borderRadius: 14,
                    background: "var(--bd-card)",
                    color: "var(--bd-text)",
                    borderColor: "var(--bd-line)",
                  }}
                />
                <Area
                  dataKey="expense"
                  type="monotone"
                  fill="url(#bd-outcome-fill)"
                  stroke="#5750ee"
                  strokeWidth={3}
                />
              </AreaChart>
            ) : (
              <BarChart
                data={rows}
                barGap={5}
                barSize={series === "both" ? 18 : 34}
                margin={{ top: 12, right: 10, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  vertical={false}
                  stroke="var(--bd-line)"
                  strokeDasharray="4 5"
                />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={10}
                  tick={{ fill: "var(--bd-muted)", fontSize: 12 }}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={72}
                  tickFormatter={money}
                  tick={{ fill: "var(--bd-muted)", fontSize: 11 }}
                />
                <Tooltip
                  cursor={{ fill: "var(--bd-surface)" }}
                  formatter={(value, name) => [
                    money(Number(value)),
                    name === "income" ? "Income" : "Expenses",
                  ]}
                  contentStyle={{
                    borderRadius: 14,
                    background: "var(--bd-card)",
                    color: "var(--bd-text)",
                    borderColor: "var(--bd-line)",
                  }}
                />
                <Bar dataKey="income" radius={[5, 5, 0, 0]}>
                  {rows.map((item, index) => (
                    <Cell
                      key={item.label}
                      fill={
                        series === "both" || index === rows.length - 1
                          ? "#6259ef"
                          : "var(--bd-chart-quiet)"
                      }
                    />
                  ))}
                </Bar>
                {series === "both" && (
                  <Bar
                    dataKey="expense"
                    fill="var(--bd-chart-quiet)"
                    radius={[5, 5, 0, 0]}
                  />
                )}
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="bd-chart-empty">
          <svg viewBox="0 0 300 90" aria-hidden="true">
            <path d="M0 15H300M0 45H300M0 75H300" />
            <path className="bd-no-data-line" d="M0 75H300" />
          </svg>
          <span>Transactions will appear here as you add them.</span>
        </div>
      )}
    </Card>
  );
}

function SpendingCard({
  snapshot,
  month,
  money,
}: {
  snapshot: Snapshot;
  month: string;
  money: Money;
}) {
  const parts = categorySpend(snapshot, month);
  const sum = parts.reduce((total, item) => total + item.value, 0);
  const budget = budgetFor(snapshot, month);
  const chart = parts.length
    ? parts
    : [{ name: "Unspent", id: null, value: 1, color: "var(--bd-chart-quiet)" }];
  return (
    <Card
      title="Budget breakdown"
      subtitle={monthLabel(month, undefined, snapshot.user.locale)}
      className="bd-spending-card"
    >
      <div
        className="bd-donut"
        role="img"
        aria-label={
          money(sum) + " spent" + (budget ? " of " + money(budget) : "")
        }
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <PieChart>
            <Pie
              data={chart}
              dataKey="value"
              nameKey="name"
              innerRadius="72%"
              outerRadius="97%"
              paddingAngle={parts.length > 1 ? 4 : 0}
              startAngle={90}
              endAngle={-270}
              cornerRadius={7}
              stroke="none"
              isAnimationActive={false}
            >
              {chart.map((row) => (
                <Cell key={row.id ?? row.name} fill={row.color} />
              ))}
            </Pie>
            {parts.length > 0 && (
              <Tooltip
                formatter={(value, name) => [
                  money(Number(value)) +
                    " · " +
                    progress(Number(value), sum) +
                    "%",
                  String(name),
                ]}
                contentStyle={{
                  borderRadius: 12,
                  background: "var(--bd-card)",
                  color: "var(--bd-text)",
                  borderColor: "var(--bd-line)",
                }}
              />
            )}
          </PieChart>
        </ResponsiveContainer>
        <div className="bd-donut-label">
          {budget > 0 && (
            <span className="bd-percent">{progress(sum, budget)}%</span>
          )}
          <span>You&apos;ve spent</span>
          <strong>{money(sum)}</strong>
          <span>
            {budget > 0 ? "of " + money(budget) : "No monthly budget"}
          </span>
        </div>
      </div>
      {parts.length > 0 && (
        <div className="bd-legend">
          {parts.map((item) => (
            <div key={item.id ?? item.name}>
              <span>
                <i style={{ backgroundColor: item.color }} />
                {item.name}
              </span>
              <strong>{progress(item.value, sum)}%</strong>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Stat({
  label,
  amount,
  icon,
  kind,
}: {
  label: string;
  amount: string;
  icon: ReactNode;
  kind: string;
}) {
  return (
    <div className="bd-stat">
      <div>
        <span className={"bd-stat-icon " + kind}>{icon}</span>
        <span>{label}</span>
      </div>
      <strong>{amount}</strong>
    </div>
  );
}

function outlookFor(snapshot: Snapshot, today: string) {
  return monthOutlook(
    snapshot.transactions.map((item) => ({
      ...item,
      date: new Date(item.date),
    })),
    snapshot.rules.map((rule) => ({
      ...rule,
      startDate: new Date(rule.startDate),
      nextRunAt: new Date(rule.nextRunAt),
      endDate: rule.endDate ? new Date(rule.endDate) : null,
    })),
    utcDate(today),
  );
}

function OutlookCard({
  outlook,
  budget,
  money,
}: {
  outlook: MonthOutlook;
  budget: number;
  money: Money;
}) {
  const { spent, upcoming, projected } = outlook;
  const difference = projected === null ? 0 : budget - projected;
  return (
    <Card title="Month outlook" subtitle="Based on your bills and daily pace">
      <dl className="bd-outlook">
        <div>
          <dt>Spent so far</dt>
          <dd>{money(spent)}</dd>
        </div>
        <div>
          <dt>Bills still due</dt>
          <dd>{money(upcoming)}</dd>
        </div>
        <div>
          <dt>Expected by month end</dt>
          <dd>{projected === null ? "—" : money(projected)}</dd>
        </div>
      </dl>
      <p className="bd-form-note">
        {projected === null
          ? "An estimate appears after a week with at least five expenses."
          : !budget
            ? "Set a monthly budget to compare this estimate."
            : difference >= 0
              ? money(difference) + " under your monthly budget."
              : money(-difference) + " over your monthly budget."}
      </p>
    </Card>
  );
}

function UpcomingBills({
  snapshot,
  money,
  onPay,
}: {
  snapshot: Snapshot;
  money: Money;
  onPay: (preset: TransactionPreset) => void;
}) {
  const cards = cardsDue(snapshot, localDay());
  const items = snapshot.rules
    .filter((item) => item.active && item.type === "expense")
    .sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt))
    .slice(0, 4);
  const found = detectRecurring(
    snapshot.transactions,
    snapshot.rules,
    localDay(),
  ).length;
  return (
    <Card
      title="Upcoming bills"
      action={
        <Link className="bd-text-action" href="/transactions?view=recurring">
          View recurring <ArrowRight size={14} />
        </Link>
      }
    >
      {items.length || cards.length ? (
        <div className="bd-list">
          {cards.map(({ card, owed, due }) => (
            <div className="bd-list-row" key={card.id}>
              <span className="bd-stat-icon kind-rose">
                <CreditCard size={17} />
              </span>
              <div>
                <strong>{card.name}</strong>
                <small>
                  {due.slice(0, 10) < localDay() ? "Was due" : "Due"}{" "}
                  {dateLabel(due, undefined, snapshot.user.locale)} ·{" "}
                  {money(owed)}
                </small>
              </div>
              <button
                type="button"
                className="bd-button bd-secondary"
                aria-label={"Pay " + card.name}
                onClick={() =>
                  onPay({
                    type: "transfer",
                    amount: owed,
                    transferAccountId: card.id,
                  })
                }
              >
                Pay
              </button>
            </div>
          ))}
          {items.map((bill) => (
            <div className="bd-list-row" key={bill.id}>
              <span className="bd-stat-icon kind-purple">
                <Clock3 size={17} />
              </span>
              <div>
                <strong>{bill.name}</strong>
                <small>
                  Due{" "}
                  {dateLabel(bill.nextRunAt, undefined, snapshot.user.locale)}
                </small>
              </div>
              <b>{money(bill.amount)}</b>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          icon={<Clock3 size={20} />}
          title="No upcoming bills"
          detail="Recurring expenses will show up here."
        />
      )}
      {found > 0 && (
        <Link className="bd-text-action" href="/transactions?view=recurring">
          {found === 1
            ? "1 repeating payment found"
            : found + " repeating payments found"}{" "}
          <ArrowRight size={14} />
        </Link>
      )}
    </Card>
  );
}

export function GoalList({ goals, money }: { goals: Goal[]; money: Money }) {
  return (
    <div className="bd-list">
      {goals.map((goal) => (
        <div className="bd-goal-preview" key={goal.id}>
          <div className="bd-list-row">
            <BadgeIcon icon={goal.icon} />
            <div>
              <strong>{goal.name}</strong>
              <small>
                {money(goal.balance)} of {money(goal.target)}
              </small>
            </div>
            <b>{progress(goal.balance, goal.target)}%</b>
          </div>
          <div className="bd-progress">
            <span
              style={{
                width: Math.min(100, progress(goal.balance, goal.target)) + "%",
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Home({
  mutate,
  snapshot,
  month,
  setMonth,
  money,
  onAdd,
  onEdit,
  onBudget,
  onPay,
  securityPrompt,
}: {
  snapshot: Snapshot;
  month: string;
  setMonth: (value: string) => void;
  money: Money;
  onAdd: () => void;
  onEdit: (transaction: Transaction) => void;
  onBudget: () => void;
  onPay: (preset: TransactionPreset) => void;
  mutate: Mutate;
  securityPrompt?: ReactNode;
}) {
  const now = new Date();
  const liveMonth = localDay(now).slice(0, 7);
  const current = totals(monthTransactions(snapshot, month));
  const budget = budgetFor(snapshot, liveMonth);
  const outlook = outlookFor(snapshot, localDay(now));
  const budgetLeft = Math.max(0, budget - outlook.spent - outlook.upcoming);
  const cashLeft = Math.max(
    0,
    spendableCash(snapshot.accounts) - outlook.upcoming,
  );
  const left = Math.min(budgetLeft, cashLeft);
  const pending = snapshot.transactions.filter(
    (item) => item.status === "pending",
  ).length;
  const days =
    new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() -
    now.getDate() +
    1;
  const safe = Math.floor(left / days);
  const accounts = snapshot.accounts.filter((item) => !item.archivedAt);
  const balance = accounts.reduce((sum, item) => sum + item.balance, 0);
  const recent = snapshot.transactions
    .filter((transaction) => transaction.date.startsWith(month))
    .slice(0, 5);
  const name = snapshot.user.name?.trim().split(/\s+/)[0];
  return (
    <>
      <div className="bd-heading">
        <div>
          <h1>Welcome{name ? ", " + name : ""}</h1>
          <p>Here&apos;s how your finances are looking.</p>
        </div>
        <MonthPicker
          month={month}
          locale={snapshot.user.locale}
          onChange={setMonth}
        />
      </div>
      {securityPrompt}
      {pending > 0 && (
        <div className="bd-alert">
          <CircleAlert size={19} />
          <div>
            <strong>
              {pending === 1
                ? "1 transaction needs review"
                : pending + " transactions need review"}
            </strong>
            <p>They won&apos;t change your balance until you approve them.</p>
            <Link className="bd-text-action" href="/transactions?view=pending">
              Review now <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      )}
      <div className="bd-overview-grid">
        <section className="bd-hero">
          <div className="bd-hero-art" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div className="bd-hero-label">
            <span className="bd-hero-icon">
              <Wallet size={17} />
            </span>
            Safe to spend today
          </div>
          <strong>{budget ? money(safe) : "—"}</strong>
          <p>
            {budget
              ? money(left) +
                " left for " +
                days +
                " " +
                (days === 1 ? "day" : "days") +
                (outlook.upcoming
                  ? ", after " + money(outlook.upcoming) + " in bills"
                  : "") +
                (cashLeft < budgetLeft
                  ? ". Limited by the money in your wallets after savings and card debt."
                  : "")
              : "Set a monthly budget to see your daily amount."}
          </p>
          <button type="button" className="bd-hero-action" onClick={onBudget}>
            {budget ? "Manage budget" : "Set monthly budget"}
            <ArrowRight size={15} />
          </button>
        </section>
        <div className="bd-stats">
          <Stat
            label="Total balance"
            amount={money(balance)}
            icon={<Wallet size={18} />}
            kind="kind-purple"
          />
          <Stat
            label="Income"
            amount={money(current.income)}
            icon={<ArrowDownLeft size={18} />}
            kind="kind-green"
          />
          <Stat
            label="Expenses"
            amount={money(current.expense)}
            icon={<ArrowUpRight size={18} />}
            kind="kind-rose"
          />
        </div>
      </div>
      <div className="bd-content-grid">
        <CashFlowChart snapshot={snapshot} month={month} money={money} />
        <SpendingCard snapshot={snapshot} month={month} money={money} />
      </div>
      <div className="bd-content-grid">
        <Card
          title="Recent transactions"
          action={
            <Link className="bd-text-action" href="/transactions">
              View all <ArrowRight size={14} />
            </Link>
          }
        >
          {recent.length ? (
            <TransactionRows
              transactions={recent}
              snapshot={snapshot}
              money={money}
              onEdit={onEdit}
            />
          ) : (
            <Empty
              icon={<Wallet size={21} />}
              title="No transactions this month"
              detail="Add income or expenses to get started."
              action={
                <button
                  type="button"
                  className="bd-button bd-secondary"
                  onClick={onAdd}
                >
                  <Plus size={15} />
                  Add transaction
                </button>
              }
            />
          )}
        </Card>
        <div className="bd-stack">
          <OutlookCard outlook={outlook} budget={budget} money={money} />
          <UpcomingBills snapshot={snapshot} money={money} onPay={onPay} />
          <Card
            title="Savings goals"
            action={
              <Link className="bd-text-action" href="/goals">
                View goals <ArrowRight size={14} />
              </Link>
            }
          >
            {snapshot.goals.length ? (
              <GoalList goals={snapshot.goals.slice(0, 3)} money={money} />
            ) : (
              <Empty
                title="No savings goals yet"
                icon={<Target size={20} />}
                action={
                  <Link className="bd-button bd-secondary" href="/goals">
                    Create a goal
                  </Link>
                }
              />
            )}
          </Card>
        </div>
      </div>
      {!!accounts.length && (
        <Card
          title="Accounts"
          action={
            <Link className="bd-text-action" href="/profile?section=accounts">
              Manage accounts <ArrowRight size={14} />
            </Link>
          }
        >
          <div className="bd-account-grid">
            {accounts.map((account) => {
              const Icon = accountIcons[account.type];
              return (
                <div className="bd-account-preview" key={account.id}>
                  <span className="bd-stat-icon kind-purple">
                    <Icon size={18} />
                  </span>
                  <div>
                    <strong>{account.name}</strong>
                    <small>{money(account.balance)}</small>
                    {account.reserved > 0 && (
                      <small>{money(account.reserved)} set aside</small>
                    )}
                    <ReconcileBalance
                      account={account}
                      user={snapshot.user}
                      mutate={mutate}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </>
  );
}

export function Analytics({
  snapshot,
  month,
  setMonth,
  money,
  onBudget,
  onEdit,
}: {
  snapshot: Snapshot;
  month: string;
  setMonth: (value: string) => void;
  money: Money;
  onBudget: (budget?: Budget) => void;
  onEdit: (transaction: Transaction) => void;
}) {
  const [tab, setTab] = useState<"income" | "expense" | "budget">("budget");
  const [source, setSource] = useState("");
  const [sort, setSort] = useState("progress");
  const [exportType, setExportType] = useState<"" | "csv" | "pdf">("");
  const [exportError, setExportError] = useState("");
  const [dismissed, setDismissed] = useState<string[]>([]);
  const parts = categorySpend(snapshot, month);
  const parents = categoryParents(snapshot.categories);
  const byCategory = new Map<string | null, number>();
  for (const part of parts) {
    for (const id of [part.id, parents.get(part.id ?? "")])
      if (id) byCategory.set(id, (byCategory.get(id) ?? 0) + part.value);
  }
  const budgets = snapshot.budgets.filter((item) => item.month === month);
  const current = monthTransactions(snapshot, month);
  const previous = localDay(monthDate(month, -1)).slice(0, 7);
  const lastCategories = new Map(
    categorySpend(snapshot, previous).map((part) => [part.id, part.value]),
  );
  const merchants = new Map<string, number>();
  for (const transaction of current) {
    if (transaction.type === "expense" && transaction.merchant) {
      merchants.set(
        transaction.merchant,
        (merchants.get(transaction.merchant) ?? 0) + transaction.amount,
      );
    }
  }
  const top = Array.from(merchants, ([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);
  const spending = (item: Budget) =>
    item.categoryId
      ? (byCategory.get(item.categoryId) ?? 0)
      : totals(current).expense;
  const sorted = budgets
    .slice()
    .sort((a, b) =>
      sort === "limit"
        ? b.effectiveLimit - a.effectiveLimit
        : progress(spending(b), b.effectiveLimit) -
          progress(spending(a), a.effectiveLimit),
    );
  const alert = sorted.find(
    (item) =>
      item.categoryId &&
      progress(spending(item), item.effectiveLimit) >= 50 &&
      !dismissed.includes(item.id),
  );
  const alertCategory = snapshot.categories.find(
    (item) => item.id === alert?.categoryId,
  );
  const income = current.filter(
    (item) => item.type === "income" && (!source || item.categoryId === source),
  );
  const sourceCategories = snapshot.categories.filter(
    (item) => item.type === "income",
  );

  async function exportReport(format: "csv" | "pdf") {
    setExportError("");
    setExportType(format);
    try {
      await financeFile(format, month);
    } catch (error) {
      setExportError(
        error instanceof Error ? error.message : "Could not export the report.",
      );
    } finally {
      setExportType("");
    }
  }

  return (
    <>
      <div className="bd-heading">
        <div>
          <h1>Analytics</h1>
          <p>Understand where your money comes from and where it goes.</p>
        </div>
        <div className="bd-heading-actions">
          <MonthPicker
            month={month}
            locale={snapshot.user.locale}
            onChange={setMonth}
          />
          <select
            className="bd-select-inline bd-export-select"
            aria-label="Export report"
            value={exportType}
            disabled={Boolean(exportType)}
            onChange={(event) => {
              if (event.target.value)
                void exportReport(event.target.value as "csv" | "pdf");
            }}
          >
            <option value="">
              {exportType ? "Exporting…" : "Export report"}
            </option>
            <option value="csv">Download CSV</option>
            <option value="pdf">Download PDF</option>
          </select>
        </div>
      </div>
      {exportError && (
        <p className="bd-error" role="alert">
          {exportError}
        </p>
      )}
      <div className="bd-tabs" aria-label="Analytics views">
        {(
          [
            ["income", "Income"],
            ["expense", "Outcome"],
            ["budget", "Budget"],
          ] as const
        ).map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "budget" && (
        <>
          {alert && alertCategory && (
            <div className="bd-alert">
              <CircleAlert size={20} />
              <div>
                <strong>
                  {alertCategory.name} spending is at{" "}
                  {progress(spending(alert), alert.effectiveLimit)}% of budget.
                </strong>
                <p>
                  {money(spending(alert))} spent against a{" "}
                  {money(alert.effectiveLimit)} limit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDismissed([...dismissed, alert.id])}
                aria-label="Dismiss budget alert"
              >
                <X size={18} />
              </button>
            </div>
          )}
          <div className="bd-content-grid bd-content-grid-balanced">
            <SpendingCard snapshot={snapshot} month={month} money={money} />
            <Card
              title="Budget items"
              subtitle="Manage monthly and category limits."
              action={
                <button
                  type="button"
                  className="bd-button bd-primary"
                  onClick={() => onBudget()}
                >
                  <Plus size={16} />
                  Add budget
                </button>
              }
            >
              {sorted.length > 0 && (
                <div className="bd-sort-line">
                  <label>
                    Sort by{" "}
                    <select
                      className="bd-select-inline"
                      value={sort}
                      onChange={(event) => setSort(event.target.value)}
                    >
                      <option value="progress">Most used</option>
                      <option value="limit">Largest limit</option>
                    </select>
                  </label>
                </div>
              )}
              {sorted.length ? (
                <div className="bd-list">
                  {sorted.map((budget) => {
                    const category = snapshot.categories.find(
                      (item) => item.id === budget.categoryId,
                    );
                    const spent = spending(budget);
                    const percent = progress(spent, budget.effectiveLimit);
                    return (
                      <button
                        className="bd-budget-row"
                        type="button"
                        key={budget.id}
                        onClick={() => onBudget(budget)}
                      >
                        <span>
                          <BadgeIcon
                            icon={category?.icon ?? "wallet"}
                            color={category?.color}
                          />
                          <strong>{category?.name ?? "Monthly budget"}</strong>
                          <b>{percent}%</b>
                        </span>
                        <span className="bd-progress">
                          <span
                            style={{
                              width: Math.min(100, percent) + "%",
                              backgroundColor: category?.color,
                            }}
                          />
                        </span>
                        <small>
                          {money(spent)} of {money(budget.effectiveLimit)}
                          {budget.rollover ? " · Rollover enabled" : ""}
                        </small>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <Empty
                  icon={<Wallet size={22} />}
                  title="No budget items yet"
                  detail="Set a monthly budget or create a category limit."
                  action={
                    <button
                      className="bd-button bd-secondary"
                      type="button"
                      onClick={() => onBudget()}
                    >
                      Set up a budget
                    </button>
                  }
                />
              )}
            </Card>
          </div>
        </>
      )}
      {tab === "income" && (
        <div className="bd-stack">
          <CashFlowChart
            snapshot={snapshot}
            month={month}
            money={money}
            series="income"
            source={source}
          />
          <Card
            title="Income transactions"
            action={
              <select
                className="bd-select-inline"
                value={source}
                onChange={(event) => setSource(event.target.value)}
                aria-label="Income source"
              >
                <option value="">All sources</option>
                {sourceCategories.map((category) => (
                  <option value={category.id} key={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            }
          >
            {income.length ? (
              <TransactionRows
                transactions={income}
                snapshot={snapshot}
                money={money}
                onEdit={onEdit}
              />
            ) : (
              <Empty title="No income for this period" />
            )}
          </Card>
        </div>
      )}
      {tab === "expense" && (
        <>
          <CashFlowChart
            snapshot={snapshot}
            month={month}
            money={money}
            series="expense"
          />
          <div className="bd-content-grid bd-content-grid-balanced">
            <Card
              title="Spending by category"
              subtitle={
                "Compared with " +
                monthLabel(previous, undefined, snapshot.user.locale)
              }
            >
              {parts.length ? (
                <div className="bd-list">
                  {parts.map((part, index) => {
                    const before = lastCategories.get(part.id);
                    const change = before
                      ? Math.round(((part.value - before) / before) * 100)
                      : null;
                    const ranking =
                      parts.length > 1
                        ? index === 0
                          ? "Highest · "
                          : index === parts.length - 1
                            ? "Lowest · "
                            : ""
                        : "";
                    return (
                      <div className="bd-list-row" key={part.id ?? part.name}>
                        <span
                          className="bd-color-dot"
                          style={{ backgroundColor: part.color }}
                        />
                        <div>
                          <strong>{part.name}</strong>
                          <small>
                            {ranking}
                            {change === null
                              ? "No spending last month"
                              : change === 0
                                ? "Unchanged from last month"
                                : (change > 0 ? "Up " : "Down ") +
                                  Math.abs(change) +
                                  "% from last month"}
                          </small>
                        </div>
                        <b>{money(part.value)}</b>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <Empty title="No spending this month" />
              )}
            </Card>
            <Card title="Top merchants" subtitle="Highest spending this month">
              {top.length ? (
                <div className="bd-list">
                  {top.map((item) => (
                    <div className="bd-list-row" key={item.name}>
                      <BadgeIcon icon="shopping-bag" />
                      <div>
                        <strong>{item.name}</strong>
                      </div>
                      <b>{money(item.value)}</b>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty title="No merchant activity yet" />
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
