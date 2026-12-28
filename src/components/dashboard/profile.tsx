"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ReconcileBalance } from "./reconcile";
import { Phone } from "./phone";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  Bell,
  ChevronRight,
  CircleHelp,
  Database,
  Globe2,
  KeyRound,
  LogOut,
  Moon,
  Plus,
  ShieldCheck,
  Tags,
  Target,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";
import { CurrencyOptions, IconPicker, LocaleOptions } from "./planning";
import { ImportSheet } from "./import";
import {
  accountTypes,
  AmountInput,
  BadgeIcon,
  Card,
  dateLabel,
  downloadFile,
  Empty,
  Field,
  minorUnits,
  Modal,
  Toolbar,
  type Account,
  type Category,
  type Money,
  type Mutate,
  type Snapshot,
} from "./ui";

type Panel =
  | "edit"
  | "security"
  | "notifications"
  | "appearance"
  | "currency"
  | "phone"
  | "accounts"
  | "categories"
  | "data"
  | "delete"
  | "help";
type SecurityAction =
  | "password"
  | "email"
  | "totp-setup"
  | "totp-enable"
  | "totp-disable"
  | "logout-all"
  | "delete"
  | "export";
type ActivityResponse = {
  totpEnabled: boolean;
  events: {
    id: string;
    event: string;
    ip?: string | null;
    userAgent?: string | null;
    createdAt: string;
  }[];
  sessions: {
    current: boolean;
    ip: string | null;
    userAgent: string | null;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
  }[];
};
type AuthResult = {
  message?: string;
  qrCode?: string;
  secret?: string;
  backupCodes?: string[];
  reauthenticate?: boolean;
};
const panels: readonly Panel[] = [
  "edit",
  "security",
  "notifications",
  "appearance",
  "currency",
  "phone",
  "accounts",
  "categories",
  "data",
  "delete",
  "help",
];

function Setting({
  icon,
  title,
  description,
  action,
  danger,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className={"bd-setting" + (danger ? " bd-setting-danger" : "")}
      onClick={action}
    >
      <span className="bd-setting-icon">{icon}</span>
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      <ChevronRight size={17} />
    </button>
  );
}

function AccountEditor({
  current,
  currency,
  mutate,
  onClose,
}: {
  current?: Account;
  currency: string;
  mutate: Mutate;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [archive, setArchive] = useState(false);
  const [type, setType] = useState<Account["type"]>(current?.type ?? "cash");
  async function perform(data?: FormData) {
    setBusy(true);
    setError("");
    try {
      if (data)
        await mutate({
          action: "account.save",
          id: current?.id,
          name: String(data.get("name") ?? ""),
          type,
          openingBalance: minorUnits(data.get("balance"), currency),
          statementDay: Number(data.get("statementDay")) || null,
          dueDay: Number(data.get("dueDay")) || null,
        });
      else if (current)
        await mutate({ action: "account.archive", id: current.id });
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not update the account.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={current ? "Edit account" : "New account"} onClose={onClose}>
      <Toolbar
        onSubmit={perform}
        error={error}
        busy={busy}
        submit="Save account"
      >
        <Field label="Account name">
          <input
            name="name"
            required
            maxLength={40}
            defaultValue={current?.name}
          />
        </Field>
        <Field label="Account type">
          <select
            name="type"
            value={type}
            onChange={(event) => setType(event.target.value as Account["type"])}
          >
            {accountTypes.map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={"Opening balance (" + currency + ")"}>
          <AmountInput
            name="balance"
            currency={currency}
            value={current?.openingBalance ?? 0}
            signed
            allowZero
          />
        </Field>
        {type === "credit_card" && (
          <>
            <div className="bd-form-grid">
              <Field label="Statement day (optional)">
                <input
                  type="number"
                  inputMode="numeric"
                  name="statementDay"
                  min={1}
                  max={31}
                  placeholder="e.g. 5"
                  defaultValue={current?.statementDay ?? ""}
                />
              </Field>
              <Field label="Payment due day (optional)">
                <input
                  type="number"
                  inputMode="numeric"
                  name="dueDay"
                  min={1}
                  max={31}
                  placeholder="e.g. 26"
                  defaultValue={current?.dueDay ?? ""}
                />
              </Field>
            </div>
            <p className="bd-form-note">
              Enter money you owe as a negative balance. Add both days to see
              what is due and get a reminder.
            </p>
          </>
        )}
      </Toolbar>
      {current && (
        <div className="bd-confirm">
          {archive ? (
            <>
              <span>Archive this account?</span>
              <button
                type="button"
                className="bd-button bd-danger-button"
                disabled={busy}
                onClick={() => void perform()}
              >
                Archive
              </button>
              <button
                type="button"
                className="bd-button bd-secondary"
                onClick={() => setArchive(false)}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              className="bd-text-action bd-danger"
              onClick={() => setArchive(true)}
            >
              Archive account
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

function CategoryEditor({
  current,
  snapshot,
  mutate,
  onClose,
}: {
  current?: Category;
  snapshot: Snapshot;
  mutate: Mutate;
  onClose: () => void;
}) {
  const [type, setType] = useState<Category["type"]>(
    current?.type ?? "expense",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remove, setRemove] = useState(false);
  async function perform(data?: FormData) {
    setBusy(true);
    setError("");
    try {
      if (data)
        await mutate({
          action: "category.save",
          id: current?.id,
          name: String(data.get("name") ?? ""),
          type,
          parentId: String(data.get("parentId") ?? "") || undefined,
          icon: String(data.get("icon") ?? "other"),
          color: String(data.get("color") ?? "#574ce9"),
        });
      else if (current)
        await mutate({ action: "category.delete", id: current.id });
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not update the category.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={current ? "Edit category" : "New category"} onClose={onClose}>
      <Toolbar
        onSubmit={perform}
        error={error}
        busy={busy}
        submit="Save category"
      >
        <Field label="Category name">
          <input
            name="name"
            required
            maxLength={40}
            defaultValue={current?.name}
          />
        </Field>
        <div className="bd-form-grid">
          <Field label="Transaction type">
            <select
              value={type}
              onChange={(event) =>
                setType(event.target.value as Category["type"])
              }
            >
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
          </Field>
          <Field label="Color">
            <input
              name="color"
              type="color"
              defaultValue={current?.color ?? "#574ce9"}
            />
          </Field>
        </div>
        <Field label="Parent category (optional)">
          <select
            key={type}
            name="parentId"
            defaultValue={current?.parentId ?? ""}
          >
            <option value="">No parent</option>
            {snapshot.categories
              .filter(
                (category) =>
                  category.type === type &&
                  category.id !== current?.id &&
                  !category.parentId,
              )
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
          </select>
        </Field>
        <IconPicker initial={current?.icon ?? "other"} />
      </Toolbar>
      {current && (
        <div className="bd-confirm">
          {remove ? (
            <>
              <span>Delete this category?</span>
              <button
                type="button"
                className="bd-button bd-danger-button"
                disabled={busy}
                onClick={() => void perform()}
              >
                Delete
              </button>
              <button
                type="button"
                className="bd-button bd-secondary"
                onClick={() => setRemove(false)}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              className="bd-text-action bd-danger"
              onClick={() => setRemove(true)}
            >
              <Trash2 size={15} />
              Delete category
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

const securityTitles: Record<SecurityAction, string> = {
  password: "Change password",
  email: "Change email address",
  "totp-setup": "Set up two-factor authentication",
  "totp-enable": "Confirm authenticator",
  "totp-disable": "Disable two-factor authentication",
  "logout-all": "Log out of all devices",
  delete: "Permanently delete account",
  export: "Export all data",
};

function SecurityForm({
  action,
  totpEnabled,
  onClose,
}: {
  action: SecurityAction;
  totpEnabled?: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState(action);
  const [setup, setSetup] = useState<AuthResult | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [password, setPassword] = useState("");
  const strength =
    Number(password.length >= 12) +
    Number(/[A-Z]/.test(password) && /[a-z]/.test(password)) +
    Number(/\d/.test(password)) +
    Number(/[^a-zA-Z0-9]/.test(password));
  async function submit(data: FormData) {
    setError("");
    setBusy(true);
    const payload = Object.fromEntries(
      Array.from(data.entries()).filter(([, value]) => value),
    );
    delete payload.confirm;
    try {
      const response = await fetch("/api/security/" + step, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok)
        throw new Error(
          response.status === 429
            ? "Too many attempts. Try again in a moment."
            : "Could not complete this action. Check your details and try again.",
        );
      if (step === "export") {
        downloadFile(await response.blob(), "budgetly-account-data.json");
        setMessage("Your download is ready.");
        return;
      }
      const result = (await response.json()) as AuthResult;
      if (step === "totp-setup") {
        setSetup(result);
        setStep("totp-enable");
        return;
      }
      if (result.backupCodes?.length) {
        setBackupCodes(result.backupCodes);
        return;
      }
      if (
        result.reauthenticate ||
        ["delete", "logout-all", "password", "totp-disable"].includes(step)
      ) {
        await signOut({ callbackUrl: "/login" });
        return;
      }
      setMessage(result.message ?? "Your settings were updated.");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not complete this action.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={securityTitles[step]}
      onClose={backupCodes.length ? undefined : onClose}
    >
      {backupCodes.length > 0 ? (
        <div className="bd-form">
          <p>
            Save these one-time backup codes somewhere secure. Each code can be
            used to sign in once.
          </p>
          <div className="bd-code-list">
            {backupCodes.map((code) => (
              <code key={code}>{code}</code>
            ))}
          </div>
          <button
            type="button"
            className="bd-button bd-secondary"
            onClick={() =>
              downloadFile(
                new Blob([backupCodes.join("\n")], { type: "text/plain" }),
                "budgetly-backup-codes.txt",
              )
            }
          >
            Download backup codes
          </button>
          <button
            type="button"
            className="bd-button bd-primary"
            onClick={() => void signOut({ callbackUrl: "/login" })}
          >
            I saved my codes
          </button>
        </div>
      ) : message ? (
        <Empty
          title={message}
          action={
            <button
              type="button"
              className="bd-button bd-primary"
              onClick={onClose}
            >
              Done
            </button>
          }
        />
      ) : (
        <Toolbar
          onSubmit={submit}
          busy={busy}
          error={error}
          submit={
            step === "delete"
              ? "Delete my account"
              : step === "export"
                ? "Download my data"
                : "Continue"
          }
        >
          {step === "delete" && (
            <p className="bd-error">
              This permanently removes your account, transactions, budgets, and
              savings goals.
            </p>
          )}
          {step === "logout-all" && (
            <p className="bd-form-note">
              This will sign you out on this device and everywhere else.
            </p>
          )}
          {step === "totp-enable" && setup && (
            <div className="bd-qr-panel">
              <p>
                Scan this code in your authenticator app, then enter the 6-digit
                code it displays.
              </p>
              {setup.qrCode &&
                /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(setup.qrCode) && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={setup.qrCode}
                    alt="Authenticator setup QR code"
                    width={170}
                    height={170}
                  />
                )}
              {setup.secret && <code>{setup.secret}</code>}
            </div>
          )}
          {step !== "totp-enable" && step !== "logout-all" && (
            <Field label="Current password">
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={128}
              />
            </Field>
          )}
          {step === "password" && (
            <Field label="New password">
              <input
                name="newPassword"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <meter
                min={0}
                max={4}
                value={strength}
                aria-label="Password strength"
              />
            </Field>
          )}
          {step === "email" && (
            <Field label="New email address">
              <input
                name="newEmail"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
              />
            </Field>
          )}
          {(step === "totp-disable" ||
            step === "totp-enable" ||
            (totpEnabled &&
              step !== "logout-all" &&
              step !== "totp-setup")) && (
            <Field
              label={
                step === "totp-enable"
                  ? "Authenticator code"
                  : "Authenticator or backup code"
              }
            >
              <input
                name="code"
                autoComplete="one-time-code"
                inputMode={step === "totp-enable" ? "numeric" : "text"}
                maxLength={24}
                required={
                  step === "totp-enable" ||
                  step === "totp-disable" ||
                  Boolean(totpEnabled)
                }
              />
            </Field>
          )}
          {step === "delete" && (
            <label className="bd-checkbox">
              <input name="confirm" type="checkbox" required />I understand that
              account deletion is permanent.
            </label>
          )}
        </Toolbar>
      )}
    </Modal>
  );
}

function queryPanel(query: string | null): Panel | null {
  return panels.find((item) => item === query) ?? null;
}

export function Profile({
  snapshot,
  money,
  mutate,
  refresh,
}: {
  snapshot: Snapshot;
  money: Money;
  mutate: Mutate;
  refresh: () => Promise<void>;
}) {
  const router = useRouter();
  const query = useSearchParams().get("section");
  const [selection, setSelection] = useState({
    query,
    panel: queryPanel(query),
  });
  const panel = selection.query === query ? selection.panel : queryPanel(query);
  const [auth, setAuth] = useState<SecurityAction | null>(null);
  const [account, setAccount] = useState<{ current?: Account } | null>(null);
  const [category, setCategory] = useState<{ current?: Category } | null>(null);
  const [activity, setActivity] = useState<ActivityResponse | null>(null);
  const [activityError, setActivityError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const currency = snapshot.user.currency;
  const initials = snapshot.user.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.at(0)?.toUpperCase())
    .join("");
  const openedSecurity =
    panel === "security" ||
    panel === "delete" ||
    panel === "data" ||
    auth !== null;

  useEffect(() => {
    if (!openedSecurity) return;
    const controller = new AbortController();
    void fetch("/api/security/activity", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok)
          throw new Error("Could not load recent security activity.");
        setActivity((await response.json()) as ActivityResponse);
        setActivityError("");
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setActivityError(
            reason instanceof Error
              ? reason.message
              : "Could not load security activity.",
          );
      });
    return () => controller.abort();
  }, [openedSecurity]);
  function open(next: Panel | null) {
    setError("");
    setSelection({ query, panel: next });
    if (!next && query) router.replace("/profile", { scroll: false });
  }
  function showAuth(next: SecurityAction) {
    open(null);
    setAuth(next);
  }
  async function save(data: FormData) {
    setBusy(true);
    setError("");
    try {
      const value = (key: string) => String(data.get(key) ?? "");
      await mutate({
        action: "settings.save",
        ...(panel === "edit"
          ? {
              name: value("name"),
              incomePreference: value("incomePreference") as
                "student" | "employee" | "both",
            }
          : {}),
        ...(panel === "currency"
          ? { currency: value("currency"), locale: value("locale") }
          : {}),
        ...(panel === "appearance"
          ? { theme: value("theme") as "light" | "dark" | "system" }
          : {}),
        ...(panel === "notifications"
          ? {
              notificationsEnabled: data.has("notificationsEnabled"),
              autoBudget: data.has("autoBudget"),
            }
          : {}),
      });
      open(null);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not save your settings.",
      );
    } finally {
      setBusy(false);
    }
  }

  const panelTitles: Record<Panel, string> = {
    edit: "Edit profile",
    security: "Security & privacy",
    notifications: "Notifications & automation",
    appearance: "Appearance",
    currency: "Currency & language",
    phone: "Android tracking",
    accounts: "Accounts",
    categories: "Categories",
    data: "Data export & import",
    delete: "Delete account",
    help: "Budgetly help",
  };
  const settings =
    panel &&
    ["edit", "currency", "appearance", "notifications"].includes(panel);
  return (
    <>
      <div className="bd-heading">
        <div>
          <h1>Profile</h1>
          <p>Manage your account and how Budgetly works for you.</p>
        </div>
        <button
          type="button"
          className="bd-button bd-secondary"
          onClick={() => void signOut({ callbackUrl: "/login" })}
        >
          <LogOut size={16} />
          Log out
        </button>
      </div>
      <section className="bd-card bd-profile-identity">
        <span className="bd-avatar">{initials || <UserRound size={22} />}</span>
        <div>
          <h2>{snapshot.user.name}</h2>
          <p>{snapshot.user.email}</p>
        </div>
        <button
          type="button"
          className="bd-button bd-secondary"
          onClick={() => open("edit")}
        >
          Edit profile
        </button>
      </section>
      <div className="bd-content-grid bd-content-grid-balanced">
        <Card title="Account settings">
          <Setting
            icon={<UserRound size={18} />}
            title="Edit profile"
            description="Name and email address"
            action={() => open("edit")}
          />
          <Setting
            icon={<ShieldCheck size={18} />}
            title="Security & privacy"
            description="Password, two-factor authentication, and activity"
            action={() => open("security")}
          />
          <Setting
            icon={<Bell size={18} />}
            title="Notifications"
            description="Budget alerts and bill reminders"
            action={() => open("notifications")}
          />
          <Setting
            icon={<Trash2 size={18} />}
            title="Delete account"
            description="Permanently remove your account and data"
            danger
            action={() => showAuth("delete")}
          />
        </Card>
        <Card title="App settings">
          <Setting
            icon={<Moon size={18} />}
            title="Appearance"
            description="Light, dark, or system theme"
            action={() => open("appearance")}
          />
          <Setting
            icon={<Globe2 size={18} />}
            title="Currency & language"
            description={snapshot.user.currency + " · " + snapshot.user.locale}
            action={() => open("currency")}
          />
          <Setting
            icon={<Bell size={18} />}
            title="Android tracking"
            description="Pair your phone and choose wallets"
            action={() => open("phone")}
          />
          <Setting
            icon={<Wallet size={18} />}
            title="Accounts"
            description="Cash, bank, e-wallet, and credit card"
            action={() => open("accounts")}
          />
          <Setting
            icon={<Tags size={18} />}
            title="Categories"
            description="Custom categories and rules"
            action={() => open("categories")}
          />
          <Setting
            icon={<Database size={18} />}
            title="Data export & import"
            description="Import a CSV or download your data"
            action={() => open("data")}
          />
        </Card>
      </div>
      <Card title="Budgetly">
        <Link className="bd-setting" href="/goals">
          <span className="bd-setting-icon">
            <Target size={18} />
          </span>
          <span>
            <strong>Savings goals</strong>
            <small>Track and manage your savings</small>
          </span>
          <ChevronRight size={17} />
        </Link>
        <Setting
          icon={<CircleHelp size={18} />}
          title="Help & support"
          description="Using Budgetly"
          action={() => open("help")}
        />
      </Card>
      {panel && !auth && !account && !category && !importOpen && (
        <Modal title={panelTitles[panel]} onClose={() => open(null)}>
          {settings && (
            <Toolbar
              onSubmit={save}
              error={error}
              busy={busy}
              submit="Save settings"
            >
              {panel === "edit" && (
                <>
                  <Field label="Income preference">
                    <select
                      name="incomePreference"
                      defaultValue={snapshot.user.incomePreference}
                    >
                      <option value="student">Student · Allowance</option>
                      <option value="employee">Employee · Salary</option>
                      <option value="both">Both · Allowance & salary</option>
                    </select>
                  </Field>
                  <Field label="Name">
                    <input
                      name="name"
                      defaultValue={snapshot.user.name}
                      maxLength={80}
                      required
                    />
                  </Field>
                  <Field label="Email address">
                    <input value={snapshot.user.email} readOnly />
                  </Field>
                  <button
                    type="button"
                    className="bd-text-action"
                    onClick={() => showAuth("email")}
                  >
                    Change email address
                  </button>
                </>
              )}
              {panel === "currency" && (
                <>
                  <Field label="Currency">
                    <select name="currency" defaultValue={currency}>
                      <CurrencyOptions current={currency} />
                    </select>
                  </Field>
                  <Field label="Number format">
                    <select name="locale" defaultValue={snapshot.user.locale}>
                      <LocaleOptions current={snapshot.user.locale} />
                    </select>
                  </Field>
                  <p className="bd-form-note">
                    Budgetly applies the selected currency and its decimal
                    places to existing amounts.
                  </p>
                </>
              )}
              {panel === "appearance" && (
                <Field label="Theme">
                  <select name="theme" defaultValue={snapshot.user.theme}>
                    <option value="system">Use system theme</option>
                    <option value="light">Light</option>
                    <option value="dark">Dark</option>
                  </select>
                </Field>
              )}
              {panel === "notifications" && (
                <>
                  <label className="bd-checkbox">
                    <input
                      type="checkbox"
                      name="notificationsEnabled"
                      defaultChecked={snapshot.user.notificationsEnabled}
                    />
                    Enable budget alerts and bill reminders
                  </label>
                  <label className="bd-checkbox">
                    <input
                      type="checkbox"
                      name="autoBudget"
                      defaultChecked={snapshot.user.autoBudget}
                    />
                    Copy last month&apos;s budgets when a new month starts
                  </label>
                </>
              )}
            </Toolbar>
          )}
          {panel === "security" && (
            <>
              <Setting
                icon={<KeyRound size={18} />}
                title="Change password"
                description="Update your sign-in password"
                action={() => showAuth("password")}
              />
              <Setting
                icon={<ShieldCheck size={18} />}
                title="Two-factor authentication"
                description={
                  activity?.totpEnabled
                    ? "Enabled · Manage authenticator"
                    : "Protect your account with an authenticator app"
                }
                action={() =>
                  showAuth(
                    activity?.totpEnabled ? "totp-disable" : "totp-setup",
                  )
                }
              />
              <Setting
                icon={<LogOut size={18} />}
                title="Log out of all devices"
                description="End all active sessions, including this one"
                action={() => showAuth("logout-all")}
              />
              <h3 className="bd-section-label">Active sessions</h3>
              {activity?.sessions.length ? (
                <div className="bd-list">
                  {activity.sessions.map((session, index) => (
                    <div
                      className="bd-list-row"
                      key={session.createdAt + "-" + index}
                    >
                      <div>
                        <strong>
                          {session.current ? "This device" : "Other device"}
                        </strong>
                        <small>
                          Last active{" "}
                          {dateLabel(
                            session.lastSeenAt,
                            undefined,
                            snapshot.user.locale,
                          )}
                          {session.ip ? " · " + session.ip : ""}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                activity && (
                  <p className="bd-form-note">No active sessions to display.</p>
                )
              )}
              <h3 className="bd-section-label">Recent security activity</h3>
              {activityError ? (
                <p className="bd-error" role="alert">
                  {activityError}
                </p>
              ) : activity?.events.length ? (
                <div className="bd-list">
                  {activity.events.map((event) => (
                    <div className="bd-list-row" key={event.id}>
                      <div>
                        <strong>
                          {event.event.toLowerCase().replaceAll("_", " ")}
                        </strong>
                        <small>
                          {dateLabel(
                            event.createdAt,
                            { month: "short", day: "numeric", year: "numeric" },
                            snapshot.user.locale,
                          )}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty
                  title={
                    activity
                      ? "No security activity yet"
                      : "Loading security activity…"
                  }
                />
              )}
            </>
          )}
          {panel === "phone" && <Phone snapshot={snapshot} />}
          {panel === "accounts" && (
            <div className="bd-form">
              <div className="bd-list">
                {snapshot.accounts
                  .filter((item) => !item.archivedAt)
                  .map((item) => (
                    <div className="bd-reconcile-row" key={item.id}>
                      <Setting
                        icon={<Wallet size={18} />}
                        title={item.name}
                        description={money(item.balance)}
                        action={() => setAccount({ current: item })}
                      />
                      <ReconcileBalance
                        account={item}
                        user={snapshot.user}
                        mutate={mutate}
                      />
                    </div>
                  ))}
              </div>
              <button
                type="button"
                className="bd-button bd-primary"
                onClick={() => setAccount({})}
              >
                <Plus size={16} />
                Add account
              </button>
            </div>
          )}
          {panel === "categories" && (
            <div className="bd-form">
              <button
                type="button"
                className="bd-button bd-primary"
                onClick={() => setCategory({})}
              >
                <Plus size={16} />
                Add category
              </button>
              <div className="bd-list">
                {snapshot.categories.map((item) => (
                  <Setting
                    key={item.id}
                    icon={<BadgeIcon icon={item.icon} color={item.color} />}
                    title={item.name}
                    description={
                      (item.type === "income" ? "Income" : "Expense") +
                      (item.parentId
                        ? " · " +
                          (snapshot.categories.find(
                            (entry) => entry.id === item.parentId,
                          )?.name ?? "Subcategory")
                        : "")
                    }
                    action={() => setCategory({ current: item })}
                  />
                ))}
              </div>
              {!!snapshot.categoryRules.length && (
                <>
                  <h3 className="bd-section-label">Automatic category rules</h3>
                  {snapshot.categoryRules.map((item) => (
                    <div className="bd-list-row" key={item.id}>
                      <div>
                        <strong>{item.merchant}</strong>
                        <small>
                          {snapshot.categories.find(
                            (category) => category.id === item.categoryId,
                          )?.name ?? "Category"}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="bd-icon-button"
                        aria-label={"Remove rule for " + item.merchant}
                        onClick={async () => {
                          setError("");
                          try {
                            await mutate({
                              action: "categoryRule.delete",
                              id: item.id,
                            });
                          } catch (reason) {
                            setError(
                              reason instanceof Error
                                ? reason.message
                                : "Could not remove the rule.",
                            );
                          }
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </>
              )}
              {error && (
                <p className="bd-error" role="alert">
                  {error}
                </p>
              )}
            </div>
          )}
          {panel === "data" && (
            <>
              <Setting
                icon={<Database size={18} />}
                title="Export all data"
                description="Download your account and finance data as JSON"
                action={() => showAuth("export")}
              />
              <Setting
                icon={<Plus size={18} />}
                title="Import transactions"
                description="Map columns and review a bank statement CSV"
                action={() => setImportOpen(true)}
              />
            </>
          )}
          {panel === "help" && (
            <div className="bd-form-note bd-help-copy">
              <p>
                Tap + to enter an amount, upload a payment screenshot,
                photograph a receipt, or paste a bank message. Check the wallet
                and total before saving. You can edit or approve transactions in
                Activity.
              </p>
              <p>
                Set your monthly budget in Analytics to see daily spending room
                on your overview. Track each account and customize categories
                from Profile.
              </p>
            </div>
          )}
        </Modal>
      )}
      {auth && (
        <SecurityForm
          action={auth}
          totpEnabled={activity?.totpEnabled}
          onClose={() => setAuth(null)}
        />
      )}
      {account && (
        <AccountEditor
          {...account}
          currency={currency}
          mutate={mutate}
          onClose={() => setAccount(null)}
        />
      )}
      {category && (
        <CategoryEditor
          {...category}
          snapshot={snapshot}
          mutate={mutate}
          onClose={() => setCategory(null)}
        />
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
    </>
  );
}
