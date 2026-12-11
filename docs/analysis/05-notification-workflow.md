# EduConnect – Notification Workflow

> Built in Phase 8. Where this plan and the implementation differ, ADR-034 to ADR-038 in [`../architecture/decisions.md`](../architecture/decisions.md) and §9 of the [risk and ambiguity register](09-risk-ambiguity-register.md) describe what was built.

This realizes DFD‑1 (diagram): **1.0 Manage Student Data → 2.0 Process Updates (checks D2 history) → 3.0 Generate Notifications (templates & personalization) → 4.0 Send Email / 5.0 Send WhatsApp → Delivery Status → D3 Notification Logs → Parent views updates.**

## 1. Pipeline

```
 Data change (attendance saved, marks published, fee updated, form assigned, announcement published)
        │  same DB transaction
        ▼
 ┌──────────────────────────┐      Scheduler (daily 07:00 IST + every 5 min)
 │ 2.0 Trigger evaluation   │◀──── sweeps: threshold, due dates, deadlines, overdue
 │  - load rule (enabled?)  │
 │  - compute condition     │
 │  - build dedupe_key      │──── exists in notification_events? → stop (BR‑10)
 └──────────┬───────────────┘
            ▼ insert notification_events
 ┌──────────────────────────┐
 │ 3.0 Generate             │  resolve recipients: guardians with receives_notifications,
 │  - recipients            │  active, consented channel (BR‑11, BR‑13); students if rule says so
 │  - render template       │  render per channel + language (EN now)
 │  - write inbox rows      │  notifications (in‑app, Realtime)
 │  - enqueue deliveries    │  notification_deliveries status=queued
 └──────────┬───────────────┘
            ▼ dispatcher (after‑commit kick + every 5 min)
 ┌──────────────────────────┐     ┌────────────┐
 │ 4.0 Email adapter        │────▶│ Brevo API  │── webhook: delivered/bounced/opened
 │ 5.0 WhatsApp adapter     │────▶│ Meta Cloud │── webhook: sent/delivered/read/failed
 │ [SMS adapter, A‑03]      │     └────────────┘
 └──────────┬───────────────┘
            ▼
  update notification_deliveries (sent / failed + attempts, next_attempt_at)
  webhooks update delivered / read / failed  → admin delivery log (D3)
```

## 2. Trigger catalogue

Parameters in _italics_ are proposed defaults that need approval (A‑04, A‑05).

| ID    | Trigger                    | Detected when                                                  | Condition                                                                                                   | Recipients                         | Default channels                                                                | Dedupe key / cooldown                                                                                      |
| ----- | -------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| NT‑01 | Low attendance             | After each attendance save for affected students + daily sweep | overall (or per subject, A‑10) % < threshold (_75%_) and conducted sessions ≥ _10_ (avoid early‑term noise) | Parents (+ student)                | in‑app, WhatsApp, email                                                         | `NT01:{student}:{semester}:{ISO week}`: at most _once per week_ while below; immediate when first crossing |
| NT‑02 | Fee due soon               | Daily sweep                                                    | pending > 0 and due_date − today ∈ _{7, 3, 1}_ days                                                         | Parents (+ student)                | in‑app, WhatsApp, email                                                         | `NT02:{student_fee}:{lead_day}`                                                                            |
| NT‑03 | Fee overdue                | Daily sweep                                                    | pending > 0 and today > due_date; repeat every _7_ days, max _4_                                            | Parents                            | in‑app, WhatsApp, email                                                         | `NT03:{student_fee}:{week_no}`                                                                             |
| NT‑04 | Marks published            | `publish_assessment`                                           | —                                                                                                           | Parents, student                   | in‑app, email (+ WhatsApp _summary_)                                            | `NT04:{assessment}:{student}`                                                                              |
| NT‑05 | Progress report available  | Report published (A‑17)                                        | —                                                                                                           | Parents, student                   | in‑app, email                                                                   | `NT05:{report}:{student}`                                                                                  |
| NT‑06 | New form/document required | Requirement assigned                                           | —                                                                                                           | Parents **and students**           | in‑app, email, WhatsApp                                                         | `NT06:{requirement}:{student}`                                                                             |
| NT‑07 | Form deadline approaching  | Daily sweep                                                    | status pending and deadline − today ∈ _{3, 1}_                                                              | Parents and students               | in‑app, WhatsApp                                                                | `NT07:{submission}:{lead_day}`                                                                             |
| NT‑08 | Form overdue               | Daily sweep                                                    | status pending and now > deadline; _once_, then weekly up to _2_                                            | Parents and students               | in‑app, WhatsApp, email                                                         | `NT08:{submission}:{n}`                                                                                    |
| NT‑09 | Announcement               | Publish (or scheduled publish_at)                              | audience resolution                                                                                         | Audience (students and/or parents) | in‑app always; email/WhatsApp only if author ticks "also notify" (cost control) | `NT09:{announcement}:{recipient}`                                                                          |
| NT‑10 | Generic deadline           | Daily sweep on announcements/forms with a deadline field       | lead days _{3,1}_                                                                                           | Audience                           | in‑app                                                                          | `NT10:{entity}:{lead}`                                                                                     |
| NT‑11 | Delivery failure           | Dispatcher after final retry                                   | attempts exhausted                                                                                          | Admins                             | in‑app + admin_events                                                           | `NT11:{delivery}`                                                                                          |
| NT‑12 | Account invite / reset     | Admin action / user                                            | —                                                                                                           | User                               | email (Supabase Auth via Brevo SMTP)                                            | n/a                                                                                                        |

## 3. Delivery rules

1. **Channel order:** in‑app always. External channels per rule; for each guardian, send WhatsApp if `whatsapp_e164` + consent, email if `email`. Whether to send **both** or **WhatsApp with email fallback** is A‑05 (cost vs. reach). Proposal: both for NT‑01/03/08 (urgent); fallback‑only for others.
2. **Retries:** exponential backoff _1 min, 5 min, 30 min, 2 h, 6 h_ (5 attempts) for retryable errors (timeouts, 429, 5xx). Permanent errors (invalid number, number not on WhatsApp, hard bounce) → `failed` immediately and the guardian contact is flagged for Admin correction.
3. **WhatsApp 24‑hour rule:** business‑initiated messages must use **Meta‑approved templates** (category _Utility_). Templates must be created and approved before go‑live; free‑form text is only possible within 24 h of a parent's message. Every NT‑xx that uses WhatsApp needs one approved template per language.
4. **Quiet hours (proposed):** no WhatsApp/email between _21:00 and 07:00 IST_; queued until 07:00 (A‑05).
5. **Batching:** dispatcher sends at most _N/second_ per provider (Meta and Brevo rate limits) and processes in pages of 100.
6. **Idempotency:** each delivery has a stable idempotency key; the dispatcher claims rows with `SELECT … FOR UPDATE SKIP LOCKED` (via RPC) so two workers never send the same delivery twice.
7. **Webhooks:** Meta signature (`X-Hub-Signature-256`, app secret) and Brevo token are verified; every webhook is stored in `webhook_events` (unique provider event id) and processed once.
8. **Privacy in messages:** WhatsApp/email bodies hold the minimum needed (student first name, the fact, a link to sign in for details). Marks detail stays in the portal (A‑21).
9. **Corrections:** if attendance or marks that produced a notification are corrected, the audit log records it; whether a correction message is sent is A‑23.

## 4. Example personalized message (template, not final copy)

> **EduConnect – Attendance alert**
> Dear {{guardian_name}}, {{student_first_name}}'s attendance in {{class_name}} is {{attendance_percent}}% as of {{date}}, below the required {{threshold}}%. Please sign in to EduConnect for subject‑wise details or contact the class teacher. – {{college_short_name}}

## 5. Admin visibility

- Delivery log filterable by trigger, channel, status, date, class.
- Counts on the admin dashboard: sent / delivered / failed (last 7 days); guardians with no reachable contact; guardians with failing numbers.
- "Retry" and "Mark contact invalid" actions; failures raise NT‑11.

## 6. Scheduler options (A‑24)

| Option                                                   | Cost                                             | Pros                                                                  | Cons                                                                   |
| -------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Render Cron Job running `python -m jobs.run`             | Paid (Render cron jobs are not on the free plan) | Simple; same codebase; doesn't depend on the web instance being awake | Monthly cost                                                           |
| Supabase `pg_cron` + `pg_net` calling `/internal/jobs/*` | Free                                             | No extra service                                                      | Free Render instance must wake (30–50 s) → HTTP timeout; needs retries |
| GitHub Actions `schedule`                                | Free                                             | Easy                                                                  | Can be delayed by many minutes; not built for production jobs          |

**Recommendation:** Render paid web instance (no sleep) + Render Cron Job for production; `pg_cron` acceptable for a demo. Decision needed.
