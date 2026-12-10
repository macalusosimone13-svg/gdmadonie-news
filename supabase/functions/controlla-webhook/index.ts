// controlla-webhook: dice se il secret MAKE_WEBHOOK_URL e' impostato e nel formato giusto,
// senza mostrarlo. Auth: CRON_SECRET. Creata l'11/12/2026 per la verifica di social-news.
Deno.serve(async (req) => {
  const cron = (Deno.env.get('CRON_SECRET') || '').trim();
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!cron || token !== cron) return Response.json({ error: 'Non autorizzato' }, { status: 403 });
  const raw = Deno.env.get('MAKE_WEBHOOK_URL') || '';
  const v = raw.trim();
  return Response.json({
    impostato: !!v,
    lunghezza: v.length,
    spazi_o_a_capo_ai_bordi: raw !== v,
    formato_make: /^https:\/\/hook\.eu1\.make\.com\/[a-z0-9]+$/.test(v),
  });
});
