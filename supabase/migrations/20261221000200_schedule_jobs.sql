-- Replace existing jobs by name when upgrading a project that ran cron.sql.
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;

-- The job resolves configuration at runtime so operators can rotate the
-- bearer token without a new migration. Skip dispatch until both values exist.
select cron.schedule(
  'nema-tick',
  '*/10 * * * *',
  $job$
  with settings as (
    select
      max(decrypted_secret) filter (where name = 'nema_app_url') as app_url,
      max(decrypted_secret) filter (where name = 'nema_cron_secret') as cron_secret
    from vault.decrypted_secrets
    where name in ('nema_app_url', 'nema_cron_secret')
  )
  select net.http_post(
    url := rtrim(app_url, '/') || '/api/cron/tick',
    headers := jsonb_build_object('authorization', 'Bearer ' || cron_secret),
    timeout_milliseconds := 60000
  )
  from settings
  where app_url ~ '^https://[^[:space:]]+$' and length(cron_secret) > 0;
  $job$
);

select cron.schedule(
  'nema-housekeeping',
  '0 3 * * *',
  $job$
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  delete from public.snapshots s
  where s.t < (extract(epoch from now() - interval '7 days') * 1000)::bigint
    and exists (
      select 1 from public.snapshots e
      where e.vault = s.vault and e.t / 3600000 = s.t / 3600000 and e.t < s.t
    );
  $job$
);
