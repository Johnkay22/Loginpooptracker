-- On the Clock game stats for /admin.
--
-- The game (and the timer pop-up on app.html) send a few anonymous events through game_log_event():
-- page opens, run starts and ends, How to Play, and the timer pop-up buttons. Each browser gets a random
-- player id kept in its local storage; nothing ties it to an account, email or username.
-- Nobody can read the table directly. Only admin_game_stats() reads it, and only for Johnny.

create table if not exists public.game_events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  game        text not null default 'on_the_clock',
  event       text not null,
  player_id   uuid not null,
  run_id      uuid,
  signed_in   boolean not null default false,
  is_owner    boolean not null default false,
  mode        text,
  hard        boolean,
  start_weapon text,
  seconds     numeric(7,1),
  result      text,
  killed_by   text,
  kills       integer,
  level       integer,
  bosses      integer,
  evolutions  integer,
  source      text,
  detail      text,
  step        integer,
  first_run   boolean,
  build       integer
);
comment on table public.game_events is 'Anonymous On the Clock game events (random per-browser player id). Write only through game_log_event(); read only through admin_game_stats().';

create index if not exists game_events_created_idx on public.game_events (created_at);
create index if not exists game_events_player_idx on public.game_events (player_id, created_at);
create index if not exists game_events_event_idx  on public.game_events (event, created_at);
-- One start and one end per run, so a double send never double counts.
create unique index if not exists game_events_run_once_idx on public.game_events (run_id, event) where run_id is not null;

-- Browsers that belong to Johnny (marked when he opens /admin on that device), left out of the stats.
create table if not exists public.game_owner_devices (
  player_id  uuid primary key,
  added_at   timestamptz not null default now()
);

alter table public.game_events enable row level security;
alter table public.game_owner_devices enable row level security;
revoke all on public.game_events from anon, authenticated;
revoke all on public.game_owner_devices from anon, authenticated;

-- Called by the game and the timer pop-up. Never returns data, quietly drops anything malformed.
create or replace function public.game_log_event(
  p_event  text,
  p_player uuid,
  p_run    uuid default null,
  p_data   jsonb default '{}'::jsonb
) returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  d jsonb := coalesce(p_data, '{}'::jsonb);
  recent integer;
begin
  if p_player is null or p_event is null then return; end if;
  if p_event not in ('page_open','run_start','run_end','howto',
                     'invite_shown','invite_play','invite_later','invite_dismiss') then
    return;
  end if;
  if pg_column_size(d) > 2000 then return; end if;

  -- Simple flood guard: at most 300 events per browser per hour.
  select count(*) into recent
    from public.game_events
   where player_id = p_player and created_at > now() - interval '1 hour';
  if recent >= 300 then return; end if;

  insert into public.game_events (
    event, player_id, run_id, signed_in, is_owner, mode, hard, start_weapon, seconds, result, killed_by,
    kills, level, bosses, evolutions, source, detail, step, first_run, build
  ) values (
    p_event,
    p_player,
    case when p_event in ('run_start','run_end') then p_run end,
    coalesce(auth.uid() is not null, false) or coalesce((d->>'signed_in')::boolean, false),
    coalesce(auth.uid() = 'c2fc8f44-0ba7-4120-87fb-18cac7de63b8'::uuid, false),
    left(d->>'mode', 20),
    (d->>'hard')::boolean,
    left(d->>'start_weapon', 20),
    least(greatest((d->>'seconds')::numeric, 0), 99999),
    left(d->>'result', 10),
    left(d->>'killed_by', 40),
    least(greatest((d->>'kills')::integer, 0), 1000000),
    least(greatest((d->>'level')::integer, 0), 10000),
    least(greatest((d->>'bosses')::integer, 0), 1000),
    least(greatest((d->>'evolutions')::integer, 0), 10),
    left(d->>'source', 20),
    left(d->>'detail', 20),
    least(greatest((d->>'step')::integer, 0), 100),
    (d->>'first_run')::boolean,
    least(greatest((d->>'build')::integer, 0), 100000)
  )
  on conflict (run_id, event) where run_id is not null do nothing;
exception when others then
  -- Bad input (a non-number where a number belongs, and so on) is dropped, never surfaced to players.
  return;
end;
$$;

revoke all on function public.game_log_event(text, uuid, uuid, jsonb) from public;
grant execute on function public.game_log_event(text, uuid, uuid, jsonb) to anon, authenticated;

-- Everything /admin shows for On the Clock. Johnny only.
--   p_days        how far back to look (1 to 365)
--   p_include_me  include Johnny's own browsers
--   p_my_device   the player id of the browser /admin is open on; remembered as one of Johnny's
create or replace function public.admin_game_stats(
  p_days       integer default 30,
  p_include_me boolean default false,
  p_my_device  uuid default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_out jsonb;
  since timestamptz;
  tz constant text := 'America/Chicago';
begin
  if auth.uid() is distinct from 'c2fc8f44-0ba7-4120-87fb-18cac7de63b8'::uuid then
    raise exception 'not_authorized';
  end if;

  if p_my_device is not null then
    insert into public.game_owner_devices (player_id) values (p_my_device) on conflict do nothing;
  end if;

  since := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));

  with
  mine as (
    select player_id from public.game_owner_devices
    union
    select distinct player_id from public.game_events where is_owner
  ),
  ev as (
    select e.* from public.game_events e
     where e.created_at >= since
       and (p_include_me or e.player_id not in (select player_id from mine))
  ),
  starts as (select * from ev where event = 'run_start'),
  ends   as (select * from ev where event = 'run_end'),
  surv   as (select * from ends where mode = 'survival' and seconds is not null),
  first_seen as (
    select player_id, min(created_at) as first_at
      from public.game_events
     where event = 'run_start'
     group by player_id
  ),
  days as (
    select generate_series((since at time zone tz)::date, (now() at time zone tz)::date, interval '1 day')::date as day
  ),
  by_day as (
    select d.day,
           (select count(*) from starts s where (s.created_at at time zone tz)::date = d.day) as runs,
           (select count(distinct s.player_id) from starts s where (s.created_at at time zone tz)::date = d.day) as players,
           (select count(*) from first_seen f
             where (f.first_at at time zone tz)::date = d.day
               and (p_include_me or f.player_id not in (select player_id from mine))) as new_players
      from days d
  ),
  player_days as (
    select player_id, count(distinct (created_at at time zone tz)::date) as n_days, count(*) as n_runs
      from starts group by player_id
  ),
  buckets as (select generate_series(0, 20) as m),
  curve as (
    select b.m,
           (select count(*) from surv s where least(floor(s.seconds / 60), 20) = b.m) as ended,
           (select count(*) from surv s where s.seconds >= b.m * 60) as alive
      from buckets b
  ),
  killers as (
    select coalesce(nullif(killed_by, ''), 'unknown') as name,
           count(*) as runs,
           round(percentile_cont(0.5) within group (order by seconds)::numeric, 1) as median_seconds
      from surv where result = 'lost'
     group by 1 order by 2 desc limit 10
  ),
  play_taps as (select player_id, created_at from ev where event = 'invite_play')
  select jsonb_build_object(
    'days', least(greatest(coalesce(p_days, 30), 1), 365),
    'include_me', p_include_me,
    'my_devices', (select count(*) from mine),
    'tracking_since', (select min(created_at) from public.game_events),

    'plays', jsonb_build_object(
      'page_opens', (select count(*) from ev where event = 'page_open'),
      'visitors', (select count(distinct player_id) from ev where event = 'page_open'),
      'runs_started', (select count(*) from starts),
      'runs_finished', (select count(*) from ends),
      'runs_unfinished', (select count(*) from starts s
                           where s.created_at < now() - interval '30 minutes'
                             and not exists (select 1 from ends x where x.run_id = s.run_id)),
      'players', (select count(distinct player_id) from starts),
      'new_players', (select count(*) from first_seen f
                       where f.first_at >= since
                         and (p_include_me or f.player_id not in (select player_id from mine))),
      'returning_players', (select count(*) from player_days where n_days >= 2),
      'runs_per_player', (select round(avg(n_runs)::numeric, 1) from player_days),
      'signed_in_runs', (select count(*) from starts where signed_in),
      'visitors_no_run', (select count(distinct v.player_id) from ev v
                           where v.event = 'page_open'
                             and not exists (select 1 from starts s where s.player_id = v.player_id)),
      'runs_today', (select count(*) from starts where (created_at at time zone tz)::date = (now() at time zone tz)::date),
      'sources', coalesce((select jsonb_object_agg(src, n) from (
                   select coalesce(source, 'unknown') as src, count(distinct player_id) as n
                     from ev where event = 'page_open' group by 1) z), '{}'::jsonb),
      'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'runs', runs, 'players', players, 'new_players', new_players) order by day) from by_day), '[]'::jsonb)
    ),

    'difficulty', jsonb_build_object(
      'survival_runs', (select count(*) from surv),
      'median_seconds', (select round(percentile_cont(0.5) within group (order by seconds)::numeric, 1) from surv),
      'p75_seconds', (select round(percentile_cont(0.75) within group (order by seconds)::numeric, 1) from surv),
      'p90_seconds', (select round(percentile_cont(0.9) within group (order by seconds)::numeric, 1) from surv),
      'best_seconds', (select max(seconds) from surv),
      'avg_kills', (select round(avg(kills)::numeric) from surv),
      'past_3m', (select count(*) from surv where seconds >= 180),
      'past_6m', (select count(*) from surv where seconds >= 360),
      'past_10m', (select count(*) from surv where seconds >= 600),
      'beat_first_boss', (select count(*) from surv where bosses >= 1),
      'curve', coalesce((select jsonb_agg(jsonb_build_object('minute', m, 'ended', ended, 'alive', alive) order by m) from curve), '[]'::jsonb),
      'killed_by', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'runs', runs, 'median_seconds', median_seconds)) from killers), '[]'::jsonb),
      'start_weapons', coalesce((select jsonb_object_agg(w, n) from (
                         select coalesce(start_weapon, 'unknown') as w, count(*) as n from starts group by 1) z), '{}'::jsonb)
    ),

    'funnel', jsonb_build_object(
      'invite_shown', (select count(distinct player_id) from ev where event = 'invite_shown'),
      'invite_play', (select count(distinct player_id) from ev where event = 'invite_play'),
      'invite_later', (select count(distinct player_id) from ev where event = 'invite_later'),
      'invite_dismiss', (select count(distinct player_id) from ev where event = 'invite_dismiss'),
      'opened_from_timer', (select count(distinct player_id) from ev where event = 'page_open' and source = 'timer'),
      'started_after_invite', (select count(distinct t.player_id) from play_taps t
                                where exists (select 1 from starts s
                                               where s.player_id = t.player_id
                                                 and s.created_at between t.created_at and t.created_at + interval '1 hour')),
      'howto_first_finished', (select count(*) from ev where event = 'howto' and first_run and detail = 'finished'),
      'howto_first_skipped', (select count(*) from ev where event = 'howto' and first_run and detail = 'skipped'),
      'howto_skip_step', (select round(avg(step)::numeric, 1) from ev where event = 'howto' and first_run and detail = 'skipped'),
      'first_run_finished', (select count(*) from ends e join first_seen f on f.player_id = e.player_id
                              join starts s on s.run_id = e.run_id and s.created_at = f.first_at)
    )
  ) into v_out;

  return v_out;
end;
$$;

revoke all on function public.admin_game_stats(integer, boolean, uuid) from public, anon;
grant execute on function public.admin_game_stats(integer, boolean, uuid) to authenticated;

notify pgrst, 'reload schema';
