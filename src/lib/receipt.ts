const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function receiptFormat(bytes: Buffer) {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  )
    return "jpeg";
  if (bytes.subarray(0, 8).equals(pngSignature)) return "png";
  if (
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "webp";
  return null;
}

export function toMinorUnits(value: string, currency: string) {
  if (!/^\d{1,10}(?:\.\d{1,4})?$/.test(value)) return null;
  const decimals =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const [major, fraction = ""] = value.split(".");
  if (fraction.length > decimals) return null;
  const minor =
    Number(major) * 10 ** decimals + Number(fraction.padEnd(decimals, "0"));
  return Number.isSafeInteger(minor) && minor > 0 && minor <= 1_000_000_000
    ? minor
    : null;
}
