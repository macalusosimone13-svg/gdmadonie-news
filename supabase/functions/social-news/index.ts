import { createClient } from 'npm:@supabase/supabase-js@2';
import { AwsClient } from 'npm:aws4fetch@1';
import { grafica, type Grafica } from './grafica.ts';

// ---------------------------------------------------------------------------
// social-news — pubblica DA SOLA i post di @news.gdmadonie (Instagram) e della
// pagina Facebook news.gdmadonie (Simone, 10/12/2026: "imposta tutto in
// automatico e iniziamo l'uscita da domani"). Progetto: doc claude/37.
//
// Un job pg_cron la chiama ogni 30 minuti. Lei guarda che ora e' in Italia:
//  - 09:00 apertura: la notizia piu' importante della notte o della mattina;
//  - 12:30, 16:00, 19:00: solo se c'e' una notizia forte (voto alto);
//  - 13:00 appuntamenti fissi: lunedi' Termometro Sicilia, martedi' sondaggio
//    SWG (anche alle 16 e alle 19 se i dati arrivano tardi);
//  - 19:00 legge approvata all'ARS nel giorno del voto;
//  - le altre mezz'ore tra le 8 e le 22: ULTIM'ORA solo per un fatto molto
//    grave ripreso da almeno 3 testate.
// Al massimo 4 notizie al giorno, almeno 2 ore tra una e l'altra; sabato e
// domenica apertura + al massimo un altro post. Niente storie.
//
// Ogni post: l'IA (Gemini) sceglie e scrive titolo, sottotitolo e didascalia
// (niente hashtag, in fondo sempre il rimando al sito), il server disegna la
// grafica (grafica.ts), la carica su R2 in social/ e la manda al webhook di Make
// (secret MAKE_WEBHOOK_URL), che pubblica su Instagram e Facebook. Circa un'ora
// dopo l'immagine viene cancellata da R2 (Simone: "una volta pubblicate,
// l'immagine sul sito non mi serve piu'"). Tutto finisce nella tabella
// social_uscite e nel registro (execution_logs, "[Social]").
//
// Per sicurezza, visto che non c'e' rilettura, NON escono da sole le notizie su
// arresti, indagini, processi, incidenti, morti o accuse a persone.
//
// Chiamate (auth CRON_SECRET o JWT admin): POST {} dal job; a mano
// { forza: 'apertura'|'riserva'|'ultimora'|'fissi', prova?: true } (con prova
// sceglie, scrive e disegna ma non pubblica), { grafica: {...} } disegna e
// carica una grafica di prova, { memoria: true } dice quanto spazio occupa R2.
// ---------------------------------------------------------------------------

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: cors });
const SITO = 'https://www.gdmadonie-news.com';
const BUCKET = 'gdmadonie-images';
const LINK_IG = '👉 Tutte le notizie su GD Madonie News: gdmadonie-news.com (link in bio)';
const MAX_NOTIZIE = 4, MAX_MESE = 300; // 300 pubblicazioni = circa 900 crediti Make su 1.000
const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY')!;
const MODELLI: [string, number][] = [['gemini-3.1-flash-lite', 0], ['gemini-3.1-flash-lite', 4000], ['gemini-3.5-flash-lite', 1500], ['gemini-flash-lite-latest', 3000], ['gemini-3.1-flash-lite', 6000]];

// ------------------------------- ora italiana -------------------------------
function roma(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)!.value;
  return { giorno: `${v('year')}-${v('month')}-${v('day')}`, min: Number(v('hour')) % 24 * 60 + Number(v('minute')), sett: v('weekday') };
}
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const dataIt = (iso: string) => { const [, m, g] = iso.slice(0, 10).split('-').map(Number); return `${g} ${MESI[m - 1]}`; };
const pulisci = (s: unknown, n = 99999) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// --------------------------------- Gemini -----------------------------------
const dorme = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
function estraiJson(t: string) {
  let s = t.trim();
  const f = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (f) s = f[1].trim();
  return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
}
async function gemini(system: string, testo: string, temperature = 0.3) {
  let ultimo = '';
  for (const [model, attesa] of MODELLI) {
    if (attesa) await dorme(attesa);
    let r: Response;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: testo }] }], generationConfig: { responseMimeType: 'application/json', temperature } }),
        signal: AbortSignal.timeout(45000),
      });
    } catch (e) { ultimo = `${model}: ${(e as Error).message}`; continue; }
    if (r.ok) { const d = await r.json(); return estraiJson((d.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text || '').join('\n')); }
    ultimo = `${model}: ${r.status}`;
    if ([429, 500, 503, 404].includes(r.status)) continue;
    throw new Error('Gemini ' + r.status + ' ' + (await r.text()).slice(0, 200));
  }
  throw new Error('Gemini non disponibile: ' + ultimo);
}

// ---------------------------- titoli quasi uguali ---------------------------
const VUOTE = new Set(['della', 'delle', 'dello', 'degli', 'dalla', 'dalle', 'nella', 'nelle', 'sulla', 'sulle', 'alla', 'alle', 'con', 'per', 'dopo', 'dai', 'dei', 'del', 'che', 'una', 'uno', 'gli', 'tra', 'fra', 'sono', 'come', 'anche', 'piu', 'via', 'ecco', 'ora', 'sul', 'sui', 'nel', 'nei', 'dal', 'all', 'non', 'suo', 'sua', 'regione', 'regionale', 'siciliana', 'sicilia', 'governo', 'italia', 'comune', 'sindaco', 'milioni', 'euro', 'anni', 'oggi', 'dice', 'dopo', 'stato', 'nuovo', 'nuova']);
const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const chiavi = (s: unknown) => new Set(norm(s).split(' ').filter((w) => w.length > 2 && !VUOTE.has(w)));
function simili(a: Set<string>, b: Set<string>, soglia = 0.5) {
  if (a.size < 3 || b.size < 3) return false;
  let c = 0;
  for (const w of a) if (b.has(w)) c++;
  return c / (a.size + b.size - c) >= soglia || (Math.min(a.size, b.size) >= 4 && c / Math.min(a.size, b.size) >= 0.7);
}

// ------------------------------- le notizie ---------------------------------
type Notizia = { id: string; fid: string; luogo: string; fonte: string; ora: string; titolo: string; breve: string; testo: string; link: string; img: string; url: string };
const slugTitolo = (t: string) => { let s = norm(t).replace(/ /g, '-'); if (s.length > 70) s = s.slice(0, 70).replace(/-[^-]*$/, ''); return s || 'notizia'; };

async function candidate(sb: any, da: string): Promise<Notizia[]> {
  const [{ data: p }, { data: w }, { data: n }, { data: c }] = await Promise.all([
    sb.from('posts').select('id, slug, title, excerpt, content, category, source_name, published_date, image_url, external_link').eq('source_type', 'rassegna').eq('status', 'published').in('category', ['politica_nazionale', 'politica_regionale']).gte('published_date', da).order('published_date', { ascending: false }).limit(260),
    sb.from('sicilia_watch').select('id, title, excerpt, content, source_name, published_date, image_url, external_link').gte('published_date', da).order('published_date', { ascending: false }).limit(80),
    sb.from('comuni_notizie').select('id, comune_slug, titolo, riassunto, fonte_nome, published_date, image_url, link').eq('stato', 'pubblicata').gte('published_date', da).order('published_date', { ascending: false }).limit(60),
    sb.from('comuni').select('slug, nome'),
  ]);
  const nomi = new Map((c || []).map((x: any) => [x.slug, x.nome]));
  const ora = (d: string) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
  const out: Notizia[] = [];
  for (const x of n || []) out.push({ id: 'P' + x.id.slice(0, 8), fid: 'paesi:' + x.id, luogo: 'Madonie, ' + (nomi.get(x.comune_slug) || x.comune_slug), fonte: pulisci(x.fonte_nome, 60), ora: ora(x.published_date), titolo: pulisci(x.titolo, 200), breve: pulisci(x.riassunto, 160), testo: pulisci(x.riassunto, 4000), link: `${SITO}/paesi/${x.comune_slug}/${slugTitolo(x.titolo)}-${String(x.id).slice(0, 8)}`, img: x.image_url || '', url: x.link || '' });
  for (const x of p || []) out.push({ id: 'R' + x.id.slice(0, 8), fid: 'posts:' + x.id, luogo: x.category === 'politica_regionale' ? 'Sicilia' : 'Italia', fonte: pulisci(x.source_name, 60), ora: ora(x.published_date), titolo: pulisci(x.title, 200), breve: pulisci(x.excerpt, 140), testo: pulisci(x.content || x.excerpt, 4000), link: `${SITO}/articolo/${x.slug || x.id}`, img: x.image_url || '', url: x.external_link || '' });
  for (const x of w || []) out.push({ id: 'W' + x.id.slice(0, 8), fid: 'watch:' + x.id, luogo: 'Sicilia', fonte: pulisci(x.source_name, 60), ora: ora(x.published_date), titolo: pulisci(x.title, 200), breve: pulisci(x.excerpt, 140), testo: pulisci(x.content || x.excerpt, 4000), link: `${SITO}/rassegna-stampa/regionale`, img: x.image_url || '', url: x.external_link || '' });
  return out;
}

// gruppo piu' grande di titoli quasi uguali (quante testate parlano dello stesso fatto)
function gruppoMax(l: Notizia[]) {
  let max = 0;
  const k = l.map((x) => chiavi(x.titolo));
  for (let i = 0; i < l.length; i++) {
    const fonti = new Set([l[i].fonte]);
    for (let j = 0; j < l.length; j++) if (i !== j && simili(k[i], k[j], 0.35)) fonti.add(l[j].fonte);
    max = Math.max(max, fonti.size);
  }
  return max;
}

const REGOLE = `Lavori per GD Madonie News, testata online delle Madonie (Sicilia) che segue la politica e l'amministrazione: i 22 paesi delle Madonie, la Regione Siciliana e l'ARS, la politica nazionale.`;

const SCELTA = `${REGOLE}
Devi scegliere UNA notizia da pubblicare adesso come post su Instagram e Facebook, tra quelle dell'elenco (ID | luogo | testata | ora | titolo — sommario). Piu' righe possono raccontare lo stesso fatto: raggruppale.

Come si giudica l'importanza (voto da 1 a 10):
- quante testate diverse raccontano lo stesso fatto (4-5 testate = fatto importante);
- vicinanza: un paese delle Madonie vale piu' della Sicilia, che vale piu' dell'Italia; l'estero conta solo se e' un fatto enorme;
- quanto tocca la vita delle persone: sanita', scuola, lavoro, trasporti, tasse, bollette, soldi ai Comuni, opere pubbliche, voti e decisioni di Governo, Regione, ARS e Comuni valgono di piu' di polemiche, battute e retroscena tra politici;
- 9-10 solo per fatti molto gravi o storici (es. un sindaco rimosso, un ospedale che chiude, una legge decisiva approvata, una crisi di governo).

NON scegliere MAI fatti SENSIBILI: arresti, indagini, inchieste, processi, condanne, mafia, incidenti, morti, violenze, oppure accuse o attacchi personali a una persona con nome e cognome. Tra i fatti NON sensibili scegli il piu' importante. Metti "sensibile": true solo se il fatto che hai scelto lo e' comunque.
Non scegliere fatti gia' pubblicati (elenco GIA' PUBBLICATI), a meno che ci sia uno sviluppo nuovo e concreto.

Rispondi SOLO con JSON: {"id_principale": "ID della riga che racconta meglio il fatto", "ids": ["ID", ...] (SOLO le righe che raccontano ESATTAMENTE lo stesso fatto, compreso id_principale; niente righe su altri fatti), "fatto": "il fatto in una riga", "testate": numero di testate diverse, "voto": 1-10, "sensibile": true/false, "motivo": "perche' in una riga"}. Se non c'e' niente di adatto: {"id_principale": "", "ids": [], "voto": 0}.`;

const SCRITTURA = `${REGOLE}
Scrivi il post su UN fatto, usando SOLO il materiale fornito: il riassunto completo dei fatti e gli articoli originali. Scegli i dettagli piu' importanti e concreti (cifre, date, luoghi, chi decide) e spiegali in modo che anche chi non conosce la vicenda capisca di cosa si parla.

REGOLE FERREE:
- Voce giornalistica neutra, in terza persona. Nessun commento, giudizio o proposta. Mai la prima persona plurale, mai nominare i Giovani Democratici o GD Madonie.
- Non inventare MAI fatti, numeri, nomi, date o dichiarazioni che non siano nel materiale, e non aggiungere niente di quello che sai per conto tuo. Ogni numero e ogni anno che scrivi deve comparire nel materiale. Non copiare frasi delle testate: riscrivi con parole tue.
- Attenzione al tempo: la data di oggi e' indicata all'inizio. Espressioni come "il prossimo anno" vanno lasciate cosi' o tradotte nell'anno giusto rispetto a oggi.
- Niente hashtag, niente emoji (tranne ❗ all'inizio della didascalia), niente link, non nominare i giornali (la fonte la aggiungiamo noi).
- Italiano semplice, frasi brevi.

Campi del JSON:
- "tag": luogo e tema in maiuscolo, es. "MADONIE · GANGI", "SICILIA · SANITÀ", "ARS · FINANZIARIA", "ITALIA · GOVERNO" (max 32 caratteri).
- "titolo": max 85 caratteri, chiaro e diretto. Metti tra **doppi asterischi** i soggetti (persone, enti, paesi, cifre chiave): 1-3 evidenziazioni, non di piu'.
- "sotto": il sottotitolo, 1-2 frasi, max 160 caratteri, che aggiunge il dettaglio piu' utile.
- "tipo": "numero" SOLO se il fatto e' soprattutto una cifra presente nel materiale (es. 619 studenti, 20 milioni), altrimenti "testo".
- "dato": se tipo e' numero, la cifra breve (max 10 caratteri, es. "619", "20 mln", "2,5 mld"); altrimenti "".
- "etichetta": se tipo e' numero, cosa indica la cifra in poche parole (max 40 caratteri); altrimenti "".
- "didascalia": per Instagram, 2-4 paragrafi brevi separati da una riga vuota. Il primo comincia con "❗ " e dice il fatto. Puoi chiudere con una domanda ai lettori solo se viene naturale. Max 700 caratteri. NON scrivere la fonte ne' il sito: li aggiungiamo noi.

Rispondi SOLO con il JSON: {"tag","titolo","sotto","tipo","dato","etichetta","didascalia"}.`;

// Primo passo della scrittura: lo stesso riassunto fedele e completo che fa
// l'IA del sito quando si rielabora una notizia (redazione-ai, modo "comment"),
// ma su TUTTI gli articoli che raccontano il fatto. Simone (11/12/2026): l'IA
// dei social deve avere "piu' visione della notizia", come quella del sito.
const SINTESI = `Sei un redattore di cronaca. Ti vengono forniti uno o piu' articoli di giornale che raccontano LO STESSO fatto. Scrivi in italiano un unico riassunto fedele e completo che metta insieme tutto quello che dicono.

REGOLE:
1. Voce giornalistica neutra, in terza persona. Nessun commento, giudizio od opinione.
2. Riprendi TUTTO il contenuto rilevante, dall'inizio alla fine: chi, cosa, dove, quando, perche', e poi tutti gli sviluppi, i numeri, le date, i nomi, le cifre e le posizioni delle varie parti. Se gli articoli aggiungono dettagli diversi, uniscili; se si contraddicono, riporta entrambe le versioni dicendo chi dice cosa.
3. Riporta tra virgolette le dichiarazioni principali, testuali come compaiono negli articoli, attribuite a chi le ha pronunciate. Non inventare ne' modificare citazioni.
4. Non aggiungere NULLA che non sia negli articoli: niente contesto esterno, niente dati tuoi, niente conclusioni. Se un'informazione manca, non la supponi.
5. Le date restano come negli articoli. Se un articolo dice "il prossimo anno" o "martedi'", scrivi la data esatta solo se si ricava con certezza dalla data di oggi indicata all'inizio.
6. Ignora i residui che non fanno parte degli articoli (cookie, abbonamenti, newsletter, "leggi anche", crediti foto).
7. Paragrafi brevi separati da una riga vuota.

Rispondi SOLO con un oggetto JSON: {"sintesi": "..."}`;

function controllaTesti(t: any) {
  const motivi: string[] = [];
  const tit = String(t?.titolo || ''), sotto = String(t?.sotto || ''), did = String(t?.didascalia || '');
  if (tit.replace(/\*\*/g, '').length < 15 || tit.replace(/\*\*/g, '').length > 110) motivi.push('titolo di lunghezza sbagliata');
  if (sotto.length > 220) motivi.push('sottotitolo troppo lungo');
  if (did.length < 80 || did.length > 1100) motivi.push('didascalia di lunghezza sbagliata');
  const tutto = [tit, sotto, did, t?.tag].join('\n');
  if (/giovani democratici|\bGD\b/i.test(tutto)) motivi.push('nomina i GD');
  if (/\b(noi|chiediamo|riteniamo|crediamo|proponiamo|auspichiamo)\b/i.test(tutto)) motivi.push('prima persona plurale');
  if (/https?:\/\/|www\./i.test(tutto)) motivi.push('contiene link');
  if (/[{}]|\b(undefined|null|NaN)\b/.test(tutto)) motivi.push('pezzi di codice');
  if (t?.tipo === 'numero' && (!t.dato || String(t.dato).length > 12)) motivi.push('cifra mancante o troppo lunga');
  return motivi;
}
const senzaHashtag = (s: string) => s.replace(/(^|\s)#(\w)/g, '$1$2').replace(/#/g, '');

// --------------------------------- R2 ----------------------------------------
function r2() {
  return { endpoint: (Deno.env.get('R2_ENDPOINT') || '').replace(/\/$/, ''), client: new AwsClient({ accessKeyId: Deno.env.get('R2_ACCESS_KEY_ID')!, secretAccessKey: Deno.env.get('R2_SECRET_ACCESS_KEY')!, region: 'auto', service: 's3' }) };
}
async function caricaR2(jpg: Uint8Array, cartella = 'social') {
  const key = `${cartella}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.jpg`;
  const { endpoint, client } = r2();
  const r = await fetch(await client.sign(`${endpoint}/${BUCKET}/${key}`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: jpg as unknown as BodyInit }));
  if (!r.ok) throw new Error(`caricamento su R2 non riuscito (${r.status})`);
  return { key, url: `${(Deno.env.get('R2_PUBLIC_URL') || '').replace(/\/$/, '')}/${key}` };
}
async function cancellaR2(key: string) {
  const { endpoint, client } = r2();
  const r = await fetch(await client.sign(`${endpoint}/${BUCKET}/${key}`, { method: 'DELETE' }));
  return r.ok || r.status === 404;
}
async function memoriaR2() {
  const { endpoint, client } = r2();
  const per: Record<string, { file: number; mb: number }> = {};
  let token = '', tot = 0, n = 0;
  for (let giri = 0; giri < 60; giri++) {
    const q = `list-type=2&max-keys=1000${token ? '&continuation-token=' + encodeURIComponent(token) : ''}`;
    const r = await fetch(await client.sign(`${endpoint}/${BUCKET}?${q}`));
    const x = await r.text();
    for (const m of x.matchAll(/<Key>([^<]+)<\/Key>[\s\S]*?<Size>(\d+)<\/Size>/g)) {
      const top = m[1].split('/')[0], s = Number(m[2]);
      per[top] ??= { file: 0, mb: 0 };
      per[top].file++; per[top].mb += s / 1048576; tot += s; n++;
    }
    token = x.match(/<NextContinuationToken>([^<]+)</)?.[1] || '';
    if (!token) break;
  }
  for (const k in per) per[k].mb = Math.round(per[k].mb * 10) / 10;
  return { file: n, mb: Math.round(tot / 104857.6) / 10, limite_gratuito_mb: 10240, cartelle: per };
}

async function registro(sb: any, status: string, summary: string, details: unknown[] = []) {
  try { await sb.from('execution_logs').insert({ run_date: new Date().toISOString(), total_found: 1, total_added: status === 'success' ? 1 : 0, status, summary: ('[Social] ' + summary).slice(0, 500), details }); } catch { /* */ }
}

// cancella da R2 le immagini dei post usciti da piu' di un'ora
async function pulizia(sb: any) {
  const prima = new Date(Date.now() - 3600000).toISOString();
  const { data } = await sb.from('social_uscite').select('id, r2_key').not('r2_key', 'is', null).is('immagine_cancellata_at', null).lt('created_at', prima).limit(50);
  let n = 0;
  for (const r of data || []) {
    if (await cancellaR2(r.r2_key).catch(() => false)) { await sb.from('social_uscite').update({ immagine_cancellata_at: new Date().toISOString() }).eq('id', r.id); n++; }
  }
  return n;
}

// ------------------------- testo completo dell'articolo -------------------------
// Le notizie della rassegna sul sito hanno solo titolo e due righe: senza il
// testo completo l'IA riempie i vuoti a memoria (11/12/2026: post sui
// termovalorizzatori con "inizio 2025" al posto di inizio 2027). Si legge
// l'articolo dalla pagina della testata, come fa la rubrica Sicilia.
function pulisciHtml(s: string) {
  return s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&rsquo;|&lsquo;/g, "'").replace(/&laquo;/g, '«').replace(/&raquo;/g, '»')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
}
function paragrafi(src: string) {
  const out: string[] = [];
  for (const m of src.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) { const t = pulisciHtml(m[1]); if (t.length > 25) out.push(t); }
  return out;
}
async function testoCompleto(url: string) {
  if (!/^https:\/\/[^/]+\.[a-z]{2,}\//i.test(url)) return '';
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36', Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(9000) });
    if (!r.ok) return '';
    const h = (await r.text()).replace(/<(script|style|noscript|svg|header|footer|nav|form|iframe|aside)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    let best: string[] = [];
    for (const a of h.matchAll(/<article[^>]*>([\s\S]*?)<\/article>/gi)) { const c = paragrafi(a[1]); if (c.join('').length > best.join('').length) best = c; }
    if (best.join('').length < 400) { const tutta = paragrafi(h); if (tutta.join('').length > best.join('').length) best = tutta; }
    return best.join('\n').slice(0, 7000);
  } catch { return ''; }
}
// ogni numero (anni compresi) del post deve comparire nel materiale
function numeriInventati(t: any, materiale: string) {
  // confronta sia le cifre scritte sia il valore: "5,25 milioni" = "5.250.000", "16 mln" = "16 milioni"
  const MOLT: Record<string, number> = { mila: 1e3, mille: 1e3, milione: 1e6, milioni: 1e6, mln: 1e6, miliardo: 1e9, miliardi: 1e9, mld: 1e9 };
  const leggi = (s: string) => [...s.matchAll(/(\d+(?:[.,]\d+)*)(\s*(mila|mille|milion[ei]|mln|miliard[oi]|mld)\b)?/gi)].map((m) => {
    const grezzo = m[1].replace(/[.,]/g, '');
    let v = NaN;
    if (/^\d{1,3}(\.\d{3})+$/.test(m[1])) v = Number(m[1].replace(/\./g, ''));
    else v = Number(m[1].replace(/\./g, '').replace(',', '.'));
    if (m[3]) v *= MOLT[m[3].toLowerCase()] || 1;
    return { grezzo, v: Math.round(v) };
  });
  const mat = leggi(materiale);
  const cifre = new Set(mat.map((x) => x.grezzo)), valori = new Set(mat.map((x) => x.v));
  const nostri = leggi([t?.titolo, t?.sotto, t?.dato, t?.etichetta, t?.didascalia].join(' '));
  return [...new Set(nostri.filter((n) => !cifre.has(n.grezzo) && !valori.has(n.v) && !(n.grezzo.length <= 2 && Number(n.grezzo) <= 10)).map((n) => n.grezzo))];
}

// ------------------------------- foto dal sito -------------------------------
// Simone (11/12/2026): "usiamo le foto direttamente dal mio sito". La foto e'
// quella che la notizia ha gia' sul sito (rassegna, paesi); se manca, e' troppo
// piccola o non si scarica, il post esce nella versione solo testo.
async function fotoDelSito(l: Notizia[]) {
  const pub = (Deno.env.get('R2_PUBLIC_URL') || '').replace(/\/$/, '');
  const ordinate = [...l.filter((x) => x.img && pub && x.img.startsWith(pub)), ...l.filter((x) => x.img && !(pub && x.img.startsWith(pub)))];
  for (const x of ordinate.slice(0, 4)) {
    if (/\.(mp4|mov|webm|gif|svg)(\?|$)/i.test(x.img)) continue;
    try {
      const r = await fetch(x.img, { signal: AbortSignal.timeout(10000) });
      const tipo = (r.headers.get('content-type') || '').split(';')[0].trim();
      if (!r.ok || !/^image\/(jpeg|jpg|png|webp)$/.test(tipo)) continue;
      const b = new Uint8Array(await r.arrayBuffer());
      if (b.length < 25000 || b.length > 6000000) continue;
      let s = '';
      for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
      return { dataUri: `data:${tipo === 'image/jpg' ? 'image/jpeg' : tipo};base64,${btoa(s)}`, url: x.img, fonte: x.fonte };
    } catch { /* prova la prossima */ }
  }
  return null;
}

// ------------------------------- pubblicazione -------------------------------
type Post = { slot: string; tipo: string; fonti: string[]; titolo: string; g: Grafica; caption: string; fb: string; voto?: number; motivo?: string };

async function pubblica(sb: any, p: Post, prova: boolean) {
  const jpg = await grafica(p.g);
  const { key, url } = await caricaR2(jpg, prova ? 'social-prova' : 'social');
  const salvata = p.g.tipo === 'foto' ? { ...p.g, foto: (p.g as any).foto_url || 'foto' } : p.g;
  const riga = { slot: p.slot, tipo: p.tipo, fonti: p.fonti, titolo: p.titolo, didascalia: p.caption, fb: p.fb, image_url: url, r2_key: key, voto: p.voto ?? null, motivo: p.motivo ?? null, stato: prova ? 'prova' : 'invio', grafica: salvata };
  const { data: ins, error } = await sb.from('social_uscite').insert(riga).select('id').single();
  if (error) throw new Error('social_uscite: ' + error.message);
  if (prova) return { prova: true, id: ins.id, immagine: url, caption: p.caption, fb: p.fb, grafica: salvata };
  const hook = (Deno.env.get('MAKE_WEBHOOK_URL') || '').trim();
  if (!hook) {
    await sb.from('social_uscite').update({ stato: 'senza_webhook' }).eq('id', ins.id);
    await registro(sb, 'error', `post pronto ma NON pubblicato: manca il secret MAKE_WEBHOOK_URL ("${p.titolo}")`, [{ id: ins.id, immagine: url }]);
    return { pubblicato: false, motivo: 'manca MAKE_WEBHOOK_URL', id: ins.id, immagine: url };
  }
  let esito = '';
  try {
    const r = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image_url: url, caption: p.caption, fb_message: p.fb }), signal: AbortSignal.timeout(30000) });
    esito = `${r.status} ${(await r.text()).slice(0, 100)}`;
    if (!r.ok) throw new Error(esito);
  } catch (e) {
    await sb.from('social_uscite').update({ stato: 'errore', esito: (e as Error).message }).eq('id', ins.id);
    await registro(sb, 'error', `invio a Make non riuscito ("${p.titolo}"): ${(e as Error).message}`, [{ id: ins.id }]);
    return { pubblicato: false, errore: (e as Error).message };
  }
  await sb.from('social_uscite').update({ stato: 'pubblicata', esito, pubblicata_at: new Date().toISOString() }).eq('id', ins.id);
  await registro(sb, 'success', `pubblicato (${p.slot}) "${p.titolo}"`, [{ id: ins.id, immagine: url, voto: p.voto, motivo: p.motivo }]);
  return { pubblicato: true, id: ins.id, titolo: p.titolo, immagine: url };
}

const chiusura = (fonte: string, link: string) => ({
  ig: `${fonte ? `\n\nFonte: ${fonte}` : ''}\n\n${LINK_IG}`,
  fb: `${fonte ? `\n\nFonte: ${fonte}` : ''}\n\n👉 Leggi su GD Madonie News: ${link}`,
});

// ------------------------------- notizie del giorno ---------------------------
async function giaPubblicate(sb: any) {
  const { data } = await sb.from('social_uscite').select('titolo, fonti, created_at').in('stato', ['pubblicata', 'invio']).gte('created_at', new Date(Date.now() - 4 * 86400000).toISOString()).order('created_at', { ascending: false }).limit(80);
  return { titoli: (data || []).map((x: any) => String(x.titolo || '')) as string[], fids: new Set((data || []).flatMap((x: any) => x.fonti || [])) };
}

async function notizia(sb: any, slot: string, ore: number, sogliaVoto: number, prova: boolean) {
  const gia = await giaPubblicate(sb);
  const kg = gia.titoli.map((t) => chiavi(t.replace(/\*\*/g, '')));
  let l = (await candidate(sb, new Date(Date.now() - ore * 3600000).toISOString())).filter((x) => !gia.fids.has(x.fid) && !kg.some((k) => simili(k, chiavi(x.titolo))));
  if (!l.length) return { saltato: 'nessuna notizia nuova' };
  if (slot === 'ultimora' && gruppoMax(l) < 3) return { saltato: 'nessun fatto ripreso da almeno 3 testate' };
  l = l.slice(0, 300);
  // codici semplici e in ordine (N1, N2...): con codici lunghi l'IA li confonde
  l.forEach((x, i) => { x.id = 'N' + (i + 1); });
  const elenco = l.map((x) => `${x.id} | ${x.luogo} | ${x.fonte} | ${x.ora} | ${x.titolo}${x.breve ? ' — ' + x.breve : ''}`).join('\n');
  const s = await gemini(SCELTA, `GIA' PUBBLICATI:\n${gia.titoli.map((t) => '- ' + t.replace(/\*\*/g, '')).join('\n') || '(nessuno)'}\n\nELENCO:\n${elenco}`, 0.2);
  // la notizia principale e le altre righe sullo stesso fatto si ritrovano anche
  // confrontando le parole: l'IA a volte sbaglia i codici. Vince la riga che ha piu'
  // parole in comune con il fatto descritto dall'IA (a parita', quella indicata da lei).
  const kf = chiavi(s?.fatto || '');
  const comuni = (a: Set<string>, b: Set<string>) => { let c = 0; for (const w of a) if (b.has(w)) c++; return c; };
  const ids = new Set<string>([s?.id_principale, ...(s?.ids || [])].filter(Boolean));
  let princ: Notizia | undefined, meglio = -1;
  for (const x of l) {
    const pt = comuni(chiavi(x.titolo + ' ' + x.breve), kf) + (x.id === s?.id_principale ? 0.5 : ids.has(x.id) ? 0.25 : 0);
    if (pt > meglio) { meglio = pt; princ = x; }
  }
  if (meglio < 2) princ = undefined;
  const kp = princ ? chiavi(princ.titolo) : new Set<string>();
  const scelte = princ ? [princ, ...l.filter((x) => x !== princ && (comuni(chiavi(x.titolo), kp) >= 3 || (ids.has(x.id) && comuni(chiavi(x.titolo), kp) >= 2 && comuni(chiavi(x.titolo + ' ' + x.breve), kf) >= 2)))].slice(0, 4) : [];
  const voto = Number(s?.voto || 0);
  if (!scelte.length) return { saltato: 'l\'IA non ha trovato niente di adatto', voto };
  if (s?.sensibile) {
    await registro(sb, 'partial', `saltata perche' delicata (${slot}): ${pulisci(s.fatto, 200)}`, [{ voto, motivo: s.motivo }]);
    return { saltato: 'notizia delicata (cronaca giudiziaria, incidenti o accuse personali)', fatto: s.fatto, voto };
  }
  if (voto < sogliaVoto) return { saltato: `voto ${voto} sotto la soglia ${sogliaVoto}`, fatto: s.fatto };
  await Promise.all(scelte.slice(0, 5).map(async (x) => {
    if ((x.testo || '').length < 1500 && x.url) { const t = await testoCompleto(x.url); if (t.length > (x.testo || '').length) x.testo = t; }
  }));
  const materiale = scelte.slice(0, 5).map((x) => `### ${x.luogo} — ${x.fonte}\nTitolo: ${x.titolo}\nTesto: ${x.testo || x.breve}`).join('\n\n');
  if (materiale.length < 500) {
    await registro(sb, 'partial', `saltata, testo della notizia non disponibile (${slot}): ${pulisci(princ?.titolo, 150)}`);
    return { saltato: 'testo della notizia non disponibile', fatto: s?.fatto };
  }
  const oggiIt = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  // 1) riassunto completo di tutti gli articoli (come l'IA del sito), 2) post scritto da li'
  let sintesi = '';
  try { sintesi = pulisci((await gemini(SINTESI, `OGGI E' ${oggiIt}.\n\nARTICOLI:\n${materiale.slice(0, 30000)}`, 0.3))?.sintesi, 6000); } catch { /* si va avanti con i soli articoli */ }
  let t: any = null, motivi: string[] = [];
  for (const temp of [0.4, 0.6]) {
    // al secondo tentativo l'IA sa cosa correggere
    const correggi = motivi.length ? `\n\nATTENZIONE, il tentativo precedente e' stato scartato: ${motivi.join('; ')}. Correggi: togli ogni numero o data che non compare negli ARTICOLI ORIGINALI.` : '';
    t = await gemini(SCRITTURA, `OGGI E' ${oggiIt}.\n\nFATTO: ${s.fatto}\n\n${sintesi ? `RIASSUNTO COMPLETO DEI FATTI (da tutti gli articoli):\n${sintesi}\n\n` : ''}ARTICOLI ORIGINALI:\n${materiale.slice(0, 30000)}${correggi}`, temp);
    for (const k of ['titolo', 'sotto', 'didascalia', 'tag', 'dato', 'etichetta']) if (t?.[k]) t[k] = senzaHashtag(String(t[k]).trim());
    motivi = controllaTesti(t);
    const inventati = numeriInventati(t, materiale);
    if (inventati.length) motivi.push('numeri non presenti nel materiale: ' + inventati.join(', '));
    if (!motivi.length) break;
  }
  if (motivi.length) {
    await registro(sb, 'partial', `scartata, testi non validi (${slot}): ${motivi.join('; ')}`, [{ fatto: s.fatto, testi: t }]);
    return { saltato: 'testi non validi: ' + motivi.join('; ') };
  }
  const fonte = [...new Set(scelte.map((x) => x.fonte).filter(Boolean))].slice(0, 3).join(', ');
  const link = (scelte.find((x) => x.fid.startsWith('paesi:')) || scelte.find((x) => x.fid.startsWith('posts:')) || scelte[0]).link;
  const did = String(t.didascalia).trim().replace(/^❗?\s*/, '❗ ');
  const c = chiusura(fonte, link);
  const ultimora = slot === 'ultimora' || voto >= 9;
  const foto = ultimora ? null : await fotoDelSito(scelte);
  const g: Grafica = foto
    ? ({ tipo: 'foto', tag: t.tag, titolo: t.titolo, sotto: t.sotto || '', fonte: `${fonte} · Foto: ${foto.fonte || 'dal sito'}`, foto: foto.dataUri, foto_url: foto.url } as Grafica)
    : t.tipo === 'numero'
    ? { tipo: 'numero', tag: t.tag, dato: t.dato, etichetta: t.etichetta || '', titolo: t.titolo, sotto: t.sotto || '', fonte }
    : { tipo: 'testo', tag: t.tag, titolo: t.titolo, sotto: t.sotto || '', fonte, ultimora };
  return pubblica(sb, { slot, tipo: slot === 'ultimora' ? 'ultimora' : 'notizia', fonti: scelte.map((x) => x.fid), titolo: t.titolo, g, caption: did + c.ig, fb: did + c.fb, voto, motivo: s.motivo }, prova);
}

// ----------------------------- appuntamenti fissi -----------------------------
async function gia(sb: any, fid: string) {
  const { data } = await sb.from('social_uscite').select('id').contains('fonti', [fid]).in('stato', ['pubblicata', 'invio']).limit(1);
  return !!data?.length;
}

async function termometro(sb: any, prova: boolean) {
  const { data: t } = await sb.from('termometro_stime').select('id, settimana, dati').eq('stato', 'pubblicata').eq('ambito', 'sicilia').order('settimana', { ascending: false }).limit(1).maybeSingle();
  if (!t) return { saltato: 'nessuna stima' };
  if (Date.now() - new Date(t.settimana + 'T12:00:00Z').getTime() > 7 * 86400000) return { saltato: 'stima della settimana non ancora pubblicata' };
  const fid = 'termometro:' + t.id;
  if (!prova && await gia(sb, fid)) return { saltato: 'gia\' pubblicato' };
  const d = t.dati || {};
  const coal = (d.coalizioni || []).filter((c: any) => c.principale).slice(0, 2);
  if (coal.length < 2) return { saltato: 'coalizioni mancanti' };
  coal.sort((a: any, b: any) => b.valore - a.valore);
  const [a, b] = coal;
  const liste = (d.liste || []).slice(0, 5).map((x: any) => [x.nome, x.stima, x.tendenza]) as [string, number, string][];
  const nomeMin = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const titolo = a.valore === b.valore
    ? `Regionali: **${nomeMin(a.nome)}** e **${nomeMin(b.nome)}** appaiati al ${String(a.valore).replace('.', ',')}%`
    : `Regionali: **${nomeMin(a.nome)}** al ${String(a.valore).replace('.', ',')}%, **${nomeMin(b.nome)}** al ${String(b.valore).replace('.', ',')}%`;
  const ril = d.base?.rilevazioni, sol = d.base?.solidita;
  const nota = `Stima GD Madonie News, non è un sondaggio${ril ? `: media pesata di ${ril} sondaggi` : ''}${sol ? ` (solidità ${sol})` : ''}. Metodo completo sul sito.`;
  const g: Grafica = { tipo: 'termometro', tag: `TERMOMETRO SICILIA · ${dataIt(t.settimana).toUpperCase()}`, titolo, coalizioni: coal.map((c: any) => [c.nome, c.valore, c.min, c.max]), liste, nota };
  const mov = liste.filter((x) => x[2] !== 'stabile');
  const pc = (x: number) => String(x).replace('.', ',');
  const did = `❗ Il Termometro Sicilia di questa settimana: ${nomeMin(a.nome)} al ${pc(a.valore)}% (forbice ${pc(a.min)}-${pc(a.max)}), ${nomeMin(b.nome)} al ${pc(b.valore)}% (forbice ${pc(b.min)}-${pc(b.max)}).`
    + `\n\n${mov.length ? 'Tra le liste: ' + mov.map((x) => `${x[0]} ${x[2] === 'su' ? 'in crescita' : 'in calo'} (${String(x[1]).replace('.', ',')}%)`).join(', ') + '.' : `Tra le liste nessun movimento: ${liste[0][0]} resta prima al ${String(liste[0][1]).replace('.', ',')}%.`}`
    + `\n\nAttenzione: è una nostra stima, non un sondaggio.${ril ? ` Si basa su ${ril} sondaggi` : ''}${sol ? `, solidità ${sol}` : ''}. Il metodo completo è sul sito.`;
  const c = chiusura('', `${SITO}/sondaggi`);
  return pubblica(sb, { slot: 'fissi', tipo: 'termometro', fonti: [fid], titolo, g, caption: did + c.ig, fb: did + c.fb }, prova);
}

async function sondaggio(sb: any, prova: boolean) {
  const { data: ult } = await sb.from('poll_entries').select('survey_date').eq('scope', 'nazionale').eq('institute', 'SWG').order('survey_date', { ascending: false }).limit(1).maybeSingle();
  if (!ult) return { saltato: 'nessun sondaggio' };
  const data = ult.survey_date as string;
  if (Date.now() - new Date(data + 'T12:00:00Z').getTime() > 6 * 86400000) return { saltato: 'sondaggio della settimana non ancora caricato' };
  const fid = 'swg:' + data;
  if (!prova && await gia(sb, fid)) return { saltato: 'gia\' pubblicato' };
  const { data: righe } = await sb.from('poll_entries').select('party, percentage').eq('scope', 'nazionale').eq('institute', 'SWG').eq('survey_date', data);
  const { data: prec } = await sb.from('poll_entries').select('survey_date').eq('scope', 'nazionale').eq('institute', 'SWG').lt('survey_date', data).order('survey_date', { ascending: false }).limit(1).maybeSingle();
  const prima = new Map<string, number>();
  if (prec) { const { data: pr } = await sb.from('poll_entries').select('party, percentage').eq('scope', 'nazionale').eq('institute', 'SWG').eq('survey_date', prec.survey_date); for (const x of pr || []) prima.set(x.party, Number(x.percentage)); }
  const lista = (righe || []).map((x: any) => ({ p: String(x.party), v: Number(x.percentage), d: prima.has(x.party) ? Math.round((Number(x.percentage) - prima.get(x.party)!) * 10) / 10 : null }))
    .filter((x: any) => x.v >= 2 && !/^(altr|non so|indecis)/i.test(x.p)).sort((a: any, b: any) => b.v - a.v).slice(0, 8);
  if (lista.length < 4) return { saltato: 'dati incompleti' };
  const corto = (p: string) => p.replace(/\s+/g, ' ').replace('Movimento 5 Stelle', 'M5S').replace('Partito Democratico', 'PD').replace(/Alleanza Verdi.{0,3}Sinistra/, 'AVS').replace('Futuro Nazionale', 'Futuro Naz.');
  const su = lista.filter((x: any) => (x.d ?? 0) > 0).sort((a: any, b: any) => b.d - a.d), giu = lista.filter((x: any) => (x.d ?? 0) < 0).sort((a: any, b: any) => a.d - b.d);
  const v = (x: any) => Number(x.v).toFixed(1).replace('.', ',') + '%';
  const titolo = su.length && giu.length ? `**${corto(su[0].p)}** sale al ${v(su[0])}, **${corto(giu[0].p)}** scende al ${v(giu[0])}`
    : `**${corto(lista[0].p)}** primo partito al ${v(lista[0])}`;
  const nota = `Fonte: SWG, rilevazione del ${data.slice(8, 10)}/${data.slice(5, 7)}/${data.slice(0, 4)}.${prec ? ` Variazioni rispetto al ${prec.survey_date.slice(8, 10)}/${prec.survey_date.slice(5, 7)}.` : ''}`;
  const g: Grafica = { tipo: 'sondaggio', tag: `SONDAGGI · SWG ${dataIt(data).toUpperCase()}`, titolo, righe: lista.map((x: any) => [corto(x.p), x.v, x.d]), nota };
  const mov = (x: any) => `${corto(x.p)} (${v(x)})`;
  const did = `❗ Il sondaggio SWG della settimana.\n\n${corto(lista[0].p)} è primo al ${v(lista[0])}, poi ${corto(lista[1].p)} al ${v(lista[1])} e ${corto(lista[2].p)} al ${v(lista[2])}.${su.length ? ` Salgono ${su.slice(0, 3).map(mov).join(', ')}.` : ''}${giu.length ? ` Scendono ${giu.slice(0, 3).map(mov).join(', ')}.` : ''}\n\nTutti i sondaggi con i grafici sono sul sito.`;
  const c = chiusura(nota.replace(/^Fonte: /, '').replace(/\.$/, ''), `${SITO}/sondaggi`);
  return pubblica(sb, { slot: 'fissi', tipo: 'sondaggio', fonti: [fid], titolo, g, caption: did + c.ig, fb: did + c.fb }, prova);
}

async function leggeArs(sb: any, giorno: string, prova: boolean) {
  const { data } = await sb.from('ars_leggi').select('id, num, titolo, titolo_breve, data, favorevoli, contrari, astenuti, approvata').eq('approvata', true).eq('data', giorno).limit(3);
  for (const l of data || []) {
    const fid = 'ars:' + l.id;
    if (!prova && await gia(sb, fid)) continue;
    if (l.favorevoli == null) continue;
    const nome = pulisci(l.titolo_breve || l.titolo, 90);
    const titolo = `Approvata all'**ARS**: ${nome.charAt(0).toLowerCase() + nome.slice(1)}`;
    const sotto = `Disegno di legge n. ${l.num}. ${l.contrari === 0 ? 'Nessun voto contrario.' : ''}`.trim();
    const g: Grafica = { tipo: 'ars', tag: 'ARS · LEGGE APPROVATA', titolo, sotto, fav: l.favorevoli, con: l.contrari ?? 0, ast: l.astenuti ?? 0, data: dataIt(l.data) + ' ' + l.data.slice(0, 4) };
    const did = `❗ L'Assemblea Regionale Siciliana ha approvato la legge: ${pulisci(l.titolo, 300)}.\n\nIl voto finale: ${l.favorevoli} favorevoli, ${l.contrari ?? 0} contrari, ${l.astenuti ?? 0} astenuti.\n\nScheda, testo e percorso della legge sono sul sito, nella sezione ARS.`;
    const c = chiusura('Assemblea Regionale Siciliana', `${SITO}/ars/legge/${encodeURIComponent(l.id)}`);
    return pubblica(sb, { slot: 'ars', tipo: 'ars', fonti: [fid], titolo, g, caption: did + c.ig, fb: did + c.fb }, prova);
  }
  return { saltato: 'nessuna legge approvata oggi' };
}

// ------------------------------- il turno di oggi -----------------------------
async function oggi(sb: any, giorno: string) {
  const { data } = await sb.from('social_uscite').select('tipo, created_at').in('stato', ['pubblicata', 'invio']).gte('created_at', new Date(Date.now() - 20 * 3600000).toISOString());
  const miei = (data || []).filter((x: any) => roma(new Date(x.created_at)).giorno === giorno);
  const notizie = miei.filter((x: any) => x.tipo === 'notizia' || x.tipo === 'ultimora');
  const ultima = notizie.map((x: any) => new Date(x.created_at).getTime()).sort().pop() || 0;
  return { notizie: notizie.length, ultima, tipi: miei.map((x: any) => x.tipo) };
}
async function nelMese(sb: any) {
  const d = new Date(); const inizio = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
  const { count } = await sb.from('social_uscite').select('id', { count: 'exact', head: true }).eq('stato', 'pubblicata').gte('created_at', inizio);
  return count || 0;
}

async function turno(sb: any, forza: string | null, prova: boolean) {
  const r = roma();
  const weekend = r.sett === 'Sat' || r.sett === 'Sun';
  const vicino = (m: number) => Math.abs(r.min - m) <= 10;
  const slot = forza || (vicino(540) ? 'apertura' : vicino(780) ? 'fissi' : (vicino(750) || vicino(960) || vicino(1140)) ? 'riserva' : (r.min >= 480 && r.min <= 1320) ? 'ultimora' : null);
  const esiti: Record<string, unknown> = { ora_italiana: `${String(Math.floor(r.min / 60)).padStart(2, '0')}:${String(r.min % 60).padStart(2, '0')}`, slot };
  if (!slot) return { ...esiti, saltato: 'fuori orario (22-8)' };
  if (!prova && !(Deno.env.get('MAKE_WEBHOOK_URL') || '').trim()) {
    if (slot === 'apertura') await registro(sb, 'error', 'niente pubblicato: manca il secret MAKE_WEBHOOK_URL in Supabase');
    return { ...esiti, saltato: 'manca il secret MAKE_WEBHOOK_URL' };
  }
  if (!prova && await nelMese(sb) >= MAX_MESE) { await registro(sb, 'partial', 'fermo: raggiunto il limite mensile di pubblicazioni (crediti Make)'); return { ...esiti, saltato: 'limite mensile' }; }
  const st = await oggi(sb, r.giorno);

  // appuntamenti fissi: 13:00, e anche 16:00 / 19:00 se i dati arrivano tardi
  if (slot === 'fissi' || (slot === 'riserva' && r.min >= 900)) {
    if (r.sett === 'Mon' || (forza === 'fissi' && prova)) esiti.termometro = await termometro(sb, prova);
    if (r.sett === 'Tue' || (forza === 'fissi' && prova)) esiti.sondaggio = await sondaggio(sb, prova);
    if (slot === 'fissi') return esiti;
  }
  if (vicino(1140) || forza === 'ars') {
    esiti.ars = await leggeArs(sb, r.giorno, prova);
    if ((esiti.ars as any)?.pubblicato) return esiti;
  }

  const ore = (Date.now() - st.ultima) / 3600000;
  if (!prova) {
    if (st.notizie >= MAX_NOTIZIE) return { ...esiti, saltato: 'gia\' 4 notizie oggi' };
    if (slot !== 'apertura' && st.ultima && ore < 2) return { ...esiti, saltato: 'meno di 2 ore dall\'ultimo post' };
    if (weekend && slot === 'riserva' && st.notizie >= 2) return { ...esiti, saltato: 'weekend: gia\' apertura + un altro post' };
  }
  if (slot === 'apertura') esiti.notizia = await notizia(sb, 'apertura', 14, 4, prova);
  else if (slot === 'riserva') esiti.notizia = await notizia(sb, 'riserva', 6, 7, prova);
  else if (slot === 'ultimora') esiti.notizia = await notizia(sb, 'ultimora', 2, 9, prova);
  return esiti;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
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
  try {
    if (body?.memoria) return json(await memoriaR2());
    if (body?.grafica) {
      const { key, url } = await caricaR2(await grafica(body.grafica), 'social-prova');
      await sb.from('social_uscite').insert({ slot: 'prova', tipo: 'grafica', fonti: [], titolo: String(body.grafica.titolo || ''), image_url: url, r2_key: key, stato: 'prova', grafica: body.grafica });
      return json({ immagine: url });
    }
    const cancellate = await pulizia(sb).catch(() => 0);
    const out = await turno(sb, body?.forza || null, !!body?.prova);
    return json({ ...out, immagini_cancellate: cancellate });
  } catch (e) {
    await registro(sb, 'error', 'errore: ' + (e as Error).message);
    return json({ error: (e as Error).message }, 500);
  }
});
