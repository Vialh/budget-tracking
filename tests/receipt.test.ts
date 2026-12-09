import assert from "node:assert/strict";
import test from "node:test";
import { receiptFormat, toMinorUnits } from "../src/lib/receipt";

test("requires JPEG, PNG or WebP magic bytes independent of supplied metadata", () => {
  assert.equal(receiptFormat(Buffer.from([255, 216, 255, 0])), "jpeg");
  assert.equal(
    receiptFormat(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    "png",
  );
  assert.equal(receiptFormat(Buffer.from("RIFF0000WEBP")), "webp");
  assert.equal(receiptFormat(Buffer.from("<svg></svg>")), null);
});

test("converts decimal strings without floating-point rounding", () => {
  assert.equal(toMinorUnits("199.09", "USD"), 19909);
  assert.equal(toMinorUnits("200", "JPY"), 200);
  assert.equal(toMinorUnits("2.999", "KWD"), 2999);
  assert.equal(toMinorUnits("0.001", "USD"), null);
  assert.equal(toMinorUnits("9e3", "USD"), null);
});
