# EduConnect – Security, Privacy, Reliability and Scalability Plan

Synopsis basis: Security attribute (p.19), Security Design: "user authentication, role‑based access, input validation, secure data handling" (p.25), limitations "Data Security Risks", "Notification Failures", "Incorrect Data Entry" (p.33), future MFA/encryption/monitoring (p.35).

## 1. Threat model (summary)

| Asset                                             | Threats                                                                                         | Main controls                                                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Student records (minors' data), marks, attendance | Parent A reading child of parent B (IDOR); student editing marks; teacher reading other classes | Object‑level scope checks on every request; RLS; authz matrix tests                                |
| Parent contact numbers/emails                     | Scraping, leaks in logs, misuse for spam                                                        | Contacts shown only to Admin (A‑30); masked in logs; no bulk export without permission             |
| Student documents (ID proofs, certificates)       | Public URLs, malicious uploads                                                                  | Private buckets, short‑lived signed URLs, MIME/size checks, randomized paths                       |
| Credentials & sessions                            | Credential stuffing, token theft                                                                | Supabase Auth rate limits, strong password policy, short JWT expiry + refresh rotation, HTTPS only |
| Notification channel                              | Spoofed webhooks, message injection, spam to parents                                            | Signature verification, template variables escaped, rate limits and cooldowns                      |
| Secrets                                           | Key in frontend bundle or git                                                                   | Secrets only on Render; CI secret scanning; bundle grep for `service_role`/`sb_secret`             |
| Integrity                                         | Wrong data entry → wrong alerts                                                                 | Validation, confirmation steps, audit log, correction workflow (A‑23)                              |

## 2. Authentication

- Supabase Auth with email + password; optional phone OTP for parents (A‑08, cost of SMS provider).
- **No public sign‑up**: disable sign‑ups in Supabase; Admin invites users (A‑07). Invite links expire.
- Password policy: min 10 characters, leaked‑password protection on (Supabase setting where the plan allows).
- JWT expiry 1 h, refresh‑token rotation on, reuse detection on.
- Admin/Super Admin: TOTP MFA via Supabase Auth MFA is **FUTURE** in the synopsis; recommended as an early optional item (A‑32).
- Account deactivation: profile `status = disabled` is checked on every API request, and the user is banned in Supabase Auth so refresh fails.

## 3. Authorization

See `03-roles-and-permissions.md` §4. Summary: JWT verify → profile/role from DB → permission → scope → RLS as second layer. The default is **deny**. 404 (not 403) for objects outside scope, so IDs can't be probed.

## 4. Data protection & privacy

- **India DPDP Act 2023** (not in synopsis, A‑21): many diploma students are under 18 → processing a child's data needs verifiable parental consent; no tracking or targeted advertising; purpose limitation; data principal rights (access, correction, erasure where lawful); breach notification. Proposed: a consent record at onboarding, a privacy notice in both apps, a retention policy (A‑33).
- Encryption in transit (TLS everywhere) and at rest (Supabase disk encryption). Field‑level encryption of phone numbers is FUTURE (p.35 #6).
- PII minimization: notifications carry minimum detail; logs never contain full phone numbers, emails, marks or tokens (log redaction filter).
- Storage: private buckets only; signed URLs ≤ 5 minutes; uploads limited to PDF/JPEG/PNG ≤ 5 MB (proposed); filename sanitized; content type sniffed server‑side.
- Data retention (proposed, A‑33): notification delivery logs 2 years; audit logs 5 years; student academic records retained per college policy.

## 5. Application security controls

| Control                | Implementation                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Input validation       | Pydantic schemas on every request body and query; length limits; enum checks                                                                                        |
| Output encoding        | React escapes by default; no `dangerouslySetInnerHTML` for user content; template rendering escapes variables                                                       |
| SQL injection          | supabase‑py query builder / parameterized RPC; no string‑built SQL                                                                                                  |
| CORS                   | Allow only the two Vercel origins (+ localhost in dev)                                                                                                              |
| Rate limiting          | Flask‑Limiter: per user and per IP; stricter on auth‑adjacent and bulk endpoints                                                                                    |
| Security headers       | HSTS, `X-Content-Type-Options`, `Referrer-Policy`, CSP on the Vercel apps (`vercel.json`)                                                                           |
| CSRF                   | Not cookie‑based (Bearer tokens) → CSRF not applicable for the API; Supabase tokens kept in memory/session storage by supabase‑js (not used as a database)          |
| Webhooks               | Meta `X-Hub-Signature-256` HMAC on the raw body; Brevo shared token/IP check; replay protection via `webhook_events`                                                |
| Internal job endpoints | Shared secret header + not routed through CORS; or no HTTP at all if Render Cron runs the job directly                                                              |
| Dependencies           | `pip-audit`, `npm audit`, Dependabot; pinned versions                                                                                                               |
| Secrets                | `.env` git‑ignored; `.env.example` with names only; Render/Vercel env vars; frontends only get `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_URL` |
| Audit                  | Every mutating endpoint writes `audit_logs` in the same transaction                                                                                                 |
| Error handling         | Generic error messages to clients; correlation id; stack traces only in server logs                                                                                 |

## 6. Reliability

- Transactional outbox + retries (notifications never lost; limitation p.33 #4).
- Idempotent triggers (dedupe keys) and idempotent webhooks.
- Health endpoints; uptime monitor on `/health`; alert on delivery failure rate > 10% / hour (proposed).
- DB migrations versioned and applied by CI to staging before production.
- Backups: Supabase free plan has limited/no automated backups → paid plan for production or a scheduled `pg_dump` to private storage (R‑04, A‑34). Restore drill before go‑live.
- Data entry safeguards (limitation p.33 #6): confirmation before publishing marks; attendance edit window with audit; bulk‑import dry run.

## 7. Scalability

- Stateless API (horizontal scaling on Render).
- Pagination on all lists; DB indexes on FKs and hot filters; summary views for attendance %.
- Dispatcher processes deliveries in batches and respects provider rate limits.
- `institution_id` on tenant tables (if A‑02) for multi‑institution growth.
- Realtime only for the per‑user inbox (small payloads), not for bulk data.

## 8. Environments

| Env        | Supabase project                       | Backend                  | Frontends      | Providers                                 |
| ---------- | -------------------------------------- | ------------------------ | -------------- | ----------------------------------------- |
| local      | Supabase CLI (Docker) or a dev project | `flask run`              | `vite`         | Brevo/WhatsApp **mocked** or dev‑log mode |
| staging    | separate project                       | Render (staging service) | Vercel preview | Brevo test sender; WhatsApp test number   |
| production | separate project                       | Render                   | Vercel prod    | Live                                      |
