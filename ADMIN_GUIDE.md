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
| **Notices and events, Announcements** | Publish now or schedule; choose the audience (college, course, semester, division, students, parents). An event can say who organises it and how to register; students see it on their **Events** page. |
| **Forms** | Collect information or consent from students/parents; track pending, submitted and resubmission. Questions can be short or long text, number, date, a list, round buttons (one choice), a tick box, email or phone; files are the form's required documents. When you open a submitted form the family sees **Under review** and can no longer change it unless you ask for changes. |
| **Documents** | Upload documents to a student's record (private; visible only to that student, their guardians and staff with permission). |
| **Queries** | Questions sent by parents and students, with any files they attached; reply and close. A sender can write again until it is closed; a message on an answered question puts it back in the queue as open. |
| **Notifications, Reminders** | Delivery log per message and channel (email, WhatsApp, push), failures and retries; reminder runs ("Run now"). |
| **Users, Roles and permissions, Audit log** | Activate or deactivate accounts, grant extra permissions (for example "publish announcements" to a teacher), see who did what. |
| **Sign-up requests** | Accounts people created themselves that wait for you, and parents' requests to link to a child. See below. |
| **Class requests** | Students who chose their own class. Check the semester, division and roll number, change them if needed, then **Check and accept** (or **Don't accept** with a reason). Nothing reaches teachers' lists before you accept. |
| **Accounts** | Account Management: every account's email verification, identity check and approval, with counts and verification reminders. See below. |
| **Change requests** | A guardian's new email, or a student's correction of name, date of birth or email. Check it against the records before approving; an approved email must be verified again by its owner. |
| **System status** | API, database and migrations health. |

## Self sign-up and parent links

Self sign-up is **off** until you turn it on. Everything below is on the
**Sign-up requests** page.

1. **Turn it on.** In the **New accounts** card tick **Let people create
   accounts**. Untick it at any time to stop new accounts. While it is on, your
   college appears in the form (if more than one college is open, people pick
   theirs).
2. **Every account waits for you.** Nothing is approved automatically: students,
   parents and teachers are logged in as soon as they create the account, but until
   you approve it they only see a waiting page, their settings and their inbox (the
   API refuses everything else). **Teachers** never get classes or extra permissions
   on their own.
3. **What people do.** The app and the portal open on **Welcome to EduConnect**
   with three cards: **I'm a Student**, **I'm a Parent**, **I'm a Teacher**.
   Each login page has **New here? Create Account**. Only name, mobile number,
   email and password are required (admission number or employee ID are optional),
   and parents can add their children by admission number (or the child's 6-digit
   code). There is no code step: the person is logged in straight away. You get one
   notification per new account, **New Account – Email Not Verified**.
4. **Review accounts.** The **Accounts** tab lists what waits for you, with the
   college records that match:
   * **Student:** pick the student record (only a record without a login can be
     chosen), or choose **Create a new student record**: pick the course and type the
     admission number, and the record is made from the application's name, email and
     mobile number. Add the class (semester, division, roll number) afterwards on the
     **Students** page. Without an admission number you see possible records that
     share the email, mobile number or name; **name does NOT match** means check who
     this is.
   * **Parent:** attach to an existing parent record or create a new one. The
     children they named appear on the **Parent links** tab.
   * **Teacher:** check or enter the employee ID, department and designation;
     after approval, assign classes as usual.

   Then **Approve**, **Reject** (with a reason they see), or **Ask for more
   information** (write what you need: they keep their account, see your question on
   their home page and answer it there; the request then comes back to **Pending**
   with **Answered your question**, showing your question and their answer). Each
   sends an email.
   An unverified email does not stop you approving: email verification and
   approval are separate. Accounts approved automatically before this change
   still show **Approved automatically (before v3)**.
5. **Review parent links.** On **Parent links**, each request shows the parent,
   the child, how many guardians the child already has (max 4) and **Asked
   with**: the child's own 6-digit code (the child shared it with the parent) or
   only the admission number (check with the family before approving). Approve
   (choose primary guardian and notifications) or reject. A link can only be
   approved once the parent's account is approved.
   **Guardian removals** lists students who asked to remove a linked guardian,
   with their reason. **Remove guardian** ends the link at once; **Keep the link**
   leaves it. Either way you can add a note and the student is told. EduConnect
   does not tell the guardian: contact the family if needed.
6. **Who can approve.** College admins. To let a teacher help, grant them
   **"Approve or reject sign-up applications and parent link requests"** in
   **Roles and permissions**. Only college admins can change the settings.

## Email verification and Account Management

Email verification is **optional**: people log in and use EduConnect without it,
and it never approves an account. Supabase Auth decides whether an email is
verified; nobody can mark it by hand. Accounts your office creates count as
verified.

The **Accounts** page (Administration) shows, for every account, the name, role,
college, email, **email status** (Verified or Not verified), **identity** (matched
to a student, parent or teacher record, or not checked yet), **approval**,
registration date and last login. Use the buttons **All**, **Students**,
**Teachers**, **Parents**, **Verified**, **Unverified**, **Pending Approval** and
**Active**, search by name, email, student ID or employee ID, and filter by
registration date. The cards and the bar chart count verified and unverified
emails, in total and per role.

* **Send Verification Reminder** emails the person a fresh link. You can send one
  every 24 hours and at most 3 per account (change both in the settings below). If
  the email service refuses, the row shows **Retry reminder** and the failure does
  not count. **History** lists every reminder: when, automatic or by whom, to which
  address and whether it was accepted.
* **Automatic reminders** are **off** by default. On **Sign-up requests** → **New
  accounts** → **Email verification reminders**, tick **Send automatic reminders**
  and set when they go (24 hours, 72 hours and 7 days after the account was made by
  default). They stop when the email is verified and never go to people who turned
  off email messages.

People log in with their **email or mobile number**. Each email and each mobile
number can have only one account: the form refuses details that are already used.
**Forgot password?** sends a 6-digit code to the account's email (no reset link
needed). Students see their **6-digit link code** under Parent / Guardian Access.
A code works for 48 hours by default; change it under **Sign-up requests →
Parent link codes** (1 to 168 hours). Students can make 5 codes a day. Wrong link codes are counted: 5 an hour or 10 a day pauses
linking for that parent. Every account, code check, decision and link is in the
**Audit log**.

**Correcting details.** On a student's, parent's or teacher's page, **Edit** changes
everything you recorded, including the email they log in with. A changed login email
works at once; the person is told in their Inbox and verifies the new address in
Settings. A student's course is fixed once they are in a class; change the class from
the student page (**Enrollments → Edit**).

**Printing results.** In **Settings**, turn on **Students and parents may print their
published results** to give each published result a **Print** button on the portal.
It is off by default.

**Students choosing their class.** A student whose account you approved and whose
email is verified, and who is in no class yet, can choose a semester, division and
roll number in the app. It waits on **Class requests** until you accept it.

## EduConnect AI

**EduConnect AI** (menu **Communication → EduConnect AI**, college admins) is the
students' assistant. It answers from three places: the built-in EduConnect guide, each
student's own records (read through the same checks as their pages) and the
**knowledge sources** you publish. Notices and events are read live; you don't upload
them.

1. **Server set-up (once, free).** Create a Groq API key at console.groq.com (no card
   needed; the free plan stops at its limits instead of billing) and set `GROQ_API_KEY`
   and `GROQ_MODEL` (a current model from console.groq.com/docs/models, for example
   `openai/gpt-oss-120b`) on the API server. The key stays on the server.
2. **Privacy notice.** Questions go to Groq, an outside company, with only what the
   answer needs (for example attendance percentages or fee totals), never names, email
   addresses, phone numbers or ID numbers. Mention this in the college's privacy notice.
3. **Knowledge sources.** **Add source** uploads a PDF, TXT or Markdown file (scanned
   PDFs have no text: paste it instead) or takes pasted text: handbook, academic
   calendar, examination rules, attendance and fee policy, FAQs, procedures. Only
   **Published** sources that have not passed **Stop using it after** are used. Never
   add staff-only or personal information. Editing the text re-indexes it at once;
   the same text can't be added twice.
4. **Turn it on** and set **Questions per student per day** (30 by default).

**Usage** shows questions per day, helpful and not-helpful marks and how often an
answer was not found, refused or cached; it never shows what students asked.
Questions the sources don't answer get "I couldn't find this information…": add or
update a source when you see many of those.

## Good practice

* Deactivate an account instead of deleting it when someone leaves; history stays intact.
* Correct attendance through the record's edit (a reason is required); the change is audited.
* Every message to parents respects their message settings. Routine (non-urgent)
  messages are held during the college's quiet hours (21:00–07:00 by default) on every
  channel; urgent ones go at once.
* Report problems with the **request id** shown in error messages.
