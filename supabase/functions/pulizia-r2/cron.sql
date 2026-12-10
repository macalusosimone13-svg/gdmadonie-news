-- Job pg_cron della pulizia delle foto della rassegna su R2 (creato l'11/12/2026, qui come promemoria).
-- Ogni lunedi' alle 3:30 UTC (4:30 in Italia d'inverno), dopo pulizia-database.
select cron.schedule('pulizia-r2', '30 3 * * 1', $c$
  select net.http_post(
    url := 'https://fxfckcpdxuyrhuinkyxq.supabase.co/functions/v1/pulizia-r2',
    headers := jsonb_build_object('Authorization', private.cron_auth(), 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000);
$c$);
-- Prova senza cancellare: body {"prova": true}
