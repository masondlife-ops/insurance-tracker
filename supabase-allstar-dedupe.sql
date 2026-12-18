-- Merge the two duplicates Danny's first All Star import created, 2026-12-17.
--
-- Each one failed a different half of the old matching rule, so the import
-- believed it had found a policy the hub had never seen:
--
--   David M Pruitt      NLG     $600      written 11-01   com 125.63   <- his
--   David Pruitt (...)  Nat'l   $600      written 11-05   com (none)   <- import
--
--   Rhonda Forrest      Ethos   $1342.80  written 10-09   com 520.00   <- his
--   Rhonda Forrest      Ethos   $1354.80  written 10-09   com (none)   <- import
--
-- The fix is NOT to delete the imported copies and leave it there. It is to
-- move the All Star id onto Danny's OWN deal and then drop the copy. That way
-- his commission, his lead source and his dates survive, and the deal is
-- linked, so the next import recognises it instead of duplicating it a second
-- time.
--
-- Nothing else about his deals is touched. The import's premium, product and
-- dates are deliberately NOT copied over: where the two books disagree the
-- hub wins, which is the rule the whole import is built on.
--
-- Run this whole file at once. It is a single transaction with its own
-- checks: if any count comes out wrong it raises and the transaction rolls
-- back, leaving the book exactly as it is now.
--
-- Before running: Danny should not be editing his tracker. The app writes the
-- whole deals array at once, so a save of his landing mid-way could put the
-- duplicates straight back.

begin;

-- A snapshot first, labelled, so this is reversible without guesswork.
insert into public.pnl_state_backup (user_id, data, label, taken_at)
select user_id, data, 'before all star duplicate merge', now()
from public.pnl_state
where user_id = 'ed9f39e5-413a-48b6-9b9a-94ecc652e8d7';

-- Link Danny's originals, drop the imported copies, keep the order.
update public.pnl_state s
set data = jsonb_set(s.data, '{deals}', coalesce((
      select jsonb_agg(
               case d->>'id'
                 when 'mvydyyi5ddlpz'
                   then jsonb_set(d, '{allstarId}',
                                  to_jsonb('3aee9eb0-a40b-46f8-8d3a-4fde387ef3d9'::text))
                 when 'mv1exsak7nkpr'
                   then jsonb_set(d, '{allstarId}',
                                  to_jsonb('ae434c92-f70a-43e9-9065-27e7d742d42b'::text))
                 else d
               end
               order by ord)
      from jsonb_array_elements(s.data->'deals') with ordinality t(d, ord)
      where d->>'id' not in ('mxs7noem3cete', 'mxs7noemd9cv4')
    ), '[]'::jsonb))
where s.user_id = 'ed9f39e5-413a-48b6-9b9a-94ecc652e8d7';

-- Prove it did exactly what it said, or undo the lot.
do $$
declare
  n_total   int;
  n_linked  int;
  n_dupes   int;
  n_ok      int;
begin
  select count(*),
         count(*) filter (where coalesce(d->>'allstarId','') <> ''),
         count(*) filter (where d->>'id' in ('mxs7noem3cete','mxs7noemd9cv4'))
    into n_total, n_linked, n_dupes
  from public.pnl_state s, lateral jsonb_array_elements(s.data->'deals') d
  where s.user_id = 'ed9f39e5-413a-48b6-9b9a-94ecc652e8d7';

  -- 119 deals before, two copies removed.
  if n_total <> 117 then
    raise exception 'expected 117 deals, found %', n_total;
  end if;

  -- 28 were linked before; two links moved rather than appeared.
  if n_linked <> 28 then
    raise exception 'expected 28 linked deals, found %', n_linked;
  end if;

  if n_dupes <> 0 then
    raise exception 'the imported copies are still there (%)', n_dupes;
  end if;

  -- Danny's own deals kept their commissions AND gained the right ids.
  select count(*) into n_ok
  from public.pnl_state s, lateral jsonb_array_elements(s.data->'deals') d
  where s.user_id = 'ed9f39e5-413a-48b6-9b9a-94ecc652e8d7'
    and ( (d->>'id' = 'mvydyyi5ddlpz'
           and d->>'allstarId' = '3aee9eb0-a40b-46f8-8d3a-4fde387ef3d9'
           and d->>'com' = '125.63')
       or (d->>'id' = 'mv1exsak7nkpr'
           and d->>'allstarId' = 'ae434c92-f70a-43e9-9065-27e7d742d42b'
           and d->>'com' = '520') );

  if n_ok <> 2 then
    raise exception 'the two originals are not linked with their commissions intact (%)', n_ok;
  end if;

  raise notice 'ok: 117 deals, 28 linked, both originals carry their All Star id';
end $$;

commit;

-- Afterwards, this should return the two surviving deals, linked, with their
-- original premiums and commissions:
--
-- select d->>'client', d->>'carrier', d->>'ap', d->>'com', d->>'allstarId'
-- from public.pnl_state s, lateral jsonb_array_elements(s.data->'deals') d
-- where s.user_id = 'ed9f39e5-413a-48b6-9b9a-94ecc652e8d7'
--   and d->>'id' in ('mvydyyi5ddlpz','mv1exsak7nkpr');
