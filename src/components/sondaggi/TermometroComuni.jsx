import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, ChevronDown } from 'lucide-react';
import { format } from 'date-fns';
import { it } from 'date-fns/locale';
import { supabase } from '@/lib/supabaseClient';
import MappinaComune from '@/components/sondaggi/MappinaComune';

// Due riquadri del Termometro costruiti sui risultati ufficiali della Regione Siciliana
// (tabelle elez_*, aggiornate da sole): la ricerca per comune e il confronto con le Comunali.
// Sono dati di voto veri, non stime.

const num = (n) => String(n).replace('.', ',');
const pct = (n) => `${num(n)}%`;
const PROVINCE = { AG: 'Agrigento', CL: 'Caltanissetta', CT: 'Catania', EN: 'Enna', ME: 'Messina', PA: 'Palermo', RG: 'Ragusa', SR: 'Siracusa', TP: 'Trapani' };
const COLORI = { Centrodestra: '#2F5BD8', 'Campo largo': '#E4032E', 'Sud chiama Nord': '#2E7D32', Altri: '#8A91A6' };
const COLORI_PARTITO = { "Fratelli d'Italia": '#0F2A8C', 'Forza Italia': '#3B82F6', Lega: '#1E8449', 'Partito Democratico': '#C8102E', 'Movimento 5 Stelle': '#E0A800' };
const NOMI_LISTE = { 'CENTO PASSI PER LA SICILIA': 'Cento Passi', 'AZIONE - ITALIA VIVA - CALENDA': 'Azione - Italia Viva', 'MpA – Grande Sicilia': 'Popolari e Autonomisti', 'SICILIA VERA': 'Sicilia Vera (De Luca)', 'ORGOGLIO SICULO CON CATENO': 'Orgoglio Siculo (De Luca)', 'Sud chiama Nord': 'Sud chiama Nord (De Luca)' };
const nomePartito = (n) => NOMI_LISTE[n] || (n === n.toUpperCase() ? titolo(n) : n);
const migliaia = (n) => Number(n).toLocaleString('it-IT', { useGrouping: 'always' });
const semplice = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const titolo = (t) => (t || '').toLowerCase().replace(/(^|[\s'’(-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/(\s)(Per|Di|Del|Della|Dei|Il|La|Le|E|Con|A|In|Da|Al)(?=\s)/g, (m) => m.toLowerCase()).replace(/ D(['’])/g, ' d$1');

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
  const comunali = scheda?.comunali;
  const partiti = (scheda?.partiti || []).slice(0, 7);
  const altri = (scheda?.partiti || []).slice(7);

  return (
    <div className={`sondaggi-card ${className}`}>
      <h2>Cerca il tuo comune</h2>
      <div className="card-meta">Chi ha vinto le ultime Comunali, quando si rivota, come ha votato per la Regione</div>
      <form className="termo-cerca" onSubmit={invio} role="search">
        <Search size={18} aria-hidden="true" />
        <input type="search" value={testo} onChange={(e) => setTesto(e.target.value)} placeholder="Scrivi il nome del comune" aria-label="Nome del comune" autoComplete="off" />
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
            <div className="termo-blocco">
              <h4>Chi ha vinto in paese</h4>
              {comunali ?
            <>
                  <p className="termo-quando">{comunali.ballottaggio ? `Comunali ${scheda.ultimo_voto}, ballottaggio` : (comunali.data || `Comunali ${scheda.ultimo_voto}`).replace('Elezioni Amministrative del', 'Elezioni Comunali del')}</p>
                  {comunali.candidati.map((c) =>
              <div className="termo-voto" key={c.nome}>
                      <div className="termo-riga-testa"><span>{c.eletto ? <b>{c.nome}</b> : c.nome}{c.eletto && <em className="termo-eletto">Sindaco</em>}</span><span className="termo-voti"><b>{migliaia(c.voti)} {c.voti === 1 ? 'voto' : 'voti'}</b> <small>· {pct(c.pct)}</small></span></div>
                      <div className="termo-range"><span className="termo-band pieno" style={{ left: 0, width: `${c.pct}%`, background: c.eletto ? 'var(--acc)' : '#8A91A6' }} /></div>
                      {(c.liste || []).length > 0 && <small className="termo-lista-nome">{c.civica ? (c.liste.length === 1 ? 'Lista civica' : 'Liste civiche') : (c.liste.length === 1 ? 'Lista' : 'Liste')}: {c.liste.slice(0, 4).map(titolo).join(', ')}{c.liste.length > 4 ? (c.liste.length - 4 === 1 ? ' e un’altra' : ` e altre ${c.liste.length - 4}`) : ''}</small>}
                    </div>
              )}
                </> :
            <p className="termo-testo">Qui l'ultimo voto comunale non è nell'archivio della Regione: non lo indoviniamo.</p>}
              <p className="termo-testo termo-rivota">Si rivota per il sindaco:{' '}
                {scheda.data_fissata ? <b>{format(new Date(scheda.data_fissata), 'd MMMM yyyy', { locale: it })}</b> :
              scheda.prossimo_voto ? <><b>{scheda.prossimo_voto}</b>, alla scadenza naturale (data non ancora fissata)</> : 'da verificare'}.
              </p>
            </div>
            <div className="termo-blocco">
              <h4>Come ha votato per la Regione</h4>
              <p className="termo-quando">Elezioni Regionali del 25 settembre 2022 · {migliaia(scheda.voti)} voti ai partiti</p>
              <MappinaComune scheda={scheda} />
              <p className="termo-piccolo termo-avviso">È un'altra elezione: qui si votavano i partiti per la Regione, non il sindaco.</p>
              {partiti.map((r) =>
            <div className="termo-voto" key={r.nome}>
                  <div className="termo-riga-testa"><span>{nomePartito(r.nome)}</span><span className="termo-voti"><b>{migliaia(r.voti)} {r.voti === 1 ? 'voto' : 'voti'}</b> <small>· {pct(r.pct)}</small></span></div>
                  <div className="termo-range"><span className="termo-band pieno" style={{ left: 0, width: `${r.pct}%`, background: COLORI_PARTITO[r.nome] || COLORI[r.area] }} /></div>
                  <small className="termo-lista-nome">In tutta la Sicilia: {pct(r.sicilia)}</small>
                </div>
            )}
              {altri.length > 0 && <p className="termo-piccolo">Altre liste: {altri.map((r) => `${nomePartito(r.nome)} ${migliaia(r.voti)}`).join(', ')}.</p>}
            </div>
          </div>}
      </div>
      <div className="termo-piccolo">Fonte: Regione Siciliana, Servizio elettorale.</div>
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
  const su10 = (r) => Math.min(10, Math.max(0, Math.round(r.tenuta * 10)));
  const esempio = righe[righe.length - 1]; // chi ha perso di più: è il caso più facile da leggere

  return (
    <details className={`sondaggi-card termo-apri ${className}`}>
      <summary><span><b>Cosa dicono le Comunali</b><small>Chi potremmo sottovalutare o sopravvalutare</small></span><ChevronDown size={20} aria-hidden="true" /></summary>
      <div className="termo-apri-corpo">
      <p className="termo-testo"><b>Chi ha perso meno voti dal 2022?</b> Confrontiamo le Regionali 2022 con le Comunali {dal}–{al}, negli stessi comuni.</p>
      <div className="termo-esempio">
        <b>Come si legge</b>
        <p>{esempio.nome}: nel 2022 lo votavano circa {Math.round(esempio.regionali)} persone su 100, alle Comunali {Math.round(esempio.comunali)}. Di ogni 10 voti ne ha tenuti circa {su10(esempio)}: per questo vedi {su10(esempio)} quadratini pieni.</p>
      </div>
      {righe.map((r) =>
      <div className="termo-tenuta" key={r.nome}>
          <div className="termo-riga-testa"><span>{r.nome}</span><b>{su10(r)} su 10</b></div>
          <div className="termo-quadratini" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < su10(r) ? 'pieno' : ''} />)}</div>
          <small>Da circa {Math.round(r.regionali)} a {Math.round(r.comunali)} voti su 100</small>
        </div>
      )}
      <p className="termo-testo"><b>Attenzione:</b> tanti quadratini non vogliono dire che un partito è forte, ma che ha perso poco. Quasi tutti scendono perché nei comuni molti votano liste civiche: guarda chi ha tenuto più degli altri.</p>
      <div className="termo-verdetto primo">
        <div><b>Cosa ci dice sulla nostra stima</b></div>
        {meglio.length + peggio.length === 0 ? <div>Nessun allarme: chi tiene meglio nelle Comunali tiene meglio anche nella nostra stima.</div> :
        <>
            {meglio.length > 0 && <div>Hanno tenuto meglio di quanto diciamo noi, forse li sottovalutiamo: <b>{elenco(meglio)}</b>.</div>}
            {peggio.length > 0 && <div>Hanno tenuto peggio, forse li sopravvalutiamo: <b>{elenco(peggio)}</b>.</div>}</>}
      </div>
      <div className="termo-piccolo">Contano solo i comuni in cui il partito si è presentato con la sua lista: da {Math.min(...righe.map((r) => r.comuni))} a {Math.max(...righe.map((r) => r.comuni))} per partito. È un controllo e non cambia la stima.</div>
      </div>
    </details>);
}
