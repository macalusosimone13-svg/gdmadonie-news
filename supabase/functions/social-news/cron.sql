-- Job pg_cron della pubblicazione automatica sui social (creato l'11/12/2026, qui solo come promemoria).
-- Ogni 30 minuti dalle 6 alle 21:30 UTC (7:00-22:30 in Italia d'inverno): la funzione decide da sola
-- cosa fare in base all'ora italiana (09:00 apertura, 12:30/16:00/19:00 riserva, 13:00 fissi, il resto ultim'ora).
select cron.schedule('social-news', '0,30 6-21 * * *', $c$
  select net.http_post(
    url := 'https://fxfckcpdxuyrhuinkyxq.supabase.co/functions/v1/social-news',
    headers := jsonb_build_object('Authorization', private.cron_auth(), 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000);
$c$);
-- Per fermare tutto: select cron.unschedule('social-news');
-- Prova senza pubblicare: body {"forza":"apertura","prova":true} (oppure "riserva", "fissi", "ars").
-- Spazio occupato su R2: body {"memoria":true}.
