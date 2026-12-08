-- ARC CRM — inspection requests from agencyroofingco.com/book. Run once in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs setup.sql (arc_records) and sign.sql (arc_secret, the Apps Script key) already done.
--
-- How it works
-- - The public /book page on agencyroofingco.com has NO login and NO access to this table. It can only call
--   arc_book_submit(...) to drop one request in. It can never read requests back.
-- - The CRM (signed in as Orlando) picks up new requests, claims each one once (applied = true), and turns it into a
--   Lead with a FOLLOW UP TODAY badge (or adds it to the existing customer with the same phone number).
-- - Alerts: Orlando's Apps Script (apps-script/SignedAlerts.gs, every minute) reads arc_book_outbox with the same
--   secret key as signed alerts and emails orlando.montanez@agencyroofingco.com, then calls arc_book_notified.

create table if not exists public.arc_book (
  id          uuid        primary key default gen_random_uuid(),
  owner       uuid        not null references auth.users(id) on delete cascade,
  info        jsonb       not null,                     -- what the customer typed (name, phone, email, address, service, timing, notes)
  ip          text,
  ua          text,
  status      text        not null default 'new' check (status in ('new', 'applied', 'spam')),
  applied     boolean     not null default false,       -- the CRM has made the Lead (claimed once, by one device)
  cid         text,                                     -- customer id the CRM used
  notified_at timestamptz,                              -- Orlando was emailed
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists arc_book_owner_applied on public.arc_book (owner, applied, created_at);
create index if not exists arc_book_ip_time on public.arc_book (ip, created_at);

drop trigger if exists arc_book_touch on public.arc_book;
create trigger arc_book_touch before insert or update on public.arc_book
  for each row execute function public.arc_records_touch();

alter table public.arc_book enable row level security;

drop policy if exists "Owner reads own booking requests" on public.arc_book;
drop policy if exists "Owner updates own booking requests" on public.arc_book;
drop policy if exists "Owner deletes own booking requests" on public.arc_book;
create policy "Owner reads own booking requests" on public.arc_book
  for select to authenticated using (owner = (select auth.uid()));
create policy "Owner updates own booking requests" on public.arc_book
  for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "Owner deletes own booking requests" on public.arc_book
  for delete to authenticated using (owner = (select auth.uid()));

revoke all on public.arc_book from anon;
grant select, update, delete on public.arc_book to authenticated;


-- ── Public /book page: drop one request in (never reads anything back) ──
create or replace function public.arc_book_submit(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  hdr jsonb; v_ip text; own uuid; ms bigint;
  t   text := lower(btrim(coalesce(p->>'kind', 'inspection')));
  fn  text := btrim(coalesce(p->>'first', ''));
  ln  text := btrim(coalesce(p->>'last', ''));
  ph  text := btrim(coalesce(p->>'phone', ''));
  em  text := lower(btrim(coalesce(p->>'email', '')));
  ad  text := btrim(coalesce(p->>'address', ''));
  ci  text := btrim(coalesce(p->>'city', ''));
  zp  text := btrim(coalesce(p->>'zip', ''));
  sv  text := btrim(coalesce(p->>'service', ''));
  tm  text := btrim(coalesce(p->>'timing', ''));
  nt  text := btrim(coalesce(p->>'notes', ''));
  how text := btrim(coalesce(p->>'contact', ''));
  heard text := btrim(coalesce(p->>'heard', ''));
begin
  -- Bots: a hidden field people never see, and a form filled in under 3 seconds
  if coalesce(p->>'website', '') <> '' then return jsonb_build_object('ok', true); end if;
  begin ms := (p->>'ms')::bigint; exception when others then ms := 0; end;
  if coalesce(ms, 0) < 3000 then return jsonb_build_object('ok', false, 'why', 'fast'); end if;

  if length(fn) < 1 or length(fn) > 60 or length(ln) > 60 then return jsonb_build_object('ok', false, 'why', 'name'); end if;
  if length(regexp_replace(ph, '\D', '', 'g')) < 10 or length(ph) > 30 then return jsonb_build_object('ok', false, 'why', 'phone'); end if;
  if em <> '' and (length(em) > 120 or em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then return jsonb_build_object('ok', false, 'why', 'email'); end if;
  if length(ad) < 3 or length(ad) > 160 or length(ci) > 60 or length(zp) > 10 then return jsonb_build_object('ok', false, 'why', 'address'); end if;
  if length(sv) > 80 or length(tm) > 120 or length(nt) > 1500 or length(how) > 20 or length(heard) > 60 then
    return jsonb_build_object('ok', false, 'why', 'long');
  end if;

  begin hdr := nullif(current_setting('request.headers', true), '')::jsonb; exception when others then hdr := null; end;
  v_ip := nullif(btrim(split_part(coalesce(hdr->>'x-forwarded-for', hdr->>'x-real-ip', ''), ',', 1)), '');

  -- Flood guard: 4 an hour from one connection, 60 a day in total
  if v_ip is not null and (select count(*) from public.arc_book b where b.ip = v_ip and b.created_at > now() - interval '1 hour') >= 4 then
    return jsonb_build_object('ok', false, 'why', 'busy');
  end if;
  if (select count(*) from public.arc_book b2 where b2.created_at > now() - interval '1 day') >= 60 then
    return jsonb_build_object('ok', false, 'why', 'busy');
  end if;

  -- Requests belong to the CRM's owner (the one Supabase user)
  select r.owner into own from public.arc_records r group by r.owner order by count(*) desc limit 1;
  if own is null then select u.id into own from auth.users u order by u.created_at limit 1; end if;
  if own is null then return jsonb_build_object('ok', false, 'why', 'setup'); end if;

  insert into public.arc_book (owner, info, ip, ua) values (own, jsonb_build_object(
    'kind', case when t in ('inspection', 'repair', 'estimate') then t else 'inspection' end,
    'first', fn, 'last', ln, 'phone', ph, 'email', em, 'address', ad, 'city', ci, 'zip', zp,
    'service', sv, 'timing', tm, 'notes', nt, 'contact', how, 'heard', heard,
    'at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ), v_ip, left(coalesce(p->>'ua', ''), 300));
  return jsonb_build_object('ok', true);
end $$;

-- ── Alerts (Apps Script) — same secret key as signed alerts ──
create or replace function public.arc_book_outbox(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_key is null or not exists (select 1 from public.arc_secret where name = 'alerts' and value = p_key) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', b.id, 'info', b.info, 'created_at', b.created_at) order by b.created_at)
    from (select * from public.arc_book where notified_at is null and status <> 'spam' order by created_at limit 10) b), '[]'::jsonb);
end $$;

create or replace function public.arc_book_notified(p_key text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_key is null or not exists (select 1 from public.arc_secret where name = 'alerts' and value = p_key) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.arc_book set notified_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.arc_book_submit(jsonb) from public;
revoke all on function public.arc_book_outbox(text) from public;
revoke all on function public.arc_book_notified(text, uuid) from public;
grant execute on function public.arc_book_submit(jsonb) to anon, authenticated;
grant execute on function public.arc_book_outbox(text) to anon, authenticated;
grant execute on function public.arc_book_notified(text, uuid) to anon, authenticated;
