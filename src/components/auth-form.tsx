"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { useForm, useWatch } from "react-hook-form";
import { ArrowRight, WalletCards } from "lucide-react";
import { Button } from "@/components/ui/button";

export type AuthMode =
  "login" | "register" | "forgot-password" | "verify-email" | "reset-password";
type Fields = { name: string; email: string; password: string; code: string };
const copy = {
  login: [
    "Welcome back",
    "Sign in to see your budget and recent activity.",
    "Sign in",
  ],
  register: [
    "Create an account",
    "Get started with a budget of your own.",
    "Create account",
  ],
  "forgot-password": [
    "Reset your password",
    "Enter your email to request a secure reset link.",
    "Send reset link",
  ],
  "verify-email": [
    "Verify your email",
    "Enter your password to confirm that you requested this change.",
    "Verify email",
  ],
  "reset-password": [
    "Choose a new password",
    "Use a unique password with at least 12 characters.",
    "Save password",
  ],
} as const;

function Brand() {
  return (
    <Link href="/login" className="auth-brand">
      <span className="auth-logo">
        <WalletCards size={18} aria-hidden />
      </span>
      Budgetly
    </Link>
  );
}

export default function AuthForm({
  mode,
  token,
}: {
  mode: AuthMode;
  token?: string;
}) {
  const {
    register,
    handleSubmit,
    getValues,
    control,
    formState: { errors, isSubmitting },
  } = useForm<Fields>({
    defaultValues: { name: "", email: "", password: "", code: "" },
  });
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>();
  const [sending, setSending] = useState(false);
  const isLogin = mode === "login";
  const isRegister = mode === "register";
  const emailOnly = mode === "forgot-password";
  const tokenMode = ["verify-email", "reset-password"].includes(mode);
  const weak = isRegister || mode === "reset-password";
  const router = useRouter();
  const password = useWatch({ control, name: "password" });
  const strength =
    Number(password.length >= 12) +
    Number(password.length >= 16) +
    Number(/[a-z]/i.test(password) && /\d/.test(password)) +
    Number(/[^\da-z]/i.test(password));
  const [title, description, button] = copy[mode];

  async function post(endpoint: string, data: object) {
    const response = await fetch(`/api/auth/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = (await response.json().catch(() => ({}))) as {
      message?: string;
      error?: string;
    };
    setFeedback({
      ok: response.ok,
      text: response.ok
        ? result.message || "Request received."
        : result.error || "Something went wrong. Please try again.",
    });
  }

  async function submit(fields: Fields) {
    setFeedback(undefined);
    try {
      if (isLogin) {
        const result = await signIn("credentials", {
          email: fields.email,
          password: fields.password,
          code: fields.code,
          redirect: false,
        });
        if (result?.ok && !result.error) {
          router.replace("/");
          router.refresh();
          return;
        }
        setFeedback({
          ok: false,
          text: "Sign-in failed. Check your credentials and authentication code, then try again.",
        });
        return;
      }
      if (isRegister)
        await post("register", {
          name: fields.name,
          email: fields.email,
          password: fields.password,
        });
      else if (emailOnly) await post("request-reset", { email: fields.email });
      else
        await post(mode === "verify-email" ? "verify" : "reset", {
          token,
          password: fields.password,
        });
    } catch {
      setFeedback({
        ok: false,
        text: "Something went wrong. Please try again.",
      });
    }
  }

  async function resend() {
    const email = getValues("email");
    if (!email || !email.includes("@")) {
      setFeedback({
        ok: false,
        text: "Enter your email address to request a verification link.",
      });
      return;
    }
    setSending(true);
    try {
      await post("resend", { email });
    } catch {
      setFeedback({
        ok: false,
        text: "Something went wrong. Please try again.",
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="auth-shell">
      <aside className="auth-art" aria-label="Budgetly">
        <Brand />
        <div className="auth-copy">
          <h2>Make room for what matters.</h2>
          <p>See where your money goes and set a budget for what’s next.</p>
        </div>
        <div className="auth-graphic" aria-hidden>
          <div className="auth-ring" />
          <div className="auth-bars">
            <span />
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
        </div>
      </aside>
      <main className="auth-main">
        <section className="auth-panel" aria-labelledby="auth-title">
          <Brand />
          <h1 id="auth-title">{title}</h1>
          <p className="auth-description">{description}</p>
          {tokenMode && !token ? (
            <p className="auth-message is-error" role="alert">
              This link is incomplete. Request a new email and try again.
            </p>
          ) : (
            <form onSubmit={handleSubmit(submit)}>
              {isRegister && (
                <div className="auth-field">
                  <label htmlFor="name">Name</label>
                  <input
                    id="name"
                    autoComplete="name"
                    maxLength={80}
                    required
                    {...register("name", { required: true })}
                  />
                </div>
              )}
              {!tokenMode && (
                <div className="auth-field">
                  <label htmlFor="email">Email</label>
                  <input
                    id="email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                    {...register("email", { required: true })}
                  />
                </div>
              )}
              {!emailOnly && (
                <div className="auth-field">
                  <label htmlFor="password">
                    {mode === "reset-password" ? "New password" : "Password"}
                  </label>
                  <input
                    id="password"
                    type="password"
                    autoComplete={weak ? "new-password" : "current-password"}
                    maxLength={128}
                    required
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={weak ? "strength" : undefined}
                    {...register("password", {
                      required: true,
                      minLength: weak
                        ? { value: 12, message: "Use at least 12 characters." }
                        : undefined,
                    })}
                  />
                  {errors.password?.message && (
                    <small>{errors.password.message}</small>
                  )}
                  {weak && (
                    <div id="strength" className="auth-note">
                      <meter
                        className="auth-meter"
                        min={0}
                        max={4}
                        value={strength}
                        aria-label="Password strength"
                      />
                      Password strength{" "}
                      {["—", "Weak", "Fair", "Good", "Strong"][strength]}
                    </div>
                  )}
                </div>
              )}
              {isLogin && (
                <div className="auth-field">
                  <label htmlFor="code">
                    Authentication or backup code{" "}
                    <span className="auth-note">(if enabled)</span>
                  </label>
                  <input
                    id="code"
                    autoComplete="one-time-code"
                    maxLength={32}
                    {...register("code")}
                  />
                </div>
              )}
              {isLogin && (
                <Link className="auth-link" href="/forgot-password">
                  Forgot password?
                </Link>
              )}
              <Button
                type="submit"
                className="auth-primary"
                disabled={isSubmitting || sending}
              >
                {isSubmitting ? "Please wait…" : button}
                <ArrowRight size={17} aria-hidden />
              </Button>
            </form>
          )}
          {feedback && (
            <div
              className={`auth-message${feedback.ok ? "" : " is-error"}`}
              role={feedback.ok ? "status" : "alert"}
            >
              {feedback.text}
            </div>
          )}
          {isLogin ? (
            <>
              <p className="auth-note">
                New to Budgetly? <Link href="/register">Create an account</Link>
              </p>
              <button
                type="button"
                className="auth-link-button"
                onClick={resend}
                disabled={sending || isSubmitting}
              >
                Resend verification email
              </button>
            </>
          ) : (
            <p className="auth-note">
              <Link href="/login">Back to sign in</Link>
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
