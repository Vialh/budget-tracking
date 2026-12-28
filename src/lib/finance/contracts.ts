import { z } from "zod";

const maxAmount = 1_000_000_000;
export const positiveAmount = z.number().int().min(1).max(maxAmount);
const openingBalance = z.number().int().min(-maxAmount).max(maxAmount);
const signedAmount = openingBalance.refine((value) => value !== 0);
const id = z.string().uuid();
const optionalId = id.nullish();
const clean = (value: string) =>
  !value.includes(String.fromCharCode(0)) && !/[\uD800-\uDFFF]/u.test(value);
const label = (max: number) => z.string().trim().min(1).max(max).refine(clean);
const note = z.string().trim().max(500).refine(clean).nullish();
const merchant = z.string().trim().max(120).refine(clean).nullish();

export const financeDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    if (value < "1900-01-01" || value > "2100-12-31") return false;
    const date = new Date(value);
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }, "Enter a valid date between 1900 and 2100.");

const calendarMonth = z
  .string()
  .regex(/^(?:19\d{2}|20\d{2}|2100)-(?:0[1-9]|1[0-2])$/);
export const accountTypes = ["cash", "bank", "ewallet", "credit_card"] as const;
export const categoryTypes = ["income", "expense"] as const;
export const entryTypes = ["income", "expense", "transfer"] as const;
export const entrySources = [
  "manual",
  "paste",
  "receipt",
  "csv",
  "recurring",
] as const;
export const frequencies = ["daily", "weekly", "monthly", "yearly"] as const;
export const themes = ["light", "dark", "system"] as const;
const currencies = new Set(Intl.supportedValuesOf("currency"));
const currency = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .refine((value) => currencies.has(value));
const locale = z
  .string()
  .regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/)
  .max(35)
  .refine((value) => {
    try {
      return Intl.NumberFormat.supportedLocalesOf(value).length > 0;
    } catch {
      return false;
    }
  });
const theme = z.enum(themes);
const icon = z
  .string()
  .regex(/^[a-z0-9-]+$/i)
  .max(32);
const color = z.string().regex(/^#[0-9A-F]{6}$/i);

const accountFields = {
  name: label(40),
  type: z.enum(accountTypes),
  openingBalance,
};
const monthDay = z.number().int().min(1).max(31).nullish();
const categoryFields = {
  name: label(40),
  type: z.enum(categoryTypes),
  color,
  icon,
};
const entryFields = {
  type: z.enum(entryTypes),
  amount: positiveAmount,
  merchant,
  note,
  categoryId: optionalId,
  accountId: id,
  transferAccountId: optionalId,
};
const transactionFields = { ...entryFields, date: financeDate };
const manualSource = z.enum(["manual", "paste", "receipt"]).optional();
const importRow = z
  .object({
    type: z.enum(categoryTypes),
    amount: positiveAmount,
    merchant,
    note,
    categoryId: optionalId,
    accountId: id,
    date: financeDate,
    rowIndex: z.number().int().min(0).max(4999),
    allowDuplicate: z.boolean().optional(),
  })
  .strict();

const actions = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("transaction.create"),
      ...transactionFields,
      source: manualSource,
    })
    .strict(),
  z
    .object({
      action: z.literal("transaction.update"),
      ...transactionFields,
      id,
      rememberCategory: z.boolean().optional(),
    })
    .strict(),
  z.object({ action: z.literal("transaction.delete"), id }).strict(),
  z.object({ action: z.literal("transaction.approve"), id }).strict(),
  z
    .object({
      action: z.literal("transaction.approveMany"),
      ids: z.array(id).min(1).max(500),
    })
    .strict(),
  z
    .object({
      action: z.literal("transaction.import"),
      fileFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      rows: z.array(importRow).min(1).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal("account.save"),
      id: id.optional(),
      ...accountFields,
      statementDay: monthDay,
      dueDay: monthDay,
    })
    .strict(),
  z
    .object({
      action: z.literal("account.reconcile"),
      id,
      accountId: id,
      currency,
      date: financeDate,
      expected: z.number().int().safe(),
      actual: openingBalance,
      mode: z.enum(["adjust", "record"]),
    })
    .strict(),
  z.object({ action: z.literal("account.archive"), id }).strict(),
  z
    .object({
      action: z.literal("category.save"),
      id: id.optional(),
      ...categoryFields,
      parentId: optionalId,
    })
    .strict(),
  z.object({ action: z.literal("category.delete"), id }).strict(),
  z
    .object({
      action: z.literal("budget.save"),
      month: calendarMonth,
      categoryId: optionalId,
      limit: positiveAmount,
      rollover: z.boolean().optional(),
    })
    .strict(),
  z.object({ action: z.literal("budget.copy"), month: calendarMonth }).strict(),
  z.object({ action: z.literal("budget.delete"), id }).strict(),
  z
    .object({
      action: z.literal("goal.save"),
      id: id.optional(),
      name: label(60),
      target: positiveAmount,
      deadline: financeDate.nullish(),
      icon,
    })
    .strict(),
  z
    .object({
      action: z.literal("goal.fund"),
      id,
      amount: signedAmount,
      date: financeDate.optional(),
      accountId: optionalId,
    })
    .strict(),
  z.object({ action: z.literal("goal.link"), id, accountId: id }).strict(),
  z.object({ action: z.literal("goal.delete"), id }).strict(),
  z
    .object({
      action: z.literal("rule.save"),
      id: id.optional(),
      name: label(60),
      ...entryFields,
      frequency: z.enum(frequencies),
      startDate: financeDate,
      endDate: financeDate.nullish(),
      active: z.boolean().optional(),
      remindDays: z.number().int().min(0).max(30).optional(),
      autoConfirm: z.boolean().optional(),
    })
    .strict(),
  z.object({ action: z.literal("rule.delete"), id }).strict(),
  z
    .object({
      action: z.literal("categoryRule.save"),
      merchant: label(120),
      categoryId: id,
    })
    .strict(),
  z.object({ action: z.literal("categoryRule.delete"), id }).strict(),
  z.object({ action: z.literal("notification.read"), id }).strict(),
  z.object({ action: z.literal("notification.readAll") }).strict(),
  z
    .object({
      action: z.literal("settings.save"),
      name: label(80).optional(),
      incomePreference: z.enum(["student", "employee", "both"]).optional(),
      currency: currency.optional(),
      locale: locale.optional(),
      theme: theme.optional(),
      notificationsEnabled: z.boolean().optional(),
      autoBudget: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("onboarding.complete"),
      incomePreference: z.enum(["student", "employee", "both"]).optional(),
      currency,
      locale: locale.optional(),
      account: z.object(accountFields).strict(),
      monthlyBudget: positiveAmount.optional(),
      categories: z.array(z.object(categoryFields).strict()).max(25).optional(),
    })
    .strict(),
]);

export const financeActionSchema = actions.superRefine((operation, ctx) => {
  if (
    operation.action === "transaction.create" ||
    operation.action === "transaction.update" ||
    operation.action === "rule.save"
  ) {
    const transfer = operation.type === "transfer";
    if (
      (transfer &&
        (!operation.transferAccountId ||
          operation.accountId === operation.transferAccountId ||
          operation.categoryId)) ||
      (!transfer && operation.transferAccountId)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["transferAccountId"],
        message:
          "Choose two different accounts for transfers and use categories for income or expenses.",
      });
    }
  }
  if (
    operation.action === "rule.save" &&
    operation.endDate &&
    operation.endDate < operation.startDate
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: "The end date must be on or after the start date.",
    });
  }
  if (
    operation.action === "account.save" &&
    (operation.statementDay == null) !== (operation.dueDay == null)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["dueDay"],
      message: "Enter both the statement day and the due day.",
    });
  }
  if (operation.action === "transaction.import") {
    const identities = new Set(
      operation.rows.map((row) => `${row.accountId}:${row.rowIndex}`),
    );
    if (identities.size !== operation.rows.length) {
      ctx.addIssue({
        code: "custom",
        path: ["rows"],
        message: "Each statement row can appear only once in a batch.",
      });
    }
  }
});

export const reportSchema = z
  .object({
    format: z.enum(["csv", "pdf"]),
    from: financeDate.optional(),
    to: financeDate.optional(),
  })
  .strict()
  .refine((range) => !range.from || !range.to || range.from <= range.to);

export type FinanceAction = z.input<typeof financeActionSchema>;
export type AccountType = (typeof accountTypes)[number];
export type CategoryType = (typeof categoryTypes)[number];
export type EntryType = (typeof entryTypes)[number];
export type EntrySource = (typeof entrySources)[number];
export type Frequency = (typeof frequencies)[number];

export type FinanceAccount = {
  id: string;
  name: string;
  type: AccountType;
  openingBalance: number;
  reconciliations?: {
    actual: number;
    difference: number;
    adjustment: number;
    currency: string;
    createdAt: string;
  }[];
  balance: number;
  reserved: number;
  statementDay: number | null;
  dueDay: number | null;
  archivedAt: string | null;
};
export type FinanceCategory = {
  id: string;
  name: string;
  type: CategoryType;
  color: string;
  icon: string;
  parentId: string | null;
};
export type FinanceTransaction = {
  id: string;
  type: EntryType;
  amount: number;
  merchant: string | null;
  note: string | null;
  date: string;
  categoryId: string | null;
  accountId: string;
  transferAccountId: string | null;
  source: EntrySource;
  status: "confirmed" | "pending";
};
export type FinanceBudget = {
  id: string;
  month: string;
  categoryId: string | null;
  limit: number;
  rollover: boolean;
  effectiveLimit: number;
};
export type FinanceGoal = {
  id: string;
  name: string;
  target: number;
  deadline: string | null;
  icon: string;
  balance: number;
  wallets: { accountId: string | null; amount: number }[];
};
export type FinanceNotification = {
  id: string;
  kind: string;
  message: string;
  readAt: string | null;
  createdAt: string;
};
export type FinanceRule = Omit<
  FinanceTransaction,
  "date" | "source" | "status"
> & {
  name: string;
  frequency: Frequency;
  startDate: string;
  nextRunAt: string;
  endDate: string | null;
  active: boolean;
  remindDays: number;
  autoConfirm: boolean;
};
export type FinanceCategoryRule = {
  id: string;
  merchant: string;
  categoryId: string;
};
export type FinanceTransactionPage = {
  transactions: FinanceTransaction[];
  transactionCursor: string | null;
};

export type FinanceSnapshot = FinanceTransactionPage & {
  user: {
    id: string;
    name: string;
    email: string;
    currency: string;
    locale: string;
    theme: string;
    notificationsEnabled: boolean;
    autoBudget: boolean;
    incomePreference: string;
    onboarded: boolean;
    onboardedAt?: string | null;
  };
  accounts: FinanceAccount[];
  categories: FinanceCategory[];
  budgets: FinanceBudget[];
  goals: FinanceGoal[];
  notifications: FinanceNotification[];
  rules: FinanceRule[];
  categoryRules: FinanceCategoryRule[];
};
