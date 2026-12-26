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
| Email (Brevo) | **Configured 13 Dec, not yet proven.** Sender verified, API key and webhook on Render, API started with them, webhook refuses requests without the token (401). No email has been sent: email is switched off for both demo colleges because every demo address is undeliverable (`@educonnect.test`). Not working until a real delivery test succeeds |
| Password-reset email (Supabase via Brevo SMTP) | **Configured 13 Dec, not yet proven.** Custom SMTP saved (Brevo relay, verified sender, SMTP key "Supabase auth" active, unused); reset template links to the EduConnect reset page with the token hash. Not tested: every account has an undeliverable `@educonnect.test` address |
| WhatsApp (Meta) | **Pass, 16 Dec.** Test number, permanent system-user token and app secret on Render; the webhook is verified by Meta and refuses a wrong verify token (403) and an unsigned post (401). All 13 templates approved by Meta (10 Utility, 3 Marketing) and marked approved in EduConnect by admin → Check WhatsApp approval. WhatsApp switched on for DEMO-POLY only; parent1 set the owner's verified test number and opted in from the portal. One approved test (`exam_result_published`, notification `e536e51b…`) was accepted by Meta on the first attempt and arrived on the phone. The first try (`de479201…`) failed with #133010 "Account not registered" until the test number was registered (`/register` with a two-step PIN). Delivery status stays "accepted": while the Meta app is unpublished only test webhooks are sent, so delivered/read updates do not arrive |
| Delivery webhooks | Not testable until the providers are set up; both endpoints currently refuse every request (503) |
| Android app (signed APK) | **Pass.** EAS build `d725fe06` (preview profile, 1.0.0 build 1, keystore held by EAS) in `@educonnectteammps-team/educonnect`; build log shows the production API and portal, the Firebase file and `pushConfigured: true`. Installed on an Android phone (model 23124RN87I); parent1 signed in through the production API (06:56 UTC) |
| Android app 1.1.0 (student features) | **Built, not yet tested on a phone.** EAS build `adc73c4f` (preview profile, 1.1.0 versionCode 2, same EAS keystore, so it installs over 1.0.0), 16 Dec, from release `909cf02`: self sign-up, email verification, student features and EduConnect AI. Before building: mobile `tsc` clean, 19 vitest tests passed, eslint clean, expo-doctor 18/20 (the two known warnings). APK: https://expo.dev/artifacts/eas/_B9WcULPEkEsbcFkFbJOx7-qhI3txQznKGxwW2uiakY.apk (97 MB) |
| Android app 1.2.0 (opening screen) | **Fail, withdrawn.** EAS build `7b65a2da` (versionCode 3), 25 Dec. On a phone it stays blank after the opening screen when signed out: the redirect to the Welcome page never took effect. Fixed in 1.3.0 |
| Android app 1.3.0 (website design) | **Opens correctly on a phone; live sign-in not yet tried.** Installed on Android 15 on 26 Dec: a first start and a restart both show the Welcome page, no app errors in the log. EAS build `287c4d00` (preview profile, versionCode 4, same signing key), 26 Dec. Checked in the file: version, signing certificate, live addresses, push set up, no test code. Before building: `tsc` and eslint clean, 42 vitest tests, expo-doctor 20/20. The same code passed on a phone (Android 15) on 25 Dec as a separate test app against the local demo: start, wrong password, login, restart, logout; student, parent and teacher pages; saving and correcting attendance; self sign-up; AI answer; receipt; dark theme; no connection. Buttons were pressed by a helper inside that test build, because the phone blocks taps sent from a PC. Still to check by hand: taps, live sign-in, push, password change and the end of a password reset, a published result, a web form. APK: https://expo.dev/artifacts/eas/bg3Tr0lZcR7ZLCR4_zDyDa_JSb8jmiveyyZavAtF3VE.apk |
| Push (Expo + FCM V1) | **Pass.** After the user switched push on in the app, the phone registered (Android, Expo token, 07:01 UTC). One approved test message to parent1 (`system_push_test`, notification `a5574ea5…`): email and WhatsApp skipped (`college_channel_off`), push accepted by Expo on the first attempt, the notification arrived on the phone, and tapping it opened the message in the app's Inbox. The delivery log keeps showing "accepted": Expo receipts are not polled by design (register A‑131), so push never shows as delivered there |
| In-app inbox | Pass: fee reminders, payment confirmation and result messages arrived |

Dashboard note: "Failed notifications 108" is correct. Those messages went to the
guardians of the 50 invented students, who have no login and no working channel while
email and WhatsApp are off, so nobody was reached.

## 8. Findings

| Id | Severity | Finding | Proposed action |
| --- | --- | --- | --- |
| F‑1 | Medium | Publishing results took 11.95 s on the server against a 15 s client limit. A larger college would exceed it: the dashboard would say "The server took too long to respond" while the publish succeeds. Cause: about 165 one-by-one database statements (53 results, 56 messages, 56 recipients), each waiting ~70 ms for Supabase in Mumbai | **Fixed and deployed** 13 Dec 2026 (section 10); publish time to re-measure on the next real publication |
| F‑2 | Low | One publish attempt failed with "Could not reach the EduConnect server" (a network failure, not a timeout) before reaching the API: no server log, nothing written | Watch for repeats; retrying was safe, and a second publish is refused (409) |
| F‑3 | Low | Attendance badge stays "Not taken yet" after saving until reload | Refresh the session state after a successful save |
| F‑4 | High before launch | Demo accounts with a known password, including a super admin, on the public site | Delete demo data and accounts, then run `tasks.bootstrap_admin` |
| F‑5 | Info | Demo form "Scholarship documents" has no fields | None (demo data) |
| F‑6 | Low | Two backend tests (`test_fee_reports_add_up_to_the_ledger`, `test_dashboard_counts_log_and_report`) fail when run just after midnight IST, with and without the F‑1 change. All three pass when re-run at 10:45 IST, so the failure depends on the time of day. Cause not yet found: the daily delivery statistics already convert to the college's time zone, so it may be the tests' own timestamps or another date comparison | Diagnose: then find which date comparison crosses the IST/UTC boundary; fix the code if a college would see wrong figures, otherwise the tests |

## 9. Not covered by this run

Teacher and student roles in the UI, signed-in pages at phone width in a browser,
parent upload through a form, a real email (Brevo and password reset are configured but
every address is a demo `.test` address), and delivery webhooks with real traffic
(WhatsApp status updates need a published Meta app). Push notifications and the Android
APK were tested on 13 December and WhatsApp on 16 December (section 7). Each item is listed above with its reason.

## 10. Fix for F‑1 (deployed 13 December 2026)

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
  (finding F‑6). The integration journey test failed once and passed on the re-run. At
  10:45 IST all three passed.
* Deployed: commit `5c3eeb3`. Vercel rebuilt the staff dashboard (the live bundle's
  publish call carries the 60 s limit). Render manual deploy at 10:43 am IST: "Deploy
  succeeded"; readiness ok, 21 of 21 migrations, none pending; the new instance took over
  the background jobs at 05:15:07 UTC, one minute after starting. The publish time has
  not been re-measured in production: that needs a real publication.
