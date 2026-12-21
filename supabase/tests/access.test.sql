begin;

do $test$
declare
  relation text;
  login_role text;
begin
  foreach relation in array array['snapshots', 'vault_events', 'faucet_drips', 'kv'] loop
    if not exists (
      select 1 from pg_class
      where oid = ('public.' || relation)::regclass and relrowsecurity
    ) then
      raise exception 'Expected RLS on %', relation;
    end if;

    foreach login_role in array array['anon', 'authenticated'] loop
      execute format('set local role %I', login_role);
      begin
        execute format('select 1 from public.%I limit 1', relation);
        raise exception '% unexpectedly read %', login_role, relation;
      exception when insufficient_privilege then null;
      end;
      begin
        execute format('delete from public.%I where false', relation);
        raise exception '% unexpectedly wrote %', login_role, relation;
      exception when insufficient_privilege then null;
      end;
      execute 'reset role';
    end loop;
  end loop;

  execute 'set local role service_role';
  insert into public.snapshots values ('migration-test', 0, '1', '1', '1');
  insert into public.vault_events values ('migration-test', 'migration-test', 'deposit', null, '{}', 'hash', now());
  insert into public.faucet_drips values ('migration-test', now());
  insert into public.kv (key, value) values ('migration-test', '{"verified":true}');

  if not exists (select 1 from public.snapshots where vault = 'migration-test')
    or not exists (select 1 from public.vault_events where id = 'migration-test')
    or not exists (select 1 from public.faucet_drips where key = 'migration-test')
    or not exists (select 1 from public.kv where key = 'migration-test')
  then
    raise exception 'service_role cannot read all application tables';
  end if;

  execute 'reset role';

  -- Verify row policies independently of table privileges. These temporary
  -- grants roll back along with the test rows.
  grant select, insert on public.kv to anon, authenticated;
  foreach login_role in array array['anon', 'authenticated'] loop
    execute format('set local role %I', login_role);
    if exists (select 1 from public.kv where key = 'migration-test') then
      raise exception '% bypassed RLS', login_role;
    end if;
    begin
      insert into public.kv (key) values ('denied-' || login_role);
      raise exception '% bypassed the RLS insert check', login_role;
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';
  end loop;
  raise notice 'RLS and service_role read/write verified for all four Nema tables';
end
$test$;

rollback;
