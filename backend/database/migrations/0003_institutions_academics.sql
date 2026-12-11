-- 0003_institutions_academics
-- Institutions and academic structure:
--   institution -> departments -> courses (programmes) -> subjects
--   institution -> academic_years -> semesters (per course) -> divisions (classes)
--
-- Tenant safety: child rows reference parents through composite (id, institution_id)
-- foreign keys, so a row can never point at another institution's data.
-- Soft deletion: deleted_at; uniqueness of codes applies to live rows only.

create table public.institutions (
    id          uuid primary key default gen_random_uuid(),
    name        text not null check (length(trim(name)) between 2 and 200),
    code        text not null check (code ~ '^[A-Z0-9_-]{2,20}$'),
    address     text,
    city        text,
    state       text,
    phone       text check (phone is null or private.is_e164(phone)),
    email       text check (email is null or private.is_email(email)),
    website     text,
    timezone    text not null default 'Asia/Kolkata',
    settings    jsonb not null default '{}'::jsonb,
    status      text not null default 'active' check (status in ('active', 'inactive')),
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    deleted_at  timestamptz
);
create unique index institutions_code_key on public.institutions (code);

create table public.departments (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    name            text not null check (length(trim(name)) between 2 and 200),
    code            text not null check (code ~ '^[A-Z0-9_-]{1,20}$'),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    unique (id, institution_id)
);
create unique index departments_code_key
    on public.departments (institution_id, code) where deleted_at is null;

create table public.courses (
    id                  uuid primary key default gen_random_uuid(),
    institution_id      uuid not null,
    department_id       uuid not null,
    name                text not null check (length(trim(name)) between 2 and 200),
    code                text not null check (code ~ '^[A-Z0-9_-]{1,20}$'),
    level               text not null default 'diploma'
                        check (level in ('certificate', 'diploma', 'undergraduate', 'postgraduate')),
    duration_semesters  smallint not null check (duration_semesters between 1 and 12),
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    deleted_at          timestamptz,
    unique (id, institution_id),
    foreign key (department_id, institution_id)
        references public.departments (id, institution_id)
);
create unique index courses_code_key
    on public.courses (institution_id, code) where deleted_at is null;
create index courses_department_idx on public.courses (department_id);

create table public.academic_years (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    label           text not null check (label ~ '^[0-9]{4}-[0-9]{2}$'),
    starts_on       date not null,
    ends_on         date not null,
    is_current      boolean not null default false,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (id, institution_id),
    unique (institution_id, label),
    check (ends_on > starts_on)
);
-- At most one current academic year per institution.
create unique index academic_years_one_current
    on public.academic_years (institution_id) where is_current;

create table public.semesters (
    id                uuid primary key default gen_random_uuid(),
    institution_id    uuid not null,
    academic_year_id  uuid not null,
    course_id         uuid not null,
    number            smallint not null check (number between 1 and 12),
    name              text not null,
    starts_on         date,
    ends_on           date,
    is_current        boolean not null default false,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    unique (id, institution_id),
    unique (academic_year_id, course_id, number),
    check (ends_on is null or starts_on is null or ends_on > starts_on),
    foreign key (academic_year_id, institution_id)
        references public.academic_years (id, institution_id),
    foreign key (course_id, institution_id)
        references public.courses (id, institution_id)
);
create index semesters_course_idx on public.semesters (course_id);

create table public.divisions (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    semester_id     uuid not null,
    name            text not null check (name ~ '^[A-Za-z0-9 -]{1,20}$'),
    code            text not null check (code ~ '^[A-Z0-9_-]{1,30}$'),
    capacity        smallint check (capacity is null or capacity between 1 and 500),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    unique (id, institution_id),
    unique (id, semester_id),
    foreign key (semester_id, institution_id)
        references public.semesters (id, institution_id)
);
create unique index divisions_name_key
    on public.divisions (semester_id, name) where deleted_at is null;
create unique index divisions_code_key
    on public.divisions (institution_id, code) where deleted_at is null;

create table public.subjects (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    course_id        uuid not null,
    semester_number  smallint not null check (semester_number between 1 and 12),
    code             text not null check (code ~ '^[A-Z0-9_-]{1,20}$'),
    name             text not null check (length(trim(name)) between 2 and 200),
    subject_type     text not null default 'theory'
                     check (subject_type in ('theory', 'practical', 'tutorial', 'project')),
    credits          numeric(4, 1) check (credits is null or credits >= 0),
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now(),
    deleted_at       timestamptz,
    unique (id, institution_id),
    foreign key (course_id, institution_id)
        references public.courses (id, institution_id)
);
create unique index subjects_code_key
    on public.subjects (institution_id, course_id, code) where deleted_at is null;
create index subjects_course_semester_idx on public.subjects (course_id, semester_number);

select private.attach_updated_at('public.institutions');
select private.attach_updated_at('public.departments');
select private.attach_updated_at('public.courses');
select private.attach_updated_at('public.academic_years');
select private.attach_updated_at('public.semesters');
select private.attach_updated_at('public.divisions');
select private.attach_updated_at('public.subjects');
