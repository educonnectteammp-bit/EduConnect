# EduConnect – Risk and Ambiguity Register

Nothing below has been decided silently. Each ambiguity has the synopsis evidence, a **recommendation** (my proposal) and the decision owner. ⛔ = blocks Phase 1 · ⚠ = blocks a later phase · ℹ = documentation only.

## 1. Ambiguities, conflicts and gaps

| ID | Topic | Evidence | Why it matters | Recommendation (not yet decided) | Blocks |
|---|---|---|---|---|---|
| A‑01 | **Stack conflict** | Synopsis p.18: FastAPI, MySQL or SQLite, Windows OS. Brief mandates Flask + Supabase Postgres, Render/Vercel | The college synopsis and the built system will disagree; examiners may check | Follow the brief (Flask + Supabase). Update the synopsis' software requirements section if the college requires consistency | ⛔ (confirm) |
| A‑02 | Single vs multi‑institution | p.10 "initially college‑level"; p.19 scalability "institutions"; future scope | Adding tenancy later means migrating every table | Add `institution_id` now with one institution row; no multi‑tenant UI | ⛔ |
| A‑03 | **SMS channel** | Text p.18, p.23, p.27: email/SMS; Fig 6.1.1: Email/SMS/WhatsApp; DFD‑1: Email + WhatsApp only; stack: no SMS provider | Synopsis promises SMS; nothing in the stack sends it | Treat SMS as FUTURE (FS‑03 "advanced notification" lists SMS) and keep a channel adapter interface so it can be added (e.g. MSG91/Twilio, DLT registration needed in India). Your call | ⚠ Phase 9 |
| A‑04 | Attendance threshold value | p.9–10 "required percentage" with no number | Drives the main alert | Configurable; default **75%** (common MSBTE/college norm). Confirm with college | ⚠ Phase 4 |
| A‑05 | Reminder schedules, cooldowns, channel fan‑out, quiet hours | Not specified | Too many messages = spam + WhatsApp cost; too few = missed alerts | Defaults in `05-notification-workflow.md` §2–3, all admin‑configurable | ⚠ Phase 3 |
| A‑06 | **Role granularity** and "authorized teacher" | p.21, p.31 "authorized teachers", "authorized faculty"; DFD‑1 shows "College Admin / Teacher" entering rules/conditions | Who may publish announcements, set rules, see fees and contacts | 4 roles + `SUPER_ADMIN`; permission table; `announcements:publish` granted per teacher; rules = Admin only | ⛔ |
| A‑07 | Account provisioning | Not specified | Open sign‑up would let anyone claim to be a parent | Admin‑created accounts + email invite; no public sign‑up | ⛔ |
| A‑08 | Parents without email / low digital literacy | p.33 limitation 2 (technical knowledge), p.17 smartphones | Supabase email login excludes some parents | Phone OTP sign‑in (needs an SMS provider, cost) **or** parents receive WhatsApp alerts without needing to sign in, with portal login optional | ⚠ Phase 2 |
| A‑09 | Guardian cardinality | p.10 "registered parent contact information" | Siblings, two parents, guardians | Many‑to‑many with primary flag and per‑link `receives_notifications` | ⚠ Phase 2 |
| A‑10 | Attendance model | Not specified | % calculation and alerts depend on it | Per lecture **per subject**, overall % = Σattended/Σconducted for the semester; statuses P/A/OD/ML; whether OD/ML count as present is the college's rule; teacher edit window 48 h then Admin only | ⚠ Phase 4 |
| A‑11 | Fee scope overlap | Core p.10 "paid and pending fees, reminders"; Future p.35 "fee details, payment history, reminders, online payments" | Must not build future scope by accident, nor miss core | Core = fee records + offline payment recording + reminders + status view. Payment history view is cheap once payments are recorded: include? Online payment = FUTURE | ⚠ Phase 6 |
| A‑12 | Do students see fees? | OBJ‑6 dashboard includes fees; DFD‑0 student flows don't mention fees | Privacy within family | Show fee status to students read‑only (configurable) | ⚠ Phase 6 |
| A‑13 | **Student "requests"** and profile edits | DFD‑0: Student → "Profile/details and requests" | Undefined feature | Options: (a) profile‑correction requests only, (b) general requests (leave, certificates), (c) drop. Need your choice | ⚠ Phase 2 |
| A‑14 | Academic structure naming | Not specified (polytechnic: programmes, semesters, divisions like CO5I) | Schema and UI labels | Department → Programme → Academic year/Semester → Class/Division → Subjects; please share a real example | ⛔ (sample needed by Phase 2) |
| A‑15 | Initial data load | Not specified | Real use needs hundreds of students at once | CSV/Excel import with dry‑run (OPT). Need the college's export format | ⚠ Phase 2 |
| A‑16 | Year rollover / promotion | Not specified | Data across years | Enrolment history table now; rollover tool OPT | ℹ |
| A‑17 | "Reports" format | Fig 6.1.1 "Reports", DFD‑0 "Reports and dashboard", OBJ‑4 "progress reports" | PDF generation is real work | On‑screen reports in core; CSV export OPT; PDF progress report OPT | ⚠ Phase 5/10 |
| A‑18 | Exam/marks model overlap with future scope | Core: marks + progress; Future p.35 (5): timetables, result publication, marks management | Scope creep | Core = assessments, marks entry, publish, progress view; exam timetables via announcements; formal result publication = FUTURE. Need the college's assessment types | ⚠ Phase 5 |
| A‑19 | Forms: tracking only or uploads? | p.10 "track important college forms, required documents" | Upload adds storage, security and review | Track status in core; online upload OPT (recommended, Supabase Storage is in the stack) | ⚠ Phase 7 |
| A‑20 | Announcement targeting and extras | p.31 "appropriate parents and users" | Audience model | Levels: all / department / programme / class / student, with students and/or parents; attachments + scheduling OPT | ⚠ Phase 8 |
| A‑21 | **Privacy law & consent** | Not in synopsis; Meta requires opt‑in; DPDP Act 2023 (minors) | Legal and policy compliance | Record guardian consent + opt‑out; privacy notice; minimal message content | ⚠ Phase 9 |
| A‑22 | Manual personalized messages | Not in synopsis (DFD‑1 only automatic) | Teachers will ask for it | OPT, admin/teacher scoped, template‑based for WhatsApp | ℹ |
| A‑23 | Correction after a wrong alert | p.33 limitation 6 | Parents may get a wrong alert | Audit always; optional "correction" message, Admin‑triggered | ⚠ Phase 4 |
| A‑24 | **Scheduler** | Not in synopsis or stack | Deadline reminders need time‑based jobs; free Render sleeps | Render paid web + Render Cron Job (prod); pg_cron acceptable for demo | ⛔ (affects hosting) |
| A‑25 | No measurable NFR targets | p.19–20 qualitative only | Can't verify "fast" or "available" | Targets in SRS §7 (proposed) | ℹ |
| A‑26 | DFD inconsistencies | DFD‑1 text 6 processes vs diagram 5; D2 and D3 both "Notification Logs"; DFD‑0 text list garbled | Documentation quality; examiner questions | Implementation follows the union; propose corrected DFDs at Phase 12 | ℹ |
| A‑27 | Schedule & references typos | "Eight weeks" but Weeks 1–7; Paper 1 listed twice, 2020 vs 2021 | Documentation | Fix in final report | ℹ |
| A‑28 | Academic calendar / holidays | Not specified | Reminders on holidays; "conducted sessions" | Attendance % uses conducted sessions only (holidays need no calendar); reminder quiet days OPT | ℹ |
| A‑29 | **Where teachers work** | Stack lists "Admin dashboard" and "Parent and student portal" only | Teacher UI location | Teachers use the staff dashboard with a teacher‑specific nav | ⛔ |
| A‑30 | Teacher access to guardian contacts and fees | Not specified | Privacy | Teachers see guardian name + relation, not phone/email (system sends the messages); no fee access | ⚠ Phase 2 |
| A‑31 | Visual design | Not specified; TrustTrip uses lavender glass | Brand of the college | Clean, accessible institutional theme using the college's colours (maroon/yellow from the cover page?), not TrustTrip's | ⚠ Phase 1 UI |
| A‑32 | MFA timing | p.35 future | Admin accounts hold all student data | Enable Supabase TOTP MFA for admins as an early OPT | ℹ |
| A‑33 | Data retention | Not specified | DPDP, storage costs | Proposed in security plan §4 | ℹ |
| A‑34 | Paid tiers / budget | Not specified | Free tiers: Render sleep, Supabase backups/pausing, WhatsApp per‑message cost | Need a monthly budget figure or explicit "demo only on free tier" | ⛔ |

## 2. Risk register

| ID | Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|---|
| R‑01 | Render free instance sleeps → slow first load (30–50 s) and missed scheduled jobs | High (free tier) | High | Paid instance for production; cron independent of web instance; health ping only for demos | Team / college |
| R‑02 | Meta Business verification or template approval delayed/rejected | Medium | High (WhatsApp is CORE) | Start in Phase 0; utility‑category templates; email + in‑app work without WhatsApp | Team |
| R‑03 | Poor quality of college source data (duplicates, wrong numbers) | High | High (wrong alerts) | Import dry‑run with validation; E.164 normalization; Admin contact‑fix queue from delivery failures | College admin |
| R‑04 | Data loss (no backups on free plan) | Low–Medium | Critical | Paid Supabase plan or scheduled `pg_dump`; restore drill | Team |
| R‑05 | Emails land in spam (Gmail sender via Brevo) | High without domain | Medium | Authenticate a college domain (SPF, DKIM, DMARC) | College IT |
| R‑06 | Cross‑family data leak (IDOR) | Medium if untested | Critical | Scope guards + RLS + authz matrix tests | Team |
| R‑07 | Notification spam annoys parents → opt‑outs | Medium | Medium | Cooldowns, quiet hours, digest options | Team |
| R‑08 | WhatsApp messaging cost grows with students | Medium | Medium | Per‑trigger channel config; in‑app first; budget alerts | College |
| R‑09 | Scope creep from future‑scope items | High | Medium | Tiers in the feature inventory; change requests need approval | Team |
| R‑10 | Small part‑time team vs 8‑week schedule | High | High | Phase order by dependency; core first; optional items only after core is green | Team |
| R‑11 | Supabase free project paused after inactivity | Medium | High | Paid plan for production; activity during demo periods | Team |
| R‑12 | Low adoption by parents with low digital literacy | Medium | High | WhatsApp alerts work without login; simple portal; onboarding guide (Marathi later) | College |
| R‑13 | Secret leakage via frontend or git | Low | Critical | Only publishable keys in frontends; secret scanning in CI; key rotation procedure | Team |
