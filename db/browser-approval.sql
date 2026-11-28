-- Apply to an isolated test project first. No existing dashboard tables are changed.
begin;
create table public.kay_browser_approval (
  id uuid primary key default gen_random_uuid(),
  origin text not null,
  browser_hash text not null,
  network_hash text not null,
  label text not null,
  status text not null default 'pending' check (status in ('pending','approved','denied','claimed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  unique (origin, label)
);
alter table public.kay_browser_approval enable row level security;
revoke all on public.kay_browser_approval from public, anon, authenticated;
grant select, insert, update, delete on public.kay_browser_approval to service_role;

create function public.kay_start_browser_approval(p_origin text, p_browser_hash text, p_network_hash text)
returns table (id uuid, label text, expires_at timestamptz)
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kay-browser-approval:' || p_origin, 0));
  delete from public.kay_browser_approval as a
    where a.origin = p_origin and a.expires_at <= now();
  if (select count(*) from public.kay_browser_approval as a where a.origin = p_origin) >= 30
    or (select count(*) from public.kay_browser_approval as a
        where a.origin = p_origin and a.network_hash = p_network_hash) >= 4
  then return;
  end if;
  return query
    insert into public.kay_browser_approval as a (origin, browser_hash, network_hash, label)
    values (p_origin, p_browser_hash, p_network_hash,
            upper(left(replace(gen_random_uuid()::text, '-', ''), 8)))
    on conflict on constraint kay_browser_approval_origin_label_key do nothing
    returning a.id, a.label, a.expires_at;
end;
$$;
revoke execute on function public.kay_start_browser_approval(text,text,text) from public, anon, authenticated;
grant execute on function public.kay_start_browser_approval(text,text,text) to service_role;
commit;
