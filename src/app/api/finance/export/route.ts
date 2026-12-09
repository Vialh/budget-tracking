import { writeAudit } from "@/lib/auth-infrastructure";
import { db } from "@/lib/db";
import { api, HttpError, readJson } from "@/lib/http";
import { reportSchema } from "@/lib/finance/contracts";
import { reportCsv, reportPdf, type ReportRow } from "@/lib/finance/export";
import { utcDate } from "@/lib/finance/schedule";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const POST = api(async (request, session) => {
  const parsed = reportSchema.safeParse(await readJson(request, 4096));
  if (new URL(request.url).search || !parsed.success)
    throw new HttpError(400, "Check the report format and date range.");
  const { format, from, to } = parsed.data;
  const take = format === "pdf" ? 2001 : 5001;
  const userId = session.id;
  const [user, entries] = await db.$transaction(
    [
      db.user.findUnique({ where: { id: userId }, select: { currency: true } }),
      db.transaction.findMany({
        where: {
          userId,
          status: "confirmed",
          date: {
            gte: from ? utcDate(from) : undefined,
            lte: to ? utcDate(to) : undefined,
          },
        },
        orderBy: [{ date: "asc" }, { id: "asc" }],
        take,
        select: {
          date: true,
          type: true,
          merchant: true,
          amount: true,
          note: true,
          account: { select: { name: true } },
          category: { select: { name: true } },
          transferAccount: { select: { name: true } },
        },
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  if (!user) throw new HttpError(403, "Finance resource is unavailable.");
  if (entries.length === take)
    throw new HttpError(413, "Choose a shorter date range for this report.");
  const fractionDigits =
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: user.currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const rows: ReportRow[] = entries.map((entry) => ({
    date: entry.date.toISOString().slice(0, 10),
    type: entry.type,
    merchant: entry.merchant ?? "",
    category: entry.category?.name ?? "",
    account: entry.transferAccount
      ? `${entry.account.name} → ${entry.transferAccount.name}`
      : entry.account.name,
    amount: (entry.amount / 10 ** fractionDigits).toFixed(fractionDigits),
    currency: user.currency,
    note: entry.note ?? "",
  }));
  const body =
    format === "csv" ? `\ufeff${reportCsv(rows)}` : await reportPdf(rows);
  await writeAudit("DATA_EXPORT", userId, request.headers, {
    format,
    scope: "reports",
  });
  return new Response(body, {
    headers: {
      "Content-Type":
        format === "csv" ? "text/csv; charset=utf-8" : "application/pdf",
      "Content-Disposition": `attachment; filename="budgetly-transactions.${format}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
});
