# EduConnect production testing report

Tested on **12 December 2026** against the live deployment, from the deployed URLs, in a
real browser (Chrome) signed in with the demo test accounts. Times are IST.

| Part | Address |
| --- | --- |
| Staff dashboard | https://educonnect-admin-two.vercel.app |
| Parent/student portal | https://educonnect-portal-vert.vercel.app |
| API | https://educonnect-api-k5fw.onrender.com |
| Health check | https://educonnect-api-k5fw.onrender.com/api/v1/health/ready |

The production database (Supabase project `edunet`) still holds the demo college, 13 test
accounts and 50 invented students. Every write below was made to that demo data and is
labelled "Production test" where the screen allowed a note.

Result key: **Pass**; **Pass, note** (works, with a remark); **Issue** (needs a change);
**Not tested** (with the reason).

## 1. Deployment and infrastructure

| Check | Result | Evidence |
| --- | --- | --- |
| API health | Pass | `/api/v1/health` 200, environment `production` |
| Readiness | Pass | `/health/ready`: database ok (PostgreSQL 17.12), 21 of 21 migrations applied, none pending |
| Background jobs (ADR-054) | Pass | Log "background jobs started in the web process"; after a redeploy the new instance took the lock about a minute after the old one released it (17:34:07 → 17:35:09 UTC). The fee job created the "Fee due on 17 Dec" messages in production |
| Frontend builds | Pass, note | First Vercel build failed (`tsc: command not found`); fixed with install command `cd .. && npm ci` (now in `DEPLOYMENT.md`) |
| SPA routing | Pass | Deep links (`/login`, `/fees`, unknown paths) return 200 and route in the app; unknown pages show "Page not found" |
| Production API URL in builds | Pass | Both bundles contain `educonnect-api-k5fw.onrender.com` |

## 2. Security

| Check | Result | Evidence |
| --- | --- | --- |
| CORS | Pass | Allowed for the two real sites only; `evil.example` and the unused `educonnect-admin.vercel.app` get no allow-origin header |
| Security headers (sites) | Pass | CSP (`script-src 'self'`, `frame-ancestors 'none'`), HSTS 2 years, `X-Frame-Options: DENY`, `nosniff` |
| Security headers (API) | Pass | CSP `default-src 'none'`, HSTS, `DENY`, `nosniff`, `Referrer-Policy: no-referrer`, request id on every response |
| No token / forged token | Pass | `/me`, `/auth/sessions`, `/me/notifications`, `/students`, `/admin/users`: 401 |
| Login rate limit | Pass | Per account: 5 failures a minute, then 429 |
| Webhooks before set-up | Pass | Brevo and WhatsApp webhooks answer 503 to everything until their secrets are set (fail closed) |
| Role checks | Pass | Parent session: `/admin/users` 403. Admin opening the teachers-only "Classes" page: "You don't have access to this page" |
| Private file storage | Pass | Bucket `educonnect-private` is not public; anonymous and anon-key requests for the stored object fail (400) |
| Secrets in git | Pass | No secret in tracked files or history (`git grep` over all revisions) |
| Test accounts | **Issue (before launch)** | The 13 demo accounts, including a super admin, share the widely seen password `Test-Passw0rd-42` on a public site. Delete them before real users (register A‑144) |

## 3. Sign-in, roles and data isolation

| Check | Result | Evidence |
| --- | --- | --- |
| Sign-in from deployed portal | Pass | Wrong password: "The email or password is incorrect." (401). `parent1` signed in |
| Sign-in to staff dashboard | Pass | `admin.a` (college administrator) signed in |
| Parent sees own children only | Pass | Portal shows Demo Student One and Three only. `/students` returns 2 of 53 students |
| Parent requests another student | Pass | For Student Two (same college) and a DEMO-B student, fees, results, attendance and documents all return 404 (existence not revealed) |
| Results hidden before publication | Pass | After both mark sheets were submitted but before publishing: portal "No results published yet", API results list empty |
| Isolation after publication | Pass | Own student's results 200; Student Two's result, exam result and progress 404 |
| Teacher and student roles in the UI | **Not tested** | Only `admin.a` and `parent1` were signed in for this run. Role rules are covered by the backend suite (650 tests passing) |

## 4. Features exercised with real writes

### Attendance

DBM, division A, 12 Dec 2026, lecture 1: Demo Student One absent (remark "Production test"),
26 present.

| Check | Result |
| --- | --- |
| Save | Pass: "Attendance saved 26 present, 1 absent"; after reload "Saved, taken by Demo College Admin 11:29 pm", correctable until 14 Dec |
| Calculation (parent view) | Pass: Student One 9 of 10 lectures = **90%**, DBM 0%, DSU 100% |
| Dashboard chart | Pass: 12 Dec 96.3% (26 of 27) |
| Alerts | Pass: no message is sent because 90% is above the 75% threshold (alerts are for shortages only, ADR-020) |
| Display | Pass, note: the "Not taken yet" badge did not change to "Saved" until the page was reloaded |

### Fees

| Check | Result |
| --- | --- |
| Over-balance payment (₹20,000 against ₹10,000) | Pass: refused, "At most Rs. 10,000.00" |
| Cash payment ₹1,000 | Pass: received ₹6,000, balance **₹9,000**, receipt `DEMO-POLY/2026-27/000001`, history entry, "Payment confirmation sent to 2 guardians" |
| Receipt data | Pass: `/fees/payments/<id>/receipt` returns the full receipt (amount in words, balance after payment) |
| Parent view and inbox | Pass: portal "Still to pay ₹9,000"; inbox "Payment received: Rs. 1,000.00" |

### Examinations and results (Unit Test 1, DSU, out of 20, pass 8)

| Check | Result |
| --- | --- |
| Mark above maximum (25) | Pass: refused, "Cannot be more than the maximum of 20." |
| Mark entry, 27 + 26 students | Pass: sheet A average 13.22, highest 19, 26 of 27 passing; sheet B average 13.96, 26 of 26. Recomputed independently: same |
| Grading bands | Pass: 80% Distinction, 70% First Class, 50% Second Class, 45% Pass Class, 40% Pass Class, 35% Fail |
| Totals | Pass: 53 students, 52 passed, 1 failed, 98.11% |
| Publication | **Pass, issue**: published once (version 1, 11:39 pm, 56 messages, no duplicates). The first attempt showed "Could not reach the EduConnect server" and never reached the API (no request in the logs, nothing written). The successful request took **11.95 s** on the server, close to the dashboard's 15 s request limit. See findings F‑1 and F‑2 |
| Parent view | Pass: Student One "Unit Test 1: 80% Pass", Student Three "45% Pass"; inbox "Results published: Unit Test 1" for each child |

### Documents and storage

| Check | Result |
| --- | --- |
| Staff upload (PDF, 607 bytes) to Demo Student One | Pass: stored in `educonnect-private` under the college/student path, SHA-256 recorded |
| Parent download | Pass: portal lists it; download is `application/pdf`, 607 bytes, SHA-256 identical |
| Parent upload through a form | Not tested: the demo "Scholarship documents" form was seeded with no fields and no required documents, so it has nothing to upload. Seed-data quirk, not an application fault |

## 5. Sessions and errors

| Check | Result |
| --- | --- |
| Expired access token | Pass: replaced with an invalid token; the portal renewed it with the refresh token and loaded the page with no prompt |
| Expired session (both tokens invalid) | Pass: sent to sign-in with "Your session has expired. Sign in again to continue." and `next=/fees` |
| Logout | Pass: after Sign out the old access token is refused by the API (`session_revoked`); protected pages redirect to sign-in |
| Validation errors | Pass: over-balance payment and over-maximum mark both show clear messages |
| Unknown page / route | Pass: "Page not found" (sites); JSON `not_found` error (API) |
| Browser console | Pass: no errors while visiting the staff pages |
| All staff pages load | Pass: 34 pages opened as the administrator, each with its heading and no error message |

## 6. Mobile responsiveness

| Check | Result |
| --- | --- |
| Sign-in pages at 375 px (both sites) | Pass: no horizontal scrolling, form fits the screen |
| Signed-in pages at phone width | **Not tested**: the Chrome window could not be resized while maximised. Check on a phone: open the portal and dashboard and sign in |

## 7. Integrations

| Integration | Status |
| --- | --- |
| Email (Brevo) | **Not set up.** No API key; email deliveries are skipped with reason `provider_disabled` (114 so far). Not working until a real delivery test succeeds |
| WhatsApp (Meta) | **Not set up.** Channel off for the college; deliveries skipped with `college_channel_off` |
| Delivery webhooks | Not testable until the providers are set up; both endpoints currently refuse every request (503) |
| Push (Expo) and Android build | **Not done.** Needs EAS project, Firebase and a signed build |
| In-app inbox | Pass: fee reminders, payment confirmation and result messages arrived |

Dashboard note: "Failed notifications 108" is correct. Those messages went to the
guardians of the 50 invented students, who have no login and no working channel while
email and WhatsApp are off, so nobody was reached.

## 8. Findings

| Id | Severity | Finding | Proposed action |
| --- | --- | --- | --- |
| F‑1 | Medium | Publishing results took 11.95 s on the server against a 15 s client limit. A larger college would exceed it: the dashboard would say "The server took too long to respond" while the publish succeeds. Cause: about 165 one-by-one database statements (53 results, 56 messages, 56 recipients), each waiting ~70 ms for Supabase in Mumbai | **Fixed in code, not yet deployed** (section 10) |
| F‑2 | Low | One publish attempt failed with "Could not reach the EduConnect server" (a network failure, not a timeout) before reaching the API: no server log, nothing written | Watch for repeats; retrying was safe, and a second publish is refused (409) |
| F‑3 | Low | Attendance badge stays "Not taken yet" after saving until reload | Refresh the session state after a successful save |
| F‑4 | High before launch | Demo accounts with a known password, including a super admin, on the public site | Delete demo data and accounts, then run `tasks.bootstrap_admin` |
| F‑5 | Info | Demo form "Scholarship documents" has no fields | None (demo data) |
| F‑6 | Low | Two backend tests (`test_fee_reports_add_up_to_the_ledger`, `test_dashboard_counts_log_and_report`) fail when run just after midnight IST, with and without the F‑1 change. Cause not yet found: the daily delivery statistics already convert to the college's time zone, so it may be the tests' own timestamps or another date comparison | Diagnose: re-run after 05:30 IST, then find which date comparison crosses the IST/UTC boundary; fix the code if a college would see wrong figures, otherwise the tests |

## 9. Not covered by this run

Teacher and student roles in the UI, signed-in pages at phone width, parent upload
through a form, email, WhatsApp, delivery webhooks, push notifications and the Android
build. Each is listed above with its reason.

## 10. Fix for F‑1 (13 December 2026, not yet deployed)

* `backend/services/result_service.py`: results, messages and message recipients are
  written with pipelined `executemany` batches instead of one statement per row. The
  same change speeds up result revisions, which use the same code.
* `packages/api-client/src/client.ts`: publishing results and the student import
  (preview and commit) get a 60 s client limit (`LONG_ACTION_TIMEOUT_MS`), matching the
  server's own 60 s limit; other requests keep 15 s.
* Measured against the production database from the development PC (temporary table,
  rolled back): 165 inserts one by one 8.09 s, batched 0.98 s.
* Tests: new client test (a 20 s publish succeeds while an ordinary request times out at
  15 s); examination, marks and results tests 45 passed; client tests 23 passed; ruff,
  ESLint, Prettier and TypeScript clean; staff dashboard builds.
* Full backend suite, run across midnight IST: 641 passed, 9 failed. On a re-run of the
  failing files only 2 failed (`test_fee_reports_add_up_to_the_ledger`,
  `test_dashboard_counts_log_and_report`), and both fail identically with the original
  `result_service.py`, so they are not caused by this change. Both compare
  against "today" and the run was just after midnight IST; the cause is not yet found
  (finding F‑6). The integration journey test failed once and passed on the re-run.
* To take effect: commit and push, then **Manual Deploy** on Render (the API) and let
  Vercel rebuild the staff dashboard. The publish time should then be re-measured on the
  next real publication.
