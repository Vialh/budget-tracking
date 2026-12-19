import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePaymentText as parse } from "../src/lib/scan-text";

test("receipt uses total rather than subtotal, tendered amount or change", () => {
  const result = parse(
    "Jollibee\nDecember 14, 2026\nSubtotal PHP 220.00\nVAT PHP 30.00\nTotal PHP 250.00\nCash PHP 500.00\nChange PHP 250.00",
    "PHP",
    true,
  );
  assert.equal(result?.amount, 25000);
  assert.equal(result?.date, "2026-12-14");
  assert.equal(result?.merchant, "Jollibee");
  assert.equal(result?.suggestedCategory, "Food & Drink");
});
test("payment screenshots ignore references, fees and wallet balances", () => {
  const item = parse(
    "GCash\nSent to Maria\nAmount\nPHP 1,200.50\nFee PHP 1.00\nRef No. 0123456789\nBalance PHP 100.00",
    "PHP",
  );
  assert.equal(item?.amount, 120050);
  assert.equal(item?.merchant, "Maria");
  assert.equal(item?.wallet, "GCash");
  assert.equal(item?.type, "expense");
  assert.equal(
    parse("GoTyme\nYou received ₱500.00 from Kai", "PHP")?.type,
    "income",
  );
});
test("ambiguous, imprecise or failed payments require manual entry", () => {
  for (const text of [
    "Payment failed\nPHP 100.00",
    "Amount 250.001",
    "Total 0",
    "Ref No. 99999999",
    "Total 125\nTotal 175",
    "Balance ₱45",
    "OTP 999999\nPHP 20.00",
    "₱12.345",
    "PHP 50\nPHP 70",
  ])
    assert.equal(parse(text, "PHP"), null, text);
  assert.equal(parse("Total PHP 100", "USD"), null);
  assert.equal(parse("Amount 120.00\n03/04/2026", "PHP")?.date, "");
});
