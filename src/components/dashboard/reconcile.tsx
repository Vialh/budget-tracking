"use client";
import { useState } from "react";
import { Scale } from "lucide-react";
import {
  amountFactor,
  currencyFormatter,
  Field,
  localDay,
  minorUnits,
  Modal,
  type Account,
  type Mutate,
  type Snapshot,
} from "./ui";

type Props = { account: Account; user: Snapshot["user"]; mutate: Mutate };

export function ReconcileBalance({ account, user, mutate }: Props) {
  const [opened, setOpened] = useState<Account | null>(null);
  return (
    <>
      <button
        type="button"
        className="bd-text-action bd-reconcile"
        aria-label={"Reconcile balance for " + account.name}
        onClick={() => setOpened(account)}
      >
        <Scale size={14} aria-hidden />
        Reconcile balance
      </button>
      {opened && (
        <BalanceDialog
          account={opened}
          user={user}
          mutate={mutate}
          close={() => setOpened(null)}
        />
      )}
    </>
  );
}

function BalanceDialog({
  account,
  user,
  mutate,
  close,
}: Props & { close: () => void }) {
  const [value, setValue] = useState("");
  const [mode, setMode] = useState<"record" | "adjust">("adjust");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const { currency, locale } = user;
  const money = currencyFormatter(currency, locale);
  const factor = amountFactor(currency);
  const isCard = account.type === "credit_card";
  const actual = minorUnits(value, currency);
  const difference = actual - account.balance;
  const valid =
    value !== "" &&
    Number.isSafeInteger(actual) &&
    Math.abs(actual) <= 1e9 &&
    (isCard || actual >= 0) &&
    Math.abs(difference) <= 1e9;
  const kind = difference > 0 ? "income" : "expense";
  const amount = money(Math.abs(difference));
  async function save() {
    if (!valid || !difference || busy) return;
    setBusy(true);
    setError("");
    try {
      await mutate({
        action: "account.reconcile",
        accountId: account.id,
        id: requestId,
        currency,
        expected: account.balance,
        actual,
        mode,
        date: localDay(),
      });
      close();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to reconcile. Try again.",
      );
      setBusy(false);
    }
  }
  return (
    <Modal title="Reconcile balance" onClose={busy ? undefined : close}>
      <form
        className="bd-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="bd-reconcile-summary">
          <span>{account.name} · Budgetly balance</span>
          <strong>{money(account.balance)}</strong>
        </div>
        <Field label={"Actual balance (" + currency + ")"}>
          <input
            type="number"
            required
            inputMode={isCard ? "text" : "decimal"}
            step={1 / factor}
            min={isCard ? -1e9 / factor : 0}
            max={1e9 / factor}
            placeholder="0.00"
            value={value}
            disabled={busy}
            onChange={(e) => {
              setValue(e.target.value);
              setError("");
            }}
          />
        </Field>
        <p className="bd-form-note">
          {isCard ? "Enter the amount owed as a negative balance. " : ""}Check
          pending transactions before saving. Only confirmed payments count
          toward your balance.
        </p>
        <div aria-live="polite">
          {value !== "" &&
            (!valid ? (
              <p className="bd-error">
                Check the balance and transaction limit.
              </p>
            ) : !difference ? (
              <p className="bd-alert">
                Your balances match. No changes needed.
              </p>
            ) : (
              <div className="bd-alert">
                {account.name} has {amount} {difference > 0 ? "more" : "less"}{" "}
                than Budgetly shows.
              </div>
            ))}
        </div>
        {valid && difference !== 0 && (
          <>
            <Field label="How should Budgetly handle the difference?">
              <select
                value={mode}
                disabled={busy}
                onChange={(e) =>
                  setMode(e.target.value === "record" ? "record" : "adjust")
                }
              >
                <option value="adjust">Adjust balance only</option>
                <option value="record">Record missing {kind}</option>
              </select>
            </Field>
            <p className="bd-form-note">
              {mode === "record"
                ? "Adds " +
                  amount +
                  " to today’s " +
                  kind +
                  " transactions. You can edit the category later."
                : "Keeps your income, spending and opening balance unchanged."}
            </p>
            <p>
              New balance <strong>{money(actual)}</strong>
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="bd-error">
            {error}
          </p>
        )}
        {valid && !difference ? (
          <button
            type="button"
            className="bd-button bd-secondary"
            onClick={close}
          >
            Done
          </button>
        ) : (
          <button
            type="submit"
            className="bd-button bd-primary"
            disabled={busy || !valid || !difference}
          >
            {busy
              ? "Saving…"
              : mode === "record" && difference
                ? "Record " + kind
                : "Adjust balance"}
          </button>
        )}
        {!!account.reconciliations?.length && (
          <div className="bd-reconcile-history">
            <strong>Recent reconciliations</strong>
            {account.reconciliations.map((row, i) => {
              const format = currencyFormatter(row.currency, locale);
              return (
                <div key={i}>
                  <span>
                    {new Date(row.createdAt).toLocaleDateString(locale)} ·{" "}
                    {row.adjustment
                      ? "Adjustment"
                      : row.difference > 0
                        ? "Income"
                        : "Expense"}
                  </span>
                  <span>
                    {format(row.actual - row.difference)} → {format(row.actual)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </form>
    </Modal>
  );
}
