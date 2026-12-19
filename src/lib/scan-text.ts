// Never treat reference numbers, change or the remaining wallet balance as payment amounts.
const marked =
  /(?:₱|\bphp|\bp|\$|€|£)\s*(\d[\d,]*(?:\.\d{1,4})?)(?!\d|[.,]\d)/i;
const total =
  /\b(grand total|total amount(?: paid)?|total paid|amount paid|amount sent|amount received|amount due|total due|total|amount|you paid|you sent|you received|payment of)\b/i;
const ignore =
  /\b(sub\s*total|vat|tax|fee|discount|balance|change|cash tendered|ref(?:erence)?|account number|points)\b/i;

function units(value: string, digits: number) {
  if (!/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,4})?$/.test(value))
    return;
  const [main, frac = ""] = value.replaceAll(",", "").split(".");
  if (frac.length > digits) return;
  const amount = Number(main) * 10 ** digits + Number(frac.padEnd(digits, "0"));
  if (amount > 0 && amount <= 1_000_000_000) return amount;
}

function dateIn(text: string) {
  const iso = text.match(/\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  const month = text.match(
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2}),?\s+(20\d\d)\b/i,
  );
  const numeric = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/);
  let y = 0,
    m = 0,
    d = 0;
  if (iso) {
    y = +iso[1];
    m = +iso[2];
    d = +iso[3];
  } else if (month) {
    y = +month[3];
    m =
      "jan feb mar apr may jun jul aug sep oct nov dec"
        .split(" ")
        .indexOf(month[1].toLowerCase()) + 1;
    d = +month[2];
  } else if (numeric && (+numeric[2] > 12 || +numeric[1] > 12)) {
    y = +numeric[3];
    m = Math.min(+numeric[1], +numeric[2]);
    d = Math.max(+numeric[1], +numeric[2]);
  }
  const day = new Date(Date.UTC(y, m - 1, d));
  return day.getUTCFullYear() === y &&
    day.getUTCMonth() === m - 1 &&
    day.getUTCDate() === d
    ? day.toISOString().slice(0, 10)
    : "";
}

export function parsePaymentText(
  raw: string,
  currency: string,
  receipt = false,
) {
  const lines = raw
    .slice(0, 12000)
    .split(/\r?\n/)
    .map((l) => l.trim().slice(0, 220))
    .filter(Boolean);
  const text = lines.join("\n");
  if (
    /\b(failed|declined|pending|cancelled|canceled|unsuccessful|otp|verification code|passcode)\b/i.test(
      text,
    )
  )
    return null;
  if (
    (/₱|\bPHP\b/i.test(text) && currency !== "PHP") ||
    (/\bUSD\b/i.test(text) && currency !== "USD") ||
    (/\$/u.test(text) && currency === "PHP") ||
    (/€/u.test(text) && currency !== "EUR") ||
    (/£/u.test(text) && currency !== "GBP")
  )
    return null;
  const digits =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const candidates: { amount: number; rank: number }[] = [];
  for (const [i, line] of lines.entries()) {
    if (ignore.test(line)) continue;
    const label = total.exec(line);
    let value = label
      ? line
          .slice((label.index ?? 0) + label[0].length)
          .replace(/^[\s:=-]+/, "")
      : line;
    if (label && !value) value = lines[i + 1] ?? "";
    const money = marked.exec(value);
    const number =
      money?.[1] ??
      (label
        ? value.match(/^(\d[\d,]*(?:\.\d{1,4})?)(?:\s|$)/)?.[1]
        : undefined);
    const amount = number && units(number, digits);
    if (amount)
      candidates.push({
        amount,
        rank: label ? (/^amount$/i.test(label[0]) ? 2 : 3) : 1,
      });
  }
  const best = Math.max(...candidates.map((c) => c.rank));
  const amounts = new Set(
    candidates.filter((c) => c.rank === best).map((c) => c.amount),
  );
  const amount = amounts.values().next().value;
  if (!amount || amounts.size !== 1) return null;
  const type: "expense" | "income" =
    !receipt && /\b(received|credited|cash in)\b/i.test(text)
      ? "income"
      : "expense";
  const shop =
    lines
      .find((l) =>
        /^(paid to|sent to|merchant|recipient|received from|to)\b/i.test(l),
      )
      ?.replace(
        /^(paid to|sent to|merchant|recipient|received from|to)[\s:]+/i,
        "",
      ) ??
    text.match(/\b(?:to|from)\s+([^\n]{2,70})/i)?.[1] ??
    (receipt ? lines[0] : "");
  const merchant =
    shop &&
    /[a-z]/i.test(shop) &&
    !/\d{5}|@|amount|total|receipt|reference|payment successful/i.test(shop)
      ? shop.slice(0, 80)
      : "";
  const suggestedCategory =
    /jollibee|mcdo|cafe|starbucks|restaurant|foodpanda|grabfood/i.test(merchant)
      ? "Food & Drink"
      : /shopee|lazada/i.test(merchant)
        ? "Shopping"
        : /grabcar|angkas|joyride/i.test(merchant)
          ? "Transportation"
          : undefined;
  const wallet = text.match(/\b(gcash|gotyme|maribank|maya)\b/i)?.[1];
  return {
    amount,
    type,
    merchant,
    date: dateIn(text),
    suggestedCategory,
    wallet,
  };
}
