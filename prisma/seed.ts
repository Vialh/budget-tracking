import { loadEnvConfig } from "@next/env";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { hash } from "bcryptjs";
import { z } from "zod";
import { allowedPassword } from "../src/lib/auth-policy";

loadEnvConfig(process.cwd(), true);
if (process.env.NODE_ENV === "production")
  throw new Error("Demo data is disabled in production.");
if (process.env.ALLOW_SEED !== "1")
  throw new Error("Set ALLOW_SEED=1 for a disposable development database.");
const credentials = z
  .object({ SEED_EMAIL: z.email(), SEED_PASSWORD: z.string() })
  .safeParse(process.env);
if (!credentials.success)
  throw new Error("Set SEED_EMAIL and SEED_PASSWORD for the demo account.");
const email = credentials.data.SEED_EMAIL.toLowerCase();
const password = credentials.data.SEED_PASSWORD;
if (!allowedPassword(password, email))
  throw new Error(
    "The demo password must meet the account password requirements.",
  );
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 2 }),
});
const today = new Date();
const date = (monthsAgo: number, day: number) =>
  new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - monthsAgo, day),
  );
const categorySeed = [
  {
    name: "Shopping",
    type: "expense",
    color: "#5144e6",
    icon: "shopping-bag",
    limit: 42000,
  },
  {
    name: "Food & Drink",
    type: "expense",
    color: "#20896c",
    icon: "utensils",
    limit: 50000,
  },
  {
    name: "Subscription",
    type: "expense",
    color: "#ac7810",
    icon: "repeat",
    limit: 9500,
  },
  {
    name: "Education",
    type: "expense",
    color: "#d4583b",
    icon: "graduation-cap",
    limit: 21000,
  },
  {
    name: "Transportation",
    type: "expense",
    color: "#1d7fb1",
    icon: "bus",
    limit: 22000,
  },
  {
    name: "Other",
    type: "expense",
    color: "#73788d",
    icon: "layers",
    limit: 10000,
  },
  {
    name: "Salary",
    type: "income",
    color: "#25806e",
    icon: "briefcase",
    limit: 0,
  },
  {
    name: "Investment",
    type: "income",
    color: "#7447be",
    icon: "trending-up",
    limit: 0,
  },
] as const;
const expenses = [
  ["Neighborhood market", 1, 6250],
  ["Transit pass", 4, 4600],
  ["Bookshop", 3, 3200],
  ["Home supplies", 0, 9800],
  ["Music plan", 2, 1099],
  ["Lunch with friends", 1, 4275],
  ["Online workshop", 3, 11900],
  ["Bike repair", 4, 6500],
  ["Pharmacy", 5, 2100],
  ["Streaming plan", 2, 1599],
  ["Coffee bar", 1, 1175],
  ["Clothing", 0, 14500],
] as const;

async function seed() {
  const passwordHash = await hash(password, 12);
  await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: "Jamie Morgan",
        email,
        passwordHash,
        emailVerified: new Date(),
        onboarded: true,
        onboardedAt: new Date(),
      },
    });
    const userId = user.id;
    const checking = await tx.account.create({
      data: {
        userId,
        name: "Main checking",
        type: "bank",
        openingBalance: 280000,
      },
    });
    const cash = await tx.account.create({
      data: {
        userId,
        name: "Cash wallet",
        type: "cash",
        openingBalance: 18000,
      },
    });
    const categories = await Promise.all(
      categorySeed.map(({ name, type, color, icon }) =>
        tx.category.create({ data: { userId, name, type, color, icon } }),
      ),
    );
    for (const monthsAgo of [2, 1, 0]) {
      const month = date(monthsAgo, 1);
      await tx.budget.createMany({
        data: [
          { userId, month, scope: "total", limit: 180000 },
          ...categorySeed.flatMap(({ limit }, index) =>
            limit
              ? [
                  {
                    userId,
                    month,
                    scope: categories[index].id,
                    categoryId: categories[index].id,
                    limit,
                  },
                ]
              : [],
          ),
        ],
      });
      const dateLimit = monthsAgo === 0 ? today.getUTCDate() : 28;
      await tx.transaction.createMany({
        data: [
          {
            userId,
            accountId: checking.id,
            categoryId: categories[6].id,
            merchant: "Studio payroll",
            amount: 368000,
            date: month,
            type: "income",
          },
          ...(dateLimit >= 4
            ? [
                {
                  userId,
                  accountId: checking.id,
                  categoryId: categories[7].id,
                  merchant: "Index dividend",
                  amount: 12600 + monthsAgo * 1100,
                  date: date(monthsAgo, 4),
                  type: "income" as const,
                },
              ]
            : []),
          ...expenses.flatMap(([merchant, category, amount], index) =>
            index * 2 + 1 > dateLimit
              ? []
              : [
                  {
                    userId,
                    accountId: index % 4 === 0 ? cash.id : checking.id,
                    categoryId: categories[category].id,
                    merchant,
                    amount: amount + monthsAgo * 130,
                    date: date(monthsAgo, index * 2 + 1),
                    type: "expense" as const,
                  },
                ],
          ),
        ],
      });
    }
    await tx.savingsGoal.create({
      data: {
        userId,
        name: "Emergency reserve",
        target: 350000,
        deadline: date(-8, 15),
        icon: "shield",
        contributions: { create: { amount: 85000, date: date(0, 1) } },
      },
    });
    await tx.savingsGoal.create({
      data: {
        userId,
        name: "Weekend getaway",
        target: 80000,
        deadline: date(-4, 15),
        icon: "plane",
        contributions: { create: { amount: 22500, date: date(0, 1) } },
      },
    });
    await tx.recurringRule.create({
      data: {
        userId,
        name: "Music plan",
        type: "expense",
        amount: 1099,
        merchant: "Music plan",
        categoryId: categories[2].id,
        accountId: checking.id,
        frequency: "monthly",
        startDate: date(-1, 1),
        nextRunAt: date(-1, 1),
      },
    });
  });
}

seed()
  .catch(() => {
    process.stderr.write(
      "Demo seed failed. Check that the database is disposable and the demo email is unused.\n",
    );
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
