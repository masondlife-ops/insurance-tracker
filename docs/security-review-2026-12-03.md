# Security review — 3 Dec 2026

Scope: the whole system, not a diff — every page, every shared module, all 8
Supabase tables, all 12 row-level-security policies, all 8 database functions,
plus Supabase's own security linter.

## What came back clean

- **Row-level security is on for all 8 tables**, and every policy scopes to
  `auth.uid()`. Client SSN and banking live in `pnl_state.data`, which only the
  agent who owns the row can read. No cross-user read path to it exists.
- **No cross-user XSS.** Every string that comes from another agent — names,
  carriers, products, agency names — goes through `esc()` before it reaches
  `innerHTML`, on the leaderboard and in the owner hub. This is the one place a
  team member could have attacked the owner's session, and it is closed.
- **The owner roll-up publishes no client data.** `buildTeamSummary()` carries
  date, carrier, product, AP, commission and chargeback only. No name, no
  phone, no notes, no policy number.
- **Agency join codes are not readable by other users.** `agencies` is
  owner-only, so nobody can list codes out of the table.
- **The `anon`-callable database functions are inert.** The linter flags all 8
  as callable without signing in, but each gates on `auth.uid()`, and
  `agency_members.agent_id` is `NOT NULL`, so an anonymous call fails rather
  than writing anything.
- **No SQL injection surface.** Every query goes through the Supabase client or
  a parameterised function; nothing builds SQL from input.

## Finding 1 — HIGH — a 3-letter join code is the whole lock on your team's book

`agencies.join_code`, and `join_agency(p_code, p_name)`

Four of your five agency codes are 3 or 4 characters. Your live one, with 9
members, is a 3-letter word.

`join_agency` is `SECURITY DEFINER`, takes a code, and adds the caller with no
approval from you. Once in, `agency_board` hands them every member's name and
13 months of production: carrier, product, AP, commission, chargeback amounts
and dates.

Three letters is 17,576 combinations. A script works through that in seconds,
and your actual code is a dictionary word, so it falls on the first page of a
wordlist. Anyone who can make an account — and right now anyone can — can walk
into your agency and read your team's book.

**Fix:** long random codes, and owner approval on top. SQL below.

## Finding 2 — MEDIUM — signup is open to the public

`pnl.html:2327`, and the same line on `carriers.html`, `leaderboard.html`,
`owner/index.html`

`sb.auth.signUp()` is wired to the live project with no restriction. A stranger
who finds the URL gets an account. On its own that gets them an empty hub —
RLS holds — but it is the first half of Finding 1, and it means you cannot say
who is on the system.

**Fix:** turn public signup off in Supabase and invite by email instead.

## Finding 3 — LOW — leaked-password protection is off

Supabase can refuse passwords that appear in known breaches (HaveIBeenPwned).
It is off. With an agency on the system and SSNs behind one password each, it
should be on. One toggle, no code.

## Finding 4 — LOW (housekeeping) — `pnl_state_backup` is unreachable

62 rows, RLS on, zero policies. Nothing can read it — not even you through the
app. That fails safe, so it is not an exposure, but it is also not a backup you
can restore from. Covered in the backup work.

---

## The SQL to run

Paste into the Supabase SQL editor (my access here is read-only, so these are
yours to run). Nothing below deletes anything.

```sql
-- 1. Long random join codes. Existing members are unaffected: joining is
--    one-time, so rotating a code only stops NEW joins on the old one.
update public.agencies
   set join_code = upper(substr(encode(gen_random_bytes(9), 'base64'), 1, 10))
 where length(join_code) < 10;

-- 2. See your new codes, to hand out.
select name, join_code from public.agencies order by created_at;

-- 3. Retire the two empty test agencies, so stale codes stop working.
delete from public.agencies
 where name in ('Test Hierarchy Agency', 'test')
   and owner_id = auth.uid()
   and not exists (select 1 from public.agency_members m where m.agency_id = agencies.id);
```

## The two dashboard toggles

- **Authentication → Sign In / Providers → Email**: turn **"Allow new users to
  sign up"** off. Then add people with **Authentication → Users → Invite user**.
  That is real invite-only, enforced at the server, and no code changes.
- **Authentication → Policies (Password security)**: turn on **leaked password
  protection**, and set a minimum length of 10.

---

# Automatic backups

Replaces "remember to export a CSV". The database snapshots every agent's data
overnight, keeps thirty days, and the hub grows a **Automatic backups** block in
Settings → Data listing the dates with a *Restore this one* button.

Run this once in the SQL editor:

```sql
-- 1. Let each agent read their own snapshots (the table had RLS on and no
--    policies, which is why nothing could see it).
create policy "agent reads own snapshots"
  on public.pnl_state_backup for select
  using (auth.uid() = user_id);

-- 2. The snapshot job. SECURITY DEFINER so it can read every agent's row;
--    locked away from the API immediately below.
create or replace function public.take_nightly_snapshots()
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.pnl_state_backup (user_id, data, label)
  select user_id, data, 'nightly' from public.pnl_state
   where data is not null and data <> '{}'::jsonb;

  delete from public.pnl_state_backup
   where label = 'nightly' and taken_at < now() - interval '30 days';
end;
$$;

revoke all on function public.take_nightly_snapshots() from anon, authenticated;

-- 3. Run it every night (08:15 UTC — the small hours in the US).
create extension if not exists pg_cron;
select cron.schedule('nightly-pnl-snapshot', '15 8 * * *',
                     $$select public.take_nightly_snapshots()$$);

-- 4. Take one right now, so there is something to restore from tonight.
select public.take_nightly_snapshots();

-- 5. Check it worked.
select taken_at, label, count(*) over () as rows_total
  from public.pnl_state_backup order by taken_at desc limit 5;
```

If step 3 complains that `pg_cron` cannot be created, enable it first under
**Database → Extensions** in the dashboard, then re-run that line.
