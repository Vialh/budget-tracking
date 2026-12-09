import { cron, sendFinanceReminders } from "@/lib/finance/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const GET = cron(sendFinanceReminders);
