import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogFooter, AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel } from '@/components/ui/alert-dialog';
import { Loader2, Send, RefreshCw, Trash2, Sparkles, Search, ImageOff, ImageIcon, Check } from 'lucide-react';
import { format } from 'date-fns';
import { it } from 'date-fns/locale';

// Sezione "Post Instagram e Facebook" (Simone, 11/12/2026): da qualsiasi notizia del sito
// si prepara un post per @news.gdmadonie e la pagina Facebook news.gdmadonie, si
// controllano grafica e testi, si corregge e si pubblica. Qui si approvano anche i post
// preparati in automatico. Tutto passa dalla function Supabase "social-news" (comandi
// 'genera', 'modifica', 'pubblica', 'scarta'), che accetta solo gli admin del sito.

const PILL_PRIMARY = "inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-full bg-[#2F5BD8] text-white font-extrabold text-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors hover:bg-[#2A4FC0]";
const PILL_SECONDARY = "inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-full border-[1.5px] border-[#0F1B3A] text-[#0F1B3A] bg-white font-extrabold text-sm disabled:opacity-40 disabled:cursor-not-allowed transition-colors hover:bg-[#F4F7FE]";
const PILL_AI = "inline-flex items-center justify-center gap-2 text-sm font-bold text-[#2F5BD8] bg-[#F4F7FE] border border-[#2F5BD8]/35 rounded-full px-4 py-2 min-h-[40px] disabled:opacity-60 transition-colors hover:bg-[#EAF0FD]";
const PILL_DANGER = "inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-full border-[1.5px] border-red-600 text-red-700 bg-white font-extrabold text-sm disabled:opacity-40 hover:bg-red-50";

async function comando(body) {
  const { data, error } = await supabase.functions.invoke('social-news', { body });
  if (error) {
    let msg = error.message || 'Operazione non riuscita';
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

const quando = (d) => { try { return format(new Date(d), "d MMM 'alle' HH:mm", { locale: it }); } catch { return ''; } };

const TIPI = [
  { id: 'tutte', label: 'Tutte' },
  { id: 'gd', label: 'News GD' },
  { id: 'rassegna', label: 'Rassegna stampa' },
  { id: 'paesi', label: 'Paesi' },
  { id: 'sicilia', label: 'Sicilia' },
];

async function cercaNotizie(q, tipo) {
  const like = q.trim() ? `%${q.trim()}%` : null;
  const lavori = [];
  if (['tutte', 'gd', 'rassegna'].includes(tipo)) {
    let qy = supabase.from('posts').select('id, title, source_name, source_type, published_date, image_url').eq('status', 'published').order('published_date', { ascending: false }).limit(40);
    if (tipo === 'gd') qy = qy.eq('source_type', 'gd_madonie');
    if (tipo === 'rassegna') qy = qy.eq('source_type', 'rassegna');
    if (like) qy = qy.ilike('title', like);
    lavori.push(qy.then(({ data }) => (data || []).map((x) => ({ fonte: 'posts', id: x.id, titolo: x.title, testata: x.source_type === 'gd_madonie' ? 'GD Madonie' : x.source_name, tipo: x.source_type === 'gd_madonie' ? 'News GD' : 'Rassegna', data: x.published_date, img: x.image_url }))));
  }
  if (['tutte', 'paesi'].includes(tipo)) {
    let qy = supabase.from('comuni_notizie').select('id, titolo, fonte_nome, comune_slug, published_date, image_url').eq('stato', 'pubblicata').order('published_date', { ascending: false }).limit(30);
    if (like) qy = qy.ilike('titolo', like);
    lavori.push(qy.then(({ data }) => (data || []).map((x) => ({ fonte: 'paesi', id: x.id, titolo: x.titolo, testata: x.fonte_nome, tipo: 'Paesi', data: x.published_date, img: x.image_url }))));
  }
  if (['tutte', 'sicilia'].includes(tipo)) {
    let qy = supabase.from('sicilia_watch').select('id, title, source_name, published_date, image_url').order('published_date', { ascending: false }).limit(30);
    if (like) qy = qy.ilike('title', like);
    lavori.push(qy.then(({ data }) => (data || []).map((x) => ({ fonte: 'watch', id: x.id, titolo: x.title, testata: x.source_name, tipo: 'Sicilia', data: x.published_date, img: x.image_url }))));
  }
  const tutte = (await Promise.all(lavori)).flat();
  return tutte.sort((a, b) => new Date(b.data) - new Date(a.data)).slice(0, 60);
}

// Un post in attesa: anteprima, testi modificabili, pubblica / aggiorna / scarta
function PostInAttesa({ post, onCambio }) {
  const g = post.grafica || {};
  const [titolo, setTitolo] = useState(g.titolo || post.titolo || '');
  const [sotto, setSotto] = useState(g.sotto || '');
  const [did, setDid] = useState(post.didascalia || '');
  const [fb, setFb] = useState(post.fb || '');
  const [foto, setFoto] = useState('');
  const [lavoro, setLavoro] = useState('');
  const [errore, setErrore] = useState('');
  const [conferma, setConferma] = useState(null);
  const modificato = titolo !== (g.titolo || post.titolo || '') || sotto !== (g.sotto || '') || did !== (post.didascalia || '') || fb !== (post.fb || '');
  const inPreparazione = post.stato === 'rigenera';
  const conGrafica = ['testo', 'foto', 'numero'].includes(g.tipo);

  const esegui = async (nome, fn) => {
    setLavoro(nome); setErrore('');
    try { await fn(); onCambio(); } catch (e) { setErrore(e.message); }
    setLavoro('');
  };
  const salva = (extra = {}) => comando({ azione: 'modifica', id: post.id, titolo, sotto, didascalia: did, fb, ...extra });
  const pubblica = () => esegui('pubblica', async () => {
    if (modificato) await salva();
    await comando({ azione: 'pubblica', id: post.id });
  });

  return (
    <div className="rounded-2xl border border-[#0F1B3A]/15 bg-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#0F1B3A]/70">
        <span className="rounded-full bg-[#FFF4CC] text-[#7A5B00] px-3 py-1">{inPreparazione ? 'Grafica in preparazione' : 'In attesa del tuo ok'}</span>
        <span>{post.slot === 'manuale' ? 'Scelto da te' : 'Preparato in automatico'} · {quando(post.created_at)}</span>
        {post.motivo && post.slot !== 'manuale' && <span className="font-normal">· {post.motivo}</span>}
      </div>
      <div className="grid gap-5 md:grid-cols-[minmax(0,340px)_1fr]">
        <div>
          {post.image_url
            ? <img src={`${post.image_url}?v=${encodeURIComponent(post.created_at)}`} alt="Anteprima del post" className="w-full rounded-xl border border-[#0F1B3A]/10" />
            : <div className="aspect-[4/5] rounded-xl bg-[#F4F7FE] grid place-items-center text-sm text-[#0F1B3A]/60">Nessuna immagine</div>}
          {conGrafica && !inPreparazione && (
            <div className="mt-3 space-y-2">
              {g.tipo === 'foto' && <button type="button" className={PILL_AI} disabled={!!lavoro} onClick={() => esegui('nofoto', () => salva({ senza_foto: true }))}>{lavoro === 'nofoto' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageOff className="w-4 h-4" />}Togli la foto</button>}
              <div className="flex gap-2">
                <Input value={foto} onChange={(e) => setFoto(e.target.value)} placeholder="Indirizzo di un'altra foto (dal sito)" className="text-sm" />
                <button type="button" className={PILL_AI} disabled={!!lavoro || !/^https:\/\//.test(foto)} onClick={() => esegui('foto', async () => { await salva({ foto_url: foto }); setFoto(''); })}>{lavoro === 'foto' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}Usa</button>
              </div>
            </div>
          )}
        </div>
        <div className="space-y-3">
          {conGrafica && <>
            <label className="block text-sm font-bold text-[#0F1B3A]">Titolo nella grafica
              <span className="block text-xs font-normal text-[#0F1B3A]/60">Le parole tra **due asterischi** escono in giallo.</span>
              <Textarea value={titolo} onChange={(e) => setTitolo(e.target.value)} rows={2} className="mt-1" disabled={inPreparazione} />
            </label>
            <label className="block text-sm font-bold text-[#0F1B3A]">Sottotitolo nella grafica
              <Textarea value={sotto} onChange={(e) => setSotto(e.target.value)} rows={2} className="mt-1" disabled={inPreparazione} />
            </label>
          </>}
          <label className="block text-sm font-bold text-[#0F1B3A]">Testo per Instagram
            <Textarea value={did} onChange={(e) => setDid(e.target.value)} rows={8} className="mt-1" disabled={inPreparazione} />
          </label>
          <label className="block text-sm font-bold text-[#0F1B3A]">Testo per Facebook
            <span className="block text-xs font-normal text-[#0F1B3A]/60">Come Instagram, ma con il link diretto alla notizia sul sito.</span>
            <Textarea value={fb} onChange={(e) => setFb(e.target.value)} rows={5} className="mt-1" disabled={inPreparazione} />
          </label>
        </div>
      </div>
      {errore && <p className="text-sm font-bold text-red-700">{errore}</p>}
      {inPreparazione
        ? <p className="text-sm text-[#0F1B3A]/70">La nuova grafica si prepara al prossimo turno automatico. Premi "Aggiorna" tra poco.</p>
        : <div className="flex flex-wrap gap-2">
            <button type="button" className={PILL_PRIMARY} disabled={!!lavoro} onClick={() => setConferma('pubblica')}>{lavoro === 'pubblica' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}Pubblica ora su Instagram e Facebook</button>
            <button type="button" className={PILL_SECONDARY} disabled={!!lavoro || !modificato} onClick={() => esegui('salva', () => salva())}>{lavoro === 'salva' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}Salva le modifiche e rifai la grafica</button>
            <button type="button" className={PILL_DANGER} disabled={!!lavoro} onClick={() => setConferma('scarta')}>{lavoro === 'scarta' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}Scarta</button>
          </div>}
      <AlertDialog open={!!conferma} onOpenChange={(o) => !o && setConferma(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{conferma === 'pubblica' ? 'Pubblicare adesso?' : 'Scartare questo post?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {conferma === 'pubblica'
                ? `Il post esce subito su @news.gdmadonie e sulla pagina Facebook news.gdmadonie${modificato ? ', con le modifiche che hai fatto' : ''}.`
                : 'Il post non verrà pubblicato e la sua immagine verrà cancellata.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const c = conferma; setConferma(null); if (c === 'pubblica') pubblica(); else esegui('scarta', () => comando({ azione: 'scarta', id: post.id })); }}>
              {conferma === 'pubblica' ? 'Pubblica' : 'Scarta'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function SocialPanel() {
  const [attesa, setAttesa] = useState([]);
  const [usciti, setUsciti] = useState([]);
  const [caricando, setCaricando] = useState(true);
  const [q, setQ] = useState('');
  const [tipo, setTipo] = useState('tutte');
  const [notizie, setNotizie] = useState([]);
  const [cercando, setCercando] = useState(false);
  const [generando, setGenerando] = useState(null);
  const [esito, setEsito] = useState(null);

  const carica = async () => {
    setCaricando(true);
    const [a, u] = await Promise.all([
      supabase.from('social_uscite').select('id, created_at, slot, stato, titolo, didascalia, fb, image_url, grafica, voto, motivo').in('stato', ['da_approvare', 'rigenera']).order('created_at', { ascending: false }).limit(10),
      supabase.from('social_uscite').select('id, created_at, pubblicata_at, slot, stato, titolo, image_url, esito').in('stato', ['pubblicata', 'invio', 'errore']).order('created_at', { ascending: false }).limit(8),
    ]);
    setAttesa(a.data || []); setUsciti(u.data || []);
    setCaricando(false);
  };
  const cerca = async () => {
    setCercando(true);
    try { setNotizie(await cercaNotizie(q, tipo)); } catch { setNotizie([]); }
    setCercando(false);
  };
  useEffect(() => { carica(); }, []);
  useEffect(() => { cerca(); }, [tipo]);

  const genera = async (n) => {
    setGenerando(n.fonte + n.id); setEsito(null);
    try {
      await comando({ azione: 'genera', fonte: n.fonte, id: n.id });
      setEsito({ ok: true, testo: 'Post pronto: lo trovi qui sopra, in "Da approvare".' });
      await carica();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { setEsito({ ok: false, testo: e.message }); }
    setGenerando(null);
  };

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg font-black text-[#0F1B3A]">Da approvare</h3>
          <button type="button" className={PILL_AI} onClick={carica} disabled={caricando}>{caricando ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}Aggiorna</button>
        </div>
        {!caricando && !attesa.length && <p className="text-sm text-[#0F1B3A]/70">Nessun post in attesa. Quelli preparati in automatico compaiono qui; puoi anche crearne uno da una notizia qui sotto.</p>}
        {attesa.map((p) => <PostInAttesa key={p.id + p.created_at} post={p} onCambio={carica} />)}
      </section>

      <section className="space-y-4">
        <h3 className="text-lg font-black text-[#0F1B3A]">Crea un post da una notizia del sito</h3>
        <p className="text-sm text-[#0F1B3A]/70">Scegli una notizia qualsiasi: l'IA prepara grafica e testi (ci vuole fino a un minuto), poi li controlli e pubblichi da qui sopra.</p>
        <div className="flex flex-wrap gap-2">
          {TIPI.map((t) => <button key={t.id} type="button" onClick={() => setTipo(t.id)} className={`rounded-full px-4 py-2 text-sm font-bold border ${tipo === t.id ? 'bg-[#0F1B3A] text-white border-[#0F1B3A]' : 'bg-white text-[#0F1B3A] border-[#0F1B3A]/25'}`}>{t.label}</button>)}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); cerca(); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cerca per parola del titolo (es. Gangi, ospedale, Schifani)" />
          <button type="submit" className={PILL_SECONDARY} disabled={cercando}>{cercando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}Cerca</button>
        </form>
        {esito && <p className={`text-sm font-bold ${esito.ok ? 'text-green-700' : 'text-red-700'}`}>{esito.testo}</p>}
        <div className="divide-y divide-[#0F1B3A]/10 rounded-2xl border border-[#0F1B3A]/15 bg-white">
          {!cercando && !notizie.length && <p className="p-4 text-sm text-[#0F1B3A]/70">Nessuna notizia trovata.</p>}
          {notizie.map((n) => (
            <div key={n.fonte + n.id} className="flex items-center gap-3 p-3">
              {n.img ? <img src={n.img} alt="" className="w-16 h-12 object-cover rounded-lg shrink-0" loading="lazy" /> : <div className="w-16 h-12 rounded-lg bg-[#F4F7FE] shrink-0" />}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-[#0F1B3A] line-clamp-2">{n.titolo}</p>
                <p className="text-xs text-[#0F1B3A]/60">{n.tipo} · {n.testata} · {quando(n.data)}</p>
              </div>
              <button type="button" className={PILL_AI} disabled={!!generando} onClick={() => genera(n)}>
                {generando === n.fonte + n.id ? <><Loader2 className="w-4 h-4 animate-spin" />Preparo…</> : <><Sparkles className="w-4 h-4" />Crea post</>}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-lg font-black text-[#0F1B3A]">Ultimi usciti</h3>
        {!usciti.length && <p className="text-sm text-[#0F1B3A]/70">Ancora nessuno.</p>}
        <div className="divide-y divide-[#0F1B3A]/10 rounded-2xl border border-[#0F1B3A]/15 bg-white">
          {usciti.map((u) => (
            <div key={u.id} className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-[#0F1B3A] line-clamp-2">{String(u.titolo || '').replace(/\*\*/g, '')}</p>
                <p className="text-xs text-[#0F1B3A]/60">{u.stato === 'pubblicata' ? `Pubblicato ${quando(u.pubblicata_at || u.created_at)}` : u.stato === 'invio' ? 'In invio…' : `Errore: ${u.esito || 'invio non riuscito'}`}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
