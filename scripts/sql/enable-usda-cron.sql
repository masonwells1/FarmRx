-- Install only on FarmRx with owner approval. This schedules work without running it.
do $install$
begin
  if coalesce(current_setting('cron.timezone', true), '') not in ('GMT', 'UTC')
    or not exists (
      select from cron.job where jobname = 'farm-rx-scheduled-alert-sweep' and active
        and command like '%https://agvsozfbstpekuqxpqjr.supabase.co/functions/v1/scheduled-alert-sweep%'
    ) then
    raise exception 'Expected the FarmRx alert scheduler and a UTC cron clock';
  end if;

  -- Stagger with the quarter-hour sweep. Chicago Friday evening includes Saturday UTC.
  perform cron.schedule('farm-rx-usda-mars-feed', '2,32 0,1,21-23 * * *', $job$
    do $feed$
    declare
      market_time timestamp := now() at time zone 'America/Chicago';
      gateway_key text;
      scheduler_key text;
      endpoint text;
      response extensions.http_response;
    begin
      if extract(isodow from market_time) > 5
        or market_time::time < time '16:30' or market_time::time >= time '19:30' then
        return;
      end if;

      select decrypted_secret into strict gateway_key from vault.decrypted_secrets where name = 'farm_rx_alert_anon';
      select decrypted_secret into strict scheduler_key from vault.decrypted_secrets where name = 'farm_rx_alert_scheduler';
      if coalesce(gateway_key, '') = '' or coalesce(scheduler_key, '') = '' then
        raise exception 'FarmRx scheduler configuration missing';
      end if;
      perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '60000');
      foreach endpoint in array array['usda-mars-feed', 'scheduled-alert-sweep'] loop
        select * into strict response from extensions.http((
          'POST', 'https://agvsozfbstpekuqxpqjr.supabase.co/functions/v1/' || endpoint,
          array[
            extensions.http_header('Authorization', 'Bearer ' || gateway_key),
            extensions.http_header('apikey', gateway_key),
            extensions.http_header('x-scheduler-key', scheduler_key)
          ], 'application/json', '{}'
        )::extensions.http_request);
        if response.status is distinct from 200 then
          raise exception 'FarmRx % failed (HTTP %)', endpoint, response.status;
        end if;
        if endpoint = 'usda-mars-feed' then
          -- The feed returns a count of successful reports, excluding daily skips.
          if jsonb_typeof(response.content::jsonb -> 'ok') is distinct from 'number' then
            raise exception 'Unexpected FarmRx feed result';
          end if;
          if (response.content::jsonb ->> 'ok')::integer = 0 then return; end if;
        end if;
      end loop;
    end
    $feed$;
  $job$);
end
$install$;
