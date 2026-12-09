# Security policy

Send security reports privately through the repository's **Security → Report a vulnerability** control. If private reporting is unavailable, contact the [repository owner](https://github.com/Vialh) privately. Include the affected feature, observed impact, and a way to reproduce the issue with test data. Leave credentials, production records, and personal financial data out of the report.

| Risk                        | Controls                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SQL injection               | Prisma-generated parameterized operations. PostgreSQL runtime role grants cover only required application tables.                                                        |
| Cross-site scripting        | React text escaping, no user HTML rendering, per-request CSP nonces and framing protections.                                                                             |
| Cross-site request forgery  | Auth.js CSRF handling, same-site cookies, configured-origin verification and required content types on custom mutations.                                                 |
| Broken authentication       | Bcrypt with cost 12, verification before access, hashed expiring single-use links, login throttling and lockout, encrypted TOTP, backup codes, revocable short sessions. |
| Broken access control       | Central login checks, tenant-scoped reads and writes, owned-resource validation and composite tenant foreign keys.                                                       |
| Security misconfiguration   | Required env validation, dependency lockfile, allow-listed routes and file types, hardened response headers, separate database roles.                                    |
| Sensitive data exposure     | Secrets on the server, authenticated responses marked no-store, no service-worker data cache, encrypted TOTP, limited exports and PII-scrubbed monitoring.               |
| Vulnerable dependencies     | npm audit on CI, pinned dependencies, and Dependabot updates.                                                                                                            |
| Server-side request forgery | Fixed integration destinations. User input is never treated as a URL for server-side fetching.                                                                           |
| Logging and monitoring gaps | Structured server events, user-visible security history and configurable monitoring. Sensitive fields are omitted from log output.                                       |

Production security depends on correct hosting configuration and ongoing review. The README lists verification and rollout checks.
