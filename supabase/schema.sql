-- Ground Up HR: Supabase database setup.
-- Run once in Supabase: SQL Editor > New query > paste all of this > Run.
-- Safe to run again: it only creates what is missing and refreshes the rules.

-- ============ 1. Tables ============
create table if not exists public.docs (
  path        text primary key check (path ~ '^[A-Za-z0-9_-]+/[^/]+$'),
  col         text generated always as (split_part(path, '/', 1)) stored,
  did         text generated always as (split_part(path, '/', 2)) stored,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);
create index if not exists docs_col_idx on public.docs (col);
alter table public.docs replica identity full;

create table if not exists public.profiles (
  id          uuid primary key references auth.users on delete cascade,
  username    text unique not null,
  name        text not null default '',
  is_admin    boolean not null default false,   -- manager (line manager, Head of Department or Top Management)
  active      boolean not null default true,
  must_change boolean not null default true,    -- must set a new password at next sign-in
  created_at  timestamptz not null default now()
);

-- Access rules, the same as the Claude version, except payroll and payslips are Top Management only.
-- level: view / interact = any active signed-in person, admin = manager, top = Top Management
create table if not exists public.rules (
  col  text not null,
  self boolean not null,       -- true = the rule for a person's own document (document id = their user id)
  rd   text not null,
  wr   text not null,
  primary key (col, self)
);
truncate public.rules;
insert into public.rules (col, self, rd, wr) values
  ('notices',  false, 'view',  'admin'),
  ('pub',      false, 'view',  'top'),     -- lists every signed-in person may read (departments)
  ('pwreq',    false, 'top',   'top'),
  ('acks',     false, 'view',  'top'),   ('acks',     true, 'view', 'interact'),
  ('workers',  false, 'admin', 'admin'),
  ('att',      false, 'admin', 'top'),   ('att',      true, 'view', 'interact'),
  ('leave',    false, 'admin', 'top'),   ('leave',    true, 'view', 'interact'),
  ('leavedec', false, 'admin', 'admin'), ('leavedec', true, 'view', 'admin'),
  ('mine',     false, 'admin', 'admin'), ('mine',     true, 'view', 'admin'),
  ('subs',     false, 'admin', 'top'),   ('subs',     true, 'view', 'interact'),
  ('subdec',   false, 'admin', 'admin'), ('subdec',   true, 'view', 'admin'),
  ('reg',      false, 'admin', 'top'),   ('reg',      true, 'view', 'interact'),
  ('regdec',   false, 'admin', 'admin'), ('regdec',   true, 'view', 'admin'),
  ('reqs',     false, 'admin', 'top'),   ('reqs',     true, 'view', 'interact'),
  ('reqdec',   false, 'admin', 'admin'), ('reqdec',   true, 'view', 'admin'),
  ('letters',  false, 'admin', 'admin'),
  ('cfg',      false, 'admin', 'admin'),
  ('payroll',  false, 'top',   'top'),
  ('slips',    false, 'top',   'top'),   ('slips',    true, 'view', 'top'),
  ('assets',   false, 'admin', 'admin'),
  ('myassets', false, 'admin', 'admin'), ('myassets', true, 'view', 'admin');

-- ============ 2. Who is asking ============
create or replace function public.me_active() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select active from profiles where id = auth.uid()), false)
$$;

create or replace function public.me_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin and active from profiles where id = auth.uid()), false)
$$;

-- Top Management (and HR, which has the same rights) comes from the Management levels set inside the app (cfg/roles).
create or replace function public.me_top() returns boolean
language sql stable security definer set search_path = public as $$
  select me_admin() and coalesce(
    (select data -> 'users' -> (auth.uid()::text) ->> 'role' from docs where path = 'cfg/roles'), '') in ('top', 'hr')
$$;

create or replace function public.lvl(req text) returns boolean
language sql stable security definer set search_path = public as $$
  select case req
    when 'view'     then me_active()
    when 'interact' then me_active()
    when 'admin'    then me_admin()
    when 'top'      then me_top()
    else false end
$$;

-- Department limits: a manager sees an employee's record and that person's data only when the
-- employee is in their department (Head of Department, Department manager), reports to them
-- (Line manager), or is themself. Top Management and HR see everyone.
create or replace function public.me_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select data -> 'users' -> (auth.uid()::text) ->> 'role' from docs where path = 'cfg/roles'), '')
$$;
create or replace function public.me_dept() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select data -> 'users' -> (auth.uid()::text) ->> 'dept' from docs where path = 'cfg/roles'), '')
$$;
-- w = an employee record
create or replace function public.sees_w(w jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  select me_top() or (me_admin() and w is not null and (
       w ->> 'account' = auth.uid()::text
    or (me_role() in ('hod', 'mgr') and me_dept() <> '' and w ->> 'dept' = me_dept())
    or (me_role() = 'line' and w ->> 'lineMgr' = auth.uid()::text)))
$$;
-- uid = a person's login id (their attendance, leave, requests…)
create or replace function public.sees_u(uid text) returns boolean
language sql stable security definer set search_path = public as $$
  select me_top() or uid = auth.uid()::text
    or exists (select 1 from docs where col = 'workers' and data ->> 'account' = uid and sees_w(data))
$$;

create or replace function public.can(p_col text, p_did text, p_op text, p_data jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    -- only Top Management may change management levels
    when p_col = 'cfg' and p_did = 'roles' and p_op = 'w' then me_top()
    when exists (select 1 from rules where col = p_col and self) and p_did = auth.uid()::text
      then (select case when p_op = 'r' then lvl(rd) else lvl(wr) end from rules where col = p_col and self)
    else coalesce((select case when p_op = 'r' then lvl(rd) else lvl(wr) end from rules where col = p_col and not self), false)
      and case
        when p_col = 'workers' then sees_w(p_data)
        when p_col = 'letters' then sees_w((select data from docs where path = 'workers/' || coalesce(p_data ->> 'wid', '')))
        when p_col in ('att', 'leave', 'leavedec', 'mine', 'subs', 'subdec', 'reqs', 'reqdec', 'myassets') then sees_u(p_did)
        else true end
  end
$$;

-- New Supabase projects may not expose new tables automatically: grant access explicitly.
-- Row security below still decides which rows each person can see or change.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.docs to authenticated;
grant select on public.profiles to authenticated;
revoke all on public.docs, public.profiles, public.rules from anon;
revoke all on public.rules from authenticated;
-- Private settings (the company starting password). Only the staff-login tool (server role) can read it.
create table if not exists public.gu_settings (k text primary key, v text not null);
alter table public.gu_settings enable row level security;
revoke all on public.gu_settings from anon, authenticated;
grant all on public.gu_settings to service_role;
grant usage on schema public to service_role;
grant all on public.docs, public.profiles, public.rules to service_role;

-- ============ 3. Row security ============
alter table public.docs     enable row level security;
alter table public.profiles enable row level security;
alter table public.rules    enable row level security;

drop policy if exists docs_read   on public.docs;
drop policy if exists docs_insert on public.docs;
drop policy if exists docs_update on public.docs;
drop policy if exists docs_delete on public.docs;
create policy docs_read   on public.docs for select to authenticated using (can(col, did, 'r', data));
create policy docs_insert on public.docs for insert to authenticated
  with check (can(split_part(path, '/', 1), split_part(path, '/', 2), 'w', data));
create policy docs_update on public.docs for update to authenticated
  using (can(col, did, 'w', data)) with check (can(col, did, 'w', data));
create policy docs_delete on public.docs for delete to authenticated using (can(col, did, 'w', data));

-- Everyone signed in may see names (to show who sent what); nobody changes profiles directly.
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (me_active());

-- Merge fields into a document (the page's "update").
drop function if exists public.doc_update(text, jsonb);
create or replace function public.doc_update(p_path text, p_patch jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare r jsonb;
begin
  update docs set data = data || p_patch where path = p_path returning data into r;
  if r is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return r;
end $$;

create or replace function public.touch_doc() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists docs_touch on public.docs;
create trigger docs_touch before update on public.docs for each row execute function public.touch_doc();

-- After setting a new password.
create or replace function public.password_changed() returns void
language sql security definer set search_path = public as $$
  update profiles set must_change = false where id = auth.uid()
$$;

grant execute on function public.doc_update(text, jsonb), public.password_changed(),
  public.me_active(), public.me_admin(), public.me_top(), public.lvl(text), public.me_role(), public.me_dept(), public.sees_w(jsonb),
  public.sees_u(text), public.can(text, text, text, jsonb) to authenticated;

-- ============ 4. Live updates ============
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- ============ 5. File storage (passport photos, CVs, PDFs) ============
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 10485760)
on conflict (id) do nothing;

drop policy if exists gu_files_upload on storage.objects;
drop policy if exists gu_files_read   on storage.objects;
drop policy if exists gu_files_delete on storage.objects;
create policy gu_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text and public.me_active());
create policy gu_files_read on storage.objects for select to authenticated
  using (bucket_id = 'files' and public.me_active());
create policy gu_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'files' and ((storage.foldername(name))[1] = auth.uid()::text or public.me_admin()));

-- ============ 6. First Top Management account ============
-- 1) Authentication > Users > Add user > Create new user:
--      Email: <your username>@staff.groundupuae.com   Password: (your choice)   Auto Confirm User: ON
-- 2) Then run:  select public.gu_first_top('<your username>', '<your name>');
create or replace function public.gu_first_top(p_username text, p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid; roles jsonb;
begin
  -- Accepts a username (looks up username@staff.groundupuae.com) or a full email.
  select id into uid from auth.users where email = case when position('@' in p_username) > 0
    then lower(p_username) else lower(p_username) || '@staff.groundupuae.com' end;
  if uid is null then return 'No user with that username. Create it first in Authentication > Users.'; end if;
  insert into profiles (id, username, name, is_admin, active, must_change)
    values (uid, split_part(lower(p_username), '@', 1), p_name, true, true, false)
    on conflict (id) do update set is_admin = true, active = true, name = excluded.name;
  select data into roles from docs where path = 'cfg/roles';
  roles := coalesce(roles, '{"users":{},"depts":[]}'::jsonb);
  roles := jsonb_set(roles, array['users', uid::text],
             jsonb_build_object('name', p_name, 'role', 'top', 'dept', ''), true);
  insert into docs (path, data) values ('cfg/roles', roles)
    on conflict (path) do update set data = excluded.data;
  insert into docs (path, data) values ('acks/' || uid, jsonb_build_object('ids', '{}'::jsonb, 'display', p_name))
    on conflict (path) do nothing;
  return 'Done: ' || p_name || ' is Top Management.';
end $$;
revoke execute on function public.gu_first_top(text, text) from public, anon, authenticated;

-- ============ 7. Public careers page ============
-- Anyone (no login) can read open vacancies, upload a CV into files/apply/ and send one application.
-- Applications land in reg/pub-<id> as job applications for HR to review. Simple limits stop floods.
create or replace function public.gu_jobs() returns jsonb language sql stable security definer set search_path = public as $$ select coalesce((select jsonb_agg(j) from jsonb_array_elements(coalesce((select data -> 'list' from docs where path = 'pub/jobs'), '[]'::jsonb)) j where coalesce((j ->> 'open')::boolean, true)), '[]'::jsonb) $$;
create or replace function public.gu_apply(p jsonb) returns text language plpgsql volatile security definer set search_path = public as $$ declare d jsonb := '{}'::jsonb; k text; v jsonb; f jsonb := '{}'::jsonb; begin if coalesce(p ->> 'hp', '') <> '' then return 'ok'; end if; foreach k in array array['name', 'phone', 'email', 'nationality', 'position', 'expYears', 'location', 'visaStatus', 'avail', 'jobId', 'note'] loop if nullif(trim(p ->> k), '') is not null then d := d || jsonb_build_object(k, left(trim(p ->> k), case when k = 'note' then 1000 else 120 end)); end if; end loop; if d ->> 'name' is null or d ->> 'phone' is null or d ->> 'email' is null or d ->> 'position' is null then raise exception 'Please fill in your name, mobile, email and the job you are applying for.'; end if; if (d ->> 'email') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Please enter a valid email address.'; end if; if (select count(*) from docs where col = 'reg' and data ->> 'public' = 'true' and updated_at > now() - interval '1 hour') >= 40 then raise exception 'Too many applications right now. Please try again in an hour.'; end if; if (select count(*) from docs where col = 'reg' and data ->> 'public' = 'true' and updated_at > now() - interval '1 day' and (lower(data ->> 'email') = lower(d ->> 'email') or regexp_replace(data ->> 'phone', '[^0-9]', '', 'g') = regexp_replace(d ->> 'phone', '[^0-9]', '', 'g'))) >= 3 then raise exception 'You have already applied today. HR will contact you.'; end if; for k, v in select key, value from jsonb_each(case when jsonb_typeof(p -> 'files') = 'object' then p -> 'files' else '{}'::jsonb end) loop if k = any(array['cv', 'passport', 'photo', 'certs', 'exp', 'visa', 'eid']) and (v ->> 'id') ~ '^apply/[A-Za-z0-9_-]+\.(pdf|jpg|png|webp|heic)$' and exists (select 1 from storage.objects where bucket_id = 'files' and name = v ->> 'id') then f := f || jsonb_build_object(k, jsonb_build_object('id', v ->> 'id', 't', left(coalesce(v ->> 't', ''), 60))); end if; end loop; if f -> 'cv' is null then raise exception 'Please attach your CV.'; end if; insert into docs (path, data) values ('reg/pub-' || replace(gen_random_uuid()::text, '-', ''), d || jsonb_build_object('kind', 'cv', 'public', true, 'files', f, 'at', (extract(epoch from now()) * 1000)::bigint)); return 'ok'; end $$;
revoke all on function public.gu_jobs(), public.gu_apply(jsonb) from public;
grant execute on function public.gu_jobs(), public.gu_apply(jsonb) to anon, authenticated;
drop policy if exists gu_files_apply on storage.objects;
create policy gu_files_apply on storage.objects for insert to anon, authenticated with check (bucket_id = 'files' and (storage.foldername(name))[1] = 'apply' and lower(storage.extension(name)) in ('pdf', 'jpg', 'png', 'webp', 'heic'));
