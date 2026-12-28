ALTER TABLE "Account"
  ADD COLUMN "statementDay" INTEGER,
  ADD COLUMN "dueDay" INTEGER,
  ADD CONSTRAINT "Account_card_days_check" CHECK (
    ("statementDay" IS NULL AND "dueDay" IS NULL)
    OR ("statementDay" IS NOT NULL AND "dueDay" IS NOT NULL
      AND "statementDay" BETWEEN 1 AND 31 AND "dueDay" BETWEEN 1 AND 31)
  );
ALTER TABLE "GoalContribution" ADD COLUMN "accountId" UUID;
ALTER TABLE "GoalContribution"
  ADD CONSTRAINT "GoalContribution_userId_accountId_fkey"
  FOREIGN KEY ("userId", "accountId") REFERENCES "Account"("userId", "id")
  ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE INDEX "GoalContribution_userId_accountId_idx"
  ON "GoalContribution"("userId", "accountId");
