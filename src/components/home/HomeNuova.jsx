import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, isToday, isYesterday } from 'date-fns';
import { it } from 'date-fns/locale';
import { supabase } from '@/lib/supabaseClient';
import { linkNotizia } from '@/lib/paesiLink';
import { fmtData, linkLegge, titoloLegge } from '@/lib/ars';
import { fmtDate, metaSource, postLink } from '@/components/redesign/Cards';

const num = (n) => String(n).replace('.', ',');
const quando = (d) => {
  const g = new Date(d);
  return isToday(g) ? 'Oggi' : isYesterday(g) ? 'Ieri' : format(g, 'd MMMM', { locale: it });
};

export function usePaesiHome() {
  return useQuery({
    queryKey: ['home-paesi'],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const [c, n] = await Promise.all([
      supabase.from('comuni').select('slug, nome').eq('attivo', true).order('nome'),
      supabase.from('comuni_notizie').select('id, comune_slug, titolo, tema, fonte_nome, published_date').eq('stato', 'pubblicata').lte('published_date', new Date().toISOString()).order('published_date', { ascending: false }).limit(40)]);
      if (c.error || n.error) throw c.error || n.error;
      const nomi = new Map((c.data || []).map((x) => [x.slug, x.nome]));
      // Al massimo due notizie per paese: cosi' in home si vedono piu' paesi.
      const viste = new Map();
      const notizie = (n.data || []).filter((x) => {
        const k = viste.get(x.comune_slug) || 0;
        if (!nomi.has(x.comune_slug) || k >= 2) return false;
        viste.set(x.comune_slug, k + 1);
        return true;
      }).map((x) => ({ ...x, paese: nomi.get(x.comune_slug) }));
      return { comuni: c.data || [], notizie };
    }
  });
}

export function ScegliPaese({ comuni }) {
  if (!comuni?.length) return null;
  return (
    <nav className="hn-paesi" aria-label="Scegli il tuo paese">
      {comuni.map((c) => <Link key={c.slug} to={`/paesi/${c.slug}`}>{c.nome}</Link>)}
    </nav>);
}

export function DaiPaesi({ notizie }) {
  if (!notizie?.length) return null;
  const [prima, ...altre] = notizie.slice(0, 6);
  return (
    <div>
      <div className="section-head-row">
        <div><span className="section-kicker">Paese per paese</span><h2 className="section-title"><Link to="/paesi">DALLE MADONIE</Link></h2></div>
      </div>
      <div className="hn-notizie">
        {[prima, ...altre].map((n, i) =>
        <Link key={n.id} to={linkNotizia(n.comune_slug, n)} className={`hn-riga${i === 0 ? ' prima' : ''}`}>
            <span className="hn-paese">{n.paese}</span>
            <h3>{n.titolo}</h3>
            <span className="hn-meta">{quando(n.published_date)}{n.fonte_nome ? ` · ${n.fonte_nome}` : ''}</span>
          </Link>
        )}
      </div>
      <Link to="/paesi" className="hn-tutte">Tutte le notizie dai paesi →</Link>
    </div>);
}

export function PoliticaInBreve() {
  const { data } = useQuery({
    queryKey: ['home-termometro-ars'],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const [t, l] = await Promise.all([
      supabase.from('termometro_stime').select('settimana, coalizioni:dati->coalizioni').eq('ambito', 'sicilia').eq('stato', 'pubblicata').order('settimana', { ascending: false }).limit(1),
      supabase.from('ars_leggi').select('id, titolo, titolo_breve, data, favorevoli, contrari, extra').eq('approvata', true).is('unita_a', null).order('data', { ascending: false }).limit(1)]);
      if (t.error) console.error('[supabase] home termometro', t.error);
      if (l.error) console.error('[supabase] home ars', l.error);
      return { stima: t.data?.[0] || null, legge: l.data?.[0] || null };
    }
  });
  const grandi = (data?.stima?.coalizioni || []).filter((c) => c.principale);
  const legge = data?.legge;
  if (grandi.length !== 2 && !legge) return null;
  const [a, b] = [...grandi].sort((x, y) => y.valore - x.valore);
  const pari = a && b && a.valore - b.valore <= Math.max(a.forbice || 0, b.forbice || 0);
  return (
    <div>
      <div className="section-head-row">
        <div><span className="section-kicker">La Sicilia che decide</span><h2 className="section-title">REGIONE IN BREVE</h2></div>
      </div>
      <div className="hn-due">
        {a && b &&
        <Link to="/sondaggi?scheda=termometro" className="hn-box">
            <span className="hn-paese">Termometro Sicilia</span>
            <h3>Regionali 2027: {pari ? 'testa a testa' : `${a.nome} avanti`}</h3>
            {[a, b].map((c) =>
          <div className="hn-barra" key={c.nome}>
                <div><span>{c.nome}</span><b>{num(c.valore)}%</b></div>
                <span><i style={{ width: `${c.valore / 60 * 100}%`, background: /destra/i.test(c.nome) ? '#2F5BD8' : '#D7263D' }} /></span>
              </div>
          )}
            <span className="hn-meta">Stima GD Madonie News, non è un sondaggio</span>
          </Link>}
        {legge &&
        <Link to={linkLegge(legge.id)} className="hn-box">
            <span className="hn-paese">Ultima legge all'ARS</span>
            <h3>{titoloLegge(legge)}</h3>
            <span className="hn-meta">Approvata il {fmtData(legge.data)}{legge.favorevoli != null ? ` · ${legge.favorevoli} sì, ${legge.contrari ?? 0} no` : ''}</span>
          </Link>}
      </div>
    </div>);
}

export function ItaliaBreve({ posts, siteContent }) {
  if (!posts.length) return null;
  return (
    <div>
      <div className="section-head-row">
        <div><span className="section-kicker">Dalla rassegna stampa</span><h2 className="section-title"><Link to="/rassegna-stampa/nazionale">ITALIA</Link></h2></div>
      </div>
      <div className="hn-notizie">
        {posts.map((p) =>
        <Link key={p.id} to={postLink(p)} className="hn-riga">
            <h3>{p.title}</h3>
            <span className="hn-meta">{metaSource(p, siteContent)} · {fmtDate(p.published_date)}</span>
          </Link>
        )}
      </div>
    </div>);
}
