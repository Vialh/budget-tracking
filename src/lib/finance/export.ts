import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type ReportRow = {
  date: string;
  type: string;
  merchant: string;
  category: string;
  account: string;
  amount: string;
  currency: string;
  note: string;
};

export function csvCell(value: string): string {
  const safe =
    /^[\t\r]/.test(value) || /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function reportCsv(rows: ReportRow[]): string {
  return [
    "Date,Type,Merchant,Category,Account,Amount,Currency,Note",
    ...rows.map((row) =>
      [
        row.date,
        row.type,
        row.merchant,
        row.category,
        row.account,
        row.amount,
        row.currency,
        row.note,
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\r\n");
}

export async function reportPdf(
  rows: ReportRow[],
): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const dark = rgb(0.12, 0.12, 0.2);
  const indigo = rgb(0.31, 0.27, 0.9);
  const supported = new Set(regular.getCharacterSet());
  const safe = (text: string, maxWidth: number) => {
    let output = "";
    let width = 0;
    for (const character of text) {
      const printable = supported.has(character.codePointAt(0) ?? 0)
        ? character
        : "?";
      const characterWidth = regular.widthOfTextAtSize(printable, 9);
      if (width + characterWidth > maxWidth) break;
      output += printable;
      width += characterWidth;
    }
    return output;
  };
  const positions = [38, 106, 173, 304, 438, 557];
  const headings = ["Date", "Type", "Merchant", "Category", "Amount"];
  const length = rows.length;
  for (let index = 0; index < Math.max(1, length); index += 37) {
    const page = document.addPage([595, 842]);
    page.drawText("Budgetly transaction report", {
      x: 38,
      y: 791,
      size: 22,
      font: bold,
      color: indigo,
    });
    for (const [column, label] of headings.entries()) {
      page.drawText(label, {
        x: positions[column],
        y: 752,
        size: 10,
        font: bold,
        color: dark,
      });
    }
    page.drawLine({
      start: { x: 38, y: 742 },
      end: { x: 557, y: 742 },
      color: indigo,
      thickness: 1,
    });
    for (const [offset, row] of rows.slice(index, index + 37).entries()) {
      const y = 723 - 18 * offset;
      const columns = [
        row.date,
        row.type,
        row.merchant,
        row.category,
        `${row.currency} ${row.amount}`,
      ];
      for (const [column, value] of columns.entries()) {
        const x = positions[column];
        page.drawText(safe(value, positions[column + 1] - x - 8), {
          x,
          y,
          size: 9,
          font: regular,
          color: dark,
        });
      }
    }
    if (!length)
      page.drawText("No confirmed transactions in this date range.", {
        x: 38,
        y: 718,
        size: 11,
        font: regular,
        color: dark,
      });
    page.drawText(
      `Page ${index / 37 + 1} of ${Math.max(1, Math.ceil(length / 37))}`,
      { x: 38, y: 36, size: 9, font: regular, color: dark },
    );
  }
  return new Uint8Array(await document.save());
}
