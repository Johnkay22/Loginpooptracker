-- Keep guest sessions in browser localStorage until account signup.
--
-- Drops the anonymous INSERT policy on public.poop_sessions so signed-out
-- visitors can no longer write exact wage/earnings rows to Supabase.
-- Authenticated inserts (sessions_insert_own) and legacy anonymous row
-- claiming (claim_anon_sessions) remain intact.

drop policy if exists sessions_insert_guest on public.poop_sessions;
