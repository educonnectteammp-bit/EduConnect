-- 0004_people
-- Accounts and people.
--
--   profiles            one row per login (id = Supabase auth user id). The role lives
--                       here, in the database, never in the token or user metadata.
--   user_sessions       server-side record of every login session (id = the JWT
--                       session_id claim) so logout/deactivation can revoke tokens.
--   admin_users         SUPER_ADMIN / COLLEGE_ADMIN details.
--   teachers            staff records (always have a login).
--   students, parents   people records; a login (profile) is optional and can be
--                       attached later when portal access is issued.
--   student_parents     many-to-many guardianship: several guardians per student,
--                       several students per guardian.
--   teacher_assignments which teacher teaches which subject in which division, or is
--                       the class teacher of a division. Drives teacher data scope.
--   student_enrollments which division a student sits in for a semester.
--
-- Link tables (student_parents, teacher_assignments) are not soft-deleted: they
-- decide who may see whom, so a removed link must disappear immediately. Changes
-- are recorded in audit_logs instead. teacher_assignments uses is_active for
-- assignments that ended normally (history is kept).

create table public.profiles (
    id               uuid primary key,
    institution_id   uuid references public.institutions (id),
    role             text not null
                     check (role in ('SUPER_ADMIN', 'COLLEGE_ADMIN', 'TEACHER', 'STUDENT', 'PARENT')),
    email            text not null check (private.is_email(email)),
    full_name        text not null check (length(trim(full_name)) between 1 and 200),
    phone            text check (phone is null or private.is_e164(phone)),
    avatar_path      text,
    status           text not null default 'invited'
                     check (status in ('invited', 'active', 'disabled')),
    disabled_at      timestamptz,
    disabled_reason  text,
    last_login_at    timestamptz,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now(),
    deleted_at       timestamptz,
    unique (id, institution_id),
    -- A super admin belongs to no institution; everyone else belongs to exactly one.
    check ((role = 'SUPER_ADMIN') = (institution_id is null)),
    check ((status = 'disabled') = (disabled_at is not null))
);
create unique index profiles_email_key on public.profiles (lower(email));
create index profiles_institution_role_idx on public.profiles (institution_id, role);

-- On Supabase, tie profiles to auth.users. Plain PostgreSQL (tests) has no auth.users.
do $$
begin
    if to_regclass('auth.users') is not null then
        alter table public.profiles
            add constraint profiles_id_auth_users_fkey
            foreign key (id) references auth.users (id);
    end if;
end
$$;

create table public.user_sessions (
    id              uuid primary key,
    profile_id      uuid not null references public.profiles (id),
    app             text not null check (app in ('staff', 'portal', 'mobile')),
    ip_address      inet,
    user_agent      text check (user_agent is null or length(user_agent) <= 512),
    created_at      timestamptz not null default now(),
    last_seen_at    timestamptz not null default now(),
    revoked_at      timestamptz,
    revoked_reason  text check (revoked_reason is null or revoked_reason in
                        ('logout', 'logout_all', 'revoked_by_user', 'account_disabled',
                         'password_changed', 'password_reset', 'admin_revoked')),
    check ((revoked_at is null) = (revoked_reason is null))
);
create index user_sessions_profile_active_idx
    on public.user_sessions (profile_id) where revoked_at is null;

-- Generic guard: the profile linked from a role table must have the expected role.
-- Usage: execute function private.enforce_profile_role('TEACHER')
create or replace function private.enforce_profile_role()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    linked_role text;
begin
    if new.profile_id is null then
        return new;
    end if;
    select p.role into linked_role from public.profiles p where p.id = new.profile_id;
    if linked_role is null or not (linked_role = any (tg_argv)) then
        raise exception '% profile % must have role %, found %',
            tg_table_name, new.profile_id, array_to_string(tg_argv, '/'),
            coalesce(linked_role, 'none')
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

create table public.admin_users (
    id                 uuid primary key default gen_random_uuid(),
    profile_id         uuid not null unique references public.profiles (id),
    institution_id     uuid references public.institutions (id),
    designation        text,
    extra_permissions  text[] not null default '{}',
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now(),
    deleted_at         timestamptz,
    foreign key (profile_id, institution_id) references public.profiles (id, institution_id)
);
create index admin_users_institution_idx on public.admin_users (institution_id);
create trigger trg_admin_users_role
    before insert or update of profile_id on public.admin_users
    for each row execute function private.enforce_profile_role('SUPER_ADMIN', 'COLLEGE_ADMIN');

create table public.teachers (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    profile_id      uuid not null unique,
    department_id   uuid,
    employee_no     text not null check (employee_no ~ '^[A-Za-z0-9/_-]{1,30}$'),
    designation     text,
    qualification   text,
    joined_on       date,
    status          text not null default 'active' check (status in ('active', 'inactive')),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    unique (id, institution_id),
    -- Employee numbers are never reused within an institution, even after soft deletion.
    unique (institution_id, employee_no),
    foreign key (profile_id, institution_id) references public.profiles (id, institution_id),
    foreign key (department_id, institution_id) references public.departments (id, institution_id)
);
create index teachers_department_idx on public.teachers (department_id);
create trigger trg_teachers_role
    before insert or update of profile_id on public.teachers
    for each row execute function private.enforce_profile_role('TEACHER');

create table public.students (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    profile_id      uuid unique,
    course_id       uuid not null,
    enrollment_no   text not null check (enrollment_no ~ '^[A-Za-z0-9/_-]{1,30}$'),
    full_name       text not null check (length(trim(full_name)) between 1 and 200),
    date_of_birth   date,
    gender          text check (gender is null or gender in ('female', 'male', 'other', 'undisclosed')),
    email           text check (email is null or private.is_email(email)),
    phone           text check (phone is null or private.is_e164(phone)),
    address         text,
    admission_year  smallint check (admission_year is null or admission_year between 1990 and 2100),
    admitted_on     date,
    status          text not null default 'active'
                    check (status in ('active', 'inactive', 'suspended', 'graduated', 'dropped')),
    photo_path      text,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    unique (id, institution_id),
    -- Enrollment numbers are permanent identifiers: unique even across soft-deleted rows.
    unique (institution_id, enrollment_no),
    foreign key (profile_id, institution_id) references public.profiles (id, institution_id),
    foreign key (course_id, institution_id) references public.courses (id, institution_id)
);
create index students_course_idx on public.students (course_id);
create index students_name_idx on public.students (institution_id, lower(full_name));
create trigger trg_students_role
    before insert or update of profile_id on public.students
    for each row execute function private.enforce_profile_role('STUDENT');

create table public.parents (
    id                  uuid primary key default gen_random_uuid(),
    institution_id      uuid not null references public.institutions (id),
    profile_id          uuid unique,
    full_name           text not null check (length(trim(full_name)) between 1 and 200),
    email               text check (email is null or private.is_email(email)),
    phone               text not null check (private.is_e164(phone)),
    whatsapp_phone      text check (whatsapp_phone is null or private.is_e164(whatsapp_phone)),
    occupation          text,
    preferred_language  text not null default 'en' check (preferred_language in ('en', 'mr', 'hi')),
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    deleted_at          timestamptz,
    unique (id, institution_id),
    foreign key (profile_id, institution_id) references public.profiles (id, institution_id)
);
-- Phones are not unique: guardians in one household often share a number.
create index parents_phone_idx on public.parents (institution_id, phone);
create unique index parents_email_key
    on public.parents (institution_id, lower(email))
    where email is not null and deleted_at is null;
create trigger trg_parents_role
    before insert or update of profile_id on public.parents
    for each row execute function private.enforce_profile_role('PARENT');

create table public.student_parents (
    id                      uuid primary key default gen_random_uuid(),
    institution_id          uuid not null,
    student_id              uuid not null,
    parent_id               uuid not null,
    relationship            text not null
                            check (relationship in ('father', 'mother', 'guardian',
                                                    'grandparent', 'sibling', 'other')),
    is_primary              boolean not null default false,
    receives_notifications  boolean not null default true,
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now(),
    unique (student_id, parent_id),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (parent_id, institution_id) references public.parents (id, institution_id)
);
create index student_parents_parent_idx on public.student_parents (parent_id);
-- At most one primary guardian per student.
create unique index student_parents_one_primary
    on public.student_parents (student_id) where is_primary;

create table public.teacher_assignments (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    teacher_id       uuid not null,
    division_id      uuid not null,
    subject_id       uuid,
    assignment_type  text not null check (assignment_type in ('subject', 'class_teacher')),
    is_active        boolean not null default true,
    starts_on        date,
    ends_on          date,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now(),
    -- Subject assignments name a subject; class-teacher assignments do not.
    check ((assignment_type = 'subject') = (subject_id is not null)),
    check (ends_on is null or starts_on is null or ends_on >= starts_on),
    foreign key (teacher_id, institution_id) references public.teachers (id, institution_id),
    foreign key (division_id, institution_id) references public.divisions (id, institution_id),
    foreign key (subject_id, institution_id) references public.subjects (id, institution_id)
);
create unique index teacher_assignments_subject_key
    on public.teacher_assignments (teacher_id, division_id, subject_id)
    where is_active and assignment_type = 'subject';
-- One active class teacher per division.
create unique index teacher_assignments_class_teacher_key
    on public.teacher_assignments (division_id)
    where is_active and assignment_type = 'class_teacher';
create index teacher_assignments_teacher_idx
    on public.teacher_assignments (teacher_id) where is_active;
create index teacher_assignments_subject_idx
    on public.teacher_assignments (subject_id) where subject_id is not null;

-- A subject can only be taught/attended/examined in a division of its own course
-- and semester number.
create or replace function private.assert_subject_in_division(p_subject uuid, p_division uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
    if p_subject is null then
        return;
    end if;
    if not exists (
        select 1
        from public.divisions d
        join public.semesters s on s.id = d.semester_id
        join public.subjects sub on sub.id = p_subject
        where d.id = p_division
          and sub.course_id = s.course_id
          and sub.semester_number = s.number
    ) then
        raise exception 'subject % is not part of the course/semester of division %',
            p_subject, p_division
            using errcode = 'check_violation';
    end if;
end;
$$;

create or replace function private.check_teacher_assignment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    perform private.assert_subject_in_division(new.subject_id, new.division_id);
    return new;
end;
$$;
create trigger trg_teacher_assignments_subject
    before insert or update of subject_id, division_id on public.teacher_assignments
    for each row execute function private.check_teacher_assignment();

create table public.student_enrollments (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    student_id      uuid not null,
    semester_id     uuid not null,
    division_id     uuid not null,
    roll_no         integer not null check (roll_no between 1 and 9999),
    status          text not null default 'active'
                    check (status in ('active', 'completed', 'detained', 'withdrawn')),
    enrolled_on     date not null default current_date,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (id, institution_id),
    -- One enrollment per student per semester; roll numbers unique within a division.
    unique (student_id, semester_id),
    unique (division_id, roll_no),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (semester_id, institution_id) references public.semesters (id, institution_id),
    -- The division must belong to the enrollment's semester.
    foreign key (division_id, semester_id) references public.divisions (id, semester_id)
);
-- A student sits in at most one division at a time.
create unique index student_enrollments_one_active
    on public.student_enrollments (student_id) where status = 'active';
create index student_enrollments_division_idx
    on public.student_enrollments (division_id) where status <> 'withdrawn';
create index student_enrollments_semester_idx on public.student_enrollments (semester_id);

create or replace function private.check_student_enrollment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if not exists (
        select 1
        from public.students st
        join public.semesters s on s.id = new.semester_id
        where st.id = new.student_id and st.course_id = s.course_id
    ) then
        raise exception 'student % is not on the course of semester %',
            new.student_id, new.semester_id
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;
create trigger trg_student_enrollments_course
    before insert or update of student_id, semester_id on public.student_enrollments
    for each row execute function private.check_student_enrollment();

-- A profile's role/institution cannot change while a role record points at it.
-- Prevents e.g. turning a linked TEACHER login into a COLLEGE_ADMIN by editing one column.
create or replace function private.guard_profile_role_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.role is distinct from old.role
       or new.institution_id is distinct from old.institution_id then
        if exists (select 1 from public.admin_users where profile_id = old.id)
           or exists (select 1 from public.teachers where profile_id = old.id)
           or exists (select 1 from public.students where profile_id = old.id)
           or exists (select 1 from public.parents where profile_id = old.id) then
            raise exception 'role/institution of profile % cannot change while it is linked', old.id
                using errcode = 'check_violation';
        end if;
    end if;
    return new;
end;
$$;
create trigger trg_profiles_role_change
    before update of role, institution_id on public.profiles
    for each row execute function private.guard_profile_role_change();

select private.attach_updated_at('public.profiles');
select private.attach_updated_at('public.admin_users');
select private.attach_updated_at('public.teachers');
select private.attach_updated_at('public.students');
select private.attach_updated_at('public.parents');
select private.attach_updated_at('public.student_parents');
select private.attach_updated_at('public.teacher_assignments');
select private.attach_updated_at('public.student_enrollments');
