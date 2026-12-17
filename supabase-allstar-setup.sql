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
-- A second lock on the same door.
--
-- Supabase grants select on every new table in public to anon and
-- authenticated. For user_prefs and pnl_state that is correct -- a page has to
-- read its own rows. This table is write-only by design, so the grant buys
-- nothing, and taking it away means RLS is no longer the ONLY thing standing
-- between a signed-in page and a token. If row level security were ever
-- switched off here, or a select policy added without thinking it through,
-- the tokens would still be unreadable.
--
-- Insert, update and delete are untouched, so the panel still works. The Edge
-- Function reads on the service role, which is not affected.
-- ---------------------------------------------------------------------------
revoke select on public.allstar_tokens from anon, authenticated;
