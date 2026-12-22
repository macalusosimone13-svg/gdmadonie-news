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

// Proposta 4: lo slogan resta in alto, poi foto grandi, schede da scorrere e miniature.
const Foto = ({ src, larga = 640 }) => <img src={sized(src, larga)} onError={fallbackTo(src)} alt="" loading="lazy" decoding="async" />;

const Testa = ({ titolo, to, tutte }) =>
<div className="hf-testa">
    <h2>{titolo}</h2>
    {to && <Link to={to}>{tutte || 'Vedi tutto'} →</Link>}
  </div>;

// Le notizie dei paesi che scorrono, al posto della scritta con i temi.
function Striscia({ notizie }) {
  if (!notizie?.length) return <div className="hf-striscia" />;
  const giro = notizie.slice(0, 8);
  return (
    <div className="hf-striscia">
      <b><i aria-hidden="true" />Dai paesi</b>
      <div className="hf-corsa"><div>
        {[0, 1].map((k) => giro.map((n) =>
        <Link key={`${k}-${n.id}`} to={linkNotizia(n.comune_slug, n)} aria-hidden={k === 1 || undefined} tabIndex={k === 1 ? -1 : undefined}>{n.titolo}</Link>))}
      </div></div>
    </div>);
}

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

export default function HomeIdea4() {
  const { data: siteContent } = useSiteContent();
  const paesi = usePaesiHome();
  const { data: post, isLoading, refetch } = useQuery({
    queryKey: ['home-idea4'],
    staleTime: 3 * 60 * 1000,
    queryFn: async () => {
      const q = (category, n) => sb44.entities.Post.filter({ status: 'published', category }, '-published_date', n);
      // source_type fa usare l'indice: senza, la ricerca scorre tutta la rassegna e puo' scadere.
      const [comunicati, sicilia, italia] = await Promise.all([
      sb44.entities.Post.filter({ status: 'published', source_type: 'gd_madonie', category: 'comunicato' }, '-published_date', 20),
      q('politica_regionale', 15), q('politica_nazionale', 15)]);
      return { comunicati: comunicati || [], sicilia: sicilia || [], italia: italia || [] };
    }
  });
  // Solo articoli e video del circolo: le rubriche hanno copertine di solo testo.
  const nostri = (post?.comunicati || []).filter((p) => postImg(p)).slice(0, 8);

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
        <Striscia notizie={paesi.data?.notizie} />

        <div className="hf-sezione">
          <div className="wrap"><Testa titolo="GD Madonie" to="/gd-madonie" /></div>
          {isLoading ? <div className="wrap"><div className="skel" style={{ height: 380 }} /></div> :
          <div className="hf-scorri">
              {nostri.map((p) =>
            <Link key={p.id} to={postLink(p)} className="hf-scheda">
                  <span className="hf-riquadro"><Foto src={postImg(p)} />{p.media_type === 'video' && <i aria-label="Video">▶</i>}</span>
                  <h3>{p.title}</h3>
                  <small>{fmtDate(p.published_date)}</small>
                </Link>)}
            </div>}
        </div>

        <div className="hf-sezione">
          <div className="wrap"><Testa titolo="Dalle Madonie" to="/paesi" tutte="Tutti i paesi" /></div>
          <div className="hf-scorri">
            {(paesi.data?.notizie || []).slice(0, 10).map((n, i) =>
            <Link key={n.id} to={linkNotizia(n.comune_slug, n)} className={`hf-paese t${i % 3}`}>
                <b>{n.paese}</b>
                <h3>{n.titolo.replace(new RegExp(`^${n.paese}\\s*[:,]\\s*`, 'i'), '').replace(/^./, (c) => c.toUpperCase())}</h3>
                <small>{n.tema ? `${n.tema} · ` : ''}{fmtDate(n.published_date)}</small>
              </Link>)}
          </div>
        </div>

        <BloccoFoto titolo="Sicilia" to="/rassegna-stampa/regionale" posts={post?.sicilia || []} siteContent={siteContent} />

        <div className="wrap hf-sezione hf-regione"><PoliticaInBreve /></div>

        <BloccoFoto titolo="Italia" to="/rassegna-stampa/nazionale" posts={post?.italia || []} siteContent={siteContent} />

        <div className="wrap hf-sezione hf-seguici"><Newsletter /><FollowStats /></div>

        <section className="cta-final" id="partecipa">
          <h2>PARTECIPA</h2>
          <p>Segnala una notizia, proponi un'inchiesta o entra nei Giovani Democratici delle Madonie.</p>
          <Link to="/partecipa" className="btn-pill">Scrivici</Link>
        </section>
      </div>
    </PullToRefresh>);
}
