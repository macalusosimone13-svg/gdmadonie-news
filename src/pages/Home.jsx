import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { sb44 } from '@/api/supabaseEntities';
import PullToRefresh from '@/components/PullToRefresh';
import { useSiteContent } from '@/lib/useSiteContent';
import { sized, fallbackTo } from '@/lib/imgSize';
import { linkNotizia } from '@/lib/paesiLink';
import { fmtDate, metaSource, postImg, postLink } from '@/components/redesign/Cards';
import { Newsletter, FollowStats } from '@/components/redesign/SideBoxes';
import { PoliticaInBreve, usePaesiHome } from '@/components/home/HomeNuova';

// Feed: lo slogan resta in alto, poi foto grandi, schede da scorrere e miniature.
const Foto = ({ src, larga = 640 }) => <img src={sized(src, larga)} onError={fallbackTo(src)} alt="" loading="lazy" decoding="async" />;

const Testa = ({ titolo, to, tutte }) =>
<div className="hf-testa">
    <h2>{titolo}</h2>
    {to && <Link to={to}>{tutte || 'Vedi tutto'} →</Link>}
  </div>;

const TOPICS = 'SPOPOLAMENTO · SANITÀ · TRASPORTI · LAVORO · SCUOLA · AREE INTERNE · DIRITTI · AMBIENTE ·';

// Una notizia per paese, le quattro piu' recenti.
const unaPerPaese = (notizie = []) => notizie.filter((n, i) => notizie.findIndex((x) => x.comune_slug === n.comune_slug) === i).slice(0, 4);
const senzaPaese = (n) => n.titolo.replace(new RegExp(`^${n.paese}\\s*[:,]\\s*`, 'i'), '').replace(/^./, (c) => c.toUpperCase());

// Foto a tutta larghezza con il titolo sopra, poi le altre con la miniatura.
function BloccoFoto({ titolo, to, posts, siteContent }) {
  const grande = posts.find((p) => postImg(p));
  if (!grande) return null;
  const altre = posts.filter((p) => p !== grande && postImg(p)).slice(0, 4);
  return (
    <div className="hf-sezione">
      <div className="wrap"><Testa titolo={titolo} to={to} /></div>
      <Link to={postLink(grande)} className="hf-copertina">
        <Foto src={postImg(grande)} larga={1000} />
        <div><span className="hf-etichetta">{metaSource(grande, siteContent)}</span><h3>{grande.title}</h3><small>{fmtDate(grande.published_date)}</small></div>
      </Link>
      <div className="wrap hf-righe">
        {altre.map((p) =>
        <Link key={p.id} to={postLink(p)}>
            <div><h3>{p.title}</h3><small>{metaSource(p, siteContent)} · {fmtDate(p.published_date)}</small></div>
            <Foto src={postImg(p)} larga={240} />
          </Link>)}
      </div>
    </div>);
}

export default function Home() {
  const { data: siteContent } = useSiteContent();
  const paesi = usePaesiHome();
  const { data: post, isLoading, refetch } = useQuery({
    queryKey: ['home-feed'],
    staleTime: 3 * 60 * 1000,
    queryFn: async () => {
      const q = (category, n) => sb44.entities.Post.filter({ status: 'published', category }, '-published_date', n);
      // source_type fa usare l'indice: senza, la ricerca scorre tutta la rassegna e puo' scadere.
      const [eventi, comunicati, sicilia, italia] = await Promise.all([
      sb44.entities.Event.filter({ date: { $gte: new Date().toISOString() } }, 'date', 3),
      sb44.entities.Post.filter({ status: 'published', source_type: 'gd_madonie', category: 'comunicato' }, '-published_date', 20),
      q('politica_regionale', 15), q('politica_nazionale', 15)]);
      return { eventi: (eventi || []).filter((e) => e.status !== 'draft').map((e) => ({ ...e, _type: 'event' })), comunicati: comunicati || [], sicilia: sicilia || [], italia: italia || [] };
    }
  });
  // Solo articoli e video del circolo: le rubriche hanno copertine di solo testo.
  const nostri = (post?.comunicati || []).slice(0, 8);

  return (
    <PullToRefresh onRefresh={async () => { await Promise.all([refetch(), paesi.refetch()]); }}>
      <div>
        <section className="hero hf-hero">
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-inner">
            <span className="kicker">L'informazione dei Giovani Democratici delle Madonie</span>
            <h1>LE MADONIE<br /><span className="accent">NON SI</span><br />RACCONTANO<br />DA SOLE</h1>
          </div>
        </section>
        <div className="marquee"><div className="marquee-track">{[0, 1, 2, 3].map((i) => <span key={i} aria-hidden={i > 0 || undefined}>{TOPICS}{'\u00a0'}</span>)}</div></div>

        <div className="hf-sezione">
          <div className="wrap"><Testa titolo="GD Madonie" to="/gd-madonie" /></div>
          {isLoading ? <div className="wrap"><div className="skel" style={{ height: 380 }} /></div> :
          <div className="hf-scorri">
              {(post?.eventi || []).map((e) =>
            <Link key={`e-${e.id}`} to={postLink(e)} className="hf-scheda">
                  <span className="hf-riquadro">{e.image_url ? <Foto src={e.image_url} /> : <b>{fmtDate(e.date)}</b>}</span>
                  <h3>{e.title}</h3>
                  <small>Evento · {fmtDate(e.date)}</small>
                </Link>)}
              {nostri.map((p) =>
            <Link key={p.id} to={postLink(p)} className="hf-scheda">
                  <span className="hf-riquadro">{postImg(p) ? <Foto src={postImg(p)} /> : <b>{p.title}</b>}{p.media_type === 'video' && <i aria-label="Video">▶</i>}</span>
                  <h3>{p.title}</h3>
                  <small>{fmtDate(p.published_date)}</small>
                </Link>)}
            </div>}
        </div>

        <div className="hf-fascia azzurra"><div className="wrap">
          <Testa titolo="Dalle Madonie" />
          <div className="hf-paesi">
            {unaPerPaese(paesi.data?.notizie).map((n) =>
            <Link key={n.id} to={linkNotizia(n.comune_slug, n)}><b>{n.paese}</b><h3>{senzaPaese(n)}</h3></Link>)}
          </div>
          <Link to="/paesi" className="hf-tutti">Cerca il tuo paese →</Link>
        </div></div>

        <BloccoFoto titolo="Sicilia" to="/rassegna-stampa/regionale" posts={post?.sicilia || []} siteContent={siteContent} />

        <div className="hf-fascia calda hf-regione"><div className="wrap"><PoliticaInBreve /></div></div>

        <BloccoFoto titolo="Italia" to="/rassegna-stampa/nazionale" posts={post?.italia || []} siteContent={siteContent} />

        <div className="hf-fascia azzurra ultima"><div className="wrap hf-seguici"><Newsletter /><FollowStats /></div></div>

        <section className="cta-final" id="partecipa">
          <h2>PARTECIPA</h2>
          <p>Segnala una notizia, proponi un'inchiesta o entra nei Giovani Democratici delle Madonie.</p>
          <Link to="/partecipa" className="btn-pill">Scrivici</Link>
        </section>
      </div>
    </PullToRefresh>);
}
