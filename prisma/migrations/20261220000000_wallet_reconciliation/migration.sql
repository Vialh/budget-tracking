CREATE TABLE "WalletReconciliation" (
  "id" UUID PRIMARY KEY,
  "userId" UUID NOT NULL,
  "accountId" UUID NOT NULL,
  "actual" INTEGER NOT NULL,
  "difference" INTEGER NOT NULL,
  "adjustment" INTEGER NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WalletReconciliation_account_fk" FOREIGN KEY ("userId","accountId")
    REFERENCES "Account"("userId","id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "WalletReconciliation_amount_check" CHECK ("difference" <> 0 AND ("adjustment" = 0 OR "adjustment" = "difference"))
);
CREATE INDEX "WalletReconciliation_userId_accountId_createdAt_idx"
  ON "WalletReconciliation"("userId","accountId","createdAt");
CREATE INDEX "WalletReconciliation_userId_id_idx" ON "WalletReconciliation"("userId","id");
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'budgetly_app') THEN
    GRANT SELECT, INSERT ON "WalletReconciliation" TO budgetly_app;
  END IF;
END
$$;