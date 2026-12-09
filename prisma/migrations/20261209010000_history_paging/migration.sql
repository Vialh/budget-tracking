CREATE INDEX "Transaction_owner_history_idx" ON "Transaction"("userId", "date" DESC, "createdAt" DESC, "id");
CREATE INDEX "Transaction_owner_export_idx" ON "Transaction"("userId", "id");
CREATE INDEX "AuditLog_owner_export_idx" ON "AuditLog"("userId", "id");
