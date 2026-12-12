-- Live Topics — Supabase schema
-- Run once in Supabase Dashboard → SQL Editor → New query → paste → Run.
-- Guest-first: no signup. Nickname + guest_id come from the browser.
-- Anon key is public-safe because Row Level Security below controls access.

create extension if not exists pgcrypto;

-- ---------- tables ----------
create table if not exists public.topics (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 8 and 120),
  category text not null default 'Life' check (char_length(category) <= 30),
  creator_nickname text not null default 'guest' check (char_length(creator_nickname) <= 24),
  creator_guest_id text check (char_length(creator_guest_id) <= 64),
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  -- limited life: 2 hours at birth; crowd/activity extends via touch_topic()
  expires_at timestamptz not null default (now() + interval '2 hours')
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.topics(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 24),
  guest_id text not null check (char_length(guest_id) <= 64),
  body text not null default '' check (char_length(body) <= 500),
  image_url text check (char_length(image_url) <= 600),
  gif_url text check (char_length(gif_url) <= 600),
  reply_to uuid references public.messages(id) on delete set null,
  reply_quote text check (char_length(reply_quote) <= 160),
  created_at timestamptz not null default now(),
  check (char_length(body) > 0 or image_url is not null or gif_url is not null)
);
create index if not exists messages_topic_time_idx on public.messages(topic_id, created_at);
create index if not exists topics_live_idx on public.topics(expires_at, last_activity_at desc);

-- Optional accounts later (not used by guest flow; ready when you add signup)
create table if not exists public.profiles (
  id uuid primary key,
  nickname text unique check (char_length(nickname) between 1 and 24),
  created_at timestamptz not null default now()
);

-- ---------- expiry / extension ----------
-- Called after each message. Busy topic = more life; quiet topic dies on time.
-- Extension tiers by messages in last 10 minutes; hard cap: never beyond
-- 6 hours from now, so no topic lives forever.
create or replace function public.touch_topic(p_topic_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  recent int;
  bonus interval;
begin
  select count(*) into recent from public.messages
   where topic_id = p_topic_id and created_at > now() - interval '10 minutes';
  bonus := case
    when recent >= 50 then interval '30 minutes'
    when recent >= 20 then interval '15 minutes'
    when recent >= 5  then interval '5 minutes'
    else interval '1 minute'
  end;
  update public.topics
     set last_activity_at = now(),
         expires_at = least(greatest(expires_at, now() + bonus), now() + interval '6 hours')
   where id = p_topic_id and expires_at > now();
end;
$$;
revoke all on function public.touch_topic(uuid) from public;
grant execute on function public.touch_topic(uuid) to anon, authenticated;

-- ---------- rate limit: max 20 messages / guest / minute ----------
create or replace function public.rate_limit_messages()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.messages
       where guest_id = new.guest_id and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'rate_limited';
  end if;
  -- no posting into ended topics
  if not exists (select 1 from public.topics where id = new.topic_id and expires_at > now()) then
    raise exception 'topic_ended';
  end if;
  return new;
end;
$$;
drop trigger if exists messages_rate_limit on public.messages;
create trigger messages_rate_limit before insert on public.messages
  for each row execute function public.rate_limit_messages();

-- ---------- Row Level Security ----------
alter table public.topics enable row level security;
alter table public.messages enable row level security;
alter table public.profiles enable row level security;

drop policy if exists "anyone reads live topics" on public.topics;
create policy "anyone reads live topics" on public.topics
  for select to anon, authenticated using (true);

drop policy if exists "guests create topics" on public.topics;
create policy "guests create topics" on public.topics
  for insert to anon, authenticated with check (true);
-- no direct update/delete for guests: expiry extension only via touch_topic()

drop policy if exists "anyone reads messages" on public.messages;
create policy "anyone reads messages" on public.messages
  for select to anon, authenticated using (true);

drop policy if exists "guests send messages" on public.messages;
create policy "guests send messages" on public.messages
  for insert to anon, authenticated with check (true);
-- no update/delete for guests (moderation = you, in Supabase table editor)

drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable" on public.profiles
  for select to anon, authenticated using (true);

-- ---------- realtime ----------
alter publication supabase_realtime add table public.topics;
alter publication supabase_realtime add table public.messages;

-- ---------- picture storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('topic-images', 'topic-images', true, 5242880,
        array['image/jpeg','image/png','image/gif','image/webp'])
on conflict (id) do nothing;

drop policy if exists "anyone views topic images" on storage.objects;
create policy "anyone views topic images" on storage.objects
  for select to anon, authenticated using (bucket_id = 'topic-images');

drop policy if exists "guests upload topic images" on storage.objects;
create policy "guests upload topic images" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'topic-images');

-- Live people count uses Supabase Realtime Presence (per-room channel in app.js);
-- no table needed. Presence is ephemeral and free-tier friendly.
