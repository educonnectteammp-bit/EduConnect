# EduConnect – Requirements Analysis Pack (Phase 0)

**Status:** Analysis complete, awaiting approval. No code has been written.
**Inputs:** the synopsis PDF (all 39 pages, including Fig 6.1.1 architecture, Fig 6.2.1 DFD‑0, Fig 6.3.1 DFD‑1) and the TrustTrip AI README (architecture reference).

| #   | Deliverable                                                                                               | File                                                                             |
| --- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1   | Software Requirements Specification (SRS), incl. business rules, triggers, NFRs, synopsis inconsistencies | [01-SRS.md](01-SRS.md)                                                           |
| 2   | Feature inventory (EC‑F001…F115), functional checklist, non‑functional checklist                          | [02-feature-inventory-and-checklists.md](02-feature-inventory-and-checklists.md) |
| 3   | Roles, data scopes, role‑permission matrix, enforcement design                                            | [03-roles-and-permissions.md](03-roles-and-permissions.md)                       |
| 4   | Database entity relationship plan (tables, ER diagram, constraints, RLS)                                  | [04-database-er-plan.md](04-database-er-plan.md)                                 |
| 5   | Notification workflow (pipeline, trigger catalogue, delivery rules, scheduler)                            | [05-notification-workflow.md](05-notification-workflow.md)                       |
| 6   | Security, privacy, reliability and scalability plan                                                       | [06-security-plan.md](06-security-plan.md)                                       |
| 7   | Proposed architecture, module dependency matrix, TrustTrip comparison, API module plan                    | [07-architecture-modules-api.md](07-architecture-modules-api.md)                 |
| 8   | Testing strategy, development roadmap, implementation checklist                                           | [08-testing-roadmap-checklist.md](08-testing-roadmap-checklist.md)               |
| 9   | Risk and ambiguity register                                                                               | [09-risk-ambiguity-register.md](09-risk-ambiguity-register.md)                   |

## Key findings in one page

- **Scope:** 7 core functional areas (student info, attendance, fees, academic performance, forms/documents, announcements, automated parent notifications) plus role dashboards and reports, for 4 roles (Admin, Teacher, Student, Parent).
- **The heart of the system is the notification engine** (DFD‑1): rules → trigger detection with history check → templated personalized messages → Email + WhatsApp → delivery status → logs. It needs a **scheduler and a durable outbox**, which neither the synopsis nor TrustTrip has.
- **Conflicts with the synopsis:** backend/database (FastAPI + MySQL/SQLite vs Flask + Supabase); SMS is promised in text and in Fig 6.1.1 but missing from DFD‑1 and from the stack; the DFD‑1 text and diagram describe different processes; fees, exams and notifications appear in both core scope and future scope.
- **Biggest real‑world risks:** free‑tier hosting sleeps (scheduled reminders), WhatsApp Business verification lead time, privacy of minors' data (DPDP Act), poor source data quality, emails landing in spam without a college domain.
- **Phase 1 is blocked on 8 decisions** (⛔ in the register): A‑01 (confirm stack override), A‑02, A‑06, A‑07, A‑14 (sample data), A‑24, A‑29, A‑34.
