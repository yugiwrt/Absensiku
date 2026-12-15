-- AbsensiKu - Supabase schema
-- Jalankan di Supabase SQL Editor (sekali)

create extension if not exists "pgcrypto";

-- =========================
-- PROFILES (linked to auth.users)
-- =========================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role text not null default 'guru' check (role in ('admin','guru','wali')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.raw_user_meta_data->>'role', 'guru')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- =========================
-- SCHOOL SETTINGS (single row)
-- =========================
create table if not exists public.school_settings (
  id int primary key default 1 check (id = 1),
  school_name text not null default 'Sekolah',
  academic_year text not null default '2025/2026',
  semester text not null default 'Ganjil',
  updated_at timestamptz not null default now()
);

insert into public.school_settings (id, school_name) values (1, 'Sekolah')
on conflict (id) do nothing;

alter table public.school_settings enable row level security;

-- =========================
-- CLASSES
-- =========================
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  homeroom_teacher text not null default '',
  created_at timestamptz not null default now()
);

alter table public.classes enable row level security;

-- =========================
-- STUDENTS
-- =========================
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  nis text not null unique,
  nama text not null,
  class_id uuid not null references public.classes(id) on delete restrict,
  gender text not null default 'L' check (gender in ('L','P')),
  parent_phone text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_students_class on public.students(class_id);

alter table public.students enable row level security;

-- =========================
-- ATTENDANCE RECORDS
-- =========================
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  date date not null,
  status text not null check (status in ('H','I','S','A')),
  note text not null default '',
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, date)
);

create index if not exists idx_attendance_date on public.attendance(date);
create index if not exists idx_attendance_class_date on public.attendance(class_id, date);

alter table public.attendance enable row level security;

-- =========================
-- AUDIT LOGS
-- =========================
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_logs enable row level security;

-- =========================
-- updated_at trigger
-- =========================
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_attendance_updated on public.attendance;
create trigger trg_attendance_updated before update on public.attendance
  for each row execute procedure public.set_updated_at();

-- =========================
-- RLS POLICIES
-- Authenticated users can read all; write allowed for admin/guru.
-- (For production, tighten per your needs.)
-- =========================

-- profiles
drop policy if exists "profiles read" on public.profiles;
drop policy if exists "profiles update self" on public.profiles;
drop policy if exists "profiles insert self" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated using (true);
create policy "profiles update self" on public.profiles for update to authenticated using (id = auth.uid());
create policy "profiles insert self" on public.profiles for insert to authenticated with check (id = auth.uid());

-- settings
drop policy if exists "settings read" on public.school_settings;
drop policy if exists "settings write admin" on public.school_settings;
create policy "settings read" on public.school_settings for select to authenticated using (true);
create policy "settings write admin" on public.school_settings for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- classes
drop policy if exists "classes read" on public.classes;
drop policy if exists "classes write" on public.classes;
create policy "classes read" on public.classes for select to authenticated using (true);
create policy "classes write" on public.classes for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','guru')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','guru')));

-- students
drop policy if exists "students read" on public.students;
drop policy if exists "students write" on public.students;
create policy "students read" on public.students for select to authenticated using (true);
create policy "students write" on public.students for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','guru')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','guru')));

-- attendance
drop policy if exists "attendance read" on public.attendance;
drop policy if exists "attendance write" on public.attendance;
create policy "attendance read" on public.attendance for select to authenticated using (true);
create policy "attendance write" on public.attendance for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','guru')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','guru')));

-- audit logs
drop policy if exists "audit read" on public.audit_logs;
drop policy if exists "audit insert" on public.audit_logs;
create policy "audit read" on public.audit_logs for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));
create policy "audit insert" on public.audit_logs for insert to authenticated with check (auth.uid() = user_id);

-- Convenience view for rekap
create or replace view public.attendance_view as
select
  a.id, a.date, a.status, a.note, a.student_id, a.class_id,
  s.nis, s.nama as student_name, s.gender,
  c.name as class_name,
  a.recorded_by, a.updated_at
from public.attendance a
join public.students s on s.id = a.student_id
join public.classes c on c.id = a.class_id;

-- grant view access
grant select on public.attendance_view to authenticated;
