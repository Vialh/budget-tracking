"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  CircleHelp,
  House,
  Plus,
  ShieldCheck,
  Target,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import type {
  FinanceAction,
  FinanceTransactionPage,
} from "@/lib/finance/contracts";
import { Analytics, Home } from "./overview";
import { BudgetEditor, Goals, Onboarding } from "./planning";
import { Profile } from "./profile";
import {
  TransactionEditor,
  Transactions,
  type TransactionPreset,
} from "./transactions";
import {
  currentMonth,
  currencyFormatter,
  dateLabel,
  Empty,
  localDay,
  Modal,
  type Budget,
  type Mutate,
  type MutationResult,
  type Snapshot,
  type Transaction,
} from "./ui";
import "./dashboard.css";

type View =
  "home" | "transactions" | "analytics" | "goals" | "profile" | "onboarding";
const navigation = [
  { view: "home", label: "Overview", mobile: "Home", href: "/", icon: House },
  {
    view: "transactions",
    label: "Transactions",
    mobile: "Activity",
    href: "/transactions",
    icon: ArrowLeftRight,
  },
  {
    view: "analytics",
    label: "Analytics",
    mobile: "Analytics",
    href: "/analytics",
    icon: BarChart3,
  },
  {
    view: "goals",
    label: "Savings goals",
    mobile: "Goals",
    href: "/goals",
    icon: Target,
  },
  {
    view: "profile",
    label: "Profile",
    mobile: "Profile",
    href: "/profile",
    icon: UserRound,
  },
] as const;

function subscribeLocalDate(listener: () => void) {
  const timer = window.setInterval(listener, 60_000);
  window.addEventListener("focus", listener);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", listener);
  };
}

export default function Dashboard({ view }: { view: View }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loadError, setLoadError] = useState("");
  const [month, setMonth] = useState(currentMonth);
  const [quick, setQuick] = useState<{
    transaction?: Transaction;
    preset?: TransactionPreset;
  } | null>(null);
  const [budget, setBudget] = useState<{
    budget?: Budget;
    month: string;
  } | null>(null);
  const [notifications, setNotifications] = useState(false);
  const [notificationError, setNotificationError] = useState("");
  const [suggestAuthenticator, setSuggestAuthenticator] = useState(false);
  const latestRefresh = useRef(0);
  const router = useRouter();
  const today = useSyncExternalStore(subscribeLocalDate, localDay, () => null);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const version = ++latestRefresh.current;
      async function getPage(path: string) {
        const response = await fetch(path, { cache: "no-store", signal });
        if (response.status === 401) {
          router.replace("/login");
          throw new Error("Sign in to continue.");
        }
        if (!response.ok)
          throw new Error("We couldn’t load your finances. Please try again.");
        return response.json();
      }
      const result = (await getPage("/api/finance")) as Snapshot;
      const byId = new Map(result.transactions.map((item) => [item.id, item]));
      const visited = new Set<string>();
      let cursor = result.transactionCursor;
      while (cursor && !signal?.aborted && version === latestRefresh.current) {
        if (visited.has(cursor))
          throw new Error(
            "We couldn’t finish loading your transactions. Please try again.",
          );
        visited.add(cursor);
        const page = (await getPage(
          "/api/finance?cursor=" + encodeURIComponent(cursor),
        )) as FinanceTransactionPage;
        for (const item of page.transactions) byId.set(item.id, item);
        cursor = page.transactionCursor;
      }
      if (!signal?.aborted && version === latestRefresh.current) {
        const transactions = Array.from(byId.values()).sort((first, second) =>
          second.date.localeCompare(first.date),
        );
        setLoadError("");
        setSnapshot({ ...result, transactions, transactionCursor: null });
      }
    },
    [router],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch((error) => {
      if (!controller.signal.aborted)
        setLoadError(
          error instanceof Error ? error.message : "Something went wrong.",
        );
    });
    return () => controller.abort();
  }, [refresh]);

  // Pick up entries from the phone, the daily schedule or another tab.
  useEffect(() => {
    let last = Date.now();
    const update = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 30_000)
        return;
      last = Date.now();
      void refresh().catch(() => undefined);
    };
    const timer = window.setInterval(update, 5 * 60_000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [refresh]);

  useEffect(() => {
    const refreshSession = () => {
      void fetch("/api/auth/session", { cache: "no-store" }).catch(
        () => undefined,
      );
    };
    refreshSession();
    window.addEventListener("focus", refreshSession);
    return () => window.removeEventListener("focus", refreshSession);
  }, []);

  useEffect(() => {
    if (snapshot && !snapshot.user.onboarded && view !== "onboarding")
      router.replace("/onboarding");
    if (snapshot?.user.onboarded && view === "onboarding") router.replace("/");
  }, [router, snapshot, view]);

  const onboardedAt = snapshot?.user.onboardedAt;
  const userId = snapshot?.user.id;
  useEffect(() => {
    if (
      view !== "home" ||
      !userId ||
      !onboardedAt ||
      Date.now() - Date.parse(onboardedAt) > 7 * 86_400_000
    )
      return;
    try {
      if (localStorage.getItem("budgetly.authenticator-dismissed." + userId))
        return;
    } catch {}
    const controller = new AbortController();
    void fetch("/api/security/activity", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const settings = (await response.json()) as { totpEnabled?: boolean };
        if (settings.totpEnabled === false && !controller.signal.aborted)
          setSuggestAuthenticator(true);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [onboardedAt, userId, view]);

  function dismissAuthenticator() {
    setSuggestAuthenticator(false);
    if (userId) {
      try {
        localStorage.setItem(
          "budgetly.authenticator-dismissed." + userId,
          "true",
        );
      } catch {}
    }
  }

  async function refreshAfterMutation() {
    try {
      await refresh();
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Please refresh to see your changes.",
      );
    }
  }

  const mutate: Mutate = async (action: FinanceAction, options) => {
    const response = await fetch("/api/finance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action),
    });
    if (response.status === 401) {
      router.replace("/login");
      throw new Error("Sign in again to continue.");
    }
    if (response.status === 429)
      throw new Error("Too many requests. Please wait a moment and try again.");
    if (!response.ok) {
      const error = (await response.json().catch(() => ({}))) as {
        error?: unknown;
        message?: unknown;
      };
      throw new Error(
        typeof error.error === "string"
          ? error.error
          : typeof error.message === "string"
            ? error.message
            : "Something went wrong. Please try again.",
      );
    }
    const result = (await response.json()) as MutationResult;
    if (options?.refresh !== false) await refreshAfterMutation();
    return result;
  };

  const name = snapshot?.user.name ?? "";
  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.at(0)?.toUpperCase())
    .join("");
  const activeView = navigation.find((item) => item.view === view);
  const unread =
    snapshot?.notifications.filter((item) => !item.readAt).length ?? 0;
  const money = snapshot
    ? currencyFormatter(snapshot.user.currency, snapshot.user.locale)
    : null;
  const onAdd = () => setQuick({});
  const onEdit = (transaction: Transaction) => setQuick({ transaction });
  const onBudget = (entry?: Budget) =>
    setBudget({
      budget: entry,
      month: view === "home" ? currentMonth() : month,
    });
  async function markNotifications(id?: string) {
    setNotificationError("");
    try {
      await mutate(
        id
          ? { action: "notification.read", id }
          : { action: "notification.readAll" },
      );
    } catch (error) {
      setNotificationError(
        error instanceof Error
          ? error.message
          : "Could not update notifications.",
      );
    }
  }

  if (view === "onboarding")
    return (
      <div
        className="bd-shell bd-onboarding-shell"
        data-theme={snapshot?.user.theme}
      >
        <div className="bd-onboarding-wrap">
          <Link href="/" className="bd-brand">
            <span>
              <Wallet size={21} />
            </span>
            Budgetly
          </Link>
          {loadError && (
            <p className="bd-error" role="alert">
              {loadError}
            </p>
          )}
          {snapshot && !snapshot.user.onboarded ? (
            <Onboarding
              snapshot={snapshot}
              mutate={mutate}
              onComplete={() => router.replace("/")}
            />
          ) : (
            !loadError && (
              <div className="bd-loading" aria-label="Loading onboarding">
                <span />
                <span />
              </div>
            )
          )}
        </div>
      </div>
    );

  return (
    <div className="bd-shell" data-theme={snapshot?.user.theme}>
      <a className="bd-skip" href="#budgetly-content">
        Skip to content
      </a>
      <aside className="bd-sidebar">
        <Link href="/" className="bd-brand">
          <span>
            <Wallet size={21} />
          </span>
          Budgetly
        </Link>
        <button
          className="bd-button bd-primary bd-sidebar-add"
          type="button"
          onClick={onAdd}
          disabled={!snapshot?.user.onboarded}
        >
          <Plus size={18} />
          Add transaction
        </button>
        <nav className="bd-side-nav" aria-label="Main navigation">
          {navigation.map(({ view: key, label, href, icon: Icon }) => (
            <Link
              key={key}
              href={href}
              aria-current={view === key ? "page" : undefined}
            >
              <Icon size={19} strokeWidth={1.9} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="bd-sidebar-end">
          <Link href="/profile?section=help" className="bd-sidebar-help">
            <CircleHelp size={18} />
            Help &amp; support
          </Link>
          <Link href="/profile" className="bd-sidebar-user">
            <span className="bd-avatar">
              {initials || <UserRound size={16} />}
            </span>
            <span>
              <strong>{name || "Your profile"}</strong>
              <small>{snapshot?.user.email ?? "Account settings"}</small>
            </span>
            <ChevronDown size={14} />
          </Link>
        </div>
      </aside>
      <div className="bd-main">
        <header className="bd-topbar">
          <div className="bd-topbar-inner">
            <div className="bd-crumb">
              <Link href="/" className="bd-brand bd-mobile-brand">
                <span>
                  <Wallet size={19} />
                </span>
                Budgetly
              </Link>
              <span className="bd-desktop-crumb">{activeView?.label}</span>
            </div>
            <div className="bd-topbar-actions">
              {today && (
                <span className="bd-today">
                  <CalendarDays size={16} />
                  {dateLabel(
                    today,
                    { month: "short", day: "numeric", year: "numeric" },
                    snapshot?.user.locale,
                  )}
                </span>
              )}
              <button
                className="bd-icon-button bd-bell"
                type="button"
                onClick={() => setNotifications(true)}
                disabled={!snapshot}
                aria-label={
                  unread
                    ? "Notifications, " + unread + " unread"
                    : "Notifications"
                }
              >
                <Bell size={19} />
                {unread > 0 && <i />}
              </button>
              <Link
                href="/profile"
                className="bd-avatar bd-top-avatar"
                aria-label="Profile"
              >
                {initials || <UserRound size={16} />}
              </Link>
            </div>
          </div>
        </header>
        <main className="bd-main-inner" id="budgetly-content">
          {loadError && (
            <div className="bd-error bd-load-error" role="alert">
              {loadError}
              <button
                type="button"
                className="bd-button bd-secondary"
                onClick={() => {
                  setLoadError("");
                  void refresh().catch((error) =>
                    setLoadError(
                      error instanceof Error
                        ? error.message
                        : "Loading failed.",
                    ),
                  );
                }}
              >
                Retry
              </button>
            </div>
          )}
          {snapshot && snapshot.user.onboarded && money ? (
            <>
              {view === "home" && (
                <>
                  <Home
                    mutate={mutate}
                    snapshot={snapshot}
                    money={money}
                    month={month}
                    setMonth={setMonth}
                    onAdd={onAdd}
                    onEdit={onEdit}
                    onBudget={onBudget}
                    onPay={(preset) => setQuick({ preset })}
                    securityPrompt={
                      suggestAuthenticator && (
                        <div className="bd-alert">
                          <ShieldCheck size={19} />
                          <div>
                            <strong>Add a second step to sign-in</strong>
                            <p>
                              Set up an authenticator to protect your Budgetly
                              account.
                            </p>
                            <Link
                              href="/profile?section=security"
                              className="bd-text-action"
                              onClick={dismissAuthenticator}
                            >
                              Open security settings <ArrowRight size={14} />
                            </Link>
                          </div>
                          <button
                            type="button"
                            aria-label="Dismiss authenticator recommendation"
                            onClick={dismissAuthenticator}
                          >
                            <X size={17} />
                          </button>
                        </div>
                      )
                    }
                  />
                </>
              )}
              {view === "transactions" && (
                <Transactions
                  snapshot={snapshot}
                  money={money}
                  mutate={mutate}
                  refresh={refreshAfterMutation}
                  onAdd={onAdd}
                  onEdit={onEdit}
                />
              )}
              {view === "analytics" && (
                <Analytics
                  snapshot={snapshot}
                  money={money}
                  month={month}
                  setMonth={setMonth}
                  onBudget={onBudget}
                  onEdit={onEdit}
                />
              )}
              {view === "goals" && (
                <Goals snapshot={snapshot} money={money} mutate={mutate} />
              )}
              {view === "profile" && (
                <Profile
                  snapshot={snapshot}
                  money={money}
                  mutate={mutate}
                  refresh={refreshAfterMutation}
                />
              )}
            </>
          ) : (
            !loadError && (
              <div className="bd-loading" aria-label="Loading your dashboard">
                <span />
                <span />
                <span />
              </div>
            )
          )}
        </main>
      </div>
      <nav className="bd-mobile-nav" aria-label="Mobile navigation">
        {navigation
          .filter(
            (item) => item.view === "home" || item.view === "transactions",
          )
          .map(({ view: key, mobile, href, icon: Icon }) => (
            <Link
              key={key}
              href={href}
              aria-current={view === key ? "page" : undefined}
            >
              <Icon size={21} />
              {mobile}
            </Link>
          ))}
        <button
          className="bd-fab"
          type="button"
          onClick={onAdd}
          disabled={!snapshot?.user.onboarded}
          aria-label="Add transaction"
        >
          <Plus size={25} />
        </button>
        {navigation
          .filter(
            (item) => item.view === "analytics" || item.view === "profile",
          )
          .map(({ view: key, mobile, href, icon: Icon }) => (
            <Link
              key={key}
              href={href}
              aria-current={view === key ? "page" : undefined}
            >
              <Icon size={21} />
              {mobile}
            </Link>
          ))}
      </nav>
      {snapshot && quick && (
        <TransactionEditor
          snapshot={snapshot}
          transaction={quick.transaction}
          preset={quick.preset}
          mutate={mutate}
          onClose={() => setQuick(null)}
        />
      )}
      {snapshot && budget && (
        <BudgetEditor
          snapshot={snapshot}
          mutate={mutate}
          month={budget.month}
          budget={budget.budget}
          onClose={() => setBudget(null)}
        />
      )}
      {snapshot && notifications && (
        <Modal title="Notifications" onClose={() => setNotifications(false)}>
          {notificationError && (
            <p className="bd-error" role="alert">
              {notificationError}
            </p>
          )}
          {!!unread && (
            <button
              type="button"
              className="bd-text-action bd-mark-read"
              onClick={() => void markNotifications()}
            >
              <Check size={16} />
              Mark all as read
            </button>
          )}
          {snapshot.notifications.length ? (
            <div className="bd-list">
              {snapshot.notifications.map((item) => (
                <div className="bd-list-row" key={item.id}>
                  <span className="bd-stat-icon kind-purple">
                    <Bell size={17} />
                  </span>
                  <div>
                    <strong>{item.message}</strong>
                    <small>
                      {dateLabel(
                        item.createdAt,
                        undefined,
                        snapshot.user.locale,
                      )}
                    </small>
                  </div>
                  {!item.readAt && (
                    <button
                      type="button"
                      className="bd-icon-button"
                      aria-label="Mark notification as read"
                      onClick={() => void markNotifications(item.id)}
                    >
                      <Check size={17} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <Empty
              icon={<Bell size={22} />}
              title="You’re up to date"
              detail="Budget alerts and upcoming bill reminders will appear here."
              action={
                <Link
                  href="/profile?section=notifications"
                  onClick={() => setNotifications(false)}
                  className="bd-text-action"
                >
                  Manage notifications <ArrowRight size={15} />
                </Link>
              }
            />
          )}
        </Modal>
      )}
    </div>
  );
}
