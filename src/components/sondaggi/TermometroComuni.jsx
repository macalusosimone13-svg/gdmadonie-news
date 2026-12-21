import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { format } from 'date-fns';
import { it } from 'date-fns/locale';
import { supabase } from '@/lib/supabaseClient';

// Due riquadri del Termometro costruiti sui risultati ufficiali della Regione Siciliana
// (tabelle elez_*, aggiornate da sole): la ricerca per comune e il confronto con le Comunali.
// Sono dati di voto veri, non stime.

const num = (n) => String(n).replace('.', ',');
const pct = (n) => `${num(n)}%`;
const PROVINCE = { AG: 'Agrigento', CL: 'Caltanissetta', CT: 'Catania', EN: 'Enna', ME: 'Messina', PA: 'Palermo', RG: 'Ragusa', SR: 'Siracusa', TP: 'Trapani' };
const COLORI = { Centrodestra: '#2F5BD8', 'Campo largo': '#E4032E', 'Sud chiama Nord': '#2E7D32', Altri: '#8A91A6' };
const NOMI_2022 = { 'Campo largo': 'Pd, M5S e sinistra', 'Sud chiama Nord': 'De Luca', Centrodestra: 'Centrodestra', Altri: 'Altri' };
const semplice = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const titolo = (t) => (t || '').toLowerCase().replace(/(^|[\s'’(-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(D|L)'(\p{L})/gu, "$1'$2");

const rpc = async (nome, args) => {
  const { data, error } = await supabase.rpc(nome, args);
  if (error) { console.error(`[supabase] ${nome}`, error); throw error; }
  return data;
};

export function CercaComune({ className = '' }) {
  const [testo, setTesto] = useState('');
  const [scelto, setScelto] = useState(null);

  const { data: comuni, isError: elencoKo } = useQuery({
    queryKey: ['termometro-elenco-comuni'],
    queryFn: () => rpc('termometro_elenco_comuni'),
    staleTime: 60 * 60 * 1000
  });
  const { data: scheda, isLoading, isError } = useQuery({
    queryKey: ['termometro-scheda-comune', scelto?.p, scelto?.k],
    queryFn: () => rpc('termometro_scheda_comune', { p_provincia: scelto.p, p_chiave: scelto.k }),
    enabled: !!scelto,
    staleTime: 60 * 60 * 1000
  });

  const trovati = useMemo(() => {
    const q = semplice(testo);
    if (q.length < 2 || !comuni) return [];
    const inizio = comuni.filter((c) => semplice(c.c).startsWith(q));
    const dentro = comuni.filter((c) => !semplice(c.c).startsWith(q) && semplice(c.c).includes(q));
    return [...inizio, ...dentro].slice(0, 6);
  }, [testo, comuni]);

  const scegli = (c) => { setScelto(c); setTesto(''); };
  const invio = (e) => { e.preventDefault(); if (trovati[0]) scegli(trovati[0]); };
  const liste = scheda?.liste_eletto || [];

  return (
    <div className={`sondaggi-card ${className}`}>
      <h2>Cerca il tuo comune</h2>
      <div className="card-meta">Come ha votato alle Regionali 2022, chi è stato eletto sindaco, quando si rivota</div>
      <form className="termo-cerca" onSubmit={invio} role="search">
        <Search size={18} aria-hidden="true" />
        <input type="search" value={testo} onChange={(e) => setTesto(e.target.value)} placeholder="Scrivi il nome, per esempio Blufi" aria-label="Nome del comune" autoComplete="off" />
      </form>
      {elencoKo && <p className="termo-testo">In questo momento l'elenco dei comuni non si carica. Riprova tra poco.</p>}
      {semplice(testo).length >= 2 && comuni &&
      <div className="termo-trovati">
          {trovati.length === 0 ? <span>Nessun comune siciliano con questo nome.</span> :
        trovati.map((c) => <button type="button" key={c.p + c.k} onClick={() => scegli(c)}>{c.c} <small>{PROVINCE[c.p]}</small></button>)}
        </div>}

      <div aria-live="polite">
        {isLoading && scelto && <p className="termo-testo">Carico {scelto.c}…</p>}
        {isError && <p className="termo-testo">Non riesco a caricare i dati di {scelto?.c}. Riprova tra poco.</p>}
        {scheda &&
        <div className="termo-comune">
            <h3>{scheda.comune} <small>{PROVINCE[scheda.provincia]}</small></h3>
            <b className="termo-sotto">Regionali 2022, voti alle liste</b>
            {scheda.coalizioni.map((c) =>
          <div className="termo-voto" key={c.nome}>
                <div className="termo-riga-testa"><span>{NOMI_2022[c.nome] || c.nome}</span><span><b>{pct(c.pct)}</b> <small>· Sicilia {pct(c.sicilia)}</small></span></div>
                <div className="termo-range"><span className="termo-band pieno" style={{ left: 0, width: `${c.pct}%`, background: COLORI[c.nome] }} /></div>
              </div>
          )}
            <p className="termo-piccolo">Prime liste: {scheda.liste.map((l) => `${titolo(l.nome)} ${pct(l.pct)}`).join(', ')}.</p>
            <b className="termo-sotto">Il sindaco</b>
            {scheda.eletto ?
          <p className="termo-testo">
                <b>{scheda.eletto}</b>, eletto nel {scheda.ultimo_voto}{scheda.eletto_pct ? ` con il ${pct(scheda.eletto_pct)}` : ''}.
                {liste.length > 0 && <> {liste.length === 1 ? 'Lista' : 'Liste'}: {liste.slice(0, 5).map(titolo).join(', ')}{liste.length > 5 ? ` e altre ${liste.length - 5}` : ''}.</>}
              </p> :
          <p className="termo-testo">Qui l'ultimo voto comunale non è nell'archivio della Regione: non lo indoviniamo.</p>}
            <b className="termo-sotto">Quando si rivota per il sindaco</b>
            <p className="termo-testo">
              {scheda.data_fissata ? <>Il <b>{format(new Date(scheda.data_fissata), 'd MMMM yyyy', { locale: it })}</b>.</> :
            scheda.prossimo_voto ? <>Previsto nel <b>{scheda.prossimo_voto}</b>, alla scadenza naturale. La data non è ancora fissata.</> :
            'Da verificare.'}
            </p>
          </div>}
      </div>
      <div className="termo-piccolo">Fonte: Regione Siciliana, Servizio elettorale. Nel 2022 Pd e M5S correvano separati: qui li sommiamo per confrontarli con il campo largo di oggi.</div>
    </div>);
}

// Confronta due classifiche: chi sale o scende di più secondo la nostra stima rispetto al 2022,
// e chi ha tenuto di più nelle Comunali. Non cambia la stima: segnala dove non vanno d'accordo.
export function ConfermaComunali({ stime, className = '' }) {
  const { data } = useQuery({
    queryKey: ['termometro-conferma'],
    queryFn: () => rpc('termometro_conferma_pubblica'),
    staleTime: 60 * 60 * 1000
  });
  const righe = useMemo(() => {
    const base = (data || []).map((r) => {
      const s = stime[semplice(r.nome)];
      return s != null && r.sicilia2022 > 0 ? { ...r, stima: s, ora: s / r.sicilia2022 } : null;
    }).filter(Boolean);
    const posto = (campo) => new Map([...base].sort((a, b) => b[campo] - a[campo]).map((r, i) => [r.nome, i]));
    const pStima = posto('ora'), pVoto = posto('tenuta');
    return base.map((r) => ({ ...r, scarto: pStima.get(r.nome) - pVoto.get(r.nome) })).sort((a, b) => b.tenuta - a.tenuta);
  }, [data, stime]);
  if (righe.length < 5) return null;

  const meglio = righe.filter((r) => r.scarto >= 4).map((r) => r.nome);
  const peggio = righe.filter((r) => r.scarto <= -4).map((r) => r.nome);
  const elenco = (a) => a.length > 1 ? `${a.slice(0, -1).join(', ')} e ${a[a.length - 1]}` : a[0];
  const dal = Math.min(...righe.map((r) => r.dal)), al = Math.max(...righe.map((r) => r.al));
  const max = Math.max(1, ...righe.map((r) => r.tenuta));

  return (
    <div className={`sondaggi-card ${className}`}>
      <h2>Le Comunali confermano?</h2>
      <div className="card-meta">Voto vero nei comuni {dal}–{al}, confrontato con le Regionali 2022 negli stessi comuni</div>
      <p className="termo-verdetto primo">
        {meglio.length + peggio.length === 0 ? <><b>Sì, in gran parte.</b> Chi regge meglio nelle Comunali è anche chi regge meglio nella nostra stima.</> :
        <><b>Solo in parte.</b>
            {meglio.length > 0 && <> {elenco(meglio)} {meglio.length > 1 ? 'reggono' : 'regge'} nei comuni meglio di quanto dica la nostra stima.</>}
            {peggio.length > 0 && <> {elenco(peggio)} {peggio.length > 1 ? 'reggono' : 'regge'} meno.</>}</>}
      </p>
      {righe.map((r) =>
      <div className="termo-voto" key={r.nome}>
          <div className="termo-riga-testa"><span>{r.nome}</span><span><b>{pct(r.comunali)}</b> <small>· era {pct(r.regionali)}</small></span></div>
          <div className="termo-range"><span className="termo-band pieno" style={{ left: 0, width: `${r.tenuta / max * 100}%`, background: 'var(--acc)' }} /></div>
        </div>
      )}
      <div className="termo-piccolo">Più lunga è la barra, più la lista ha tenuto. Quasi tutte scendono perché nei comuni molti voti vanno alle liste civiche: conta l'ordine, non la percentuale. Valgono solo i comuni in cui la lista si è presentata (da {Math.min(...righe.map((r) => r.comuni))} a {Math.max(...righe.map((r) => r.comuni))} per partito). È un controllo e non cambia la stima.</div>
    </div>);
}
