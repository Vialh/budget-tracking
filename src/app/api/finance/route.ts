import { api, HttpError, readJson } from "@/lib/http";
import { financeActionSchema } from "@/lib/finance/contracts";
import { mutateFinance } from "@/lib/finance/mutations";
import { FinanceAccessError } from "@/lib/finance/ownership";
import {
  InvalidTransactionCursor,
  loadFinanceSnapshot,
  loadTransactionPage,
} from "@/lib/finance/snapshot";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function rejectQuery(request: Request) {
  if (new URL(request.url).search)
    throw new HttpError(400, "Unexpected query parameters.");
}

export const GET = api(async (request, user) => {
  const query = new URL(request.url).searchParams;
  const cursors = query.getAll("cursor");
  if (query.size !== cursors.length || cursors.length > 1)
    throw new HttpError(400, "Unexpected query parameters.");
  try {
    const result = cursors.length
      ? await loadTransactionPage(user.id, cursors[0])
      : await loadFinanceSnapshot(user.id);
    return Response.json(result);
  } catch (error) {
    if (error instanceof InvalidTransactionCursor)
      throw new HttpError(400, "Invalid transaction page cursor.");
    if (error instanceof FinanceAccessError)
      throw new HttpError(403, "Finance resource is unavailable.");
    throw error;
  }
});

export const POST = api(async (request, user) => {
  rejectQuery(request);
  const parsed = financeActionSchema.safeParse(
    await readJson(request, 2 * 1024 * 1024),
  );
  if (!parsed.success)
    throw new HttpError(400, "Check the required fields and values.");
  try {
    const result = await mutateFinance(user.id, parsed.data);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof FinanceAccessError)
      throw new HttpError(403, "Finance resource is unavailable.");
    throw error;
  }
});
