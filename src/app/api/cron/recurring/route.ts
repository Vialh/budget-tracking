import { createRecurringTransactions, cron } from "@/lib/finance/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const GET = cron(createRecurringTransactions);
