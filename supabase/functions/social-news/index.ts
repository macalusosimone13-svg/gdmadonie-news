import { createClient } from 'npm:@supabase/supabase-js@2';
import { AwsClient } from 'npm:aws4fetch@1';
import { grafica, type Grafica } from './grafica.ts';

// social-news: prepara e pubblica i post di @news.gdmadonie (Instagram) e della
// pagina Facebook news.gdmadonie (Simone, 10/12/2026). Progetto: doc claude/37 e 38.
// Due modi d'uso:
//  1) automatico (job pg_cron ogni 30 minuti): sceglie la notizia, scrive testo e grafica;
//  2) dal pannello Admin del sito, sezione "Post Instagram e Facebook" (body.azione):
//     'genera' da qualsiasi notizia del sito, 'modifica', 'pubblica' subito, 'scarta'.

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: cors });
const SITO = 'https://www.gdmadonie-news.com';
const BUCKET = 'gdmadonie-images';
const LINK_IG = '👉 Tutte le notizie su GD Madonie News: gdmadonie-news.com (link in bio)';
// Simone (11/12/2026): ritmo "spinto", fino a 8 post al giorno tutti i giorni,
// weekend compreso (circa 250 al mese, sotto il blocco di 300 per i crediti Make)
const MAX_POST = 8, MAX_MESE = 300, PAUSA_MIN = 80;
// Simone (12/12/2026, "però 6 notizie nazionali"): al massimo 3 notizie nazionali al giorno,
// le altre uscite vanno a Sicilia e Madonie (se non c'e' niente di forte non esce niente).
// Stesso tema (es. Forza Italia e il candidato alle regionali): un solo post ogni 24 ore.
const MAX_NAZIONALI = 3, ORE_TEMA = 24;
const ambitoDa = (luogo: string) => luogo.startsWith('Madonie') ? 'Madonie' : luogo === 'Sicilia' ? 'Sicilia' : 'Italia';
const AMBITI = ['Madonie', 'Sicilia', 'Italia'];
// Approvazione: con APPROVAZIONE i post automatici restano 'da_approvare' (immagine su R2) e
// partono solo dopo l'ok (pannello Admin "Pubblica ora", oppure stato 'approvata': li invia il
// turno successivo). Attiva l'11/12 dalle 11 alle 13 ("mandami qui il post prima di pubblicarlo");
// tolta l'11/12 alle 12:51 (Simone: "ritorniamo al fatto che le notizie le pubblichi in automatico").
// I post creati a mano dal pannello (slot 'manuale') restano SEMPRE in anteprima.
// Se nessuno risponde entro ATTESA_MAX_ORE diventano 'scaduta'.
const APPROVAZIONE = false, ATTESA_MAX_ORE = 3;
const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY')!;
const MODELLI: [string, number][] = [['gemini-3.1-flash-lite', 0], ['gemini-3.1-flash-lite', 4000], ['gemini-3.5-flash-lite', 1500], ['gemini-flash-lite-latest', 3000], ['gemini-3.1-flash-lite', 6000]];

function roma(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)!.value;
  return { giorno: `${v('year')}-${v('month')}-${v('day')}`, min: Number(v('hour')) % 24 * 60 + Number(v('minute')), sett: v('weekday') };
}
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const dataIt = (iso: string) => { const [, m, g] = iso.slice(0, 10).split('-').map(Number); return `${g} ${MESI[m - 1]}`; };
const pulisci = (s: unknown, n = 99999) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const senzaTag = (s: unknown) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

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

const VUOTE = new Set(['della', 'delle', 'dello', 'degli', 'dalla', 'dalle', 'nella', 'nelle', 'sulla', 'sulle', 'alla', 'alle', 'con', 'per', 'dopo', 'dai', 'dei', 'del', 'che', 'una', 'uno', 'gli', 'tra', 'fra', 'sono', 'come', 'anche', 'piu', 'via', 'ecco', 'ora', 'sul', 'sui', 'nel', 'nei', 'dal', 'all', 'non', 'suo', 'sua', 'regione', 'regionale', 'siciliana', 'sicilia', 'governo', 'italia', 'comune', 'sindaco', 'milioni', 'euro', 'anni', 'oggi', 'dice', 'dopo', 'stato', 'nuovo', 'nuova']);
const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const chiavi = (s: unknown) => new Set(norm(s).split(' ').filter((w) => w.length > 2 && !VUOTE.has(w)));
// Argomenti vietati (tabella social_temi_vietati). Simone (12/12/2026): "non voglio pubblicare
// nessuna notizia sull'aereo e i 180 posti che La Vardera ha preso per far scendere i siciliani
// a Natale". Una regola = gruppi di parole: la notizia e' esclusa se nel testo compare almeno una
// parola di OGNI gruppo. Le regole si aggiungono dal database, senza toccare il codice.
type Vietato = { descrizione: string; gruppi: string[][] };
async function temiVietati(sb: any): Promise<Vietato[]> {
  const { data } = await sb.from('social_temi_vietati').select('descrizione, gruppi').eq('attivo', true);
  return (data || []).map((x: any) => ({ descrizione: String(x.descrizione || ''), gruppi: (Array.isArray(x.gruppi) ? x.gruppi : []).map((g: any) => (Array.isArray(g) ? g : [g]).map((w: any) => norm(w)).filter(Boolean)).filter((g: string[]) => g.length) }));
}
function vietata(testo: unknown, regole: Vietato[]) {
  const t = ' ' + norm(testo) + ' ';
  return regole.find((r) => r.gruppi.length && r.gruppi.every((g) => g.some((w) => t.includes(' ' + w + ' '))));
}
function simili(a: Set<string>, b: Set<string>, soglia = 0.5) {
  if (a.size < 3 || b.size < 3) return false;
  let c = 0;
  for (const w of a) if (b.has(w)) c++;
  return c / (a.size + b.size - c) >= soglia || (Math.min(a.size, b.size) >= 4 && c / Math.min(a.size, b.size) >= 0.7);
}

type Notizia = { id: string; fid: string; luogo: string; fonte: string; ora: string; titolo: string; breve: string; testo: string; link: string; img: string; url: string };
const slugTitolo = (t: string) => { let s = norm(t).replace(/ /g, '-'); if (s.length > 70) s = s.slice(0, 70).replace(/-[^-]*$/, ''); return s || 'notizia'; };
const oraIt = (d: string) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(new Date(d));

// le tre fonti di notizie del sito, trasformate nello stesso formato
const daPaese = (x: any, nomi: Map<string, string>): Notizia => ({ id: 'P' + x.id.slice(0, 8), fid: 'paesi:' + x.id, luogo: 'Madonie, ' + (nomi.get(x.comune_slug) || x.comune_slug), fonte: pulisci(x.fonte_nome, 60), ora: oraIt(x.published_date), titolo: pulisci(x.titolo, 200), breve: pulisci(x.riassunto, 160), testo: pulisci(x.riassunto, 4000), link: `${SITO}/paesi/${x.comune_slug}/${slugTitolo(x.titolo)}-${String(x.id).slice(0, 8)}`, img: x.image_url || '', url: x.link || '' });
const daPost = (x: any): Notizia => {
  const gd = x.source_type === 'gd_madonie';
  return { id: 'R' + x.id.slice(0, 8), fid: 'posts:' + x.id, luogo: gd ? 'Madonie' : x.category === 'politica_regionale' ? 'Sicilia' : 'Italia', fonte: gd ? 'GD Madonie' : pulisci(x.source_name, 60), ora: oraIt(x.published_date), titolo: pulisci(x.title, 200), breve: pulisci(senzaTag(x.excerpt), 140), testo: pulisci(senzaTag(x.content || x.excerpt), gd ? 8000 : 4000), link: `${SITO}/articolo/${x.slug || x.id}`, img: x.image_url || '', url: x.external_link || '' };
};
const daWatch = (x: any): Notizia => ({ id: 'W' + x.id.slice(0, 8), fid: 'watch:' + x.id, luogo: 'Sicilia', fonte: pulisci(x.source_name, 60), ora: oraIt(x.published_date), titolo: pulisci(x.title, 200), breve: pulisci(x.excerpt, 140), testo: pulisci(x.content || x.excerpt, 4000), link: `${SITO}/rassegna-stampa/regionale`, img: x.image_url || '', url: x.external_link || '' });
const COL_POST = 'id, slug, title, excerpt, content, category, source_name, source_type, published_date, image_url, external_link';
const COL_WATCH = 'id, title, excerpt, content, source_name, published_date, image_url, external_link';
const COL_PAESE = 'id, comune_slug, titolo, riassunto, fonte_nome, published_date, image_url, link';
async function nomiComuni(sb: any) { const { data } = await sb.from('comuni').select('slug, nome'); return new Map<string, string>((data || []).map((x: any) => [x.slug, x.nome])); }

async function candidate(sb: any, da: string): Promise<Notizia[]> {
  const [{ data: p }, { data: w }, { data: n }, nomi] = await Promise.all([
    sb.from('posts').select(COL_POST).eq('source_type', 'rassegna').eq('status', 'published').in('category', ['politica_nazionale', 'politica_regionale']).gte('published_date', da).order('published_date', { ascending: false }).limit(260),
    sb.from('sicilia_watch').select(COL_WATCH).gte('published_date', da).order('published_date', { ascending: false }).limit(80),
    sb.from('comuni_notizie').select(COL_PAESE).eq('stato', 'pubblicata').gte('published_date', da).order('published_date', { ascending: false }).limit(60),
    nomiComuni(sb),
  ]);
  const regole = await temiVietati(sb);
  return [...(n || []).map((x: any) => daPaese(x, nomi)), ...(p || []).map(daPost), ...(w || []).map(daWatch)].filter((x) => !vietata(x.titolo + ' ' + x.breve, regole));
}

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

// Simone (11/12/2026): "escono notizie di politica, di quello che succede realmente,
// che sia in Sicilia, che sia al nazionale" (riferimento: la pagina Politicare). Il 11/12
// alle 9 l'IA aveva scelto il bonus colonnine (1 testata) invece dello scontro Meloni-M5S
// al Senato (circa 10 testate), scartato come "accuse personali". Ora: prima la politica,
// conta quante testate ne parlano (come Google News), gli scontri politici non sono "delicati".
const SCELTA = `${REGOLE}
Devi proporre i FATTI piu' importanti da pubblicare adesso come post su Instagram e Facebook, scegliendo tra le notizie dell'elenco (ID | luogo | testata | ora | titolo — sommario). Molte righe raccontano lo stesso fatto con titoli diversi: raggruppale (es. "bagarre al Senato", "Meloni attacca Scarpinato" e "il Senato diventa un ring" sono lo stesso fatto).

La pagina pubblica POLITICA: quello che succede davvero e di cui parlano i giornali. Governo e Parlamento, Regione Siciliana e ARS, partiti, alleanze, liti e divisioni nelle coalizioni, elezioni, leggi, manovra e bilanci, decisioni europee che toccano l'Italia, Comuni delle Madonie.

Come si da' il voto (1-10):
- il criterio principale e' quante testate DIVERSE raccontano il fatto, come la prima pagina di Google News: 6 o piu' testate = 8-10; 4-5 testate = 7-8; 2-3 testate = 5-7; una sola testata = al massimo 6, salvo un fatto politico delle Madonie;
- vicinanza: a parita' di testate, Madonie prima, poi Sicilia, poi Italia; un fatto nazionale che coinvolge la Sicilia o politici siciliani vale di piu'; l'estero conta se tocca direttamente l'Italia (es. bilancio UE, aiuti all'Ucraina decisi dal Parlamento) oppure se e' un fatto politico storico ripreso da molte testate (es. cambio di governo in un grande Paese);
- bonus, incentivi, guide pratiche ("come fare domanda"), notizie di servizio, curiosita' e retroscena senza un fatto: al massimo 5, anche se ne parlano piu' testate;
- opinioni, editoriali, vignette, lettere e interviste senza un fatto nuovo non si scelgono.

SENSIBILE (non si pubblica mai, perche' non c'e' rilettura): cronaca nera e giudiziaria (arresti, indagini, inchieste, processi, condanne), incidenti, morti, violenze, e accuse rivolte a privati cittadini. NON sono sensibili gli scontri politici tra esponenti pubblici (in Parlamento, all'ARS, tra partiti), anche quando parlano di mafia, antimafia o stragi: sono politica e si raccontano riportando chi ha detto cosa.
Non proporre fatti gia' pubblicati (elenco GIA' PUBBLICATI), a meno che ci sia uno sviluppo nuovo e concreto.
Per ogni fatto indica:
- "ambito": "Madonie" se riguarda i paesi delle Madonie; "Sicilia" se riguarda la Regione Siciliana, l'ARS, la politica siciliana o le elezioni regionali siciliane (anche quando a parlare e' un politico nazionale, es. un leader nazionale sul candidato presidente della Regione); "Italia" per tutto il resto (Governo, Parlamento, partiti nazionali, Europa).
- "tema": il tema in poche parole (es. "Forza Italia e candidato alle regionali siciliane", "aiuti militari all'Ucraina").
- "stesso_tema": true se il fatto riguarda lo stesso tema di un post dell'elenco TEMI DELLE ULTIME 24 ORE, anche se e' uno sviluppo nuovo o parla un'altra persona (es. dopo un post su La Russa e la candidatura di Schifani, e' stesso tema anche un vertice di Forza Italia sulle regionali); altrimenti false.

Rispondi SOLO con JSON: {"fatti": [{"fatto": "il fatto in una riga", "id_principale": "ID della riga che lo racconta meglio", "ids": ["ID", ...] (TUTTE le righe sullo stesso fatto, compreso id_principale; niente righe su altri fatti), "voto": 1-10, "sensibile": true/false, "ambito": "Madonie"|"Sicilia"|"Italia", "tema": "...", "stesso_tema": true/false, "motivo": "perche' in una riga"}]} con al massimo 4 fatti, dal piu' importante. Se non c'e' niente di adatto: {"fatti": []}.`;

const SCRITTURA = `${REGOLE}
Scrivi il post su UN fatto, usando SOLO il materiale fornito: il riassunto completo dei fatti e gli articoli originali. Scegli i dettagli piu' importanti e concreti (cifre, date, luoghi, chi decide) e spiegali in modo che anche chi non conosce la vicenda capisca di cosa si parla.

REGOLE FERREE:
- Voce giornalistica neutra, in terza persona. Nessun commento, giudizio o proposta. Mai la prima persona plurale, mai nominare i Giovani Democratici o GD Madonie.
- Se il fatto e' uno scontro politico, riporta le posizioni di tutte le parti coinvolte, ognuna attribuita a chi l'ha espressa, senza prendere parte e senza aggettivi di giudizio.
- Non inventare MAI fatti, numeri, nomi, date o dichiarazioni che non siano nel materiale, e non aggiungere niente di quello che sai per conto tuo. Ogni numero e ogni anno che scrivi deve comparire nel materiale. Le frasi tra virgolette devono essere identiche a come compaiono negli articoli. Non copiare frasi delle testate: riscrivi con parole tue.
- Attenzione al tempo: la data di oggi e' indicata all'inizio. Espressioni come "il prossimo anno" vanno lasciate cosi' o tradotte nell'anno giusto rispetto a oggi.
- Niente hashtag, niente emoji (tranne ❗ all'inizio della didascalia), niente link, non nominare i giornali (la fonte la aggiungiamo noi).
- Italiano semplice, frasi brevi.
- Niente gergo giornalistico: usa sempre i nomi chiari. "del M5S" e non "pentastellato", "del PD" e non "dem", "di Forza Italia" e non "forzista/azzurro", "della Lega" e non "leghista/Carroccio", "di Fratelli d'Italia" e non "meloniano", "Senato" e non "Palazzo Madama", "Camera" e non "Montecitorio", "Governo" e non "Palazzo Chigi", "Regione" e non "Palazzo d'Orleans", "ARS" e non "Sala d'Ercole/Palazzo dei Normanni", "la presidente del Consiglio" e non "la premier".

Campi del JSON:
- "tag": luogo e tema in maiuscolo, es. "MADONIE · GANGI", "SICILIA · SANITÀ", "ARS · FINANZIARIA", "ITALIA · GOVERNO" (max 32 caratteri).
- "titolo": max 100 caratteri, chiaro e diretto, come una pagina di politica: chi fa cosa. Se c'e' una frase forte di un politico, puoi metterla nel titolo tra virgolette «...», identica all'articolo e attribuita a chi l'ha detta. Metti tra **doppi asterischi** i soggetti o le parole chiave (persone, partiti, enti, paesi, cifre): 1-3 evidenziazioni, non di piu'.
- "sotto": il sottotitolo, 1-2 frasi, max 160 caratteri, che aggiunge il dettaglio piu' utile o la posizione dell'altra parte.
- "tipo": "numero" SOLO se il fatto e' soprattutto una cifra presente nel materiale (es. 619 studenti, 20 milioni), altrimenti "testo".
- "dato": se tipo e' numero, la cifra breve (max 10 caratteri, es. "619", "20 mln", "2,5 mld"); altrimenti "".
- "etichetta": se tipo e' numero, cosa indica la cifra in poche parole (max 40 caratteri); altrimenti "".
- "didascalia": per Instagram, 2-4 paragrafi brevi separati da una riga vuota, testo semplice SENZA asterischi. Il primo comincia con "❗ " e dice il fatto. Puoi chiudere con una domanda ai lettori solo se viene naturale. Max 700 caratteri. NON scrivere la fonte ne' il sito: li aggiungiamo noi.

Rispondi SOLO con il JSON: {"tag","titolo","sotto","tipo","dato","etichetta","didascalia"}.`;
// per un comunicato di GD Madonie scelto dal pannello: il circolo si puo' nominare
const SCRITTURA_GD = SCRITTURA.replace('Mai la prima persona plurale, mai nominare i Giovani Democratici o GD Madonie.', "Mai la prima persona plurale. Il materiale e' un comunicato di GD Madonie (Giovani Democratici Madonie): nominalo come autore della posizione o dell'iniziativa, sempre in terza persona (es. \"GD Madonie chiede...\").")
  .replace('Nessun commento, giudizio o proposta.', 'Nessun commento tuo: riporta le posizioni e le proposte di GD Madonie come sue.');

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

function controllaTesti(t: any, gd = false) {
  const motivi: string[] = [];
  const tit = String(t?.titolo || ''), sotto = String(t?.sotto || ''), did = String(t?.didascalia || '');
  if (tit.replace(/\*\*/g, '').length < 15 || tit.replace(/\*\*/g, '').length > 115) motivi.push('titolo di lunghezza sbagliata');
  if (sotto.length > 220) motivi.push('sottotitolo troppo lungo');
  if (did.length < 80 || did.length > 1100) motivi.push('didascalia di lunghezza sbagliata');
  const tutto = [tit, sotto, did, t?.tag].join('\n');
  // le frasi tra virgolette sono dichiarazioni dei politici: il "noi" li' e' loro, non nostro
  const fuoriCitazioni = tutto.replace(/«[^»]*»|“[^”]*”|"[^"\n]*"/g, ' ');
  if (!gd && /giovani democratici|\bGD\b/i.test(tutto)) motivi.push('nomina i GD');
  if (/\b(noi|chiediamo|riteniamo|crediamo|proponiamo|auspichiamo)\b/i.test(fuoriCitazioni)) motivi.push('prima persona plurale');
  if (/https?:\/\/|www\./i.test(tutto)) motivi.push('contiene link');
  if (/[{}]|\b(undefined|null|NaN)\b/.test(tutto)) motivi.push('pezzi di codice');
  if (t?.tipo === 'numero' && (!t.dato || String(t.dato).length > 12)) motivi.push('cifra mancante o troppo lunga');
  return motivi;
}
const senzaHashtag = (s: string) => s.replace(/(^|\s)#(\w)/g, '$1$2').replace(/#/g, '');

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

async function pulizia(sb: any) {
  // i post in attesa da troppo tempo scadono (e poi la loro immagine viene cancellata)
  await sb.from('social_uscite').update({ stato: 'scaduta' }).eq('stato', 'da_approvare').lt('created_at', new Date(Date.now() - ATTESA_MAX_ORE * 3600000).toISOString());
  const prima = new Date(Date.now() - 3600000).toISOString();
  const { data } = await sb.from('social_uscite').select('id, r2_key').not('r2_key', 'is', null).is('immagine_cancellata_at', null).not('stato', 'in', '(da_approvare,approvata,rigenera)').lt('created_at', prima).limit(50);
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

type Post = { slot: string; tipo: string; fonti: string[]; titolo: string; g: Grafica; caption: string; fb: string; voto?: number; motivo?: string; ambito?: string; tema?: string };

async function pubblica(sb: any, p: Post, prova: boolean) {
  const attesa = APPROVAZIONE || p.slot === 'manuale';
  const jpg = await grafica(p.g);
  const { key, url } = await caricaR2(jpg, prova ? 'social-prova' : 'social');
  const salvata = p.g.tipo === 'foto' ? { ...p.g, foto: (p.g as any).foto_url || 'foto' } : p.g;
  const riga = { slot: p.slot, tipo: p.tipo, fonti: p.fonti, titolo: p.titolo, didascalia: p.caption, fb: p.fb, image_url: url, r2_key: key, voto: p.voto ?? null, motivo: p.motivo ?? null, ambito: p.ambito ?? null, tema: p.tema ?? null, stato: prova ? 'prova' : attesa ? 'da_approvare' : 'invio', grafica: salvata };
  const { data: ins, error } = await sb.from('social_uscite').insert(riga).select('id').single();
  if (error) throw new Error('social_uscite: ' + error.message);
  if (prova) return { prova: true, id: ins.id, immagine: url, caption: p.caption, fb: p.fb, grafica: salvata };
  if (attesa) {
    await registro(sb, 'partial', `post pronto, in attesa di approvazione (${p.slot}) "${p.titolo}"`, [{ id: ins.id, immagine: url }]);
    return { da_approvare: true, id: ins.id, titolo: p.titolo, immagine: url };
  }
  return invia(sb, ins.id, url, p.caption, p.fb, p.titolo, p.slot, p.voto, p.motivo);
}

// manda a Make (Instagram + Facebook) un post gia' salvato in social_uscite
async function invia(sb: any, id: string, url: string, caption: string, fb: string, titolo: string, slot: string, voto?: number | null, motivo?: string | null) {
  const hook = (Deno.env.get('MAKE_WEBHOOK_URL') || '').trim();
  if (!hook) {
    await sb.from('social_uscite').update({ stato: 'senza_webhook' }).eq('id', id);
    await registro(sb, 'error', `post pronto ma NON pubblicato: manca il secret MAKE_WEBHOOK_URL ("${titolo}")`, [{ id, immagine: url }]);
    return { pubblicato: false, motivo: 'manca MAKE_WEBHOOK_URL', id, immagine: url };
  }
  await sb.from('social_uscite').update({ stato: 'invio' }).eq('id', id);
  let esito = '';
  try {
    const r = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image_url: url, caption, fb_message: fb }), signal: AbortSignal.timeout(30000) });
    esito = `${r.status} ${(await r.text()).slice(0, 100)}`;
    if (!r.ok) throw new Error(esito);
  } catch (e) {
    await sb.from('social_uscite').update({ stato: 'errore', esito: (e as Error).message }).eq('id', id);
    await registro(sb, 'error', `invio a Make non riuscito ("${titolo}"): ${(e as Error).message}`, [{ id }]);
    return { pubblicato: false, errore: (e as Error).message };
  }
  await sb.from('social_uscite').update({ stato: 'pubblicata', esito, pubblicata_at: new Date().toISOString() }).eq('id', id);
  await registro(sb, 'success', `pubblicato (${slot}) "${titolo}"`, [{ id, immagine: url, voto, motivo }]);
  return { pubblicato: true, id, titolo, immagine: url };
}

// i post segnati 'approvata' partono al primo turno utile
async function inviaApprovati(sb: any) {
  const { data } = await sb.from('social_uscite').select('id, slot, titolo, didascalia, fb, image_url, voto, motivo').eq('stato', 'approvata').order('created_at').limit(2);
  const out: unknown[] = [];
  for (const r of data || []) out.push(await invia(sb, r.id, r.image_url, r.didascalia, r.fb, r.titolo, r.slot, r.voto, r.motivo));
  return out;
}

// ridisegna la grafica di un post in attesa (con titolo/foto eventualmente cambiati):
// nuova immagine, poi torna 'da_approvare' con il tempo di attesa che riparte
async function rigenera(sb: any, r: any) {
  const g: any = { ...(r.grafica || {}) };
  if (g.tipo === 'foto') {
    const f = g.foto_url ? await fotoDelSito([{ img: g.foto_url, fonte: '' } as Notizia]) : null;
    if (f) g.foto = f.dataUri; else { g.tipo = 'testo'; delete g.foto; delete g.foto_url; g.fonte = String(g.fonte || '').replace(/ · Foto:.*$/, ''); }
  }
  const { key, url } = await caricaR2(await grafica(g as Grafica), 'social');
  if (r.r2_key) await cancellaR2(r.r2_key).catch(() => false);
  const salvata = g.tipo === 'foto' ? { ...g, foto: g.foto_url || 'foto' } : g;
  await sb.from('social_uscite').update({ image_url: url, r2_key: key, grafica: salvata, stato: 'da_approvare', created_at: new Date().toISOString() }).eq('id', r.id);
  await registro(sb, 'partial', `grafica rigenerata, in attesa di approvazione "${pulisci(g.titolo, 150)}"`, [{ id: r.id, immagine: url }]);
  return { id: r.id, immagine: url, grafica: salvata };
}

const chiusura = (fonte: string, link: string) => ({
  ig: `${fonte ? `\n\nFonte: ${fonte}` : ''}\n\n${LINK_IG}`,
  fb: `${fonte ? `\n\nFonte: ${fonte}` : ''}\n\n👉 Leggi su GD Madonie News: ${link}`,
});

const GIA_USATI = ['pubblicata', 'invio', 'da_approvare', 'approvata', 'rifiutata', 'scaduta', 'rigenera'];
async function giaPubblicate(sb: any) {
  const { data } = await sb.from('social_uscite').select('titolo, fonti, created_at, tema, stato').in('stato', GIA_USATI).gte('created_at', new Date(Date.now() - 4 * 86400000).toISOString()).order('created_at', { ascending: false }).limit(80);
  // temi usciti (o in uscita) nelle ultime 24 ore: un solo post per tema
  const recenti = (data || []).filter((x: any) => ['pubblicata', 'invio', 'da_approvare', 'approvata', 'rigenera'].includes(x.stato) && Date.now() - new Date(x.created_at).getTime() < ORE_TEMA * 3600000);
  return {
    titoli: (data || []).map((x: any) => String(x.titolo || '')) as string[],
    fids: new Set((data || []).flatMap((x: any) => x.fonti || [])),
    temi: recenti.map((x: any) => `${String(x.titolo || '').replace(/\*\*/g, '')}${x.tema ? ` [tema: ${x.tema}]` : ''}`) as string[],
    chiaviTemi: recenti.filter((x: any) => x.tema).map((x: any) => chiavi(x.tema)) as Set<string>[],
  };
}

// Dalle notizie scelte (la prima e' la principale) al post pronto: testo completo degli
// articoli, riassunto, scrittura con controlli, grafica, salvataggio.
async function scrivi(sb: any, scelte: Notizia[], fatto: string, slot: string, o: { prova?: boolean; voto?: number; motivo?: string; gd?: boolean; minimo?: number; ambito?: string; tema?: string } = {}) {
  await Promise.all(scelte.slice(0, 5).map(async (x) => {
    if ((x.testo || '').length < 1500 && x.url) { const t = await testoCompleto(x.url); if (t.length > (x.testo || '').length) x.testo = t; }
  }));
  const materiale = scelte.slice(0, 5).map((x) => `### ${x.luogo} — ${x.fonte}\nTitolo: ${x.titolo}\nTesto: ${x.testo || x.breve}`).join('\n\n');
  if (materiale.length < (o.minimo ?? 500)) {
    await registro(sb, 'partial', `saltata, testo della notizia non disponibile (${slot}): ${pulisci(scelte[0]?.titolo, 150)}`);
    return { saltato: 'testo della notizia non disponibile', fatto };
  }
  const oggiIt = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  // 1) riassunto completo di tutti gli articoli (come l'IA del sito), 2) post scritto da li'
  let sintesi = '';
  try { sintesi = pulisci((await gemini(SINTESI, `OGGI E' ${oggiIt}.\n\nARTICOLI:\n${materiale.slice(0, 30000)}`, 0.3))?.sintesi, 6000); } catch { /* si va avanti con i soli articoli */ }
  let t: any = null, motivi: string[] = [];
  for (const temp of [0.4, 0.6]) {
    // al secondo tentativo l'IA sa cosa correggere
    const correggi = motivi.length ? `\n\nATTENZIONE, il tentativo precedente e' stato scartato: ${motivi.join('; ')}. Correggi: togli ogni numero o data che non compare negli ARTICOLI ORIGINALI.` : '';
    t = await gemini(o.gd ? SCRITTURA_GD : SCRITTURA, `OGGI E' ${oggiIt}.\n\nFATTO: ${fatto}\n\n${sintesi ? `RIASSUNTO COMPLETO DEI FATTI (da tutti gli articoli):\n${sintesi}\n\n` : ''}ARTICOLI ORIGINALI:\n${materiale.slice(0, 30000)}${correggi}`, temp);
    for (const k of ['titolo', 'sotto', 'didascalia', 'tag', 'dato', 'etichetta']) if (t?.[k]) t[k] = senzaHashtag(String(t[k]).trim());
    motivi = controllaTesti(t, o.gd);
    const inventati = numeriInventati(t, materiale);
    if (inventati.length) motivi.push('numeri non presenti nel materiale: ' + inventati.join(', '));
    if (!motivi.length) break;
  }
  // ultimo controllo: il post scritto non deve toccare un argomento vietato
  const vt = vietata([t?.titolo, t?.sotto, t?.didascalia].join(' '), await temiVietati(sb));
  if (vt) {
    await registro(sb, 'partial', `scartata, argomento vietato (${slot}): ${vt.descrizione.slice(0, 120)}`, [{ fatto }]);
    return { saltato: 'argomento vietato: ' + vt.descrizione };
  }
  if (motivi.length) {
    await registro(sb, 'partial', `scartata, testi non validi (${slot}): ${motivi.join('; ')}`, [{ fatto, testi: t }]);
    return { saltato: 'testi non validi: ' + motivi.join('; ') };
  }
  const fonte = [...new Set(scelte.map((x) => x.fonte).filter(Boolean))].slice(0, 3).join(', ');
  const link = (scelte.find((x) => x.fid.startsWith('paesi:')) || scelte.find((x) => x.fid.startsWith('posts:')) || scelte[0]).link;
  // gli asterischi servono solo per il giallo nella grafica: su Instagram e Facebook si vedrebbero
  const did = String(t.didascalia).replace(/\*\*/g, '').trim().replace(/^❗?\s*/, '❗ ');
  const c = chiusura(fonte, link);
  // la fascia ULTIM'ORA solo per l'ultim'ora vera (Simone, 11/12: "falla senza fascia" su un fatto della sera prima)
  const ultimora = slot === 'ultimora';
  const foto = ultimora ? null : await fotoDelSito(scelte);
  const g: Grafica = foto
    ? ({ tipo: 'foto', tag: t.tag, titolo: t.titolo, sotto: t.sotto || '', fonte: `${fonte} · Foto: ${foto.fonte || 'dal sito'}`, foto: foto.dataUri, foto_url: foto.url } as Grafica)
    : t.tipo === 'numero'
    ? { tipo: 'numero', tag: t.tag, dato: t.dato, etichetta: t.etichetta || '', titolo: t.titolo, sotto: t.sotto || '', fonte }
    : { tipo: 'testo', tag: t.tag, titolo: t.titolo, sotto: t.sotto || '', fonte, ultimora };
  return pubblica(sb, { slot, tipo: slot === 'ultimora' ? 'ultimora' : 'notizia', fonti: scelte.map((x) => x.fid), titolo: t.titolo, g, caption: did + c.ig, fb: did + c.fb, voto: o.voto, motivo: o.motivo, ambito: o.ambito || ambitoDa(scelte[0]?.luogo || ''), tema: o.tema }, !!o.prova);
}

async function notizia(sb: any, slot: string, ore: number, sogliaVoto: number, prova: boolean, nazionaliOggi = 0) {
  const gia = await giaPubblicate(sb);
  const kg = gia.titoli.map((t) => chiavi(t.replace(/\*\*/g, '')));
  let l = (await candidate(sb, new Date(Date.now() - ore * 3600000).toISOString())).filter((x) => !gia.fids.has(x.fid) && !kg.some((k) => simili(k, chiavi(x.titolo))));
  if (!l.length) return { saltato: 'nessuna notizia nuova' };
  if (slot === 'ultimora' && gruppoMax(l) < 3) return { saltato: 'nessun fatto ripreso da almeno 3 testate' };
  l = l.slice(0, 300);
  // codici semplici e in ordine (N1, N2...): con codici lunghi l'IA li confonde
  l.forEach((x, i) => { x.id = 'N' + (i + 1); });
  const elenco = l.map((x) => `${x.id} | ${x.luogo} | ${x.fonte} | ${x.ora} | ${x.titolo}${x.breve ? ' — ' + x.breve : ''}`).join('\n');
  const basta = nazionaliOggi >= MAX_NAZIONALI;
  const nota = basta ? `\n\nOGGI SONO GIA' USCITE ${nazionaliOggi} NOTIZIE NAZIONALI (il massimo): proponi solo fatti delle Madonie o della Sicilia.` : '';
  const vietati = await temiVietati(sb);
  const noVietati = vietati.length ? `\n\nARGOMENTI VIETATI (non proporli mai, nemmeno come sviluppo o replica di altri politici):\n${vietati.map((v) => '- ' + v.descrizione).join('\n')}` : '';
  const risp = await gemini(SCELTA, `GIA' PUBBLICATI:\n${gia.titoli.map((t) => '- ' + t.replace(/\*\*/g, '')).join('\n') || '(nessuno)'}\n\nTEMI DELLE ULTIME 24 ORE:\n${gia.temi.map((t) => '- ' + t).join('\n') || '(nessuno)'}${nota}${noVietati}\n\nELENCO:\n${elenco}`, 0.2);
  // L'IA propone fino a 4 fatti con le righe che li raccontano. Il codice conta le
  // testate DIVERSE di ogni fatto e aggiunge un piccolo premio a quelli ripresi da
  // molti giornali (come la prima pagina di Google News); vince il punteggio piu' alto.
  const perId = new Map(l.map((x) => [x.id, x]));
  const fatti = (Array.isArray(risp?.fatti) ? risp.fatti : []).filter((f: any) => f?.fatto).map((f: any) => {
    const righe = [f.id_principale, ...(Array.isArray(f.ids) ? f.ids : [])].map((id: any) => perId.get(String(id))).filter(Boolean) as Notizia[];
    const testate = new Set(righe.map((x) => x.fonte)).size;
    const v = Number(f.voto || 0);
    // ambito: quello indicato dall'IA, altrimenti dalle righe (Madonie > Sicilia > Italia)
    const amb = AMBITI.includes(f.ambito) ? f.ambito : righe.some((x) => x.luogo.startsWith('Madonie')) ? 'Madonie' : righe.some((x) => x.luogo === 'Sicilia') ? 'Sicilia' : 'Italia';
    const tema = pulisci(f.tema, 120);
    // stesso tema di un post delle ultime 24 ore: lo dice l'IA, e per sicurezza si confrontano le parole
    const ripetuto = f.stesso_tema === true || (!!tema && gia.chiaviTemi.some((k) => simili(k, chiavi(tema), 0.4)));
    return { ...f, ambito: amb, tema, ripetuto, testate, voto: v, punti: Math.min(10, v + (testate >= 6 ? 1.5 : testate >= 4 ? 1 : 0)) };
  }).sort((a: any, b: any) => b.punti - a.punti);
  const esclusi = fatti.filter((f: any) => f.ripetuto || (basta && f.ambito === 'Italia'));
  const delicati = fatti.filter((f: any) => f.sensibile);
  const s: any = fatti.find((f: any) => !f.sensibile && !esclusi.includes(f));
  if (delicati.length && (!s || delicati[0].punti > s.punti)) await registro(sb, 'partial', `saltata perche' delicata (${slot}): ${pulisci(delicati[0].fatto, 200)}`, [{ voto: delicati[0].voto, testate: delicati[0].testate, motivo: delicati[0].motivo }]);
  const proposti = fatti.map((f: any) => `${pulisci(f.fatto, 120)} (voto ${f.voto}, ${f.testate} testate, ${f.ambito}${f.ripetuto ? ', tema gia\' uscito' : ''}${basta && f.ambito === 'Italia' ? ', gia\' 3 nazionali oggi' : ''}${f.sensibile ? ', delicato' : ''})`);
  if (!s) return { saltato: delicati.length && delicati.length === fatti.length ? 'solo notizie delicate (cronaca giudiziaria, incidenti)' : esclusi.length ? 'solo temi gia\' usciti o nazionali oltre il limite' : 'l\'IA non ha trovato niente di adatto', proposti };
  // la notizia principale e le altre righe sullo stesso fatto si ritrovano anche
  // confrontando le parole: l'IA a volte sbaglia i codici. Vince la riga che ha piu'
  // parole in comune con il fatto descritto dall'IA (a parita', quella indicata da lei).
  const kf = chiavi(s?.fatto || '');
  const comuni = (a: Set<string>, b: Set<string>) => { let c = 0; for (const w of a) if (b.has(w)) c++; return c; };
  const ids = new Set<string>([s?.id_principale, ...(Array.isArray(s?.ids) ? s.ids : [])].filter(Boolean).map(String));
  let princ: Notizia | undefined, meglio = -1;
  for (const x of l) {
    const pt = comuni(chiavi(x.titolo + ' ' + x.breve), kf) + (x.id === s?.id_principale ? 0.5 : ids.has(x.id) ? 0.25 : 0);
    if (pt > meglio) { meglio = pt; princ = x; }
  }
  if (meglio < 2) princ = undefined;
  const kp = princ ? chiavi(princ.titolo) : new Set<string>();
  const scelte = princ ? [princ, ...l.filter((x) => x !== princ && (comuni(chiavi(x.titolo), kp) >= 3 || (ids.has(x.id) && comuni(chiavi(x.titolo), kp) >= 2 && comuni(chiavi(x.titolo + ' ' + x.breve), kf) >= 2)))].slice(0, 4) : [];
  const voto = Number(s.punti || 0);
  if (!scelte.length) return { saltato: 'l\'IA non ha trovato niente di adatto', voto, proposti };
  if (voto < sogliaVoto) return { saltato: `voto ${voto} sotto la soglia ${sogliaVoto}`, fatto: s.fatto, proposti };
  const res: any = await scrivi(sb, scelte, s.fatto, slot, { prova, voto, motivo: `${pulisci(s.motivo, 300)} (${s.testate} testate)`, ambito: s.ambito, tema: s.tema });
  return { ...res, proposti };
}

// ------------------------- comandi dal pannello Admin -------------------------
// Simone (11/12/2026): "dal sito, dalla sezione admin, prendo qualsiasi notizia io dica
// e posso generare l'immagine e il testo da pubblicare su Instagram e Facebook".

// 'genera': da una notizia qualsiasi del sito (rassegna, News GD, paesi, Sicilia) a un
// post da approvare. Per completezza si aggiungono le altre testate che negli ultimi
// 2 giorni hanno raccontato lo stesso fatto (tranne per i comunicati di GD Madonie).
async function genera(sb: any, fonte: string, id: string) {
  let x: Notizia | null = null, gd = false;
  if (fonte === 'posts') {
    const { data } = await sb.from('posts').select(COL_POST).eq('id', id).maybeSingle();
    if (data) { x = daPost(data); gd = data.source_type === 'gd_madonie'; }
  } else if (fonte === 'paesi') {
    const { data } = await sb.from('comuni_notizie').select(COL_PAESE).eq('id', id).maybeSingle();
    if (data) x = daPaese(data, await nomiComuni(sb));
  } else if (fonte === 'watch') {
    const { data } = await sb.from('sicilia_watch').select(COL_WATCH).eq('id', id).maybeSingle();
    if (data) x = daWatch(data);
  }
  if (!x) throw new Error('Notizia non trovata');
  let scelte: Notizia[] = [x];
  if (!gd) {
    const k = chiavi(x.titolo);
    const altre = (await candidate(sb, new Date(Date.now() - 48 * 3600000).toISOString())).filter((y) => y.fid !== x!.fid && y.fonte !== x!.fonte && simili(k, chiavi(y.titolo), 0.35));
    scelte = [x, ...altre.slice(0, 3)];
  }
  const res: any = await scrivi(sb, scelte, x.titolo, 'manuale', { gd, minimo: 150, motivo: 'scelta dal pannello Admin' });
  if (res?.saltato) throw new Error('Post non preparato: ' + res.saltato);
  return res;
}

// 'modifica': cambia testi e grafica di un post non ancora pubblicato e ridisegna l'immagine
async function modifica(sb: any, b: any) {
  const { data: r } = await sb.from('social_uscite').select('id, grafica, r2_key, stato').eq('id', b.id).maybeSingle();
  if (!r) throw new Error('Post non trovato');
  if (!['da_approvare', 'scaduta', 'rifiutata', 'rigenera'].includes(r.stato)) throw new Error(`Questo post non si può più modificare (stato: ${r.stato})`);
  const g: any = { ...(r.grafica || {}) };
  for (const k of ['titolo', 'sotto', 'tag']) if (typeof b[k] === 'string' && b[k].trim()) g[k] = b[k].trim();
  if (b.senza_foto && g.tipo === 'foto') { g.tipo = 'testo'; delete g.foto; delete g.foto_url; g.fonte = String(g.fonte || '').replace(/ · Foto:.*$/, ''); }
  if (typeof b.foto_url === 'string' && /^https:\/\//.test(b.foto_url)) {
    if (!['testo', 'foto', 'numero'].includes(g.tipo)) throw new Error('Questo tipo di grafica non può avere la foto');
    g.tipo = 'foto'; g.foto_url = b.foto_url; delete g.dato; delete g.etichetta; delete g.ultimora;
    if (!/ · Foto:/.test(g.fonte || '')) g.fonte = `${g.fonte || ''} · Foto: dal sito`;
  }
  const upd: Record<string, unknown> = { grafica: g };
  if (typeof b.titolo === 'string' && b.titolo.trim()) upd.titolo = b.titolo.trim();
  if (typeof b.didascalia === 'string' && b.didascalia.trim()) upd.didascalia = b.didascalia.trim();
  if (typeof b.fb === 'string' && b.fb.trim()) upd.fb = b.fb.trim();
  await sb.from('social_uscite').update(upd).eq('id', r.id);
  return rigenera(sb, { id: r.id, grafica: g, r2_key: r.r2_key });
}

// 'pubblica': manda subito il post a Instagram e Facebook (senza aspettare il turno)
async function pubblicaOra(sb: any, id: string) {
  const { data: r } = await sb.from('social_uscite').select('id, slot, titolo, didascalia, fb, image_url, voto, motivo, stato').eq('id', id).maybeSingle();
  if (!r) throw new Error('Post non trovato');
  if (!['da_approvare', 'approvata'].includes(r.stato)) throw new Error(`Questo post non si può pubblicare (stato: ${r.stato})`);
  if (await nelMese(sb) >= MAX_MESE) throw new Error(`Raggiunto il limite di ${MAX_MESE} pubblicazioni del mese (crediti Make)`);
  const res: any = await invia(sb, r.id, r.image_url, r.didascalia, r.fb, r.titolo, r.slot, r.voto, r.motivo);
  if (!res.pubblicato) throw new Error('Invio non riuscito: ' + (res.errore || res.motivo || 'errore sconosciuto'));
  return res;
}

// 'scarta': il post non esce e la sua immagine viene cancellata
async function scarta(sb: any, id: string) {
  const { data: r } = await sb.from('social_uscite').select('id, r2_key, stato').eq('id', id).maybeSingle();
  if (!r) throw new Error('Post non trovato');
  if (['pubblicata', 'invio'].includes(r.stato)) throw new Error('Il post è già stato pubblicato');
  const via = r.r2_key ? await cancellaR2(r.r2_key).catch(() => false) : false;
  await sb.from('social_uscite').update({ stato: 'rifiutata', ...(via ? { immagine_cancellata_at: new Date().toISOString() } : {}) }).eq('id', r.id);
  return { scartato: true, id: r.id };
}

async function gia(sb: any, fid: string) {
  const { data } = await sb.from('social_uscite').select('id').contains('fonti', [fid]).in('stato', GIA_USATI).limit(1);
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

async function oggi(sb: any, giorno: string) {
  const { data } = await sb.from('social_uscite').select('tipo, created_at, ambito').in('stato', ['pubblicata', 'invio']).gte('created_at', new Date(Date.now() - 20 * 3600000).toISOString());
  const miei = (data || []).filter((x: any) => roma(new Date(x.created_at)).giorno === giorno);
  const notizie = miei.filter((x: any) => x.tipo === 'notizia' || x.tipo === 'ultimora');
  const ultima = notizie.map((x: any) => new Date(x.created_at).getTime()).sort().pop() || 0;
  return { notizie: notizie.length, totale: miei.length, ultima, tipi: miei.map((x: any) => x.tipo), nazionali: notizie.filter((x: any) => x.ambito === 'Italia').length };
}
async function nelMese(sb: any) {
  const d = new Date(); const inizio = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
  const { count } = await sb.from('social_uscite').select('id', { count: 'exact', head: true }).eq('stato', 'pubblicata').gte('created_at', inizio);
  return count || 0;
}

async function turno(sb: any, forza: string | null, prova: boolean) {
  const r = roma();
  const vicino = (m: number) => Math.abs(r.min - m) <= 10;
  // riserva (ora italiana): 10:30, 12:30, 14:30, 16:00, 17:30, 19:00, 21:00
  const RISERVA = [630, 750, 870, 960, 1050, 1140, 1260];
  const slot = forza || (vicino(540) ? 'apertura' : vicino(780) ? 'fissi' : RISERVA.some((m) => vicino(m)) ? 'riserva' : (r.min >= 480 && r.min <= 1320) ? 'ultimora' : null);
  const esiti: Record<string, unknown> = { ora_italiana: `${String(Math.floor(r.min / 60)).padStart(2, '0')}:${String(r.min % 60).padStart(2, '0')}`, slot };
  if (!slot) return { ...esiti, saltato: 'fuori orario (22-8)' };
  if (!prova && !(Deno.env.get('MAKE_WEBHOOK_URL') || '').trim()) {
    if (slot === 'apertura') await registro(sb, 'error', 'niente pubblicato: manca il secret MAKE_WEBHOOK_URL in Supabase');
    return { ...esiti, saltato: 'manca il secret MAKE_WEBHOOK_URL' };
  }
  if (!prova && await nelMese(sb) >= MAX_MESE) { await registro(sb, 'partial', 'fermo: raggiunto il limite mensile di pubblicazioni (crediti Make)'); return { ...esiti, saltato: 'limite mensile' }; }
  // con l'approvazione: finche' c'e' un post in attesa non se ne prepara un altro
  if (!prova && APPROVAZIONE) {
    const { data: att } = await sb.from('social_uscite').select('id').in('stato', ['da_approvare', 'rigenera']).limit(1);
    if (att?.length) return { ...esiti, saltato: 'c\'e\' gia\' un post in attesa di approvazione' };
  }
  const st = await oggi(sb, r.giorno);

  if (slot === 'fissi' || (slot === 'riserva' && r.min >= 900)) {
    if (r.sett === 'Mon' || (forza === 'fissi' && prova)) esiti.termometro = await termometro(sb, prova);
    if (r.sett === 'Tue' || (forza === 'fissi' && prova)) esiti.sondaggio = await sondaggio(sb, prova);
    if (slot === 'fissi') return esiti;
  }
  if (vicino(1140) || forza === 'ars') {
    esiti.ars = await leggeArs(sb, r.giorno, prova);
    if ((esiti.ars as any)?.pubblicato || (esiti.ars as any)?.da_approvare) return esiti;
  }

  // fino a 8 post al giorno (contando anche termometro, sondaggio e ARS), tutti i giorni,
  // con almeno 80 minuti tra una notizia e l'altra
  const minuti = (Date.now() - st.ultima) / 60000;
  if (!prova) {
    if (st.totale >= MAX_POST) return { ...esiti, saltato: `gia' ${MAX_POST} post oggi` };
    if (slot !== 'apertura' && st.ultima && minuti < PAUSA_MIN) return { ...esiti, saltato: `meno di ${PAUSA_MIN} minuti dall'ultimo post` };
  }
  esiti.nazionali_oggi = st.nazionali;
  if (slot === 'apertura') esiti.notizia = await notizia(sb, 'apertura', 14, 4, prova, st.nazionali);
  else if (slot === 'riserva') esiti.notizia = await notizia(sb, 'riserva', 6, 7, prova, st.nazionali);
  else if (slot === 'ultimora') esiti.notizia = await notizia(sb, 'ultimora', 2, 9, prova, st.nazionali);
  return esiti;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const cron = (Deno.env.get('CRON_SECRET') || '').trim();
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  let ok = !!token && !!cron && token === cron;
  let admin = false;
  if (!ok && token) {
    const { data: u } = await sb.auth.getUser(token);
    if (u?.user) { const { data: p } = await sb.from('profiles').select('role').eq('id', u.user.id).single(); ok = admin = p?.role === 'admin'; }
  }
  if (!ok) return json({ error: 'Non autorizzato' }, 403);
  let body: any = {};
  try { body = await req.json(); } catch { /* */ }
  try {
    // comandi del pannello Admin (solo con l'accesso di un admin del sito)
    if (body?.azione) {
      if (!admin) return json({ error: 'Solo per gli admin del sito' }, 403);
      if (body.azione === 'genera') return json(await genera(sb, String(body.fonte || ''), String(body.id || '')));
      if (body.azione === 'modifica') return json(await modifica(sb, body));
      if (body.azione === 'pubblica') return json(await pubblicaOra(sb, String(body.id || '')));
      if (body.azione === 'scarta') return json(await scarta(sb, String(body.id || '')));
      return json({ error: 'Comando sconosciuto' }, 400);
    }
    if (body?.memoria) return json(await memoriaR2());
    if (body?.grafica) {
      const { key, url } = await caricaR2(await grafica(body.grafica), 'social-prova');
      await sb.from('social_uscite').insert({ slot: 'prova', tipo: 'grafica', fonti: [], titolo: String(body.grafica.titolo || ''), image_url: url, r2_key: key, stato: 'prova', grafica: body.grafica });
      return json({ immagine: url });
    }
    const cancellate = await pulizia(sb).catch(() => 0);
    // 1) i post approvati partono subito
    const inviati = await inviaApprovati(sb).catch((e) => [{ errore: (e as Error).message }]);
    if (!body?.prova) {
      // 2) un post in attesa da ridisegnare (stato 'rigenera')
      const { data: rig } = await sb.from('social_uscite').select('id, grafica, r2_key').eq('stato', 'rigenera').limit(1);
      if (rig?.length) return json({ rigenerata: await rigenera(sb, rig[0]), inviati, immagini_cancellate: cancellate });
      // 3) richiesta di anteprima (riga 'richiesta' in social_uscite): prepara subito un post da approvare
      const { data: rich } = await sb.from('social_uscite').select('id').eq('stato', 'richiesta').limit(1);
      if (rich?.length) {
        await sb.from('social_uscite').update({ stato: 'richiesta_fatta' }).eq('id', rich[0].id);
        return json({ anteprima: await notizia(sb, 'riserva', 14, 0, false), inviati, immagini_cancellate: cancellate });
      }
    }
    const out = await turno(sb, body?.forza || null, !!body?.prova);
    return json({ ...out, inviati, immagini_cancellate: cancellate });
  } catch (e) {
    await registro(sb, 'error', 'errore: ' + (e as Error).message);
    return json({ error: (e as Error).message }, 500);
  }
});
