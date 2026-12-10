-- ARC CRM — Quotes waiting morning email (Dec 10 2026).
-- Run once in Supabase: SQL Editor → New query → paste → Run. Needs supabase/sign.sql run first (it makes the ARC_KEY).
-- The Apps Script "ARC Quotes Morning" (apps-script/QuotesMorning.gs) calls this each morning to see which follow-up drafts
-- are ready on the Job Board, then emails only Orlando. It only reads; nothing in the CRM changes and nothing goes to customers.

-- {"customer": true} when the record holds a customer signature, otherwise null.
create or replace function public.arc_signed_flag(s jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when s is null or jsonb_typeof(s) <> 'object' or s->'customer' is null
                   or jsonb_typeof(s->'customer') = 'null' or coalesce(s->>'customer', '') in ('', 'false', '0')
              then null else '{"customer": true}'::jsonb end
$$;

-- Open customers (not Closed or Declined) with just the fields the Quotes waiting list needs.
-- Signatures are reduced to a yes/no so no signature image leaves the database.
create or replace function public.arc_quotes_waiting(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_key is null or not exists (select 1 from public.arc_secret where name = 'alerts' and value = p_key) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'cid', r.value->'v3'->>'id',
      'repair', coalesce(r.value->'ext'->>'jobType', '') = 'repair',
      'qrepair', coalesce((
        select jsonb_object_agg(k.key, true)
        from jsonb_each(case when jsonb_typeof(r.value->'ext'->'quotes') = 'object' then r.value->'ext'->'quotes' else '{}'::jsonb end) k
        where k.value->>'type' = 'repair'), '{}'::jsonb),
      'v3', jsonb_build_object(
        'id', r.value->'v3'->'id', 'first', r.value->'v3'->'first', 'last', r.value->'v3'->'last',
        'address', r.value->'v3'->'address', 'stage', r.value->'v3'->'stage', 'arcNum', r.value->'v3'->'arcNum',
        'materials', r.value->'v3'->'materials', 'labor', r.value->'v3'->'labor', 'other', r.value->'v3'->'other',
        'margin', r.value->'v3'->'margin', 'discountAmount', r.value->'v3'->'discountAmount',
        'sig', public.arc_signed_flag(r.value->'v3'->'sig'),
        'activityLog', case when jsonb_typeof(r.value->'v3'->'activityLog') = 'array' then r.value->'v3'->'activityLog' else '[]'::jsonb end,
        'quotes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', q->'id', 'num', q->'num', 'title', q->'title', 'status', q->'status',
            'materials', q->'materials', 'labor', q->'labor', 'other', q->'other', 'margin', q->'margin',
            'discountAmount', q->'discountAmount', 'sig', public.arc_signed_flag(q->'sig')))
          from jsonb_array_elements(case when jsonb_typeof(r.value->'v3'->'quotes') = 'array' then r.value->'v3'->'quotes' else '[]'::jsonb end) q
          where jsonb_typeof(q) = 'object'), '[]'::jsonb))))
    from public.arc_records r
    where r.key like 'c:%' and not r.deleted and r.value ? 'v3'
      and coalesce(r.value->'v3'->>'stage', '') not in ('Closed', 'Declined', 'Final Inspection')
  ), '[]'::jsonb);
end $$;

revoke all on function public.arc_quotes_waiting(text) from public;
grant execute on function public.arc_quotes_waiting(text) to anon, authenticated;
