# UI redesign progress

Route list and findings: [UI_REDESIGN_AUDIT.md](UI_REDESIGN_AUDIT.md). Last updated
23 December 2026. Nothing is committed or deployed.

## Phases

| Phase                                | State |
| ------------------------------------ | ----- |
| 1. Analysis                          | Done  |
| 2. Design system                     | Done  |
| 3. Global layout                     | Done  |
| 4. Admin pages                       | Done  |
| 5. Student pages                     | Done  |
| 6. Parent pages                      | Done  |
| 7. Teacher pages                     | Done  |
| 8. Remaining shared parts and states | Done  |
| 9. Responsive testing                | Done  |
| 10. Quality assurance                | Done  |

Phases 1 to 8 cover every page and every shared part. Phase 9 tested them on phones, tablets
and desktops and fixed what it found. Phase 10 checked that every feature still works. What was not
checked is listed at the end.

## Design system (Phase 2)

- **Colours.** The requested palette. Main buttons use `#E89A63` with a dark navy label
  (6.6:1); white on that orange is only 2.3:1. Lavender is for links, selection, focus and
  charts. These text shades were darkened to reach 4.5:1:

  | Requested                | Used for text        | Why            |
  | ------------------------ | -------------------- | -------------- |
  | Secondary text `#777484` | `#5B586B`, `#676475` | 4.3:1 on cream |
  | Lavender `#8171C5`       | `#5B4A9E`            | 4.1:1 on white |
  | Deep orange `#C97845`    | `#8A4A20`            | 3.4:1 on white |
  | Deep green `#438064`     | `#2F6B50`            | 4.0:1 on mint  |

- **Dark theme** on warm plum surfaces with the same names. The light, dark and device
  setting works as before.
- **Contrast is tested.** `tokens.test.ts` computes it for both themes.
- **Type.** Inter, served from our own site (`@fontsource-variable/inter`, free, OFL).
- **Components restyled, existing props unchanged:** Button (new `tonal` style for chosen
  tabs), Card (optional header icon), StatCard, Badge, Alert (an icon per tone), all form
  fields, Table, Pagination, Modal, ConfirmDialog, EmptyState, ErrorState, Skeleton, Steps,
  StatusPage, Toast, ThemeChooser, PageHeader, Breadcrumbs. New: `IconTile`, `fieldStyles`.
- **Tables on phones** show each row as a small card with its column names as labels.
  Sorting and select-all stay available. Tables wider than 10 columns still scroll sideways.

## Layout (Phase 3)

- One `AppShell` for both apps replaces `SidebarLayout` and `TopNavLayout`.
- Staff: sidebar on desktop, a drawer below 1024 px. Menus of 20 or more items fold into
  groups; the open page's group is unfolded.
- Portal: sidebar on desktop, bottom tab bar with **More** below 1024 px.
- Sign-in, sign-up and password screens: new card on a soft gradient.

## Admin pages (Phase 4)

- **Dashboard.** Eight figure cards, attendance and fee charts, students by course, a "Needs
  attention" list, recent registrations, changes and notifications, and upcoming events. All
  of it comes from existing API calls. Each card loads on its own, so one failure does not
  blank the page.
- **People.** Lists show initials, name and one detail line. Student, parent and teacher pages
  have a profile header. A student's page adds four figures from the record: attendance, fees
  to pay, published results and forms to complete.
- **Attendance, exams, fees.** Figure cards, larger P / A / L buttons, tabs that look the same
  everywhere, and a clear totals box on each fee.
- **Announcements, forms, documents, notifications, queries.** Headers with status and
  actions, figure cards, and people shown as in the other lists.
- **Reports, analytics, audit log, settings, AI, system status.** Report cards by group,
  audit actions in plain words with the code kept below, an icon per card.
- **Accounts.** Email, identity and approval are three labelled lines in one column. The last
  login moved under the registration date.
- **Tables** react to their own width, not the screen's. In a narrow space each row becomes a
  card; in a medium space the cells sit closer, so the last column stays in view.
- **Phones.** Filters sit two by two.
- New shared parts: `Avatar`, `StatGrid`, `PersonCell`, `LinkTabs`, `FilterBar`, `PanelCard`,
  and one menu file (`admin/src/nav.ts`) for menu entries and page icons.

No API call, permission, check or database change was made. Two outdated texts were corrected:
who receives form messages, and how people without an account can be reached.

## Student pages (Phase 5)

Parents use the same portal pages, so most of this shows for them too. What is only theirs is
under Phase 6.

- **Dashboard.** Profile header, four figures (attendance, fees due, latest result, unread
  messages), quick actions, an attendance ring with the required mark, deadlines, fees,
  results, forms, announcements, events and messages.
- **Attendance.** Day figures, ring, subject bars, and a month calendar with a sign as well as
  a colour for each day. The calendar groups the lectures the page already receives, by the
  server's own day rule. All percentages come from the server.
- **Results, fees.** Figure cards, a bar per exam and per subject, and paid against still to
  pay. "Status only" and "not shown" fee settings are kept.
- **Notices, events, forms, documents.** Rows with an icon per kind, date tiles, and a category
  filter on documents when there is more than one category.
- **Ask the Office, inbox.** Questions read as a conversation. Inbox buttons are larger.
- **EduConnect AI.** Chat card with a history card beside it, or below it under 1280 px.
  Prompts, limits, privacy rules and the Groq connection are unchanged.
- **My Details, settings, message settings, service status, student record.** Same headers and
  cards. Settings now also has the light, dark or device choice.
- **Waiting for approval.** Welcome header, the college's question, your details, college
  contact and email verification.
- New shared parts: `PanelList`, `Charts`, `DateTile`, `FilterBar` and `ChoicePills` moved to
  `packages/ui`. In the portal: `PortalHeader`, `AttendanceCalendar`, `FeeMeter`, `RowLink`,
  `FileField`, `StudentLinkCard` and one menu file (`portal/src/nav.ts`).

No API call, permission, check or database change was made.

## Parent pages (Phase 6)

- **Choosing a child.** One card per linked child with initials, name, class and a tick on the
  chosen one. It works with the arrow keys as one stop for Tab. The same cards are now on the
  dashboard, attendance, results, fees and documents, so a parent can change child without
  leaving the page. With one child there is nothing to choose and nothing is shown.
- **Dashboard.** Under the greeting, a card says whose figures follow: name, relationship,
  course, class and enrollment number, with links to the full record and to "Add a child".
  The pastel figure cards below come from the server, as before.
- **Your children** (Settings, and the page shown while the college approves the account).
  Linked children, then the parent's own requests with their state (waiting, linked, not
  approved, withdrawn), dates and the college's note. A child's name is shown only once the
  server sends it, which is after approval.
- **Add a child.** Beside that list. The rules and the request itself are unchanged.
- **No child linked yet.** The dashboard shows the request list and the form. Attendance,
  results, fees and documents say so and link to the form.
- **Forms.** What the college asks for now has its own card.
- **Login, sign-up with "Link your child", details, inbox, message settings, questions.**
  Checked for parents, with small fixes for narrow phones.

A parent whose account is still waiting never asks the server for the children list; a unit
test covers this. The switcher reads `GET /portal/students`, which the attendance page already
used, so the same answer now serves five pages. No API, permission or approval rule changed.

## Teacher pages (Phase 7)

- **Dashboard.** Five figure cards: assigned divisions, assigned subjects, students, classes
  recorded today and students below the college's limit. Then today's classes with one button
  each, pending tasks, an attendance overview, shortages, recent activity, announcements and the
  teacher's assignments.
- **Pending tasks.** Classes not recorded today, mark sheets not submitted yet, and queries the
  office assigned to the teacher. It uses lists teachers could already open, and only those they
  have permission for. If one list fails, the others stay and that line offers "Try again".
- **Attendance overview.** Students present out of students marked in the last six lectures.
  These are counts from the server; no percentage is worked out in the browser.
- **Take attendance.** On phones each student has a block of their own: name and roll number,
  then P, A, L and remarks in one row. Absent students are tinted. The totals above the list
  change as marks are given.
- **Attendance records.** Present, absent and on leave are one line of small chips, so a lecture
  takes less room on phones.
- **My classes and class roster.** One card per division with its subjects, a "Take attendance"
  link for each subject, and its students. The roster starts with the name.
- **Mark sheet.** Names no longer wrap over three lines, and the sheet no longer needs a sideways
  scroll on tablets: there the roll number is under the name and "AB" under each mark.
- **Student record.** Teachers get no guardian contacts from the server, so the details now use
  the full width instead of leaving half the page empty.
- **Notifications.** Teachers have no notification page; the bell is their inbox. Each message
  now has an icon and its category, and unread ones have a dot and a tint. The bell is shared
  with administrators.
- **Login, sign-up, waiting for approval, queries, notices, exam reports, shortages, settings.**
  Checked for teachers.

Forms are shown to a teacher only when the college grants it, and documents and writing
announcements belong to administrators. Those pages say "no access", as before. No API,
permission or attendance rule changed.

## Shared parts and states (Phase 8)

- **Messages that replace a page.** Page not found, no access, record not found, service not
  reachable and "Choose a college first" are one card with an icon and a way on. Both apps now
  use the same not-found and broken-page screens instead of a copy each.
- **Failed to load.** One look everywhere, with "Try again". Reports, attendance lists, AI
  settings, account figures, class requests, linked guardians and the notice page had only a red
  message, or none, and no retry.
- **Record not found.** Detail pages say so and link back to their list. They used to offer
  "Try again", which could never help.
- **Loading.** Grey placeholders in the shape of what is coming, instead of a small spinner. On
  phones, table placeholders are stacked like the tables. The page title is already there.
- **Empty lists.** Every one has an icon. Loading, empty and error blocks draw their own card
  when they stand directly on the page.
- **Dialogs.** One shell for forms and confirmations. On phones they open as a sheet at the
  bottom of the screen. Confirmations have an icon: a warning for deleting or deactivating, a
  question for the rest.
- **Menus.** The account menu, notifications, college list and search share one panel: the same
  corners, shadow and keyboard behaviour (Escape closes it and focus goes back).
- **Notifications.** The staff bell shows placeholders, an empty message and a retry, and says
  "Showing the latest 8 of N" when there are more. All unread counts look the same. Pop-up
  messages have a tinted icon.
- **Forms.** One file field (choose a file or drop it on the dashed area) and one set of radio
  cards for both apps. Tick boxes are larger on touch screens.

The brief suggested component names. These are the ones the code uses:

| In the brief                                 | In the code                                                        |
| -------------------------------------------- | ------------------------------------------------------------------ |
| AppLayout, Sidebar, Topbar, MobileNavigation | `AppShell` and its parts, `BottomNav`                              |
| PageHeader, SectionHeader                    | `PageHeader` (`AdminHeader`, `PortalHeader`), `CardHeader`         |
| StatCard, InfoCard, ChartCard                | `StatCard`, `Card`, `Card` with `ColumnChart` or `BarList`         |
| StatusBadge, ProfileAvatar                   | `Badge`, `Avatar`                                                  |
| PrimaryButton, SecondaryButton               | `Button` with `variant`                                            |
| SearchBar, FilterPanel                       | `ListToolbar`, `FilterBar`                                         |
| DataTable, Pagination                        | `Table`, `Pagination`                                              |
| EmptyState, LoadingState, ErrorState         | `EmptyState`, `Skeleton` parts, `ErrorState`, `StatusPage`         |
| ConfirmDialog                                | `ConfirmDialog`, `Modal`                                           |
| FormField, DatePicker                        | `TextField` (also dates), `SelectField`, `FileField`, `RadioGroup` |
| NotificationPanel                            | `Popover` in the staff bell; the portal bell opens the inbox       |

Staff have no full notification page, only the bell; that was so before and is not hidden. No
API, permission or validation rule changed.

## Phones, tablets and desktops (Phase 9)

Every page of every role was opened at 16 sizes: 320, 360, 390, 430, 600, 767, 768, 820 and 1023 px
and two phones held sideways with touch, and 1024, 1152, 1280, 1440 and 1920 px with a mouse. At all
of them no page is wider than the screen and no cards overlap.

- **Touch.** Small links, tick boxes, "Show", breadcrumbs and back links have a larger area that
  reacts to a finger. The layout does not move. Fields use 16 px text on touch screens, so
  iPhones and iPads no longer zoom in when one is tapped.
- **Phones held sideways.** The bars took 130 of 360 px. The tab bar is now one slim row and
  the top bar scrolls away. Dialogs have tighter titles and buttons. Nothing hides behind the
  camera notch.
- **Tab bar at 320 px.** Labels are 11 px instead of 10.
- **Filters.** With three or more, they share the width evenly and no longer overlap or stretch.
- **Long text.** Names, titles, emails and amounts were made very long inside the test browser.
  Emails break before the "@", headings wrap, and amounts in crores stay on one line. On phones
  under 384 px the picture sits above the name.
- **Enlarged text.** With the browser's text at 130%, long button labels wrap and a card's link
  moves below its title. Date and time boxes stay inside their card.
- **Tried by touch** at 320, 390 and 820 px: the side menu, bell and account menus, More, tapping
  a chart bar, forms with the on-screen keyboard open, turning the phone with a dialog open,
  scrolling a wide report, sorting, and that the tab bar does not cover the end of a page.

## Every feature again (Phase 10)

**Old and new code compared.** A script compared the last commit with the working copy. All 290
API calls and 89 routes are still there, no permission check was removed, and the validation
settings are the same. 28 of 2,280 visible texts are gone; each was checked, and all are rewordings.

**Real use in a browser.** 30 end-to-end journeys were added to the 15 that existed (`e2e/tests`).
They run against the real API with a new database each time. Emails are printed to a file, so codes
and links can be used.

| Area                | What the journeys do                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts            | Student and parent sign-up with login at once, verify the email by link, forgot password by code, change password, the old password is refused, dark and light kept after a reload, sign out, all four roles and super admin |
| Privacy             | A new parent sees no student data after the account is approved, and sees the child only after the link is approved                                                                                                          |
| Records             | Import 30 students from a file, then search, sort, filter and page; add, rename and delete a department; add a teacher, assign and end; link and unlink a guardian; switch a login off and on; save a college setting        |
| Attendance          | A teacher records and corrects a lecture; the correction is in the history                                                                                                                                                   |
| Examinations        | Too high marks are refused; teacher submits, office publishes, parent and student see the result, and not before; create an examination with papers                                                                          |
| Fees                | Overpayment is refused; record a payment, receipt PDF for office and parent, reverse it; add a concession                                                                                                                    |
| Reports             | Run, filter, and download CSV and PDF; audit log CSV                                                                                                                                                                         |
| Forms and documents | Create, publish, fill in with a file, approve; upload a document and verify it                                                                                                                                               |
| Messages            | Publish a notice and an event; read, archive and bring back an inbox message; message choices kept after a reload                                                                                                            |
| Requests            | A correction of a date of birth, choosing a class, asking to remove a guardian, a new link code, moving between children                                                                                                     |
| Super admin         | Add a college; roles, system status, audit log and users open                                                                                                                                                                |

**EduConnect AI.** One general question was asked in the local demo with the real Groq key, and a
correct answer came back. The automatic tests never call Groq.

## Errors found and fixed

| Problem                                                                                                                | Fix                                |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `text-danger-700` and `bg-surface-muted` were never defined, so failed marks were not red                              | Replaced with real tokens          |
| `packages/screens` was not scanned by Tailwind                                                                         | Added to both apps                 |
| The waiting count on Sign-up requests was never drawn                                                                  | Drawn in the menu                  |
| "Choose a college first" (super admin) had no page heading                                                             | Title is now the heading           |
| Pages too wide at 320 px: portal home, results, AI, notifications, triggers, audit log; and Sign-up requests at 390 px | Cards may shrink, button rows wrap |
| "Attendance" cut off in the phone tab bar                                                                              | Tighter label                      |
| A printed result had no card headings: the print rule hid every `<header>`                                             | Only the top bar is hidden         |
| Printing from the dark theme gave pale text on white paper                                                             | Dark colours apply to screens only |
| Analytics labelled app push messages as "WhatsApp"                                                                     | Each channel has its own name      |
| Teaching assignments showed an empty period when no dates were set                                                     | Says "No dates set"                |
| Last columns hidden behind a sideways scroll on tablets (users, payments, audit log and others)                        | Tables react to their own width    |
| Opening the AI page on a phone jumped down the page                                                                    | Scrolls only for a new message     |
| AI history said "No conversations yet" when loading had failed                                                         | Says it could not be loaded        |
| Correction requests in My Details were squeezed on phones                                                              | The buttons wrap below the text    |
| `text-muted` in "Add a child" was never defined                                                                        | Replaced with a real token         |
| A long word or amount in a figure card broke in the middle ("Distinctio/n")                                            | Long values are a little smaller   |
| At 320 px, "Ask for more information" on Sign-up requests ran off the screen and "Set up WhatsApp" was clipped         | Buttons stack or shrink            |
| Emails on Accounts broke anywhere in the address                                                                       | They break at the "@" first        |
| A long choice under "About" was cut on a parent's question form at 320 px                                              | Shorter wording                    |
| "Turn off WhatsApp messages" ran past the card's edge at 320 px                                                        | The button fits the card           |
| A refused or withdrawn link request said the name is "shown once approved"                                             | Says "name not shown"              |
| A parent with no linked child had no way from the dashboard to ask for a link                                          | The form is on the dashboard       |
| On phones the notification panel and the super admin's college list ran off the left edge                              | They now span the top bar          |
| "EduConnect" was cut to "EduCo..." in the top bar at 320 px                                                            | Smaller name and gaps              |
| "Forgot password?" broke over two lines at 320 px                                                                      | Slightly smaller there             |
| The note beside "Save marks" was squeezed into a narrow column on phones                                               | The button goes below it           |
| The reason box for correcting marks was wider than its card at 320 px                                                  | It may shrink                      |
| New announcement, New form, reports and most detail pages had no title while loading or when loading failed            | Title shown in every state         |
| "The your classes could not be loaded"                                                                                 | Wording corrected                  |
| The report list was an empty page when a role has no reports                                                           | Says so                            |
| A dialog opened from inside a card took over the card's rounded corners                                                | Dialogs keep their own             |
| A button in a card's header squeezed the text into a narrow column on phones                                           | The button goes below it           |
| The empty message in the notification panel was a card inside a card                                                   | Drawn without its own card         |
| Student, parent, My Details and form answer pages became wider than the screen with a long name or email               | Names and emails wrap              |
| Fields made iPhones and iPads zoom in when tapped, from 640 px up                                                      | 16 px text on touch                |
| The filters on Analytics overlapped at 1024 px                                                                         | They share the width               |
| "College announcements" and "View all" overlapped at 320 px                                                            | The title is a little smaller      |
| Edit and delete buttons were stacked in the academic tables on tablets                                                 | Side by side                       |
| Amounts in crores broke in the middle or left their card                                                               | Smaller in narrow cards            |
| Phones held sideways had 130 of 360 px taken by bars, and content behind the notch                                     | One slim bar, side margins         |
| The person a query is assigned to was cut in the closed list                                                           | Shorter wording                    |
| Breadcrumbs, tick boxes and "Show" were hard to hit with a finger                                                      | Larger tap area                    |
| `text-muted` was also used twice in the approve dialog of Sign-up requests                                             | Replaced with a real token         |
| Reports forced long texts and emails onto one line, so the message report was twice as wide as its card                | Long texts wrap                    |
| The last letter of an email went to its own line in the delivery log on tablets                                        | The column has a minimum width     |
| The history button on Student documents dropped below the others although there was room                               | One row on wide screens            |

## Tests run on 23 December 2026, after Phase 10

| Check                                    | Result                                |
| ---------------------------------------- | ------------------------------------- |
| Unit tests                               | 305 passed                            |
| Typecheck (5 packages), eslint           | Clean                                 |
| Production build, both apps              | Built (to a scratch folder)           |
| Phone app                                | Typecheck clean, 19 tests passed      |
| End-to-end journeys (Edge, own database) | 50 passed: 45 journeys and 5 sign-ins |
| Page sweep on the local demo             | See below                             |

In Phase 4, four tests were changed to match the new layout and one was added: the dashboard
hides sign-ins from recent changes and keeps working when one card fails. In Phase 5 two were
changed: an event's place is now beside its link, and the status page has more than one list.
In Phase 6 four were added: arrow keys between children, changing child on the fees page, linked
children in Settings, and a waiting parent for whom no children are requested. Two were changed:
the child choice is checked by its name, because the card now also shows the class; and a staff
sign-in test now waits for the list request.

That staff sign-in test had failed once in a full run, because it looked for the request at
the moment the heading appeared. After the change the full run passes.

In Phase 7 one test was added: the teacher's pending tasks are listed, and one failed list does
not hide the others. No existing check was changed.

In Phase 8 twelve tests were added for the new shared parts and for detail pages that fail or do
not exist. One was changed: the retry button in dashboard cards now says "Try again" like
everywhere else. In one full run a portal test (opening the only linked student's results) went over
its five-second limit while all suites ran at once; it passed alone and in the next full run.

In Phase 9 four tests were added: emails that may break before the "@", tick boxes that react to a tap
beside them, and smaller amounts in crores. One was changed: the person a query is assigned to is now shown
as "Ravi Deshmukh (T-001)".

In Phase 10 no unit test was changed. A full run with six groups at once timed out in 20 tests;
two groups at a time, all pass.

In the local demo a teacher also saved marks and attendance at 390 px, marked a notification as
read, and went from a class to a student, with no script errors.

Run the unit tests on their own. Twice, with builds or lint running at the same time, some of
them timed out while waiting for a page (1 and 17 failures). Run alone on the finished code,
all pass.

**Page sweep.** An automated browser opens each page and looks for sideways overflow, low
contrast, script errors, a missing heading, overlapping controls, cut-off fields, words split
in the middle (new in Phase 5, run on the main pages of all four roles, light), parts that run
off the left edge (new in Phase 7, not yet run on every admin and portal page) and tables that
scroll. Screenshots were also looked at by eye.

| Role                                    | Widths and themes                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Admin, 61 pages and the not-found page  | 320, 390, 768, 1024 and 1280 light; 390, 768 and 1280 dark                                                    |
| Admin, nested and edit pages            | 390, 768 and 1280, light and dark                                                                             |
| Admin, 43 dialogs                       | 390 and 1280, light and dark. Opened and closed only                                                          |
| Super admin                             | Seven pages and one dialog, 390, 768 and 1280, light and dark                                                 |
| Signed out (staff)                      | Login, sign-up, forgot and reset password, 390 and 1280, light and dark                                       |
| Student, 19 pages                       | 320, 390, 768, 1024 and 1280, light and dark, with fuller answers (see below)                                 |
| Student, demo data as it is             | 13 pages, 320, 768 and 1280, light and dark                                                                   |
| Student, details, five dialogs          | 390 and 1280, light and dark. Dialogs were opened only                                                        |
| Student, account and error states       | 390 and 1280, light; some also dark (see below)                                                               |
| Signed out (portal)                     | Five pages, 320, 390, 768 and 1280, light and dark                                                            |
| Parent, 21 pages                        | 320, 390, 768, 1024 and 1280, light and dark, with fuller answers. Includes "no access" (AI) and not found    |
| Parent, nested pages, demo data         | Record, one result, one question, one form; the same widths and themes                                        |
| Parent, account states                  | Several children, none, requests in each state, WhatsApp on, waiting for approval                             |
| Parent, two dialogs                     | Turn on WhatsApp, upload a document; 320 and 1280, light and dark. Opened only                                |
| Parent, login and sign-up               | Login, both sign-up steps, forgot password; 390 and 1280 and more, mostly light                               |
| Student, after the parent changes       | Six pages again, 320 and 1280, light and dark                                                                 |
| Teacher, 21 pages                       | 320, 390, 768, 1024 and 1280, light and dark, demo data with work waiting. Includes "no access" and not found |
| Teacher, states                         | Busy day with several classes, no classes, waiting for approval, server errors; two or three widths each      |
| Shared parts, after the teacher changes | Admin: six pages; student: four; parent: five; portal login. 320 and 1280, light; admin also dark             |
| Teacher, login and sign-up              | 320, 768 and 1280, light                                                                                      |
| Notification panel, college list        | 320, 390 and 1280 light; the panel also 768 and dark                                                          |
| After Phase 8: admin, all 52 list pages | Server error, empty and loading, 390 and 1280, light                                                          |
| After Phase 8: admin, 16 detail pages   | Server error, loading and "not found", 390 and 1280, light                                                    |
| After Phase 8: admin, 42 dialogs        | 390 and 1280 light, and each once in dark. Opened only; one also closed with Escape, with focus checked       |
| After Phase 8: student, teacher, parent | Server error, empty and loading; student and teacher 390 and 1280 light, parent 390 dark                      |
| After Phase 8: normal pages, all roles  | 320 and 768 light and 1280 dark; parent 320 and 1280 light                                                    |
| After Phase 8: menus, search, pop-ups   | 390 and 1280, and the menus also 320 and 768; light and dark                                                  |
| After Phase 8: no service, broken page  | Session check, server not reachable, page that fails to load; 390 and 1280, both apps                         |

The Phase 9 checks. Sizes are listed under "Phones, tablets and desktops" above:

| What                                   | Sizes and themes                                                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Every page, all roles and signed out   | All 16 sizes, light; contrast also in dark at 390 and 1280. Admin 67, super admin 8, teacher 19, student and parent 23 each, signed out 12 |
| Very long names, emails and amounts    | Admin all pages, main pages of the other roles; 320, 768, 1024 and 1280, light                                                             |
| Text at 130%                           | Admin all pages, main pages of the other roles; 390, 768 and 1280, light                                                                   |
| Dialogs: 42 admin, 10 others           | 320, 360, 768 and 1024, and a phone held sideways, light. Opened only                                                                      |
| Touch steps, admin, student and parent | 320, 390 and 820, light. Nothing was saved                                                                                                 |

The Phase 10 sweep, on the finished pages: every route of all roles and signed out, light and dark, at
390, 768 and 1280 px, more than 900 views. New in it: all 14 reports, and rows on lists that were
empty before (documents to verify, class requests, guardian removals, AI knowledge sources). No
script errors, no page wider than the screen and no low contrast. What it still reports is under
"Still to do or check".

The demo student has little data. To see full lists, low attendance, failed exams and overdue
fees, and the states below, the answers were changed inside the test browser only. Nothing was
added to the app or the database. States seen this way: waiting for approval, the college
asking a question, choosing a class, class request sent, email not verified, fees hidden, fees
as status only, loading, and server errors.

Also checked in the browser: the phone drawer (opens, Escape closes it, focus returns), the
More menu, switching to dark and keeping it after a reload, and printing a result.

## Still to do or check

- **Not seen with rows,** because the demo has none: contact problems and reminder runs. Their empty
  states were checked.
- **Not saved in a browser:** some dialogs were only opened and closed, for example fee structures,
  notification templates, triggers and channel settings. Their code sends the same requests as
  before.
- Real email, WhatsApp and push messages were not sent. The local copies only record them.
- A closed select box cuts a very long choice at 320 to 430 px (Take attendance, Exam reports, fee reports,
  WhatsApp template values). The open list shows it in full. College settings repeat the choice below.
- Chart bars on the admin dashboard are under 24 px wide at 320 px; the table view has the
  same figures.
- Breadcrumbs shorten a long name on phones; the title below shows it in full.
- Tables with many columns scroll inside their card at some widths. The page itself does not.
- All phases used a desktop browser that imitates phones and tablets. No real phone or iPad, and no
  Safari or Firefox, was used.
- A teacher who was granted access to forms was not tried; the pages are the same as for
  administrators.
- Withdrawing a link request was not clicked through in the browser; sending and approving were.
- A parent with several children has a list on Results and Fees first, but goes straight to the
  first child on Attendance. That is how it worked before and was kept.
- Existing behaviour, not changed: "Teaching assignments" offers only teachers who have signed in
  once (a new teacher can be assigned from their own page); "Upload this document" stays on a form
  after a file is chosen, until the form is sent again; and the delivery log calls students and
  parents "Staff" in messages about their account, because the backend stores it so.
- Also existing: documents have no preview (Open downloads the file); a failed
  payment says "Receipt once confirmed"; the attendance warning speaks of overall attendance
  even when only one subject is low; and "Verify your email first" on the dashboard points to a
  card that is on the Settings page.
- A super admin who switches college may keep seeing the previous college's fees, exams,
  forms or announcements until a reload. The switch refreshes only some of the stored
  answers. This comes from the existing code, was read there and not reproduced, and is not
  part of the redesign.
- The reference image has not been received; the design follows the written rules.
- The user manual's screenshots show the old design (`docs/manual`).
- The Android app got the same design later: see the next part.

## Phone app: the same design (25 December 2026)

Asked for by the user: every screen of the Android app must look like the website at phone width.
Not committed yet.

**Done**

- The website's top bar, bottom bar with the More panel, account menu, breadcrumbs, cards,
  figures, badges, forms, dialogs, date picker and messages, in light and dark. They are in
  `mobile/src/components` (`ui.tsx`, `chrome.tsx`, `charts.tsx`, `AuthFrame.tsx`, `authInputs.tsx`).
- All screens rebuilt on them: sign-in, sign-up, forgot password, home for students, parents and
  teachers, waiting for approval, attendance, results, fees, receipt, inbox, notices, events,
  forms, EduConnect AI and Account Settings.
- Fees is now a tab. Change password and signed-in devices are cards on Account Settings, as on the
  website, so the screens `password` and `sessions` and the tab `more` are gone.
- Icons are the website's (lucide), made into pictures by `mobile/scripts/icons.mjs`. No package was
  added.
- API calls, sign-in, permissions and what each role may see did not change. One read was added: the
  teacher's home reads the latest lectures for "Attendance overview".

**Different from the website on purpose** (register A‑213)

- Teachers have a bottom bar; the website has a side menu.
- Lists load more with "Show more" instead of pages.
- "Share code" and "Share or copy answer" open the phone's share menu, which also copies.
- Only on the website: "Remember me", remarks, topic taught, "Lecture did not take place" and change
  history in Take attendance, marks entry, reports, and progress downloads.
- Only on the phone: push notifications in Account Settings.

**Checked**

- The real app code ran in a desktop browser at 390 and 320 px against the local demo: every screen
  in light, most in dark, next to pictures of the website. No page errors; no text cut off.
- Clicked through on the local demo: wrong and right password, log in, log out, attendance saved and
  corrected, a new parent code, removal and link requests sent and withdrawn, wrong current
  password, tabs and the More panel. Sign-up, waiting for approval and the AI chat were seen with
  answers changed inside the test browser only.
- 42 unit tests, type check, lint and formatting pass. The Android code bundle builds.

**Still to check on a real phone:** the look with Android's own font drawing and shadows, the keyboard
over forms, the back button, opening a receipt, push, and the start-up animation. No APK has been
built with this design.
