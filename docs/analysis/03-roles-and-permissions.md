# EduConnect – Roles and Role‑Permission Matrix

## 1. Roles

### 1.1 Roles from the synopsis (CORE)

| Role code | Synopsis name                          | Source                      |
| --------- | -------------------------------------- | --------------------------- |
| `ADMIN`   | Administrator / College Administration | p.21, p.29, p.31, Fig 6.1.1 |
| `TEACHER` | Teacher / Faculty                      | p.21, p.29, p.31            |
| `STUDENT` | Student                                | p.21, p.29                  |
| `PARENT`  | Parent / Guardian                      | p.21, p.29, DFD‑1           |

### 1.2 Role refinements (PROPOSED, need decision A‑06)

The synopsis says "authorized teachers" may publish announcements and "authorized faculty members" may manage records. That needs either sub‑roles or per‑user permission flags. Options:

| Proposed role                                               | Why                                                                                                                                                              | Inherits                                   |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `SUPER_ADMIN`                                               | Manages admin accounts, system settings, provider credentials status, templates. Mirrors TrustTrip `SUPER_ADMIN`. Avoids every admin being able to create admins | ADMIN + admin management                   |
| `FEE_CLERK` (accounts office)                               | In most colleges fees are handled by the accounts section, not by all admins                                                                                     | Fees only + read students                  |
| `HOD`                                                       | Read across own department; approve announcements                                                                                                                | TEACHER + department read                  |
| `CLASS_TEACHER` (mentor) flag on a teacher‑class assignment | Usually the person who follows up on defaulters for one class                                                                                                    | Assignment‑level flag, not a separate role |
| `can_publish_announcements` permission flag on a teacher    | Implements "authorized teacher" exactly as written                                                                                                               | Flag                                       |

**Recommendation:** ship the 4 synopsis roles + `SUPER_ADMIN`, use a **permission‑based model** (roles map to permission sets in the DB, like TrustTrip's `permissions.ts`) so `FEE_CLERK`/`HOD` can be added later without code changes, and implement "authorized teacher" as the permission `announcements:publish` granted per teacher. This is a proposal, not decided.

## 2. Data scopes

Every permission applies within a scope. The server checks both the permission and the scope on every request (object‑level authorization).

| Scope        | Meaning                                                                          |
| ------------ | -------------------------------------------------------------------------------- |
| **ALL**      | Every record in the institution                                                  |
| **ASSIGNED** | Records of classes/subjects assigned to the teacher (via `teaching_assignments`) |
| **DEPT**     | Records in the user's department (HOD, if approved)                              |
| **OWN**      | The user's own record (student = self)                                           |
| **LINKED**   | Students linked to the parent (`student_guardians`)                              |
| **AUDIENCE** | Announcements targeted at the user, their class, department or the whole college |
| —            | No access                                                                        |

## 3. Role‑permission matrix

Legend: C create · R read · U update · D delete/deactivate · P publish/send · ✱ needs permission flag / decision

| Resource / action                                                          | SUPER_ADMIN ✱   | ADMIN                            | TEACHER                                                                 | STUDENT                     | PARENT                      |
| -------------------------------------------------------------------------- | --------------- | -------------------------------- | ----------------------------------------------------------------------- | --------------------------- | --------------------------- |
| **Admin accounts**                                                         | CRUD ALL        | — (R ALL if A‑06 says so)        | —                                                                       | —                           | —                           |
| **Users (staff, student, parent accounts), invites, deactivate**           | CRUD ALL        | CRUD ALL (not admins)            | —                                                                       | —                           | —                           |
| **Academic structure** (departments, programmes, years, classes, subjects) | CRUD ALL        | CRUD ALL                         | R ASSIGNED                                                              | R OWN (own class)           | R LINKED (child's class)    |
| **Teaching assignments**                                                   | CRUD ALL        | CRUD ALL                         | R OWN                                                                   | —                           | —                           |
| **Student records**                                                        | CRUD ALL        | CRUD ALL                         | R ASSIGNED                                                              | R OWN; request correction ✱ | R LINKED                    |
| **Teacher records**                                                        | CRUD ALL        | CRUD ALL                         | R OWN (+ R names of colleagues)                                         | R names of own teachers     | R names of child's teachers |
| **Guardian records & contacts**                                            | CRUD ALL        | CRUD ALL                         | R ASSIGNED (contact visible? ✱ A‑30)                                    | R OWN guardians             | R/U OWN contact details ✱   |
| **Student ↔ guardian links**                                               | CRUD ALL        | CRUD ALL                         | —                                                                       | R OWN                       | R OWN                       |
| **Attendance sessions & records**                                          | CRUD ALL        | CRUD ALL (corrections)           | C/R/U ASSIGNED (edit window ✱ A‑10)                                     | R OWN                       | R LINKED                    |
| **Attendance threshold & rules**                                           | RU              | RU                               | — (DFD‑1 shows teacher setting rules ✱ A‑06)                            | —                           | —                           |
| **Defaulter list**                                                         | R ALL           | R ALL                            | R ASSIGNED                                                              | —                           | —                           |
| **Fee records & payments**                                                 | CRUD ALL        | CRUD ALL (or FEE_CLERK ✱)        | — (R ASSIGNED? ✱ A‑30)                                                  | R OWN ✱ A‑12                | R LINKED                    |
| **Assessments & marks**                                                    | CRUD ALL        | CRUD ALL                         | C/R/U/P ASSIGNED                                                        | R OWN (published only)      | R LINKED (published only)   |
| **Academic remarks / progress**                                            | CRUD ALL        | CRUD ALL                         | C/R/U ASSIGNED                                                          | R OWN                       | R LINKED                    |
| **Progress reports**                                                       | R/Export ALL    | R/Export ALL                     | R/Export ASSIGNED                                                       | R OWN                       | R LINKED                    |
| **Form/document requirements**                                             | CRUD ALL        | CRUD ALL                         | R ASSIGNED (C ✱)                                                        | R OWN                       | R LINKED                    |
| **Form submissions (status, files)**                                       | CRUD ALL        | R/U (verify) ALL                 | R ASSIGNED                                                              | C/R OWN (upload ✱ A‑19)     | C/R LINKED (upload ✱)       |
| **Announcements**                                                          | CRUD/P ALL      | CRUD/P ALL                       | C/P ASSIGNED audience **only if `announcements:publish`** ✱; R AUDIENCE | R AUDIENCE                  | R AUDIENCE                  |
| **Notification rules**                                                     | CRUD            | CRUD                             | — ✱                                                                     | —                           | —                           |
| **Notification templates**                                                 | CRUD            | CRUD ✱                           | —                                                                       | —                           | —                           |
| **Manual message to parents** ✱ A‑22                                       | P ALL           | P ALL                            | P ASSIGNED                                                              | —                           | —                           |
| **Own notification inbox**                                                 | R/U (mark read) | R/U                              | R/U                                                                     | R/U                         | R/U                         |
| **Notification log & delivery status**                                     | R ALL, retry    | R ALL, retry                     | R for notifications they caused ✱                                       | —                           | —                           |
| **Channel consent / opt‑out**                                              | R ALL           | R/U ALL (record offline consent) | —                                                                       | —                           | R/U OWN                     |
| **Student requests** ✱ A‑13                                                | R/U ALL         | R/U ALL                          | R ASSIGNED ✱                                                            | C/R OWN                     | C/R LINKED ✱                |
| **Dashboards**                                                             | Admin           | Admin                            | Teacher                                                                 | Student                     | Parent                      |
| **Reports**                                                                | R/Export ALL    | R/Export ALL                     | R/Export ASSIGNED                                                       | —                           | —                           |
| **Audit log**                                                              | R ALL           | R ALL ✱                          | —                                                                       | —                           | —                           |
| **System settings**                                                        | RU              | R (U subset ✱)                   | —                                                                       | —                           | —                           |
| **Own profile**                                                            | RU              | RU                               | RU (contact fields)                                                     | R (+ correction request)    | RU (contact fields ✱)       |

## 4. Enforcement design

1. **Authentication:** every API call carries a Supabase Auth access token (JWT). The backend verifies signature, expiry, audience and issuer.
2. **Identity → role:** the backend looks up `profiles` (by `auth.users.id`) for `role`, `status`, `institution_id`. Role is **never** read from `user_metadata` (users can edit it). If a JWT claim is used for speed it must come from `app_metadata` set by the backend, and the DB row stays authoritative.
3. **Permission check:** route decorator `@require_permission("attendance:write")` maps role → permission set (table `role_permissions`, cached).
4. **Scope check:** a service‑layer guard (`assert_can_access_student(user, student_id)`) applied to every object read/write: ASSIGNED via `teaching_assignments`, LINKED via `student_guardians`, OWN via `students.user_id`.
5. **Defense in depth:** Postgres RLS enabled on every table with deny‑by‑default. The backend uses the service role for writes, so RLS mostly protects direct client reads (Realtime subscriptions, any read via supabase‑js). RLS policies mirror the scopes above.
6. **UI mirroring:** the frontends receive the permission list from `GET /api/v1/me` and hide what the user can't do, but the UI is never the enforcement point.
7. **Tests:** an automated authorization matrix test hits every endpoint as every role (and as the "wrong parent", "wrong teacher") and asserts 200/403/404 as expected.
