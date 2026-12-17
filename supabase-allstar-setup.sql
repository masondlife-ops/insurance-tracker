-- ============================================================================
-- All Star OS connection tokens.
--
-- Run this once in the Supabase SQL editor. It is idempotent -- re-running it
-- is safe and is how you pick up later policy fixes.
--
-- WHAT THIS STORES
--   One All Star OS connection token per agent. The token is a bearer
--   credential for that agent's book inside All Star: anyone holding it can
--   read their client records. So it is deliberately NOT kept in user_prefs,
--   which syncs to every browser the agent signs in on.
--
-- THE ONE RULE THAT MATTERS
--   There is NO select policy on this table. Not a restrictive one -- none at
--   all. Under row level security, no policy means no rows, so a signed-in
--   page literally cannot read a token back, not its own and not anyone
--   else's. An agent can write their token and replace it; after that the only
--   reader is the Edge Function on the service role, which bypasses RLS.
--
--   That is the whole security model. If a select policy is ever added here,
--   the token becomes readable by any script running on the hub's pages, and
--   an XSS anywhere in the hub turns into a stolen All Star credential.
--
--   It also means the UI cannot show the token. It shows connected or not,
--   via allstar_token_status() below, and the only repair for a lost token is
--   to paste a new one -- which is the correct repair anyway.
-- ============================================================================

create table if not exists public.allstar_tokens (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  token      text        not null,
  updated_at timestamptz not null default now()
);

alter table public.allstar_tokens enable row level security;

-- Write-only to its owner. Note the absence of a select policy -- see above.
drop policy if exists "allstar: insert own" on public.allstar_tokens;
drop policy if exists "allstar: update own" on public.allstar_tokens;
drop policy if exists "allstar: delete own" on public.allstar_tokens;

create policy "allstar: insert own"
  on public.allstar_tokens for insert
  with check (auth.uid() = user_id);

-- An update policy needs a using clause to find the row, which is not the same
-- as being able to read it: using decides which rows the update may touch, and
-- returns nothing to the caller. Pairing it with the same with-check keeps an
-- agent from reassigning their row to another user_id.
create policy "allstar: update own"
  on public.allstar_tokens for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "allstar: delete own"
  on public.allstar_tokens for delete
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Is this agent connected?
--
-- The page needs to render "Connected" or "Not connected" without ever seeing
-- the token. This returns exactly that and nothing more: a boolean and a date.
-- It is security definer so it can look past RLS, and it is hard-wired to
-- auth.uid() -- it takes no arguments, so there is no agent id to tamper with
-- and no way to ask about somebody else's connection.
-- ---------------------------------------------------------------------------
create or replace function public.allstar_token_status()
returns table (connected boolean, updated_at timestamptz)
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select true, t.updated_at
    from public.allstar_tokens t
   where t.user_id = auth.uid()
  union all
  select false, null::timestamptz
   where not exists (
     select 1 from public.allstar_tokens t2 where t2.user_id = auth.uid()
   );
$$;

revoke all on function public.allstar_token_status() from public, anon;
grant execute on function public.allstar_token_status() to authenticated;

-- ---------------------------------------------------------------------------
-- A note on the table-level grants, so nobody tries this again.
--
-- Supabase grants select on every new table in public to anon and
-- authenticated. It is tempting to revoke it here, since this table is
-- write-only by design: then RLS would not be the ONLY thing between a
-- signed-in page and a token.
--
-- It does not work. Tried on 2026-12-16, both table-wide and as a
-- column-level grant on user_id alone. The panel saves with an upsert, and
-- PostgREST wraps a write in a CTE with RETURNING, so the statement needs
-- more select on this table than the conflict-target column. Connect failed
-- with "permission denied for table allstar_tokens" both times -- while
-- has_table_privilege still reported insert and update as true, which is
-- what made it look fine. A privilege bit is not a working statement.
--
-- So the lock is RLS, and RLS alone: no select policy, therefore no rows,
-- for anyone holding a user session. That is sufficient and it has worked
-- from the start. anon is left revoked because it has no path here at all --
-- the panel only runs for a signed-in agent, and auth.uid() is null for anon.
-- ---------------------------------------------------------------------------
revoke select on public.allstar_tokens from anon;
grant  select on public.allstar_tokens to authenticated;

-- ===========================================================================
-- Writing the token: through functions, not the table.
--
-- Added 2026-12-16 after the direct upsert from the page refused to work.
-- The page sent a correct-looking row and PostgREST answered 403, "new row
-- violates row-level security policy", on a with-check that should have
-- passed. Rather than keep guessing at how PostgREST composes an upsert
-- against RLS and grants, the page stops writing to the table.
--
-- These two do the writing. Being security definer they are not subject to
-- the policies, and being hard-wired to auth.uid() they cannot write anyone
-- else's row -- there is no user id argument to pass, so there is nothing to
-- tamper with. That is the same shape as allstar_token_status() above, and
-- the same reason.
--
-- The real prize: with the page no longer touching the table, every table
-- privilege can come off both browser roles. The second lock I wanted
-- earlier now costs nothing, because nothing in a browser needs it.
-- ===========================================================================

create or replace function public.allstar_token_set(p_token text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if coalesce(btrim(p_token), '') = '' then
    raise exception 'no token given';
  end if;

  insert into public.allstar_tokens (user_id, token, updated_at)
  values (auth.uid(), btrim(p_token), now())
  on conflict (user_id) do update
    set token = excluded.token, updated_at = now();
end;
$$;

create or replace function public.allstar_token_clear()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  delete from public.allstar_tokens where user_id = auth.uid();
end;
$$;

revoke all on function public.allstar_token_set(text) from public, anon;
revoke all on function public.allstar_token_clear()  from public, anon;
grant execute on function public.allstar_token_set(text) to authenticated;
grant execute on function public.allstar_token_clear()  to authenticated;

-- Nothing in a browser touches this table now. Take every privilege off both
-- browser roles: no select, no insert, no update, no delete. The policies
-- above stay as a second statement of the same intent, but the grants are now
-- the outer lock, and this time nothing legitimate depends on them.
revoke all on public.allstar_tokens from anon, authenticated;
