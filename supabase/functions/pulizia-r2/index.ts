import { createClient } from 'npm:@supabase/supabase-js@2';
import { AwsClient } from 'npm:aws4fetch@1';

// pulizia-r2: tiene sotto controllo lo spazio su Cloudflare R2 (Simone, 11/12/2026:
// "le rassegna stampa vecchie di 2 mesi, puoi cancellare le foto").
// Cancella dalla cartella rassegna/ le foto:
//  - delle notizie della rassegna pubblicate da piu' di 60 giorni (e toglie la
//    foto dalla notizia, cosi' il sito non mostra immagini rotte);
//  - che nessuna notizia usa piu' (notizie gia' cancellate dalla pulizia del
//    database), se caricate da piu' di 60 giorni.
// Non tocca le foto usate dalle notizie recenti, dai paesi o dai post di GD.
// Chiamata (CRON_SECRET o admin): POST { prova?: true, max?: numero }.
// Con prova conta soltanto. Ogni chiamata cancella al massimo `max` file (2500).

const BUCKET = 'gdmadonie-images', GIORNI = 60;
const json = (d: unknown, status = 200) => Response.json(d, { status });

Deno.serve(async (req) => {
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const cron = (Deno.env.get('CRON_SECRET') || '').trim();
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  let ok = !!token && !!cron && token === cron;
  if (!ok && token) {
    const { data: u } = await sb.auth.getUser(token);
    if (u?.user) { const { data: p } = await sb.from('profiles').select('role').eq('id', u.user.id).single(); ok = p?.role === 'admin'; }
  }
  if (!ok) return json({ error: 'Non autorizzato' }, 403);
  let body: any = {};
  try { body = await req.json(); } catch { /* */ }
  const prova = !!body?.prova, max = Math.min(Number(body?.max) || 2500, 5000);
  const pub = (Deno.env.get('R2_PUBLIC_URL') || '').replace(/\/$/, '');
  const endpoint = (Deno.env.get('R2_ENDPOINT') || '').replace(/\/$/, '');
  const client = new AwsClient({ accessKeyId: Deno.env.get('R2_ACCESS_KEY_ID')!, secretAccessKey: Deno.env.get('R2_SECRET_ACCESS_KEY')!, region: 'auto', service: 's3' });
  const chiave = (u: string) => (u && u.startsWith(pub + '/') ? u.slice(pub.length + 1) : '');

  try {
    // 1) tutte le foto in rassegna/
    const file: { k: string; s: number; t: number }[] = [];
    let cont = '';
    for (let i = 0; i < 100; i++) {
      const q = `list-type=2&prefix=rassegna/&max-keys=1000${cont ? '&continuation-token=' + encodeURIComponent(cont) : ''}`;
      const x = await (await fetch(await client.sign(`${endpoint}/${BUCKET}?${q}`))).text();
      for (const m of x.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const k = m[1].match(/<Key>([^<]+)<\/Key>/)?.[1], s = Number(m[1].match(/<Size>(\d+)<\/Size>/)?.[1] || 0), t = Date.parse(m[1].match(/<LastModified>([^<]+)</)?.[1] || '');
        if (k) file.push({ k, s, t });
      }
      cont = x.match(/<NextContinuationToken>([^<]+)</)?.[1] || '';
      if (!cont) break;
    }

    // 2) chi le usa ancora
    const limite = Date.now() - GIORNI * 86400000;
    const usate = new Set<string>(), vecchie = new Map<string, string[]>(); // chiave -> id delle notizie vecchie
    for (let da = 0; ; da += 1000) {
      const { data, error } = await sb.from('posts').select('id, image_url, media, published_date, source_type').like('image_url', '%/rassegna/%').range(da, da + 999);
      if (error) throw new Error('posts: ' + error.message);
      for (const p of data || []) {
        const ks = new Set<string>([chiave(p.image_url || '')]);
        for (const m of (Array.isArray(p.media) ? p.media : [])) ks.add(chiave(m?.url || ''));
        const vecchia = p.source_type === 'rassegna' && Date.parse(p.published_date) < limite;
        for (const k of ks) {
          if (!k.startsWith('rassegna/')) continue;
          if (vecchia) vecchie.set(k, [...(vecchie.get(k) || []), p.id]); else usate.add(k);
        }
      }
      if (!data || data.length < 1000) break;
    }
    for (const t of ['comuni_notizie', 'sicilia_watch']) {
      const { data } = await sb.from(t).select('image_url').like('image_url', '%/rassegna/%').limit(5000);
      for (const x of data || []) usate.add(chiave(x.image_url));
    }

    // 3) cosa si cancella
    const via = file.filter((f) => !usate.has(f.k) && (vecchie.has(f.k) || f.t < limite));
    const mb = (l: { s: number }[]) => Math.round(l.reduce((a, f) => a + f.s, 0) / 104857.6) / 10;
    const riepilogo = { file_in_rassegna: file.length, mb_in_rassegna: mb(file), da_cancellare: via.length, mb_da_cancellare: mb(via), di_notizie_vecchie: via.filter((f) => vecchie.has(f.k)).length };
    if (prova) return json({ prova: true, ...riepilogo });

    // 4) cancella (20 alla volta) e toglie la foto dalle notizie vecchie
    const lotto = via.slice(0, max);
    let fatti = 0, errori = 0;
    const idVecchi = new Set<string>();
    for (let i = 0; i < lotto.length; i += 20) {
      await Promise.all(lotto.slice(i, i + 20).map(async (f) => {
        try {
          const r = await fetch(await client.sign(`${endpoint}/${BUCKET}/${f.k}`, { method: 'DELETE' }));
          if (r.ok || r.status === 404) { fatti++; for (const id of vecchie.get(f.k) || []) idVecchi.add(id); } else errori++;
        } catch { errori++; }
      }));
    }
    const ids = [...idVecchi];
    for (let i = 0; i < ids.length; i += 200) await sb.from('posts').update({ image_url: null, media: null }).in('id', ids.slice(i, i + 200));
    const out = { ...riepilogo, cancellati: fatti, errori, mb_liberati: mb(lotto.slice(0, fatti)), notizie_senza_foto: ids.length, restano_da_cancellare: Math.max(0, via.length - lotto.length) };
    try { await sb.from('execution_logs').insert({ run_date: new Date().toISOString(), total_found: via.length, total_added: fatti, status: errori ? 'partial' : 'success', summary: `[Pulizia R2] cancellate ${fatti} foto della rassegna (${out.mb_liberati} MB)`, details: [out] }); } catch { /* */ }
    return json(out);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
