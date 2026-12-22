import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { it } from 'date-fns/locale';
import { sb44 } from '@/api/supabaseEntities';
import { linkNotizia } from '@/lib/paesiLink';
import { sized, fallbackTo } from '@/lib/imgSize';
import { postImg, postLink } from '@/components/redesign/Cards';
import { Newsletter, FollowStats } from '@/components/redesign/SideBoxes';
import { PoliticaInBreve, usePaesiHome } from '@/components/home/HomeNuova';

// Proposta 2 "Giornale": una notizia grande e poi un solo elenco, dal piu' recente.
const FILTRI = [['tutto', 'Tutto'], ['paesi', 'Paesi'], ['gd', 'GD Madonie'], ['sicilia', 'Sicilia'], ['italia', 'Italia']];

export default function HomeIdea2() {
  const [filtro, setFiltro] = useState('tutto');
  const paesi = usePaesiHome();
  const { data: post } = useQuery({
    queryKey: ['home-idea2'],
    staleTime: 3 * 60 * 1000,
    queryFn: async () => {
      const q = (f, n) => sb44.entities.Post.filter({ status: 'published', ...f }, '-published_date', n);
      const [gd, sicilia, italia] = await Promise.all([q({ category: 'comunicato' }, 12), q({ category: 'politica_regionale' }, 20), q({ category: 'politica_nazionale' }, 20)]);
      return { gd: gd || [], sicilia: sicilia || [], italia: italia || [] };
    }
  });
  const grande = post?.gd?.find((p) => postImg(p));
  const righe = useMemo(() => {
    const da = (elenco, area, etichetta) => (elenco || []).filter((p) => p !== grande).map((p) => ({ id: p.id, area, etichetta, titolo: p.title, data: p.published_date, fonte: p.source_name || p.author || 'GD Madonie', img: postImg(p), to: postLink(p) }));
    const p = (paesi.data?.notizie || []).map((n) => ({ id: n.id, area: 'paesi', etichetta: n.paese, titolo: n.titolo, data: n.published_date, fonte: n.fonte_nome, to: linkNotizia(n.comune_slug, n) }));
    const gd = da(post?.gd, 'gd', 'GD Madonie'), si = da(post?.sicilia, 'sicilia', 'Sicilia'), na = da(post?.italia, 'italia', 'Italia');
    if (filtro !== 'tutto') return { paesi: p, gd, sicilia: si, italia: na }[filtro].slice(0, 15);
    // In "Tutto" i paesi pesano di piu', la politica nazionale di meno.
    return [...p.slice(0, 8), ...gd.slice(0, 2), ...si.slice(0, 5), ...na.slice(0, 2)].sort((a, b) => {
      const ga = format(new Date(a.data), 'yyyy-MM-dd'), gb = format(new Date(b.data), 'yyyy-MM-dd');
      if (ga !== gb) return ga < gb ? 1 : -1;
      // Stesso giorno: prima i paesi.
      return (b.area === 'paesi') - (a.area === 'paesi') || new Date(b.data) - new Date(a.data);
    });
  }, [post, paesi.data, filtro, grande]);

  return (
    <div>
      <div className="wrap hg-testa">
        <span className="hn-meta">{format(new Date(), 'EEEE d MMMM yyyy', { locale: it })}</span>
        <h1>Le notizie delle Madonie</h1>
      </div>
      {grande &&
      <div className="wrap">
          <Link to={postLink(grande)} className="hg-grande">
            <img src={sized(postImg(grande), 1000)} onError={fallbackTo(postImg(grande))} alt="" />
            <span className="hn-paese">GD Madonie</span>
            <h2>{grande.title}</h2>
          </Link>
        </div>}
      <div className="hn-paesi hg-filtri" role="group" aria-label="Filtra le notizie">
        {FILTRI.map(([k, t]) => <button key={k} type="button" aria-pressed={filtro === k} onClick={() => setFiltro(k)}>{t}</button>)}
      </div>
      <div className="wrap hg-elenco">
        {righe.map((r) =>
        <Link key={`${r.area}-${r.id}`} to={r.to} className="hg-riga">
            <div>
              <span className="hn-paese">{r.etichetta}</span>
              <h3>{r.titolo}</h3>
              <span className="hn-meta">{format(new Date(r.data), 'd MMMM', { locale: it })}{r.fonte ? ` · ${r.fonte}` : ''}</span>
            </div>
            {r.img && <img src={sized(r.img, 240)} onError={fallbackTo(r.img)} alt="" loading="lazy" />}
          </Link>
        )}
      </div>
      <div className="wrap hn-blocco"><PoliticaInBreve /></div>
      <div className="wrap hn-blocco" style={{ display: 'grid', gap: 16 }}><Newsletter /><FollowStats /></div>
      <section className="cta-final" id="partecipa">
        <h2>PARTECIPA</h2>
        <p>Segnala una notizia, proponi un'inchiesta o entra nei Giovani Democratici delle Madonie.</p>
        <Link to="/partecipa" className="btn-pill">Scrivici</Link>
      </section>
    </div>);
}
