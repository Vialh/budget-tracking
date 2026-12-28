"use client";

import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import {
  ArrowDownToLine,
  ArrowRightLeft,
  CalendarClock,
  Camera,
  ImageIcon,
  Check,
  Clipboard,
  ListFilter,
  Plus,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import {
  amountFactor,
  AmountInput,
  BadgeIcon,
  Card,
  dateLabel,
  Empty,
  Field,
  financeFile,
  FlowIcon,
  localDay,
  majorUnits,
  minorUnits,
  Modal,
  Toolbar,
  type Money,
  type Mutate,
  type Rule,
  type Snapshot,
  type Transaction,
} from "./ui";
import { parsePaymentText } from "@/lib/scan-text";
import { ImportSheet } from "./import";
import { balanceChanges } from "@/lib/finance/balance";
import {
  categoryFromHistory,
  detectRecurring,
  hasLookalike,
} from "@/lib/finance/patterns";
import { currencyFormatter } from "./ui";

const types = [
  ["expense", "Expense"],
  ["income", "Income"],
  ["transfer", "Transfer"],
] as const;
export type TransactionPreset = {
  type: Transaction["type"];
  amount: number;
  transferAccountId: string;
};
type QuickMode = "manual" | "paste" | "screenshot" | "receipt";
type QuickFields = {
  merchant: string;
  amount: string;
  date: string;
  note: string;
  accountId: string;
  categoryId: string;
  transferAccountId: string;
  remember: boolean;
};

function lastUsed(
  userId: string,
  type: Transaction["type"],
): { accountId?: string; categoryId?: string } {
  try {
    return JSON.parse(
      localStorage.getItem("budgetly.quick." + userId + "." + type) ?? "{}",
    );
  } catch {
    return {};
  }
}

function rememberLast(
  userId: string,
  type: Transaction["type"],
  accountId: string,
  categoryId?: string,
) {
  try {
    localStorage.setItem(
      "budgetly.quick." + userId + "." + type,
      JSON.stringify({ accountId, categoryId }),
    );
  } catch {}
}

async function compressReceipt(file: File) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 25 * 1024 * 1024
  ) {
    throw new Error("Choose a JPEG, PNG, or WebP image under 25 MB.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The image could not be prepared.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.82),
    );
    if (!blob || blob.size > 3 * 1024 * 1024)
      throw new Error("The receipt exceeds 3 MB after resizing.");
    return blob;
  } finally {
    bitmap.close();
  }
}

export function TransactionEditor({
  snapshot,
  mutate,
  onClose,
  transaction,
  preset,
}: {
  snapshot: Snapshot;
  mutate: Mutate;
  onClose: () => void;
  transaction?: Transaction;
  preset?: TransactionPreset;
}) {
  const [mode, setMode] = useState<QuickMode>("manual");
  const [type, setType] = useState<Transaction["type"]>(
    transaction?.type ?? preset?.type ?? "expense",
  );
  const [source, setSource] = useState<"manual" | "paste" | "receipt">(
    "manual",
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [parsed, setParsed] = useState(false);
  const [progress, setProgress] = useState("");
  const accounts = snapshot.accounts.filter(
    (account) => !account.archivedAt || account.id === transaction?.accountId,
  );
  const transferAccounts = snapshot.accounts.filter(
    (account) =>
      !account.archivedAt || account.id === transaction?.transferAccountId,
  );
  const categories = snapshot.categories.filter(
    (category) => category.type === type,
  );
  const currency = snapshot.user.currency;
  const factor = amountFactor(currency);
  const displayAccount = (id?: string | null) =>
    accounts.some((item) => item.id === id)
      ? (id ?? "")
      : (accounts[0]?.id ?? "");
  const displayCategory = (id?: string | null) =>
    categories.some((item) => item.id === id) ? (id ?? "") : "";
  const {
    register,
    handleSubmit,
    setValue,
    setFocus,
    control,
    reset,
    formState,
  } = useForm<QuickFields>({
    defaultValues: {
      merchant: transaction?.merchant ?? "",
      amount: majorUnits(transaction?.amount ?? preset?.amount, currency),
      date: transaction?.date.slice(0, 10) ?? localDay(),
      note: transaction?.note ?? "",
      accountId: displayAccount(
        preset
          ? accounts.find((item) => item.type !== "credit_card")?.id
          : transaction?.accountId,
      ),
      categoryId: displayCategory(transaction?.categoryId),
      transferAccountId:
        transaction?.transferAccountId ?? preset?.transferAccountId ?? "",
      remember: false,
    },
  });
  const accountId = useWatch({ control, name: "accountId" });
  const transferAccountId = useWatch({ control, name: "transferAccountId" });
  const amount = minorUnits(useWatch({ control, name: "amount" }), currency);
  const wallet = accounts.find((a) => a.id === accountId);
  const money = currencyFormatter(currency, snapshot.user.locale);
  const changes = balanceChanges(transaction, {
    accountId,
    type,
    amount,
    transferAccountId,
    status: transaction?.status,
  });
  const short =
    amount > 0
      ? snapshot.accounts.find((a) => {
          const delta = changes.get(a.id) ?? 0;
          return a.type !== "credit_card" && delta < 0 && a.balance + delta < 0;
        })
      : undefined;
  const entryDate = useWatch({ control, name: "date" });
  const possibleDuplicate =
    parsed &&
    snapshot.transactions.some(
      (entry) =>
        entry.accountId === accountId &&
        entry.amount === amount &&
        entry.type === type &&
        entry.date.slice(0, 10) === entryDate,
    );
  const categoryId = useWatch({ control, name: "categoryId" });
  const merchant = useWatch({ control, name: "merchant" });
  // Fill the category from past entries until the user picks one.
  const [pickedCategory, setPickedCategory] = useState(false);
  const suggestCategory = (name: string, entryType: Transaction["type"]) =>
    categoryFromHistory(
      name,
      entryType,
      snapshot.transactions,
      snapshot.categoryRules,
      snapshot.categories,
    );
  function chooseCategory(id: string) {
    setPickedCategory(true);
    setValue("categoryId", id);
  }
  function fillCategory(name: string) {
    if (transaction || pickedCategory) return;
    const suggestion = suggestCategory(name, type);
    if (suggestion) setValue("categoryId", suggestion);
  }
  useEffect(() => {
    if (transaction || preset) return;
    const previous = lastUsed(snapshot.user.id, "expense");
    const previousAccount = accounts.find(
      (account) => account.id === previous.accountId,
    );
    if (previousAccount) setValue("accountId", previousAccount.id);
    if (
      snapshot.categories.some(
        (category) =>
          category.id === previous.categoryId && category.type === "expense",
      )
    ) {
      setValue("categoryId", previous.categoryId ?? "");
    }
    // The fields are initialized once per editor instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (mode !== "manual") return;
    const timer = window.setTimeout(() => setFocus("amount"), 60);
    return () => window.clearTimeout(timer);
  }, [mode, setFocus]);

  function changeType(value: Transaction["type"]) {
    setType(value);
    setPickedCategory(false);
    const previous = lastUsed(snapshot.user.id, value).categoryId;
    const match = snapshot.categories.find(
      (category) => category.type === value && category.id === previous,
    );
    const defaultName =
      snapshot.user.incomePreference === "student" ? "Allowance" : "Salary";
    const preferred =
      value === "income"
        ? snapshot.categories.find(
            (c) => c.type === "income" && c.name === defaultName,
          )
        : undefined;
    setValue(
      "categoryId",
      suggestCategory(merchant ?? "", value) ??
        preferred?.id ??
        match?.id ??
        "",
    );
  }

  async function save(values: QuickFields) {
    if (short) return;
    setError("");
    const data = {
      type,
      amount: minorUnits(values.amount, currency),
      date: values.date,
      accountId: values.accountId,
      categoryId:
        type !== "transfer" ? values.categoryId || undefined : undefined,
      transferAccountId:
        type === "transfer" ? values.transferAccountId : undefined,
      merchant: values.merchant.trim() || undefined,
      note: values.note.trim() || undefined,
    };
    try {
      await mutate(
        transaction
          ? {
              action: "transaction.update",
              id: transaction.id,
              ...data,
              rememberCategory: values.remember,
            }
          : { action: "transaction.create", ...data, source },
      );
      rememberLast(snapshot.user.id, type, data.accountId, data.categoryId);
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not save the transaction.",
      );
    }
  }

  function chooseFile(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    if (!input.files?.length) return;
    const other = input.form?.elements.namedItem(
      input.name === "photo" ? "receipt" : "photo",
    );
    if (other instanceof HTMLInputElement) other.value = "";
    setError("");
  }

  async function parse(data: FormData) {
    if (busy) return;
    setBusy(true);
    setError("");
    setProgress("");
    try {
      let result;
      if (mode === "paste") {
        result = parsePaymentText(String(data.get("text") ?? ""), currency);
      } else {
        const uploaded = data.get("receipt");
        const file =
          uploaded instanceof File && uploaded.size
            ? uploaded
            : data.get("photo");
        if (!(file instanceof File) || !file.size)
          throw new Error("Choose an image first.");
        setProgress("Preparing image…");
        const compressed = await compressReceipt(file);
        const { scanImage } = await import("@/lib/scan-image");
        result = await scanImage(
          compressed,
          currency,
          mode === "receipt",
          setProgress,
        ).catch(() => null);
      }
      if (!result)
        throw new Error(
          "No clear payment total found. Try a closer crop showing the total, or enter the details manually.",
        );
      const parsedType = result.type;
      const suggested = snapshot.categories.find(
        (category) =>
          category.type === parsedType &&
          category.name.toLowerCase() ===
            result.suggestedCategory?.toLowerCase(),
      );
      const matching = accounts.filter(
        (a) => a.name.toLowerCase() === result.wallet?.toLowerCase(),
      );
      setType(parsedType);
      setPickedCategory(false);
      reset({
        amount: majorUnits(result.amount, currency),
        merchant: result.merchant,
        date: result.date || localDay(),
        accountId: matching.length === 1 ? matching[0].id : accountId,
        categoryId:
          suggestCategory(result.merchant, parsedType) ?? suggested?.id ?? "",
        note: "",
        transferAccountId: "",
        remember: false,
      });
      setSource(mode === "paste" ? "paste" : "receipt");
      setParsed(true);
      setMode("manual");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not read the transaction.",
      );
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  async function remove() {
    setBusy(true);
    setError("");
    try {
      if (transaction)
        await mutate({ action: "transaction.delete", id: transaction.id });
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not delete the transaction.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={transaction ? "Edit transaction" : "Quick add"}
      description={
        transaction ? undefined : "Record a transaction in a few seconds."
      }
      onClose={onClose}
    >
      {!transaction && (
        <div className="bd-mode-tabs" aria-label="Entry method">
          {(
            [
              ["manual", Plus, "Quick Add"],
              ["screenshot", ImageIcon, "Screenshot"],
              ["receipt", Camera, "Scan receipt"],
              ["paste", Clipboard, "Paste text"],
            ] as const
          ).map(([key, Icon, label]) => (
            <button
              type="button"
              key={key}
              disabled={busy}
              aria-pressed={mode === key}
              onClick={() => {
                setMode(key);
                setError("");
              }}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
      )}
      {mode !== "manual" ? (
        <Toolbar
          key={mode}
          onSubmit={parse}
          busy={busy}
          busyLabel={progress || "Reading…"}
          error={error}
          submit={
            mode === "paste"
              ? "Read transaction"
              : mode === "screenshot"
                ? "Read screenshot"
                : "Read receipt"
          }
        >
          {mode === "paste" ? (
            <Field label="Bank message or notification">
              <textarea
                name="text"
                required
                maxLength={2000}
                rows={5}
                disabled={busy}
                placeholder="You paid PHP 250.00 to Jollibee"
              />
            </Field>
          ) : (
            <>
              <p className="bd-form-note">
                {mode === "screenshot"
                  ? "Choose a payment confirmation showing the amount and recipient. Crop out private details first."
                  : "Photograph the full receipt in bright light. Keep the store name and total visible."}
              </p>
              <div className="bd-form-grid">
                {mode === "receipt" && (
                  <Field label="Take a photo">
                    <input
                      type="file"
                      name="photo"
                      disabled={busy}
                      accept="image/*"
                      capture="environment"
                      onChange={chooseFile}
                    />
                  </Field>
                )}
                <Field
                  label={
                    mode === "screenshot"
                      ? "Upload payment screenshot"
                      : "Choose receipt image"
                  }
                >
                  <input
                    type="file"
                    name="receipt"
                    disabled={busy}
                    accept="image/jpeg,image/png,image/webp"
                    onChange={chooseFile}
                  />
                </Field>
              </div>
            </>
          )}
          <p className="bd-form-note">
            Read on this device. Only the transaction details you save go to
            Budgetly.
            {mode !== "paste" &&
              " The first scan downloads about 9 MB of scanner files."}
          </p>
          <button
            type="button"
            className="bd-text-action"
            disabled={busy}
            onClick={() => {
              setMode("manual");
              setError("");
            }}
          >
            Enter details manually
          </button>
        </Toolbar>
      ) : (
        <form className="bd-form" onSubmit={handleSubmit(save)}>
          {parsed && (
            <div className="bd-alert">
              <Check size={18} />
              <span>
                {possibleDuplicate
                  ? "Possible duplicate. A transaction with this wallet, date and amount already exists. Check it before saving."
                  : "Check the amount, date, wallet and transaction type before saving. Missing dates default to today."}
              </span>
            </div>
          )}
          <div className="bd-tabs bd-tabs-full" aria-label="Transaction type">
            {types.map(([value, label]) => (
              <button
                type="button"
                aria-pressed={type === value}
                key={value}
                onClick={() => changeType(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <Field label={"Amount (" + currency + ")"}>
            <input
              className="bd-amount-input"
              type="number"
              inputMode="decimal"
              step={1 / factor}
              min={1 / factor}
              placeholder="0.00"
              required
              {...register("amount", { required: true, min: 1 / factor })}
              aria-invalid={!!short}
            />
          </Field>
          {wallet && wallet.type !== "credit_card" && (
            <p className="bd-form-note" aria-live="polite">
              {wallet.name} balance {money(wallet.balance)}
              {amount > 0 && !short && transaction?.status !== "pending" && (
                <>
                  {" "}
                  · After saving{" "}
                  {money(wallet.balance + (changes.get(wallet.id) ?? 0))}
                </>
              )}
            </p>
          )}
          {wallet &&
            !short &&
            amount > 0 &&
            (changes.get(wallet.id) ?? 0) < 0 &&
            wallet.reserved > 0 &&
            wallet.balance + (changes.get(wallet.id) ?? 0) <
              wallet.reserved && (
              <p className="bd-form-note" role="status">
                This uses money set aside for your savings goals in{" "}
                {wallet.name}.
              </p>
            )}
          {short && (
            <p className="bd-error" role="alert">
              Insufficient funds in {short.name}. This change would leave you{" "}
              {money(-short.balance - (changes.get(short.id) ?? 0))} short.
            </p>
          )}
          <div className="bd-form-grid">
            <Field label={type === "transfer" ? "From account" : "Account"}>
              <select required {...register("accountId", { required: true })}>
                <option value="">Choose account</option>
                {accounts.map((account) => (
                  <option value={account.id} key={account.id}>
                    {account.name}
                    {account.archivedAt ? " (archived)" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Date">
              <input
                type="date"
                required
                {...register("date", { required: true })}
              />
            </Field>
          </div>
          {type === "transfer" ? (
            <Field label="To account">
              <select
                required
                {...register("transferAccountId", {
                  required: type === "transfer",
                })}
              >
                <option value="">Choose account</option>
                {transferAccounts
                  .filter((account) => account.id !== accountId)
                  .map((account) => (
                    <option value={account.id} key={account.id}>
                      {account.name}
                      {account.archivedAt ? " (archived)" : ""}
                    </option>
                  ))}
              </select>
            </Field>
          ) : (
            <div className="bd-field">
              <span>Category</span>
              <div className="bd-chip-list">
                <button
                  type="button"
                  aria-pressed={!categoryId}
                  onClick={() => chooseCategory("")}
                >
                  Uncategorized
                </button>
                {categories.map((category) => (
                  <button
                    type="button"
                    aria-pressed={categoryId === category.id}
                    onClick={() => chooseCategory(category.id)}
                    key={category.id}
                  >
                    <i style={{ backgroundColor: category.color }} />
                    {category.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="bd-form-grid">
            <Field
              label={
                type === "transfer" ? "Label (optional)" : "Merchant (optional)"
              }
            >
              <input
                placeholder={
                  type === "transfer" ? "Transfer" : "e.g. Corner market"
                }
                maxLength={120}
                {...register("merchant", {
                  onChange: (event) => fillCategory(event.target.value),
                })}
              />
            </Field>
            <Field label="Note (optional)">
              <input maxLength={500} {...register("note")} />
            </Field>
          </div>
          {transaction &&
            categoryId &&
            merchant?.trim() &&
            categoryId !== transaction.categoryId && (
              <label className="bd-checkbox">
                <input type="checkbox" {...register("remember")} />
                Always use this category for {merchant.trim()}
              </label>
            )}
          {!accounts.length && (
            <p className="bd-error">
              Create an account in Profile before adding transactions.
            </p>
          )}
          {error && (
            <p className="bd-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="bd-button bd-primary bd-submit"
            disabled={
              formState.isSubmitting || busy || !accounts.length || !!short
            }
          >
            {formState.isSubmitting ? "Saving…" : "Save transaction"}
          </button>
          {transaction &&
            (!confirmDelete ? (
              <button
                type="button"
                className="bd-text-action bd-danger"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={15} />
                Delete transaction
              </button>
            ) : (
              <div className="bd-confirm">
                <span>Delete this transaction?</span>
                <button
                  type="button"
                  className="bd-button bd-danger-button"
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  Delete
                </button>
                <button
                  type="button"
                  className="bd-button bd-secondary"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </div>
            ))}
        </form>
      )}
    </Modal>
  );
}

export function TransactionRows({
  transactions,
  snapshot,
  money,
  onEdit,
  onApprove,
}: {
  transactions: Transaction[];
  snapshot: Snapshot;
  money: Money;
  onEdit: (transaction: Transaction) => void;
  onApprove?: (transaction: Transaction) => void;
}) {
  const [openRow, setOpenRow] = useState<string | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const ignoreClickUntil = useRef(0);
  return (
    <div className="bd-list">
      {transactions.map((item) => {
        const category = snapshot.categories.find(
          (entry) => entry.id === item.categoryId,
        );
        const account = snapshot.accounts.find(
          (entry) => entry.id === item.accountId,
        );
        const subtitle =
          item.type === "transfer"
            ? "Transfer"
            : (category?.name ?? "Uncategorized");
        return (
          <div
            key={item.id}
            className="bd-transaction-wrap"
            data-revealed={openRow === item.id || undefined}
            onTouchStart={(event) => {
              touch.current = {
                x: event.touches[0].clientX,
                y: event.touches[0].clientY,
              };
            }}
            onTouchEnd={(event) => {
              if (!touch.current) return;
              const dx = event.changedTouches[0].clientX - touch.current.x;
              const dy = event.changedTouches[0].clientY - touch.current.y;
              touch.current = null;
              if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5)
                return;
              ignoreClickUntil.current = Date.now() + 250;
              setOpenRow(dx < 0 ? item.id : null);
            }}
          >
            <button
              type="button"
              className="bd-transaction-row"
              onClick={() => {
                if (Date.now() >= ignoreClickUntil.current) {
                  setOpenRow(null);
                  onEdit(item);
                }
              }}
            >
              {category ? (
                <BadgeIcon icon={category.icon} color={category.color} />
              ) : (
                <span className="bd-stat-icon kind-purple">
                  <FlowIcon type={item.type} />
                </span>
              )}
              <span className="bd-transaction-name">
                <strong>{item.merchant || item.note || subtitle}</strong>
                <small>
                  {subtitle}
                  {account && " · " + account.name}
                </small>
              </span>
              <span className="bd-transaction-amount">
                <strong
                  className={
                    item.type === "income"
                      ? "bd-income"
                      : item.type === "expense"
                        ? "bd-expense"
                        : ""
                  }
                >
                  {item.type === "income"
                    ? "+"
                    : item.type === "expense"
                      ? "−"
                      : ""}
                  {money(item.amount)}
                </strong>
                <small>
                  {dateLabel(item.date, undefined, snapshot.user.locale)}
                </small>
              </span>
            </button>
            {openRow === item.id && (
              <button
                type="button"
                className="bd-button bd-secondary bd-swipe-edit"
                onClick={() => {
                  setOpenRow(null);
                  onEdit(item);
                }}
              >
                Edit
              </button>
            )}
            {item.status === "pending" && onApprove && (
              <button
                type="button"
                className="bd-icon-button bd-approve"
                onClick={() => onApprove(item)}
                title="Approve transaction"
                aria-label={"Approve " + (item.merchant || "transaction")}
              >
                <Check size={17} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RuleEditor({
  snapshot,
  money,
  mutate,
  onClose,
  rule,
  transaction,
  frequency,
  nextDate,
}: {
  snapshot: Snapshot;
  money: Money;
  mutate: Mutate;
  onClose: () => void;
  rule?: Rule;
  transaction?: Transaction;
  frequency?: Rule["frequency"];
  nextDate?: string;
}) {
  const [type, setType] = useState<Transaction["type"]>(
    rule?.type ?? transaction?.type ?? "expense",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const accounts = snapshot.accounts.filter((account) => !account.archivedAt);
  async function save(data: FormData) {
    const get = (key: string) => String(data.get(key) ?? "").trim();
    setError("");
    setBusy(true);
    try {
      await mutate({
        action: "rule.save",
        id: rule?.id,
        type,
        name: get("name"),
        merchant: get("merchant") || undefined,
        note: get("note") || undefined,
        amount: minorUnits(data.get("amount"), snapshot.user.currency),
        frequency: get("frequency") as Rule["frequency"],
        accountId: get("accountId"),
        categoryId: get("categoryId") || undefined,
        transferAccountId: get("transferAccountId") || undefined,
        startDate: get("startDate"),
        endDate: get("endDate") || undefined,
        remindDays: Number(get("remindDays")),
        active: data.has("active"),
        autoConfirm: data.has("autoConfirm"),
      });
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not save the rule.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        rule ? "Edit recurring transaction" : "Set up recurring transaction"
      }
      description="Choose when Budgetly should create this transaction."
      onClose={onClose}
    >
      <Toolbar onSubmit={save} busy={busy} error={error} submit="Save schedule">
        <Field label="Schedule name">
          <input
            name="name"
            defaultValue={rule?.name ?? transaction?.merchant ?? ""}
            maxLength={60}
            required
          />
        </Field>
        <div className="bd-form-grid">
          <Field label="Type">
            <select
              value={type}
              onChange={(event) =>
                setType(event.target.value as Transaction["type"])
              }
            >
              {types.map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={"Amount (" + snapshot.user.currency + ")"}>
            <AmountInput
              currency={snapshot.user.currency}
              value={rule?.amount ?? transaction?.amount}
            />
          </Field>
        </div>
        <div className="bd-form-grid">
          <Field label="Account">
            <select
              name="accountId"
              defaultValue={rule?.accountId ?? transaction?.accountId}
              required
            >
              {accounts.map((account) => (
                <option value={account.id} key={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </Field>
          {type === "transfer" ? (
            <Field label="To account">
              <select
                name="transferAccountId"
                defaultValue={rule?.transferAccountId ?? ""}
                required
              >
                <option value="">Choose account</option>
                {accounts.map((account) => (
                  <option value={account.id} key={account.id}>
                    {account.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Category">
              <select
                name="categoryId"
                defaultValue={rule?.categoryId ?? transaction?.categoryId ?? ""}
              >
                <option value="">Uncategorized</option>
                {snapshot.categories
                  .filter((category) => category.type === type)
                  .map((category) => (
                    <option value={category.id} key={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
            </Field>
          )}
        </div>
        <div className="bd-form-grid">
          <Field label="Merchant (optional)">
            <input
              name="merchant"
              maxLength={120}
              defaultValue={rule?.merchant ?? transaction?.merchant ?? ""}
            />
          </Field>
          <Field label="Note (optional)">
            <input
              name="note"
              maxLength={500}
              defaultValue={rule?.note ?? transaction?.note ?? ""}
            />
          </Field>
        </div>
        <div className="bd-form-grid">
          <Field label="Frequency">
            <select
              name="frequency"
              defaultValue={rule?.frequency ?? frequency ?? "monthly"}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </Field>
          <Field label="Reminder (days before)">
            <input
              type="number"
              min={0}
              max={30}
              name="remindDays"
              defaultValue={rule?.remindDays ?? 3}
              required
            />
          </Field>
        </div>
        <div className="bd-form-grid">
          <Field label="Start">
            <input
              name="startDate"
              type="date"
              defaultValue={
                rule?.startDate.slice(0, 10) || nextDate || localDay()
              }
              required
            />
          </Field>
          <Field label="End (optional)">
            <input
              name="endDate"
              type="date"
              defaultValue={rule?.endDate?.slice(0, 10) ?? ""}
            />
          </Field>
        </div>
        <label className="bd-checkbox">
          <input
            type="checkbox"
            name="active"
            defaultChecked={rule?.active ?? true}
          />
          Active schedule
        </label>
        <label className="bd-checkbox">
          <input
            type="checkbox"
            name="autoConfirm"
            defaultChecked={rule?.autoConfirm ?? false}
          />
          Record automatically without review
        </label>
        <p className="bd-form-note">
          Possible duplicates and payments your wallet can&apos;t cover still
          wait for review.
        </p>
      </Toolbar>
      {rule && (
        <div className="bd-confirm">
          {confirmDelete ? (
            <>
              <span>
                Delete {rule.name} ({money(rule.amount)})?
              </span>
              <button
                type="button"
                className="bd-button bd-danger-button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await mutate({ action: "rule.delete", id: rule.id });
                    onClose();
                  } catch (reason) {
                    setError(
                      reason instanceof Error
                        ? reason.message
                        : "Could not delete the rule.",
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Delete
              </button>
              <button
                type="button"
                className="bd-button bd-secondary"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              className="bd-text-action bd-danger"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={15} />
              Delete schedule
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

export function Transactions({
  snapshot,
  money,
  mutate,
  refresh,
  onAdd,
  onEdit,
}: {
  snapshot: Snapshot;
  money: Money;
  mutate: Mutate;
  refresh: () => Promise<void>;
  onAdd: () => void;
  onEdit: (transaction: Transaction) => void;
}) {
  type Tab =
    "all" | "income" | "expense" | "transfer" | "pending" | "recurring";
  const [tab, setTab] = useState<Tab>(() => {
    const view =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("view")
        : null;
    return view === "recurring" || view === "pending" ? view : "all";
  });
  const [query, setQuery] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filters, setFilters] = useState({
    from: "",
    to: "",
    categoryId: "",
    accountId: "",
    minimum: "",
    maximum: "",
  });
  const [importOpen, setImportOpen] = useState(false);
  const [ruleEditor, setRuleEditor] = useState<{
    rule?: Rule;
    transaction?: Transaction;
    frequency?: Rule["frequency"];
    nextDate?: string;
  } | null>(null);
  const [issue, setIssue] = useState("");
  const [approving, setApproving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const pending = snapshot.transactions.filter(
    (item) => item.status === "pending",
  ).length;
  const filtered = snapshot.transactions.filter((item) => {
    if (
      tab === "pending"
        ? item.status !== "pending"
        : tab !== "all" && item.type !== tab
    )
      return false;
    const lookup = [
      item.merchant,
      item.note,
      snapshot.categories.find((category) => category.id === item.categoryId)
        ?.name,
      snapshot.accounts.find((account) => account.id === item.accountId)?.name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (!lookup.includes(query.trim().toLowerCase())) return false;
    const date = item.date.slice(0, 10);
    return (
      (!filters.from || date >= filters.from) &&
      (!filters.to || date <= filters.to) &&
      (!filters.categoryId || item.categoryId === filters.categoryId) &&
      (!filters.accountId || item.accountId === filters.accountId) &&
      (!filters.minimum ||
        item.amount >= minorUnits(filters.minimum, snapshot.user.currency)) &&
      (!filters.maximum ||
        item.amount <= minorUnits(filters.maximum, snapshot.user.currency))
    );
  });
  const grouped = new Map<string, Transaction[]>();
  for (const item of filtered) {
    const day = item.date.slice(0, 10);
    const group = grouped.get(day) ?? [];
    group.push(item);
    grouped.set(day, group);
  }
  const candidates =
    tab === "recurring"
      ? detectRecurring(snapshot.transactions, snapshot.rules, localDay())
      : [];
  // Held phone alerts always need a person. Imported and scheduled entries can
  // be approved together unless they resemble something already recorded.
  const clear =
    tab === "pending"
      ? filtered
          .filter(
            (item) =>
              (item.source === "csv" || item.source === "recurring") &&
              !hasLookalike(item, snapshot.transactions),
          )
          .slice(0, 500)
      : [];
  async function approveClear() {
    setIssue("");
    setApproving(true);
    try {
      await mutate({
        action: "transaction.approveMany",
        ids: clear.map((item) => item.id),
      });
    } catch (reason) {
      setIssue(
        reason instanceof Error
          ? reason.message
          : "Could not approve the transactions.",
      );
    } finally {
      setApproving(false);
    }
  }

  return (
    <>
      <div className="bd-heading">
        <div>
          <h1>Transactions</h1>
          <p>Track your income, expenses, and transfers.</p>
        </div>
        <div className="bd-heading-actions">
          <button
            type="button"
            className="bd-button bd-secondary"
            onClick={() => setImportOpen(true)}
          >
            <Upload size={16} />
            Import CSV
          </button>
          <button
            type="button"
            className="bd-button bd-primary"
            onClick={onAdd}
          >
            <Plus size={16} />
            Add transaction
          </button>
        </div>
      </div>
      <div className="bd-tabs bd-tabs-scroll" aria-label="Transaction views">
        {(
          [
            ["all", "All"],
            ["income", "Income"],
            ["expense", "Expenses"],
            ["transfer", "Transfers"],
            ["pending", "Needs review"],
            ["recurring", "Recurring"],
          ] as const
        ).map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
            {key === "pending" && pending > 0 && " (" + pending + ")"}
          </button>
        ))}
      </div>
      {issue && (
        <p className="bd-error" role="alert">
          {issue}
        </p>
      )}
      {tab === "recurring" ? (
        <>
          <Card
            title="Recurring transactions"
            subtitle="Automatic transactions and bill reminders."
            action={
              <button
                type="button"
                className="bd-button bd-primary"
                onClick={() => setRuleEditor({})}
              >
                <Plus size={16} />
                Add schedule
              </button>
            }
          >
            {snapshot.rules.length ? (
              <div className="bd-list">
                {snapshot.rules.map((rule) => (
                  <button
                    type="button"
                    className="bd-transaction-row"
                    key={rule.id}
                    onClick={() => setRuleEditor({ rule })}
                  >
                    <span className="bd-stat-icon kind-purple">
                      <CalendarClock size={18} />
                    </span>
                    <span className="bd-transaction-name">
                      <strong>{rule.name}</strong>
                      <small>
                        {rule.frequency} ·{" "}
                        {rule.active
                          ? "Next " +
                            dateLabel(
                              rule.nextRunAt,
                              undefined,
                              snapshot.user.locale,
                            )
                          : "Paused"}
                        {rule.active && rule.autoConfirm && " · Automatic"}
                      </small>
                    </span>
                    <span className="bd-transaction-amount">
                      <strong>{money(rule.amount)}</strong>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <Empty
                title="No recurring transactions"
                icon={<CalendarClock size={21} />}
                detail="Set up bills or regular income once."
              />
            )}
          </Card>
          {candidates.length > 0 && (
            <Card
              title="Repeating payments"
              subtitle="Found in your history. Create a schedule to track them."
            >
              <div className="bd-list">
                {candidates.map(
                  ({ transaction: item, frequency, nextDate }) => (
                    <div className="bd-list-row" key={item.id}>
                      <BadgeIcon icon="repeat" />
                      <div>
                        <strong>{item.merchant}</strong>
                        <small>
                          {money(item.amount)} · {frequency} ·{" "}
                          {item.type === "income" ? "Expected" : "Due"}{" "}
                          {dateLabel(nextDate, undefined, snapshot.user.locale)}
                        </small>
                      </div>
                      <button
                        className="bd-button bd-secondary"
                        type="button"
                        onClick={() =>
                          setRuleEditor({
                            transaction: item,
                            frequency,
                            nextDate,
                          })
                        }
                      >
                        Create schedule
                      </button>
                    </div>
                  ),
                )}
              </div>
            </Card>
          )}
        </>
      ) : (
        <Card
          title={tab === "pending" ? "Needs review" : "Activity"}
          subtitle={
            tab === "pending"
              ? "Review and approve imported and automatic transactions."
              : undefined
          }
          action={
            <button
              type="button"
              className="bd-icon-button"
              aria-label="Download CSV"
              title="Download CSV"
              disabled={exporting}
              onClick={async () => {
                setIssue("");
                setExporting(true);
                try {
                  await financeFile("csv");
                } catch (reason) {
                  setIssue(
                    reason instanceof Error
                      ? reason.message
                      : "Could not export transactions.",
                  );
                } finally {
                  setExporting(false);
                }
              }}
            >
              <ArrowDownToLine size={18} />
            </button>
          }
        >
          <div className="bd-search-line">
            <label className="bd-search">
              <Search size={17} />
              <input
                type="search"
                value={query}
                placeholder="Search transactions"
                aria-label="Search transactions"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="bd-button bd-secondary"
              aria-expanded={filterOpen}
              onClick={() => setFilterOpen(!filterOpen)}
            >
              <ListFilter size={16} />
              Filters
            </button>
          </div>
          {filterOpen && (
            <div className="bd-filters">
              <Field label="From">
                <input
                  type="date"
                  value={filters.from}
                  onChange={(event) =>
                    setFilters({ ...filters, from: event.target.value })
                  }
                />
              </Field>
              <Field label="To">
                <input
                  type="date"
                  value={filters.to}
                  onChange={(event) =>
                    setFilters({ ...filters, to: event.target.value })
                  }
                />
              </Field>
              <Field label="Category">
                <select
                  value={filters.categoryId}
                  onChange={(event) =>
                    setFilters({ ...filters, categoryId: event.target.value })
                  }
                >
                  <option value="">All categories</option>
                  {snapshot.categories.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Account">
                <select
                  value={filters.accountId}
                  onChange={(event) =>
                    setFilters({ ...filters, accountId: event.target.value })
                  }
                >
                  <option value="">All accounts</option>
                  {snapshot.accounts.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Minimum amount">
                <input
                  type="number"
                  inputMode="decimal"
                  value={filters.minimum}
                  onChange={(event) =>
                    setFilters({ ...filters, minimum: event.target.value })
                  }
                />
              </Field>
              <Field label="Maximum amount">
                <input
                  type="number"
                  inputMode="decimal"
                  value={filters.maximum}
                  onChange={(event) =>
                    setFilters({ ...filters, maximum: event.target.value })
                  }
                />
              </Field>
            </div>
          )}
          {clear.length > 1 && (
            <div className="bd-bulk">
              <span>
                {clear.length} imported or scheduled entries have no likely
                duplicate.
              </span>
              <button
                type="button"
                className="bd-button bd-primary"
                disabled={approving}
                onClick={() => void approveClear()}
              >
                <Check size={16} />
                {approving ? "Approving…" : "Approve " + clear.length}
              </button>
            </div>
          )}
          {grouped.size ? (
            Array.from(grouped, ([day, transactions]) => (
              <div className="bd-date-group" key={day}>
                <h3>
                  {day === localDay()
                    ? "Today"
                    : dateLabel(
                        day,
                        {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        },
                        snapshot.user.locale,
                      )}
                </h3>
                <TransactionRows
                  transactions={transactions}
                  snapshot={snapshot}
                  money={money}
                  onEdit={onEdit}
                  onApprove={
                    tab === "pending" || tab === "all"
                      ? async (transaction) => {
                          setIssue("");
                          try {
                            await mutate({
                              action: "transaction.approve",
                              id: transaction.id,
                            });
                          } catch (reason) {
                            setIssue(
                              reason instanceof Error
                                ? reason.message
                                : "Could not approve the transaction.",
                            );
                          }
                        }
                      : undefined
                  }
                />
              </div>
            ))
          ) : (
            <Empty
              icon={<ArrowRightLeft size={22} />}
              title={
                tab === "pending"
                  ? "You’re all caught up"
                  : "No matching transactions"
              }
              detail={
                tab === "pending"
                  ? "Transactions requiring approval will appear here."
                  : "Adjust your filters or add a transaction."
              }
            />
          )}
        </Card>
      )}
      {importOpen && (
        <ImportSheet
          snapshot={snapshot}
          money={money}
          mutate={mutate}
          refresh={refresh}
          onClose={() => setImportOpen(false)}
        />
      )}
      {ruleEditor && (
        <RuleEditor
          snapshot={snapshot}
          money={money}
          mutate={mutate}
          onClose={() => setRuleEditor(null)}
          {...ruleEditor}
        />
      )}
    </>
  );
}
