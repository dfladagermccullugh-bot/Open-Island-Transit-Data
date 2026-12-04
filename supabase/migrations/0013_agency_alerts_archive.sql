-- Open Island Transit Data: the archive's check on Island Transit's rider
-- alerts (plan of December 4, 2026, session 1; audit item N5).
--
-- agency_alert_day_digest: every agency_alert_fetch row of a Pacific day,
-- body kept or not. fetch_rows counts the rows, bodies counts the rows whose
-- body was kept here, and digest is the md5 of "alert_fetch_id:sha256" ("-"
-- for no hash) for every row, comma-joined in alert_fetch_id order.
-- pipeline/archive/agency_alerts.py computes the same over the rows it
-- archived and refuses a day whose count or digest differs. Changes no
-- table; the prune of these rows comes with collect/0.5.0 (session 2).

create or replace function public.agency_alert_day_digest(p_date date)
returns table (service_date date, fetch_rows bigint, bodies bigint, digest text)
language sql
stable
set search_path = ''
as $$
  select
    p_date,
    count(*),
    count(a.body_gz),
    md5(coalesce(string_agg(a.alert_fetch_id::text || ':' || coalesce(a.sha256, '-'), ','
                            order by a.alert_fetch_id), ''))
  from public.agency_alert_fetch a
  where a.logged_at >= public.pacific_day_start(p_date)
    and a.logged_at <  public.pacific_day_start(p_date + 1);
$$;

grant execute on function public.agency_alert_day_digest(date)
  to anon, authenticated, service_role;
