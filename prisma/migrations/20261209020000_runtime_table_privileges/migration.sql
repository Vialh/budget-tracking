-- Apply the documented least-privilege grants when the standard runtime
-- role exists. Disposable databases may use a single test role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'budgetly_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      "User", "Account", "Category", "Transaction", "Budget", "RecurringRule",
      "SavingsGoal", "GoalContribution", "CategoryRule", "Notification",
      "AuditLog", "AuthSession", "BackupCode", "VerificationToken"
    TO budgetly_app;
  END IF;
END
$$;
