-- Poop Profit: On the Clock, claim a logged-out survival time after signing up (game Build 36).
--
-- A logged-out player whose survival time would make the top 10 gets 30 minutes to sign up or log in and post it.
-- The time gets the same checks as a signed-in run, because the server sees the run start too:
--   overtime_guest_start_run()   anyone. Marks the moment a logged-out survival run starts. Returns a one-time id.
--   overtime_guest_finish_run()  anyone. Hands back that id with the run's numbers. The server checks them the same
--                                way overtime_submit_run does and holds the time if it would make the top 10.
--   overtime_claim_guest_run()   signed-in only. Attaches a held time to the account (within 30 minutes of the run
--                                ending, once). It only changes the board if it beats the account's best.
-- Nothing existing is changed. The new table is locked down: the browser only reaches it through these functions.
-- Rows older than a day are cleared whenever a new logged-out run starts, so the table stays small.

create table if not exists public.overtime_guest_runs (
  id          uuid primary key default gen_random_uuid(),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  seconds     numeric(7,1),
  kills       integer,
  level       integer,
  bosses      integer,
  build       integer,
  qualified   boolean not null default false,
  claimed_by  uuid references auth.users (id) on delete set null,
  claimed_at  timestamptz
);

comment on table public.overtime_guest_runs is
  'On the Clock: logged-out survival runs, held 30 minutes so a top 10 time can be posted after signing up. Access only through the overtime_* functions.';

alter table public.overtime_guest_runs enable row level security;
revoke all on table public.overtime_guest_runs from anon, authenticated;

create index if not exists overtime_guest_runs_started_idx on public.overtime_guest_runs (started_at);

-- 1. A logged-out survival run starts.
create or replace function public.overtime_guest_start_run()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_run uuid;
begin
  delete from public.overtime_guest_runs where started_at < now() - interval '1 day';
  -- Flood guard: real players start nowhere near this many runs a minute.
  if (select count(*) from public.overtime_guest_runs where started_at > now() - interval '1 minute') >= 300 then
    raise exception 'Too many runs right now. Try again in a minute.' using errcode = '53400';
  end if;
  insert into public.overtime_guest_runs default values returning id into v_run;
  return v_run;
end;
$$;

-- 2. A logged-out survival run ends. Same checks as overtime_submit_run; the time is held only if it makes the top 10.
create or replace function public.overtime_guest_finish_run(
  p_run     uuid,
  p_seconds numeric,
  p_kills   integer,
  p_level   integer,
  p_bosses  integer,
  p_build   integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row     public.overtime_guest_runs%rowtype;
  v_secs    numeric := round(p_seconds, 1);
  v_elapsed numeric;
  v_rank    bigint;
  v_ok      boolean;
begin
  select * into v_row from public.overtime_guest_runs where id = p_run for update;
  if p_run is null or not found or v_row.finished_at is not null then
    return jsonb_build_object('held', false, 'reason', 'unknown_run');
  end if;

  v_elapsed := extract(epoch from (now() - v_row.started_at));

  -- A run id works once.
  update public.overtime_guest_runs set finished_at = now() where id = p_run;

  -- Same limits as signed-in runs: never longer than the real time that passed (20 seconds of slack for a slow
  -- connection at the start), never over 20 minutes, and the other numbers must be possible.
  if v_secs is null or v_secs < 1 or v_secs > 1200 or v_secs > v_elapsed + 20
     or p_kills is null or p_kills < 0 or p_kills > v_secs * 25 + 100
     or p_level is null or p_level < 1 or p_level > 300
     or p_bosses is null or p_bosses < 0 or p_bosses > floor(v_secs / 180)
  then
    return jsonb_build_object('held', false, 'reason', 'rejected');
  end if;

  select count(*) + 1 into v_rank
    from public.overtime_survival_scores s
   where s.best_seconds is not null and not s.hidden and s.best_seconds > v_secs;
  v_ok := v_rank <= 10;

  update public.overtime_guest_runs
     set seconds = v_secs, kills = p_kills, level = p_level, bosses = p_bosses, build = p_build, qualified = v_ok
   where id = p_run;

  return jsonb_build_object('held', v_ok, 'reason', case when v_ok then null else 'not_top_10' end,
                            'rank', v_rank, 'seconds', v_secs);
end;
$$;

-- 3. After signing up or logging in, the held time is attached to the account.
create or replace function public.overtime_claim_guest_run(p_run uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user   uuid := auth.uid();
  v_guest  public.overtime_guest_runs%rowtype;
  v_row    public.overtime_survival_scores%rowtype;
  v_best   numeric;
  v_posted boolean := false;
  v_rank   bigint;
begin
  if v_user is null then
    raise exception 'Sign in to post a time.' using errcode = '28000';
  end if;

  select * into v_guest from public.overtime_guest_runs where id = p_run for update;
  if p_run is null or not found then
    return jsonb_build_object('posted', false, 'reason', 'unknown_run');
  end if;
  if v_guest.claimed_by is not null or v_guest.claimed_at is not null then
    return jsonb_build_object('posted', false,
                              'reason', case when v_guest.claimed_by = v_user then 'already_claimed' else 'unknown_run' end);
  end if;
  if not v_guest.qualified or v_guest.seconds is null or v_guest.finished_at is null then
    return jsonb_build_object('posted', false, 'reason', 'not_qualified');
  end if;
  if v_guest.finished_at < now() - interval '30 minutes' then
    return jsonb_build_object('posted', false, 'reason', 'expired');
  end if;

  -- A held time is claimed once.
  update public.overtime_guest_runs set claimed_by = v_user, claimed_at = now() where id = p_run;

  insert into public.overtime_survival_scores (user_id) values (v_user) on conflict (user_id) do nothing;
  select * into v_row from public.overtime_survival_scores where user_id = v_user for update;

  if v_row.best_seconds is null or v_guest.seconds > v_row.best_seconds then
    update public.overtime_survival_scores
       set best_seconds = v_guest.seconds, kills = v_guest.kills, level = v_guest.level, bosses = v_guest.bosses,
           build = v_guest.build, achieved_at = v_guest.finished_at, runs_posted = runs_posted + 1, updated_at = now()
     where user_id = v_user;
    v_posted := true;
  end if;

  v_best := greatest(v_guest.seconds, coalesce(v_row.best_seconds, 0));
  if not v_row.hidden then
    select count(*) + 1 into v_rank
      from public.overtime_survival_scores s
     where s.best_seconds is not null and not s.hidden and s.best_seconds > v_best
       and s.user_id <> v_user;
  end if;

  return jsonb_build_object('posted', v_posted, 'reason', case when v_posted then null else 'not_a_best' end,
                            'best', v_best, 'rank', v_rank, 'seconds', v_guest.seconds);
end;
$$;

revoke all on function public.overtime_guest_start_run() from public;
revoke all on function public.overtime_guest_finish_run(uuid, numeric, integer, integer, integer, integer) from public;
revoke all on function public.overtime_claim_guest_run(uuid) from public, anon;
grant execute on function public.overtime_guest_start_run() to anon, authenticated;
grant execute on function public.overtime_guest_finish_run(uuid, numeric, integer, integer, integer, integer) to anon, authenticated;
grant execute on function public.overtime_claim_guest_run(uuid) to authenticated;
