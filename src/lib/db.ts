import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

export function createDatabase(connectionString?: string) {
  const requestedSize = Number(process.env.DATABASE_POOL_MAX ?? 3);
  const poolMax =
    Number.isInteger(requestedSize) && requestedSize >= 1 && requestedSize <= 10
      ? requestedSize
      : 3;
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      max: poolMax,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    }),
  });
}

const state = globalThis as typeof globalThis & { budgetlyDb?: PrismaClient };
export const db = state.budgetlyDb ?? createDatabase(process.env.DATABASE_URL);
if (process.env.NODE_ENV !== "production") state.budgetlyDb = db;
