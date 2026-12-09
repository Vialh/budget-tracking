ALTER TABLE "User" ADD COLUMN "incomePreference" VARCHAR(16) NOT NULL DEFAULT 'employee';
ALTER TABLE "User" ADD CONSTRAINT "user_income_preference" CHECK ("incomePreference" IN ('student','employee','both'));
