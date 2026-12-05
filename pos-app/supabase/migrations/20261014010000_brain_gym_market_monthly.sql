-- Brain Gym: refresh the market analysis monthly. bg-market needs no secret for this call: without the
-- owner's login it only starts a run when the last one is 25+ days old.
-- 17:00 UTC on the 1st is 3-4am Melbourne time.

SELECT cron.schedule(
    'bg-market-monthly',
    '0 17 1 * *',
    $$
    SELECT net.http_post(
        url := 'https://iykdzhvlgraafoalzlbf.supabase.co/functions/v1/bg-market',
        headers := '{"Content-Type": "application/json"}'::jsonb,
        body := '{}'::jsonb,
        timeout_milliseconds := 10000
    );
    $$
);
