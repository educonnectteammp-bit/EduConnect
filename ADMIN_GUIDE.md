# Admin guide (staff dashboard)

For college administrators and office staff. Sign in at the **staff dashboard**
(`STAFF_APP_URL`, see `DEPLOYMENT.md` for the live address). Parents and students
cannot sign in here; they use the portal.

## First-time setup (once per new database)

A new production database has no college and no accounts. The person who runs the
deployment creates the first administrator from a computer that has the backend code:

```powershell
cd backend
# production settings in the shell or a git-ignored backend\.env.production file
python -m tasks.bootstrap_admin `
  --college "Your College Name" --code ABC --city "City" --state Maharashtra `
  --admin-email office@yourcollege.example --admin-name "Office Superintendent"
```

* `--code` is a short unique college code (2–20 capital letters, digits, `-`, `_`).
* The account is created **without a password**. Supabase emails a "Choose a new
  password" link to the address (needs custom SMTP, `DATABASE_SETUP.md` §6). With
  `--no-email`, the administrator opens the staff dashboard and uses
  **Forgot password** instead.
* Running it again is safe: nothing is duplicated, and it refuses to change an
  existing account's role or college.
* `--super-admin` (without `--college`) creates a platform-wide administrator who
  can add further colleges under **Colleges**.

Then, in the dashboard, in this order:

1. **College and settings**: address, contact details, attendance threshold (75% by
   default), late-fee and reminder rules.
2. **Academics**: Departments → Courses → Academic years → Semesters → Divisions →
   Subjects.
3. **Teachers**: add each teacher; they receive an invitation email to set a password.
   **Teaching assignments**: who teaches which subject in which division, and who is
   class teacher.
4. **Students** (one by one, or **Import students** from a spreadsheet with a preview
   step), with their enrollment (semester, division, roll number).
5. **Parents**: add guardians and link them to students (relationship, primary
   contact). On a student's or parent's page, **Portal access** sends the invitation
   to the portal.
6. **Fee structures**, then assign fees to students.
7. **Notifications → Templates**: check the email and WhatsApp wording.

## Daily work

| Menu | What it is for |
| --- | --- |
| **Dashboard** | Today's attendance, dues, recent activity and alerts. |
| **Analytics**, **Reports** | Attendance, fee, result and notification reports with filters. |
| **Attendance records / reports / Shortages** | Sessions taken by teachers, corrections with a reason, students below the threshold. Guardians of students who fall short are notified automatically. |
| **Examinations, Marks entry, Exam reports** | Create exams and papers, let teachers enter marks, check and **publish** results. Parents and students see results only after publication. |
| **Student fees, Fee structures, Payments, Fee reports** | Assign fees, record offline payments (receipt numbers are generated), see dues. Late fees and due reminders run automatically. Online payment is not available yet. |
| **Notices and events, Announcements** | Publish now or schedule; choose the audience (college, course, semester, division, students, parents). |
| **Forms** | Collect information or consent from students/parents; track pending, submitted and resubmission. |
| **Documents** | Upload documents to a student's record (private; visible only to that student, their guardians and staff with permission). |
| **Queries** | Questions sent by parents and students; reply and close. |
| **Notifications, Reminders** | Delivery log per message and channel (email, WhatsApp, push), failures and retries; reminder runs ("Run now"). |
| **Users, Roles and permissions, Audit log** | Activate or deactivate accounts, grant extra permissions (for example "publish announcements" to a teacher), see who did what. |
| **Email change requests** | Approve a parent's or student's request to change their sign-in email. |
| **System status** | API, database and migrations health. |

## Good practice

* Deactivate an account instead of deleting it when someone leaves; history stays intact.
* Correct attendance through the record's edit (a reason is required); the change is audited.
* Every message to parents respects their message settings. Routine (non-urgent)
  messages are held during the college's quiet hours (21:00–07:00 by default) on every
  channel; urgent ones go at once.
* Report problems with the **request id** shown in error messages.
