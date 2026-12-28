"use client";

import { useState } from "react";
import {
  ArrowLeft,
  Check,
  Minus,
  PartyPopper,
  Plus,
  Target,
  Trash2,
  Wallet,
} from "lucide-react";
import {
  accountTypes,
  AmountInput,
  BadgeIcon,
  Card,
  categoryColors,
  categoryIcons,
  CategoryIcon,
  dateLabel,
  Empty,
  Field,
  minorUnits,
  Modal,
  monthLabel,
  progress,
  Toolbar,
  type Account,
  type Budget,
  type Goal,
  type Money,
  type Mutate,
  type Snapshot,
} from "./ui";

export const currencies = [
  "PHP",
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "AUD",
  "JPY",
  "SGD",
  "INR",
  "BRL",
  "IDR",
  "MYR",
  "NZD",
  "CHF",
  "KRW",
  "CNY",
  "MXN",
  "VND",
  "THB",
  "AED",
  "KWD",
  "ZAR",
];
export const locales = [
  ["en-US", "English (US)"],
  ["en-PH", "English (Philippines)"],
  ["en-GB", "English (UK)"],
  ["en-CA", "English (Canada)"],
  ["en-AU", "English (Australia)"],
  ["es-ES", "Español"],
  ["fr-FR", "Français"],
  ["de-DE", "Deutsch"],
  ["ja-JP", "日本語"],
] as const;

export function CurrencyOptions({ current }: { current?: string }) {
  const supported = Intl.supportedValuesOf?.("currency") ?? [];
  const choices = [
    ...new Set([...currencies, ...(current ? [current] : []), ...supported]),
  ];
  return (
    <>
      {choices.map((currency) => (
        <option value={currency} key={currency}>
          {currency}
        </option>
      ))}
    </>
  );
}
export function LocaleOptions({ current }: { current?: string }) {
  return (
    <>
      {locales.map(([value, label]) => (
        <option value={value} key={value}>
          {label}
        </option>
      ))}
      {current && !locales.some(([value]) => value === current) && (
        <option value={current}>{current}</option>
      )}
    </>
  );
}

export function IconPicker({
  name = "icon",
  initial = "target",
}: {
  name?: string;
  initial?: string;
}) {
  const [choice, setChoice] = useState(initial);
  return (
    <div className="bd-field">
      <span>Icon</span>
      <input type="hidden" name={name} value={choice} />
      <div className="bd-icon-picker">
        {Object.keys(categoryIcons).map((key) => (
          <button
            type="button"
            key={key}
            onClick={() => setChoice(key)}
            className="bd-icon-button"
            aria-pressed={choice === key}
            aria-label={key.replaceAll("-", " ")}
            title={key}
          >
            <CategoryIcon icon={key} size={17} />
          </button>
        ))}
      </div>
    </div>
  );
}

export function BudgetEditor({
  snapshot,
  mutate,
  month,
  budget,
  onClose,
}: {
  snapshot: Snapshot;
  mutate: Mutate;
  month: string;
  budget?: Budget;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [categoryId, setCategoryId] = useState(budget?.categoryId ?? "");
  const currentBudget =
    budget ??
    snapshot.budgets.find(
      (item) => item.month === month && (item.categoryId ?? "") === categoryId,
    );
  const currency = snapshot.user.currency;
  async function perform(action: Parameters<Mutate>[0]) {
    setBusy(true);
    setError("");
    try {
      await mutate(action);
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not update the budget.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={budget ? "Edit budget" : "Set a budget"}
      description={monthLabel(month, undefined, snapshot.user.locale)}
      onClose={onClose}
    >
      <Toolbar
        onSubmit={(data) =>
          perform({
            action: "budget.save",
            month,
            categoryId: categoryId || undefined,
            limit: minorUnits(data.get("limit"), currency),
            rollover: data.has("rollover"),
          })
        }
        busy={busy}
        error={error}
        submit="Save budget"
      >
        <Field label="Budget category">
          <select
            name="categoryId"
            value={categoryId}
            disabled={Boolean(budget)}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="">Total monthly budget</option>
            {snapshot.categories
              .filter((item) => item.type === "expense")
              .map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label={"Monthly limit (" + currency + ")"}>
          <AmountInput
            key={categoryId}
            name="limit"
            currency={currency}
            value={currentBudget?.limit}
          />
        </Field>
        <label className="bd-checkbox">
          <input
            key={categoryId}
            type="checkbox"
            name="rollover"
            defaultChecked={currentBudget?.rollover}
          />
          Roll unused budget into the next month
        </label>
      </Toolbar>
      <div className="bd-confirm">
        {!budget && (
          <button
            type="button"
            className="bd-button bd-secondary"
            disabled={busy}
            onClick={() => void perform({ action: "budget.copy", month })}
          >
            Copy last month&apos;s budget
          </button>
        )}
        {currentBudget &&
          (confirmDelete ? (
            <>
              <span>Remove this budget?</span>
              <button
                type="button"
                className="bd-button bd-danger-button"
                disabled={busy}
                onClick={() =>
                  void perform({
                    action: "budget.delete",
                    id: currentBudget.id,
                  })
                }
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
              Delete budget
            </button>
          ))}
      </div>
    </Modal>
  );
}

type GoalMode = "deposit" | "withdraw" | "link";

const unlinkedIn = (goal?: Goal) =>
  goal?.wallets.find((item) => item.accountId === null)?.amount ?? 0;

function GoalEditor({
  goal,
  accounts,
  money,
  currency,
  mutate,
  onClose,
  fund,
}: {
  goal?: Goal;
  accounts: Account[];
  money: Money;
  currency: string;
  mutate: Mutate;
  onClose: () => void;
  fund?: GoalMode;
}) {
  const wallets = accounts.filter(
    (item) => !item.archivedAt && item.type !== "credit_card",
  );
  const free = (item: Account) => Math.max(0, item.balance - item.reserved);
  const sources =
    fund === "withdraw"
      ? (goal?.wallets ?? [])
          .filter((item) => item.amount > 0)
          .map((item) => ({
            id: item.accountId ?? "",
            label:
              (accounts.find((entry) => entry.id === item.accountId)?.name ??
                "Not linked to a wallet") +
              " · " +
              money(item.amount) +
              " saved",
          }))
      : wallets.map((item) => ({
          id: item.id,
          label: item.name + " · " + money(free(item)) + " free",
        }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  async function perform(action: Parameters<Mutate>[0]) {
    setBusy(true);
    setError("");
    try {
      await mutate(action);
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not update the goal.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        fund === "deposit"
          ? "Add savings"
          : fund === "withdraw"
            ? "Withdraw savings"
            : goal
              ? fund === "link"
                ? "Link savings to a wallet"
                : "Edit savings goal"
              : "New savings goal"
      }
      description={fund ? goal?.name : undefined}
      onClose={onClose}
    >
      <Toolbar
        onSubmit={(data) =>
          fund === "link" && goal
            ? perform({
                action: "goal.link",
                id: goal.id,
                accountId: String(data.get("accountId")),
              })
            : fund && goal
              ? perform({
                  action: "goal.fund",
                  id: goal.id,
                  amount:
                    (fund === "withdraw" ? -1 : 1) *
                    minorUnits(data.get("amount"), currency),
                  accountId: String(data.get("accountId") ?? "") || undefined,
                })
              : perform({
                  action: "goal.save",
                  id: goal?.id,
                  name: String(data.get("name") ?? ""),
                  target: minorUnits(data.get("amount"), currency),
                  deadline: String(data.get("deadline") ?? "") || undefined,
                  icon: String(data.get("icon") ?? "target"),
                })
        }
        busy={busy}
        error={error}
        submit={
          fund === "deposit"
            ? "Add funds"
            : fund === "withdraw"
              ? "Withdraw funds"
              : fund === "link"
                ? "Link savings"
                : "Save goal"
        }
      >
        {!fund && (
          <Field label="Goal name">
            <input
              name="name"
              maxLength={60}
              required
              defaultValue={goal?.name}
              placeholder="e.g. Emergency fund"
            />
          </Field>
        )}
        {fund !== "link" && (
          <Field
            label={(fund ? "Amount" : "Target amount") + " (" + currency + ")"}
          >
            <AmountInput
              currency={currency}
              value={fund ? undefined : goal?.target}
            />
          </Field>
        )}
        {fund && (
          <>
            <Field label={fund === "withdraw" ? "Take from" : "Keep it in"}>
              <select name="accountId" required={fund !== "withdraw"}>
                {sources.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <p className="bd-form-note">
              {fund === "withdraw"
                ? "The money becomes free to spend again. Your wallet balance stays the same."
                : (fund === "link"
                    ? money(unlinkedIn(goal)) + " will be"
                    : "The money is") +
                  " set aside in this wallet and left out of what is safe to spend. Your wallet balance stays the same."}
            </p>
          </>
        )}
        {!fund && (
          <>
            <Field label="Target date (optional)">
              <input
                type="date"
                name="deadline"
                defaultValue={goal?.deadline?.slice(0, 10) ?? ""}
              />
            </Field>
            <IconPicker initial={goal?.icon} />
          </>
        )}
      </Toolbar>
      {goal && !fund && (
        <div className="bd-confirm">
          {confirmDelete ? (
            <>
              <span>Delete this goal and its savings history?</span>
              <button
                type="button"
                className="bd-button bd-danger-button"
                onClick={() =>
                  void perform({ action: "goal.delete", id: goal.id })
                }
                disabled={busy}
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
              Delete goal
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

export function Goals({
  snapshot,
  money,
  mutate,
}: {
  snapshot: Snapshot;
  money: Money;
  mutate: Mutate;
}) {
  const [today] = useState(() => new Date());
  const [editor, setEditor] = useState<{
    goal?: Goal;
    fund?: GoalMode;
  } | null>(null);
  return (
    <>
      <div className="bd-heading">
        <div>
          <h1>Savings goals</h1>
          <p>Set aside money for what matters to you.</p>
        </div>
        <button
          type="button"
          className="bd-button bd-primary"
          onClick={() => setEditor({})}
        >
          <Plus size={17} />
          New goal
        </button>
      </div>
      {snapshot.goals.length ? (
        <div className="bd-goal-grid">
          {snapshot.goals.map((goal) => {
            const percent = Math.max(0, progress(goal.balance, goal.target));
            const reached = goal.balance >= goal.target;
            const days = goal.deadline
              ? Math.ceil(
                  (new Date(goal.deadline).getTime() - today.getTime()) /
                    86_400_000,
                )
              : 0;
            const monthly =
              days > 0
                ? Math.ceil(
                    Math.max(0, goal.target - goal.balance) /
                      Math.max(1, Math.ceil(days / 30)),
                  )
                : 0;
            return (
              <section className="bd-card bd-goal-card" key={goal.id}>
                <div className="bd-goal-head">
                  <BadgeIcon icon={goal.icon} />
                  <button
                    type="button"
                    className="bd-text-action"
                    onClick={() => setEditor({ goal })}
                  >
                    Edit
                  </button>
                </div>
                <h2>{goal.name}</h2>
                <span className="bd-muted">
                  {goal.deadline
                    ? "Target date " +
                      dateLabel(
                        goal.deadline,
                        { month: "short", day: "numeric", year: "numeric" },
                        snapshot.user.locale,
                      )
                    : "No target date"}
                </span>
                <div className="bd-goal-amount">
                  <strong>{money(goal.balance)}</strong>
                  <span>of {money(goal.target)}</span>
                  <b>{percent}%</b>
                </div>
                <div
                  className="bd-progress"
                  role="progressbar"
                  aria-label={goal.name + " progress"}
                  aria-valuenow={Math.min(100, percent)}
                >
                  <span style={{ width: Math.min(100, percent) + "%" }} />
                </div>
                {reached ? (
                  <p className="bd-goal-reached">
                    <PartyPopper size={17} />
                    Goal reached!
                  </p>
                ) : monthly > 0 ? (
                  <p className="bd-form-note">
                    Set aside {money(monthly)} each month to meet your goal.
                  </p>
                ) : null}
                {unlinkedIn(goal) > 0 && (
                  <button
                    type="button"
                    className="bd-text-action"
                    onClick={() => setEditor({ goal, fund: "link" })}
                  >
                    Link {money(unlinkedIn(goal))} to a wallet
                  </button>
                )}
                <div className="bd-goal-actions">
                  <button
                    type="button"
                    className="bd-button bd-secondary"
                    onClick={() => setEditor({ goal, fund: "deposit" })}
                  >
                    <Plus size={16} />
                    Add funds
                  </button>
                  <button
                    type="button"
                    className="bd-button bd-secondary"
                    disabled={goal.balance <= 0}
                    onClick={() => setEditor({ goal, fund: "withdraw" })}
                  >
                    <Minus size={16} />
                    Withdraw
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <Card title="Your goals">
          <Empty
            icon={<Target size={25} />}
            title="Create your first savings goal"
            detail="Choose an amount to save and track every contribution."
            action={
              <button
                type="button"
                className="bd-button bd-primary"
                onClick={() => setEditor({})}
              >
                <Plus size={16} />
                Create goal
              </button>
            }
          />
        </Card>
      )}
      {editor && (
        <GoalEditor
          currency={snapshot.user.currency}
          accounts={snapshot.accounts}
          money={money}
          {...editor}
          mutate={mutate}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}

const suggestedCategories = [
  {
    name: "Shopping",
    type: "expense",
    icon: "shopping-bag",
    color: categoryColors[0],
  },
  {
    name: "Food & Drink",
    type: "expense",
    icon: "utensils",
    color: categoryColors[1],
  },
  {
    name: "Subscription",
    type: "expense",
    icon: "repeat",
    color: categoryColors[2],
  },
  {
    name: "Education",
    type: "expense",
    icon: "graduation-cap",
    color: categoryColors[3],
  },
  {
    name: "Transportation",
    type: "expense",
    icon: "bus",
    color: categoryColors[4],
  },
  { name: "Other", type: "expense", icon: "other", color: categoryColors[5] },
  {
    name: "Salary",
    type: "income",
    icon: "briefcase",
    color: categoryColors[1],
  },
  {
    name: "Investment",
    type: "income",
    icon: "landmark",
    color: categoryColors[0],
  },
  {
    name: "Other income",
    type: "income",
    icon: "other",
    color: categoryColors[5],
  },
] as const;

export function Onboarding({
  snapshot,
  mutate,
  onComplete,
}: {
  snapshot: Snapshot;
  mutate: Mutate;
  onComplete: () => void;
}) {
  const [step, setStep] = useState(0);
  const [incomePreference, setIncomePreference] = useState<
    "student" | "employee" | "both"
  >("employee");
  const [currency, setCurrency] = useState(snapshot.user.currency);
  const [locale, setLocale] = useState(snapshot.user.locale);
  const [account, setAccount] = useState({
    name: "Cash",
    type: "cash" as Account["type"],
    openingBalance: 0,
  });
  const [monthlyBudget, setMonthlyBudget] = useState<number | undefined>();
  const [chosen, setChosen] = useState<string[]>(
    suggestedCategories.map((item) => item.name),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const steps = ["Currency", "Account", "Budget", "Categories"];
  async function next(data: FormData) {
    if (step === 1)
      setAccount({
        name: String(data.get("name") ?? ""),
        type: String(data.get("type")) as Account["type"],
        openingBalance: minorUnits(data.get("balance"), currency),
      });
    if (step === 2)
      setMonthlyBudget(
        data.get("limit") ? minorUnits(data.get("limit"), currency) : undefined,
      );
    if (step < 3) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await mutate({
        action: "onboarding.complete",
        incomePreference,
        currency,
        locale,
        account,
        monthlyBudget,
        categories: suggestedCategories
          .filter(
            (item) =>
              chosen.includes(item.name) &&
              (item.name !== "Salary" || incomePreference !== "student"),
          )
          .map((item) => ({ ...item })),
      });
      onComplete();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not finish setup.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="bd-card bd-onboarding-card">
      <ol className="bd-onboard-steps">
        {steps.map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined}>
            <span>{index < step ? <Check size={14} /> : index + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      <span className="bd-onboarding-mark">
        <Wallet size={24} />
      </span>
      <h1>
        {
          [
            "Set your currency",
            "Add your first account",
            "Plan your monthly budget",
            "Choose your categories",
          ][step]
        }
      </h1>
      <p>
        {
          [
            "Choose how Budgetly displays your amounts.",
            "Start with the account you use most often.",
            "Choose a spending limit to see what you can spend each day.",
            "Pick the categories you want to use. You can add more later.",
          ][step]
        }
      </p>
      <Toolbar
        key={step}
        onSubmit={next}
        busy={busy}
        error={error}
        submit={step === 3 ? "Finish setup" : "Continue"}
      >
        {step === 0 && (
          <div className="bd-form-grid">
            <Field label="Income preference">
              <select
                value={incomePreference}
                onChange={(e) =>
                  setIncomePreference(
                    e.target.value as "student" | "employee" | "both",
                  )
                }
              >
                <option value="student">Student · Allowance</option>
                <option value="employee">Employee · Salary</option>
                <option value="both">Both · Allowance & salary</option>
              </select>
            </Field>
            <Field label="Currency">
              <select
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              >
                <CurrencyOptions current={currency} />
              </select>
            </Field>
            <Field label="Number format">
              <select
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              >
                <LocaleOptions current={locale} />
              </select>
            </Field>
          </div>
        )}
        {step === 1 && (
          <>
            <Field label="Account name">
              <input
                name="name"
                maxLength={40}
                defaultValue={account.name}
                required
              />
            </Field>
            <div className="bd-form-grid">
              <Field label="Account type">
                <select name="type" defaultValue={account.type}>
                  {accountTypes.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={"Opening balance (" + currency + ")"}>
                <AmountInput
                  name="balance"
                  currency={currency}
                  value={account.openingBalance}
                  allowZero
                  signed
                />
              </Field>
            </div>
          </>
        )}
        {step === 2 && (
          <Field label={"Monthly budget (" + currency + ", optional)"}>
            <AmountInput
              name="limit"
              currency={currency}
              value={monthlyBudget}
              required={false}
            />
          </Field>
        )}
        {step === 3 && (
          <div className="bd-choice-grid">
            {suggestedCategories.map((category) => (
              <label key={category.name} className="bd-onboard-choice">
                <BadgeIcon icon={category.icon} color={category.color} />
                <span>{category.name}</span>
                <input
                  type="checkbox"
                  checked={chosen.includes(category.name)}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...chosen, category.name]
                        : chosen.filter((name) => name !== category.name),
                    )
                  }
                />
              </label>
            ))}
          </div>
        )}
      </Toolbar>
      {step > 0 && (
        <button
          type="button"
          className="bd-text-action bd-back"
          disabled={busy}
          onClick={() => setStep(step - 1)}
        >
          <ArrowLeft size={16} />
          Back
        </button>
      )}
    </section>
  );
}
