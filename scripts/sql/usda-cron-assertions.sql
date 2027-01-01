-- Disposable Postgres only. Replace hosted services before loading the real installer.
begin;
set local cron.timezone = 'GMT';
create schema cron;
create table cron.job(jobname text primary key, active boolean, command text);
insert into cron.job values ('farm-rx-scheduled-alert-sweep', true, 'https://agvsozfbstpekuqxpqjr.supabase.co/functions/v1/scheduled-alert-sweep');
create schema vault;
create view vault.decrypted_secrets(name, decrypted_secret) as values
  ('farm_rx_alert_anon', 'test-anon'), ('farm_rx_alert_scheduler', 'test-scheduler');
create schema if not exists extensions;
create type extensions.http_header as (field text, value text);
create function extensions.http_header(text, text) returns extensions.http_header language sql as 'select $1, $2';
create type extensions.http_request as (method text, uri text, headers extensions.http_header[], content_type text, content text);
create type extensions.http_response as (status integer, content text);
create function extensions.http_set_curlopt(text, text) returns boolean language sql as 'select $2::int > 50000';
set local test.calls = '';
create function extensions.http(r extensions.http_request) returns extensions.http_response language plpgsql as $$
begin
  assert r.method = 'POST' and r.content_type = 'application/json' and r.content = '{}';
  assert r.headers @> array[extensions.http_header('Authorization','Bearer test-anon'),
    extensions.http_header('apikey','test-anon'), extensions.http_header('x-scheduler-key','test-scheduler')];
  perform set_config('test.calls', current_setting('test.calls') || r.uri || ',', true);
  return (current_setting('test.status')::int, current_setting('test.body'))::extensions.http_response;
end $$;

create function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
declare
  instant text;
  base text := 'https://agvsozfbstpekuqxpqjr.supabase.co/functions/v1/';
  run text;
begin
  assert job_name = 'farm-rx-usda-mars-feed' and schedule = '2,32 0,1,21-23 * * *';
  assert command not like '%test-anon%' and command not like '%test-scheduler%';
  set local test.status = '200';
  set local test.body = '{"ok":2}';
  -- 4:32 Central in winter and summer, then the Friday evening retry after UTC midnight.
  foreach instant in array array['2027-01-08 22:32Z', '2027-07-09 21:32Z', '2027-01-09 01:02Z', '2027-07-10 00:02Z'] loop
    run := replace(command, 'now()', quote_literal(instant) || '::timestamptz');
    execute run;
    assert current_setting('test.calls') = base || 'usda-mars-feed,' || base || 'scheduled-alert-sweep,';
    set local test.calls = '';
  end loop;
  foreach instant in array array['2027-01-08 22:02Z', '2027-07-10 00:32Z', '2027-01-09 22:32Z', '2027-07-12 00:02Z'] loop
    execute replace(command, 'now()', quote_literal(instant) || '::timestamptz');
    assert current_setting('test.calls') = '';
  end loop;
  set local test.body = '{"ok":0}';
  execute run;
  assert current_setting('test.calls') = base || 'usda-mars-feed,';
  set local test.body = '{"ok":false}';
  begin
    execute run;
    raise exception 'Invalid success response was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Unexpected FarmRx feed result' then raise; end if;
  end;
  set local test.status = '503';
  begin
    execute run;
    raise exception 'Feed failure was not reported';
  exception when raise_exception then
    if sqlerrm <> 'FarmRx usda-mars-feed failed (HTTP 503)' then raise; end if;
  end;
  raise notice 'USDA_CRON_PASS';
  return 1;
end $$;
