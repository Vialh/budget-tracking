# Budgetly

Budgetly is a personal budgeting app for tracking income, expenses, account transfers, budgets, savings goals and recurring bills. It uses the Next.js App Router and PostgreSQL, with a responsive web interface and installable PWA manifest.

## What runs automatically

- **Budgets** carry over from last month when a new month starts. A month you already started, or cleared, is left alone. Turn this off under Profile → Notifications & automation.
- **Recurring entries** are created on their due date. Schedules set to "Record automatically" are confirmed straight away, unless the wallet cannot cover the payment, a matching entry already exists within three days, or the wallet was reconciled after the due date. Those wait under Needs review.
- **Categories** are filled in from saved merchant rules, then from the latest confirmed entry for that merchant.
- **Repeating payments** are found from at least three evenly spaced entries with similar amounts, and offered as schedules.
- **Alerts** cover upcoming bills, credit card payments, wallets that may not cover a bill, budget levels and a spending pace that would pass the monthly budget.

The daily jobs run at 01:10 and 01:30 UTC. Open pages refresh when you return to them.

## How spendable money is worked out

- Savings goals set money aside inside a wallet. The wallet balance does not change, but the money is left out of "Safe to spend". Savings recorded before wallets were supported stay unlinked until you link them.
- "Safe to spend" is the lower of what remains in the monthly budget and what remains in your wallets after savings, credit card debt and bills due this month.
- Subcategory spending counts toward the parent category's budget.
- A credit card with a statement day and due day shows the unpaid part of its last statement. Later purchases are not due until the next one.

## Run locally

1. Use Node.js 22 or 24 and npm. Create a disposable development database or Neon branch.
2. Copy `.env.example` to `.env` and configure it using the table below. Use a verified Resend sender address. Never copy production credentials to development.
3. Run `npm ci`, `npx prisma migrate deploy`, and `npm run dev`. Open `http://localhost:3000` and register with an address that can receive the verification email.
4. For sample data, set `ALLOW_SEED=1`, `SEED_EMAIL`, and `SEED_PASSWORD` in your development environment and run `npm run db:seed`. The script creates three months of sample entries in a new verified demo account. It refuses production and an already-used email. Remove the seeded user and its linked data before making a seeded database available to anyone else.

### Environment variables

| Variable                                         | Use                                                                                                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DATABASE_URL                                     | Pooled Neon connection with the runtime role. Require TLS.                                                                                               |
| DIRECT_URL                                       | Direct Neon connection with the migration role. Require TLS.                                                                                             |
| DATABASE_POOL_MAX                                | Optional connection pool size from 1 to 10. Defaults to 3 per running instance.                                                                          |
| NEXTAUTH_URL                                     | Exact public origin, without a trailing slash. HTTPS on Vercel.                                                                                          |
| NEXTAUTH_SECRET                                  | Random session signing/encryption and auth-key secret. Use at least 32 random bytes.                                                                     |
| ENCRYPTION_KEY                                   | Separate 32-byte random key encoded as standard Base64.                                                                                                  |
| CRON_SECRET                                      | Separate random bearer secret. Use at least 32 random bytes.                                                                                             |
| UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN | Upstash Redis REST credentials for per-user and IP rate limits. With Vercel Marketplace, use the managed `KV_REST_API_URL` and `KV_REST_API_TOKEN` pair. |
| RESEND_API_KEY, EMAIL_FROM                       | Sending-only Resend API key and a verified sender email address.                                                                                         |
| ANTHROPIC_API_KEY, ANTHROPIC_MODEL               | Optional server extraction API. Quick Add runs locally without a key.                                                                                    |
| SENTRY_DSN                                       | Optional server error monitoring. Personal data and raw exception messages are stripped before sending.                                                  |

Run `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))"` separately for each secret. Move values directly into your password manager and deployment environment.

### Database privileges and recovery

Run the following as the database owner. Create role passwords through Neon and replace the database name in the `GRANT CONNECT` statement if needed. Run migrations as `budgetly_migrate`. The initial migrations grant table access to the standard `budgetly_app` role when it exists. Apply the explicit table grants after migration if you used a different runtime role or created it later. Repeat grants for any new tables. The app role has no migration-table access.

```sql
CREATE ROLE budgetly_migrate LOGIN;
CREATE ROLE budgetly_app LOGIN;
GRANT CONNECT ON DATABASE budgetly TO budgetly_migrate, budgetly_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO budgetly_migrate;
GRANT USAGE ON SCHEMA public TO budgetly_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "User", "Account", "Category", "Transaction", "Budget", "RecurringRule",
  "SavingsGoal", "GoalContribution", "CategoryRule", "Notification",
  "AuditLog", "AuthSession", "BackupCode", "VerificationToken"
TO budgetly_app;
```

Use Neon point-in-time restore with a retention window appropriate for your account. Keep encrypted scheduled dumps if required by your recovery policy and test restoration against a separate branch. Enable Neon network restrictions when your plan and Vercel network configuration support them.

### Deploy to Vercel

1. Import the private GitHub repository in Vercel. Use the Next.js preset and Node.js 22 or 24.
2. Add the required environment variables under **Settings → Environment Variables**. Give Preview and Production distinct databases, Redis instances, and secrets. Build access to the migration role is required because the build applies Prisma migrations before compiling Next.js.
3. Use a stable HTTPS origin for each environment that needs functional authentication. Set `NEXTAUTH_URL` to that origin. Set up the database roles. Create the runtime role before building so the migration can grant it the app table privileges.
4. Deploy and confirm the two Vercel Cron schedules. They run once daily in UTC, which affects the timing of bill alerts and daily recurring entries.
5. Verify registration, email delivery, password reset, 2FA, transaction entry, reports, and recurring entries using a test account and a dedicated database branch.

### Rotate credentials

- Rotate the Auth.js secret to invalidate existing JWTs. When rotating it, check that existing backup authentication codes still work or arrange their replacement.
- Rotate the TOTP encryption key only after migrating enrolled and pending secrets to the new key in a maintenance window, with a tested database backup. Losing the old key before migration makes those factors unreadable. Never copy decrypted secrets to disk or logs.
- Update the Vercel cron secret and deploy together, then verify the next scheduled execution. Rotate the Neon, Upstash, email, and optional AI keys individually, deploy with replacements, verify the integration, and revoke old keys.
- Restrict environment access to administrators. Keep Preview and Production values separate.

### Security and release checks

- Run `npm run lint`, `npm run typecheck`, `npm test`, `npm audit --audit-level=high`, and `npm run build:check`.
- CI uses a disposable PostgreSQL service. To run database integration tests locally, migrate a disposable PostgreSQL database and set `BUDGETLY_DB_TEST=1`.
- Check browser security headers in production at [SecurityHeaders](https://securityheaders.com/). Enable Vercel Firewall and appropriate challenge rules, security alerts, uptime checks, and alert notifications. Enable GitHub secret scanning where your plan supports it.
- Confirm backups restore correctly and delete any development demo data before launch.
- Receipt images are validated, decoded, resized and stripped of metadata in memory. They are never executed or stored. Persistent file upload features would require private storage and a malware scanning step. CSV files are parsed in the browser and the server accepts only bounded, validated transaction batches.
- Quick Add processes pasted messages, payment screenshots and receipt photos in the browser. The first scan loads Tesseract.js, its WebAssembly engine and English language data from the Budgetly origin. The postinstall script prepares the public scanner assets. Only reviewed transaction fields are submitted when the user saves. A missing date defaults to today. Verify amounts, dates and wallet selection against the original.
- The separate optional /api/parse endpoint sends its inputs to Anthropic when configured. The Quick Add form does not call it.

See [SECURITY.md](SECURITY.md) for the threat-control map and reporting instructions.
