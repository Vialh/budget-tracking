"use client";

import { useMemo, useRef, useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { financeDate, type FinanceAction } from "@/lib/finance/contracts";
import {
  amountFactor,
  Empty,
  Field,
  Modal,
  type Money,
  type Mutate,
  type Snapshot,
} from "./ui";

type ImportRow = Extract<
  FinanceAction,
  { action: "transaction.import" }
>["rows"][number];
type Mapping = {
  date: string;
  amount: string;
  merchant: string;
  type: string;
  note: string;
  category: string;
};
type NumberFormat = "decimal-point" | "decimal-comma";
const choices = [
  ["date", "Date"],
  ["amount", "Amount"],
  ["merchant", "Merchant"],
  ["type", "Type"],
  ["note", "Note"],
  ["category", "Category"],
] as const;
const emptyMapping = {
  date: "",
  amount: "",
  merchant: "",
  type: "",
  note: "",
  category: "",
};

function parseCSV(input: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let quoteClosed = false;
  for (
    let index = input.charCodeAt(0) === 0xfeff ? 1 : 0;
    index < input.length;
    index++
  ) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        quoteClosed = true;
      } else field += char;
      continue;
    }
    if (char === '"') {
      if (field || quoteClosed)
        throw new Error("The CSV has an unexpected quote.");
      quoted = true;
    } else if (char === "," || char === "\r" || char === "\n") {
      row.push(field.trim());
      field = "";
      quoteClosed = false;
      if (char !== ",") {
        if (char === "\r" && input[index + 1] === "\n") index++;
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (rows.length > 5001)
          throw new Error("Choose a CSV with up to 5,000 data rows.");
      }
    } else if (quoteClosed && char.trim())
      throw new Error("The CSV has an invalid quoted field.");
    else if (!quoteClosed) field += char;
  }
  if (quoted) throw new Error("The CSV contains an unfinished quoted field.");
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  if (rows.length > 5001)
    throw new Error("Choose a CSV with up to 5,000 data rows.");
  if (rows.length < 2)
    throw new Error("Include a header row and at least one transaction.");
  if (rows[0].length > 100)
    throw new Error("Choose a CSV with up to 100 columns.");
  return rows;
}

function fingerprint(row: {
  amount: number;
  date: string;
  merchant?: string | null;
  accountId: string;
  type: string;
}) {
  const merchant = Array.from(
    (row.merchant ?? "")
      .normalize("NFKC")
      .trim()
      .replace(/\s+/gu, " ")
      .toLowerCase(),
  )
    .slice(0, 120)
    .join("");
  return JSON.stringify([
    row.accountId,
    row.type,
    row.amount,
    row.date.slice(0, 10),
    merchant,
  ]);
}

function statementAmount(
  value: string,
  format: NumberFormat,
  currency: string,
) {
  if (value.length > 40) return null;
  const normalized = value
    .replace(/^\((.*)\)$/u, "-$1")
    .replace(/^([+-]?)\s*\p{Sc}\s*/u, "$1")
    .replace(/\s*\p{Sc}$/u, "");
  const comma = format === "decimal-comma";
  const shape = comma
    ? /^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/
    : /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
  if (!shape.test(normalized)) return null;
  const factor = amountFactor(currency);
  const digits = Math.round(Math.log10(factor));
  const [whole, fraction = ""] = normalized
    .replace(/^[+-]/, "")
    .replace(comma ? /\./g : /,/g, "")
    .split(comma ? "," : ".");
  if (fraction.length > digits) return null;
  const amount = Number(whole) * factor + Number(fraction.padEnd(digits, "0"));
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000)
    return null;
  return { amount, negative: normalized.startsWith("-") };
}

function defaultMapping(headers: string[], userId: string) {
  let saved: Partial<Mapping> = {};
  try {
    saved = JSON.parse(
      localStorage.getItem("budgetly.csv-map." + userId) ?? "{}",
    );
  } catch {}
  const guesses = {
    date: /date|posted|time/i,
    amount: /amount|total|value/i,
    merchant: /merchant|description|payee|narrative/i,
    type: /type|direction|flow/i,
    note: /note|memo|reference/i,
    category: /categor/i,
  };
  const mapping = { ...emptyMapping };
  for (const [key] of choices) {
    const preference = headers.indexOf(saved[key] ?? "");
    const index =
      preference >= 0
        ? preference
        : headers.findIndex((header) => guesses[key].test(header));
    mapping[key] = index < 0 ? "" : String(index);
  }
  return mapping;
}

export function ImportSheet({
  snapshot,
  money,
  mutate,
  refresh,
  onClose,
}: {
  snapshot: Snapshot;
  money: Money;
  mutate: Mutate;
  refresh: () => Promise<void>;
  onClose: () => void;
}) {
  const accounts = snapshot.accounts.filter((account) => !account.archivedAt);
  const [data, setData] = useState<string[][]>([]);
  const [fileFingerprint, setFileFingerprint] = useState("");
  const [mapping, setMapping] = useState<Mapping>(emptyMapping);
  const [numberFormat, setNumberFormat] =
    useState<NumberFormat>("decimal-point");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [selectedDuplicates, setSelectedDuplicates] = useState<Set<number>>(
    () => new Set(),
  );
  const [processed, setProcessed] = useState<Set<number>>(() => new Set());
  const [duplicatePage, setDuplicatePage] = useState(0);
  const [error, setError] = useState("");
  const [loadingFile, setLoadingFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [imported, setImported] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const currentFile = useRef(0);
  const headers = data[0] ?? [];
  const result = useMemo(() => {
    if (!mapping.date || !mapping.amount || !accountId)
      return { rows: [], invalid: 0, collisions: [] };
    const seen = new Set(snapshot.transactions.map(fingerprint));
    const rows: ImportRow[] = [];
    const collisions: ImportRow[] = [];
    let invalid = 0;
    for (let rowIndex = 0; rowIndex < data.length - 1; rowIndex++) {
      if (processed.has(rowIndex)) continue;
      const record = data[rowIndex + 1];
      const cell = (column: keyof Mapping) =>
        mapping[column] ? (record[Number(mapping[column])]?.trim() ?? "") : "";
      const date = cell("date").slice(0, 10);
      const parsedAmount = statementAmount(
        cell("amount"),
        numberFormat,
        snapshot.user.currency,
      );
      const typeCell = cell("type").toLowerCase();
      const type = ["income", "credit", "deposit", "cr"].includes(typeCell)
        ? "income"
        : ["expense", "debit", "withdrawal", "dr"].includes(typeCell)
          ? "expense"
          : !typeCell
            ? parsedAmount?.negative
              ? "expense"
              : "income"
            : null;
      const merchant = cell("merchant");
      const note = cell("note");
      const category = snapshot.categories.find(
        (item) =>
          item.type === type &&
          item.name.toLowerCase() === cell("category").toLowerCase(),
      );
      if (
        record.length !== data[0].length ||
        !financeDate.safeParse(date).success ||
        !type ||
        !parsedAmount ||
        merchant.length > 120 ||
        note.length > 500
      ) {
        invalid++;
        continue;
      }
      const row: ImportRow = {
        rowIndex,
        date,
        type,
        amount: parsedAmount.amount,
        merchant: merchant || undefined,
        note: note || undefined,
        accountId,
        categoryId: category?.id,
      };
      const key = fingerprint(row);
      if (seen.has(key)) {
        collisions.push(row);
        continue;
      }
      seen.add(key);
      rows.push(row);
    }
    return { rows, invalid, collisions };
  }, [
    accountId,
    data,
    mapping,
    numberFormat,
    processed,
    snapshot.categories,
    snapshot.transactions,
    snapshot.user.currency,
  ]);
  const includedMatches = result.collisions.filter((row) =>
    selectedDuplicates.has(row.rowIndex),
  );
  const importCount = result.rows.length + includedMatches.length;
  const duplicatePageSize = 10;
  const visibleCollisions = result.collisions.slice(
    duplicatePage * duplicatePageSize,
    (duplicatePage + 1) * duplicatePageSize,
  );

  function clearDuplicateChoices() {
    setSelectedDuplicates(new Set());
    setDuplicatePage(0);
    setProcessed(new Set());
    setImported(0);
    setSkipped(0);
  }

  async function selectFile(file?: File) {
    if (!file) return;
    const fileVersion = ++currentFile.current;
    setLoadingFile(true);
    setError("");
    setComplete(false);
    setData([]);
    setFileFingerprint("");
    clearDuplicateChoices();
    try {
      if (
        !file.name.toLowerCase().endsWith(".csv") ||
        file.size > 2 * 1024 * 1024
      )
        throw new Error("Choose a .csv file under 2 MB.");
      const bytes = await file.arrayBuffer();
      const rows = parseCSV(new TextDecoder().decode(bytes));
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      if (fileVersion !== currentFile.current) return;
      setMapping(defaultMapping(rows[0], snapshot.user.id));
      setFileFingerprint(
        Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join(""),
      );
      setData(rows);
    } catch (reason) {
      if (fileVersion === currentFile.current)
        setError(
          reason instanceof Error
            ? reason.message
            : "Could not read the CSV file.",
        );
    } finally {
      if (fileVersion === currentFile.current) setLoadingFile(false);
    }
  }

  async function importRows() {
    setError("");
    setBusy(true);
    let count = imported;
    let duplicates = skipped;
    const queued = [
      ...result.rows,
      ...includedMatches.map((row) => ({ ...row, allowDuplicate: true })),
    ].sort((a, b) => a.rowIndex - b.rowIndex);
    try {
      for (let index = 0; index < queued.length; index += 200) {
        const rows = queued.slice(index, index + 200);
        const batch = await mutate(
          {
            action: "transaction.import",
            fileFingerprint,
            rows,
          },
          { refresh: false },
        );
        count += batch.inserted ?? 0;
        duplicates += batch.duplicates ?? 0;
        setImported(count);
        setSkipped(duplicates);
        setProcessed(
          (previous) =>
            new Set([...previous, ...rows.map((row) => row.rowIndex)]),
        );
      }
      const headerMapping = Object.fromEntries(
        choices.map(([key]) => [
          key,
          mapping[key] ? (headers[Number(mapping[key])] ?? "") : "",
        ]),
      );
      try {
        localStorage.setItem(
          "budgetly.csv-map." + snapshot.user.id,
          JSON.stringify(headerMapping),
        );
      } catch {}
      setComplete(true);
    } catch (reason) {
      setError(
        (reason instanceof Error ? reason.message : "Import stopped.") +
          " You can retry the remaining rows.",
      );
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Import transactions"
      description="Upload a CSV, match the columns, and review before importing."
      onClose={busy ? undefined : onClose}
    >
      {complete ? (
        <Empty
          title="Import complete"
          icon={<FileSpreadsheet size={22} />}
          detail={
            imported +
            " transactions imported." +
            (skipped ? " " + skipped + " matches skipped." : "") +
            " Open Needs review to approve imported transactions."
          }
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
        <div className="bd-form">
          <Field label="CSV file">
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={(event) => void selectFile(event.target.files?.[0])}
            />
          </Field>
          {loadingFile && (
            <p className="bd-form-note" role="status">
              Reading the CSV…
            </p>
          )}
          {!!data.length && (
            <>
              <Field label="Account">
                <select
                  required
                  value={accountId}
                  disabled={busy}
                  onChange={(event) => {
                    setAccountId(event.target.value);
                    clearDuplicateChoices();
                  }}
                >
                  <option value="">Choose account</option>
                  {accounts.map((account) => (
                    <option value={account.id} key={account.id}>
                      {account.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Amount format">
                <select
                  value={numberFormat}
                  disabled={busy}
                  onChange={(event) => {
                    setNumberFormat(event.target.value as NumberFormat);
                    clearDuplicateChoices();
                  }}
                >
                  <option value="decimal-point">
                    1,234.56 (decimal point)
                  </option>
                  <option value="decimal-comma">
                    1.234,56 (decimal comma)
                  </option>
                </select>
              </Field>
              <div className="bd-form-grid">
                {choices.map(([key, label]) => (
                  <Field
                    label={
                      label +
                      (key === "date" || key === "amount"
                        ? " column"
                        : " (optional)")
                    }
                    key={key}
                  >
                    <select
                      value={mapping[key]}
                      disabled={busy}
                      onChange={(event) => {
                        setMapping({ ...mapping, [key]: event.target.value });
                        clearDuplicateChoices();
                      }}
                    >
                      <option value="">Skip</option>
                      {headers.map((header, index) => (
                        <option value={String(index)} key={index}>
                          {header || "Column " + (index + 1)}
                        </option>
                      ))}
                    </select>
                  </Field>
                ))}
              </div>
              <p className="bd-form-note">
                Use YYYY-MM-DD dates. Without a type column, positive amounts
                are income and negative amounts are expenses.
              </p>
              <div className="bd-import-preview">
                <strong>
                  {importCount} ready ·{" "}
                  {result.collisions.length - includedMatches.length} possible
                  duplicates skipped · {result.invalid} invalid
                </strong>
                {result.rows.slice(0, 6).map((row, index) => (
                  <div key={index}>
                    <span>{row.date}</span>
                    <span>{row.merchant ?? row.type}</span>
                    <strong>{money(row.amount)}</strong>
                  </div>
                ))}
              </div>
              {visibleCollisions.length > 0 && (
                <details className="bd-duplicate-review">
                  <summary>
                    Review possible duplicates ({result.collisions.length})
                  </summary>
                  <p className="bd-form-note">
                    Check a row to include it if it represents a separate
                    transaction.
                  </p>
                  <div className="bd-list">
                    {visibleCollisions.map((row) => (
                      <label className="bd-list-row" key={row.rowIndex}>
                        <input
                          type="checkbox"
                          checked={selectedDuplicates.has(row.rowIndex)}
                          disabled={busy}
                          onChange={(event) => {
                            const next = new Set(selectedDuplicates);
                            if (event.target.checked) next.add(row.rowIndex);
                            else next.delete(row.rowIndex);
                            setSelectedDuplicates(next);
                          }}
                        />
                        <div>
                          <strong>
                            {row.merchant ?? row.type} · {money(row.amount)}
                          </strong>
                          <small>
                            {row.date} · CSV row {row.rowIndex + 1}
                          </small>
                        </div>
                      </label>
                    ))}
                  </div>
                  {result.collisions.length > duplicatePageSize && (
                    <div className="bd-confirm">
                      <button
                        type="button"
                        className="bd-button bd-secondary"
                        disabled={busy || duplicatePage === 0}
                        onClick={() => setDuplicatePage(duplicatePage - 1)}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className="bd-button bd-secondary"
                        disabled={
                          busy ||
                          (duplicatePage + 1) * duplicatePageSize >=
                            result.collisions.length
                        }
                        onClick={() => setDuplicatePage(duplicatePage + 1)}
                      >
                        Next
                      </button>
                    </div>
                  )}
                </details>
              )}
              <button
                type="button"
                className="bd-button bd-primary bd-submit"
                disabled={busy || !fileFingerprint || !importCount}
                onClick={() => void importRows()}
              >
                {busy
                  ? "Importing…"
                  : "Import " + importCount + " transactions"}
              </button>
            </>
          )}
          {error && (
            <p className="bd-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
