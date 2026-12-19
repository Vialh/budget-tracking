"use client";

import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRightLeft,
  BriefcaseBusiness,
  BusFront,
  CircleHelp,
  CreditCard,
  GraduationCap,
  House,
  Landmark,
  PiggyBank,
  Plane,
  Repeat2,
  ShoppingBag,
  Target,
  Utensils,
  Wallet,
  X,
} from "lucide-react";
import type { FinanceAction, FinanceSnapshot } from "@/lib/finance/contracts";

export type Snapshot = FinanceSnapshot;
export type Transaction = Snapshot["transactions"][number];
export type Category = Snapshot["categories"][number];
export type Account = Snapshot["accounts"][number];
export type Goal = Snapshot["goals"][number];
export type Budget = Snapshot["budgets"][number];
export type Rule = Snapshot["rules"][number];
export type MutationResult = {
  ok: true;
  inserted?: number;
  duplicates?: number;
};
export type Mutate = (
  action: FinanceAction,
  options?: { refresh?: boolean },
) => Promise<MutationResult>;
export type Money = (amount: number) => string;

export const accountTypes = [
  ["cash", "Cash"],
  ["bank", "Bank"],
  ["ewallet", "E-wallet"],
  ["credit_card", "Credit card"],
] as const;
export const categoryIcons = {
  "shopping-bag": ShoppingBag,
  utensils: Utensils,
  repeat: Repeat2,
  "graduation-cap": GraduationCap,
  bus: BusFront,
  briefcase: BriefcaseBusiness,
  wallet: Wallet,
  "credit-card": CreditCard,
  target: Target,
  plane: Plane,
  home: House,
  "piggy-bank": PiggyBank,
  landmark: Landmark,
  other: CircleHelp,
};
export const categoryColors = [
  "#5750ee",
  "#239978",
  "#d78c13",
  "#e35942",
  "#3499cd",
  "#8791a3",
  "#ad56c7",
];
export const accountIcons = {
  cash: Wallet,
  bank: Landmark,
  ewallet: Wallet,
  credit_card: CreditCard,
};

export function CategoryIcon({
  icon,
  size = 18,
}: {
  icon?: string | null;
  size?: number;
}) {
  const Icon = categoryIcons[icon as keyof typeof categoryIcons] ?? CircleHelp;
  return <Icon size={size} aria-hidden="true" />;
}

export function BadgeIcon({
  icon,
  color,
}: {
  icon?: string | null;
  color?: string | null;
}) {
  const safeColor = color && /^#[0-9a-f]{6}$/i.test(color) ? color : "#5750ee";
  return (
    <span
      className="bd-badge-icon"
      style={{ color: safeColor, backgroundColor: safeColor + "19" }}
    >
      <CategoryIcon icon={icon} />
    </span>
  );
}

export function FlowIcon({ type }: { type: Transaction["type"] }) {
  const Icon =
    type === "income"
      ? ArrowDownRight
      : type === "expense"
        ? ArrowUpRight
        : ArrowRightLeft;
  return <Icon size={17} aria-hidden="true" />;
}

export function localDay(value = new Date()) {
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0"),
  ].join("-");
}

export function currentMonth() {
  return localDay().slice(0, 7);
}

export function dateLabel(
  value: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
  locale?: string,
) {
  return new Date(value.slice(0, 10) + "T12:00:00").toLocaleDateString(
    locale,
    options,
  );
}

export function monthLabel(
  value: string,
  options: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" },
  locale?: string,
) {
  return dateLabel(value + "-01", options, locale);
}

export function amountFactor(currency: string) {
  return (
    10 **
    (new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2)
  );
}

export function minorUnits(
  value: FormDataEntryValue | string | null,
  currency: string,
) {
  return Math.round(Number(value) * amountFactor(currency));
}

export function majorUnits(value: number | undefined, currency: string) {
  return value === undefined ? "" : String(value / amountFactor(currency));
}

export function currencyFormatter(currency: string, locale: string): Money {
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });
  const factor = amountFactor(currency);
  return (amount) => formatter.format(amount / factor);
}

export function monthTransactions(snapshot: Snapshot, month: string) {
  return snapshot.transactions.filter(
    ({ date, status }) => date.startsWith(month) && status === "confirmed",
  );
}

export function totals(transactions: Transaction[]) {
  return transactions.reduce(
    (result, transaction) => {
      if (transaction.type !== "transfer")
        result[transaction.type] += transaction.amount;
      return result;
    },
    { income: 0, expense: 0 },
  );
}

export function progress(spent: number, limit: number) {
  return limit > 0 ? Math.round((spent / limit) * 100) : 0;
}

export function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function financeFile(format: "csv" | "pdf", month?: string) {
  const range = month
    ? {
        from: month + "-01",
        to: localDay(
          new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0),
        ),
      }
    : {};
  const response = await fetch("/api/finance/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ format, ...range }),
  });
  if (!response.ok)
    throw new Error("The report could not be exported. Please try again.");
  downloadFile(await response.blob(), "budgetly-report." + format);
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="bd-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function AmountInput({
  name = "amount",
  currency,
  value,
  allowZero = false,
  signed = false,
  required = true,
}: {
  name?: string;
  currency: string;
  value?: number;
  allowZero?: boolean;
  signed?: boolean;
  required?: boolean;
}) {
  const step = 1 / amountFactor(currency);
  return (
    <input
      name={name}
      type="number"
      inputMode="decimal"
      min={signed ? undefined : allowZero ? 0 : step}
      step={step}
      placeholder="0.00"
      defaultValue={majorUnits(value, currency)}
      required={required}
    />
  );
}

export function Card({
  title,
  subtitle,
  action,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={"bd-card " + className}>
      <div className="bd-card-head">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({
  title,
  detail,
  icon,
  action,
}: {
  title: string;
  detail?: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="bd-empty">
      {icon && (
        <span className="bd-empty-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <strong>{title}</strong>
      {detail && <p>{detail}</p>}
      {action}
    </div>
  );
}

export function Toolbar({
  onSubmit,
  children,
  submit = "Save",
  busyLabel = "Saving…",
  busy,
  error,
}: {
  onSubmit: (data: FormData) => void | Promise<void>;
  children: ReactNode;
  submit?: string;
  busyLabel?: string;
  busy?: boolean;
  error?: string;
}) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void onSubmit(new FormData(event.currentTarget));
  }
  return (
    <form className="bd-form" onSubmit={handleSubmit}>
      {children}
      {error && (
        <p className="bd-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="bd-button bd-primary bd-submit"
        type="submit"
        disabled={busy}
      >
        {busy ? busyLabel : submit}
      </button>
    </form>
  );
}

export function Modal({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className="bd-modal"
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
      aria-label={title}
    >
      <div className="bd-modal-inner">
        <div className="bd-modal-head">
          <div>
            <h2>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          {onClose && (
            <button
              type="button"
              className="bd-icon-button"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={19} />
            </button>
          )}
        </div>
        {children}
      </div>
    </dialog>
  );
}
