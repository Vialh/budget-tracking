"use client";
import { useState } from "react";
import { Field, type Snapshot } from "./ui";

export function Phone({ snapshot }: { snapshot: Snapshot }) {
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const accounts = snapshot.accounts.filter((a) => !a.archivedAt);
  const [picked, setPicked] = useState<Record<string, string>>({});
  async function connect(remove: boolean) {
    setBusy(true);
    setCode("");
    setMessage("");
    try {
      const res = await fetch("/api/phone", {
        method: remove ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          Object.entries(picked)
            .filter(([, v]) => v)
            .map(([wallet, accountId]) => ({ wallet, accountId })),
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Please try again.");
        return;
      }
      if (remove)
        setMessage(
          "Phone disconnected. Unused pairing codes have been cancelled.",
        );
      else {
        setCode(data.code);
        setMessage(
          "Enter this code in Budgetly on Android within five minutes. Keep it private.",
        );
      }
    } catch {
      setMessage("Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="bd-form">
      <a href="/api/phone/download" download className="bd-button bd-secondary">
        Download Budgetly for Android · v0.2
      </a>
      <p>
        Choose where to record each wallet’s peso transactions. A new code
        disconnects the previous phone. Pairing lasts up to 90 days.
      </p>
      {snapshot.user.currency !== "PHP" ? (
        <p>
          Tracking requires PHP. Changing currency does not convert existing
          amounts.
        </p>
      ) : !accounts.length ? (
        <p>Add an account under Profile → Accounts first.</p>
      ) : (
        <>
          {["GCash", "GoTyme", "MariBank", "Maya"].map((wallet) => (
            <Field key={wallet} label={wallet}>
              <select
                disabled={busy}
                value={picked[wallet] || ""}
                onChange={(e) => {
                  setCode("");
                  setMessage("");
                  setPicked({ ...picked, [wallet]: e.target.value });
                }}
              >
                <option value="">Off</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
          ))}
          <button
            type="button"
            className="bd-button bd-primary"
            disabled={busy || !Object.values(picked).some(Boolean)}
            onClick={() => connect(false)}
          >
            Generate pairing code
          </button>
        </>
      )}
      {code && (
        <strong className="text-center font-mono text-xl select-all">
          {code.match(/.{4}/g)?.join(" ")}
        </strong>
      )}
      <p role="status">{message}</p>
      <button
        type="button"
        className="bd-button bd-secondary"
        disabled={busy}
        onClick={() => connect(true)}
      >
        Disconnect phone
      </button>
    </div>
  );
}
