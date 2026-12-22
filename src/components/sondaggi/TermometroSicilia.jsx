import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Info, ArrowRight, ArrowUpRight, ArrowDownRight, ChevronDown } from 'lucide-react';
import { format } from 'date-fns';
import { it } from 'date-fns/locale';
import { supabase } from '@/lib/supabaseClient';
import { sb44 } from '@/api/supabaseEntities';
import { useAuth } from '@/lib/AuthContext';
import { CercaComune, ConfermaComunali } from '@/components/sondaggi/TermometroComuni';

// Termometro Sicilia: stima settimanale di GD Madonie News (NON un sondaggio).
// I numeri stanno nella tabella `termometro_stime`, una riga per settimana.
// Il pubblico vede solo le righe "pubblicata"; l'admin vede anche l'ultima bozza
// e la pubblica da qui.

const num = (n) => String(n).replace('.', ',');
const pct = (n) => `${num(n)}%`;
const forbice = (a, b) => (a === b ? pct(a) : `${num(a)}–${num(b)}%`);
const chiave = (nome) => (nome || '').split(/\r?\n/)[0].trim().toLowerCase();

const TendenzaIcona = ({ t }) => {
  if (t === 'su') return <ArrowUpRight size={14} aria-hidden="true" />;
  if (t === 'giu') return <ArrowDownRight size={14} aria-hidden="true" />;
  return <ArrowRight size={14} aria-hidden="true" />;
};

const semplice = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');

// Riquadro chiuso: resta a disposizione di chi vuole approfondire.
const Approfondisci = ({ titolo, sotto, children, className = '' }) =>
<details className={`sondaggi-card termo-apri ${className}`}>
    <summary><span><b>{titolo}</b><small>{sotto}</small></span><ChevronDown size={20} aria-hidden="true" /></summary>
    <div className="termo-apri-corpo">{children}</div>
  </details>;

export default function TermometroSicilia() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const queryClient = useQueryClient();
  const [salvo, setSalvo] = useState(false);
  const [errore, setErrore] = useState('');

  // Con le regole del database chi non è admin riceve solo le stime pubblicate.
  const { data: righe, isLoading } = useQuery({
    queryKey: ['termometro-stime', isAdmin ? 'admin' : 'pubblico'],
    queryFn: async () => {
      const { data, error } = await supabase.
      from('termometro_stime').
      select('*').
      eq('ambito', 'sicilia').
      order('settimana', { ascending: false }).
      limit(12);
      if (error) { console.error('[supabase] termometro_stime', error); return []; }
      return data || [];
    },
    staleTime: 5 * 60 * 1000
  });

  // Colori e loghi delle liste: gli stessi della scheda "Regionale (liste)".
  const { data: listeSito } = useQuery({
    queryKey: ['poll-entries', 'regionale'],
    queryFn: () => sb44.entities.PollEntry.filter({ scope: 'regionale' }, 'survey_date', 1000),
    staleTime: 5 * 60 * 1000
  });
  const stile = useMemo(() => {
    const m = new Map();
    for (const e of listeSito || []) {
      const k = chiave(e.party);
      const prima = m.get(k) || {};
      m.set(k, { colore: e.party_color || prima.colore, logo: e.logo_url || prima.logo });
    }
    return m;
  }, [listeSito]);

  const stima = righe?.[0] || null;
  // Le settimane pubblicate, dalla più vecchia alla più recente: servono per l'andamento.
  const storia = (righe || []).filter((r) => r.stato === 'pubblicata').slice().reverse();
  const d = stima?.dati || {};
  const bozza = stima?.stato === 'bozza';

  const cambiaStato = async (stato) => {
    if (!stima || salvo) return;
    setSalvo(true); setErrore('');
    const { error } = await supabase.from('termometro_stime').update({ stato, updated_at: new Date().toISOString() }).eq('id', stima.id);
    setSalvo(false);
    if (error) { setErrore('Non sono riuscito a salvare. Riprova.'); return; }
    queryClient.invalidateQueries({ queryKey: ['termometro-stime'] });
  };

  if (isLoading) {
    return <div style={{ display: 'flex', justifyContent: 'center', padding: '48px 0' }}><Loader2 className="w-6 h-6 animate-spin" style={{ opacity: .5 }} /></div>;
  }
  if (!stima) {
    return <p style={{ textAlign: 'center', padding: '32px 0', opacity: .6 }}>La prima stima del Termometro Sicilia è in preparazione.</p>;
  }

  // Come nelle tessere delle coalizioni: il blu notte del centrodestra non si legge sulle schede, si usa l'accento.
  const leggibile = (c) => c === '#0F2A5C' || c === '#0F1B3A' ? '#2F5BD8' : c;
  const coalizioni = (d.coalizioni || []).map((c) => ({ ...c, colore: leggibile(c.colore) }));
  const principali = coalizioni.filter((c) => c.principale);
  const altre = coalizioni.filter((c) => !c.principale);
  // Nella barra: prima coalizione a sinistra, seconda a destra, le altre in mezzo.
  const barra = principali.length === 2 ? [principali[0], ...altre, principali[1]] : coalizioni;
  const liste = (d.liste || []).map((l) => {
    const s = stile.get(chiave(l.nome)) || {};
    return { ...l, colore: s.colore || l.colore || 'var(--acc)', logo: s.logo || null };
  });
  const scala = Math.max(20, Math.ceil(Math.max(0, ...liste.map((l) => l.max || l.stima || 0)) / 5) * 5);
  const tacche = [0, 1, 2, 3, 4].map((i) => scala / 4 * i);
  const pos = (v) => `${Math.min(100, Math.max(0, v / scala * 100))}%`;
  const scenario = d.scenario;
  const attenzione = d.attenzione || [];
  const attMax = Math.max(1, ...attenzione.map((a) => a.ora));
  const settimana = format(new Date(stima.settimana), 'd MMMM yyyy', { locale: it });
  const giorno = (g, f = 'd MMMM yyyy') => format(new Date(g), f, { locale: it });

  // Chi è avanti? Solo se la distanza supera il margine delle due coalizioni.
  let verdetto = null;
  if (principali.length === 2 && principali.every((c) => c.forbice != null)) {
    const [a, b] = [...principali].sort((x, y) => y.valore - x.valore);
    const distanza = Math.round((a.valore - b.valore) * 10) / 10;
    const margine = Math.max(a.forbice, b.forbice);
    verdetto = distanza <= margine ?
    { testa: 'Testa a testa.', testo: `La distanza tra le due coalizioni (${num(distanza)} ${distanza === 1 ? 'punto' : 'punti'}) è più piccola del margine di errore (circa ${num(margine)}): oggi nessuno è davvero avanti.` } :
    { testa: `${a.nome} avanti.`, testo: `Il vantaggio (${num(distanza)} punti) supera il margine di errore (circa ${num(margine)}).` };
  }

  // Andamento delle due coalizioni principali. Quando cambia il metodo la linea si interrompe:
  // le stime prima e dopo non si possono confrontare tra loro.
  const settimane = storia.filter((r) => principali.every((c) => (r.dati?.coalizioni || []).some((x) => x.nome === c.nome)));
  const valoreDi = (r, nome) => r.dati.coalizioni.find((x) => x.nome === nome).valore;
  const andamento = principali.map((c) => ({ nome: c.nome, colore: c.colore, punti: settimane.map((r) => valoreDi(r, c.nome)) }));
  const tratti = settimane.reduce((t, r, k) => {
    if (k === 0 || r.dati.metodo !== settimane[k - 1].dati.metodo) t.push([k, k]); else t[t.length - 1][1] = k;
    return t;
  }, []);
  const tuttiPunti = andamento.flatMap((a) => a.punti);
  const yMin = Math.floor((Math.min(...tuttiPunti, 100) - 1) / 5) * 5, yMax = Math.ceil((Math.max(...tuttiPunti, 0) + 1) / 5) * 5;
  const px = (k) => 34 + k * (222 / Math.max(1, settimane.length - 1));
  const py = (v) => 14 + (yMax - v) / Math.max(1, yMax - yMin) * 82;
  const griglia = []; for (let v = yMin; v <= yMax; v += 5) griglia.push(v);

  // Cosa e' cambiato rispetto alla settimana prima.
  const prima = storia[storia.length - 1]?.id === stima.id ? storia[storia.length - 2] : storia[storia.length - 1];
  let settimanale = null;
  if (prima && principali.length === 2) {
    const mosse = principali.map((c) => {
      const v = (prima.dati?.coalizioni || []).find((x) => x.nome === c.nome)?.valore;
      return v == null ? null : { nome: c.nome, d: Math.round((c.valore - v) * 10) / 10 };
    }).filter((m) => m && Math.abs(m.d) >= 0.5);
    settimanale = prima.dati?.metodo !== d.metodo ? 'Questa settimana è cambiato il metodo di calcolo: il confronto con quella prima non sarebbe corretto.' :
    mosse.length === 0 ? 'Le due coalizioni sono ferme rispetto alla settimana scorsa.' :
    `Rispetto alla settimana scorsa: ${mosse.map((m) => `${m.nome} ${m.d > 0 ? '+' : '−'}${num(Math.abs(m.d))}`).join(', ')}.`;
  }

  // Lo scenario non puo' essere piu' sicuro della stima da cui parte: ha almeno lo stesso margine.
  const margineBase = Math.max(0, ...principali.map((c) => c.forbice || 0));
  const righeScenario = (scenario?.righe || []).map((r) => {
    const uguale = coalizioni.find((c) => c.nome === r.nome && c.min != null && r.min === c.valore && r.max === c.valore);
    if (uguale) return { ...r, centro: uguale.valore, min: uguale.min, max: uguale.max };
    const centro = (r.min + r.max) / 2;
    const mezzo = Math.max((r.max - r.min) / 2, margineBase);
    return { ...r, centro, min: Math.max(0, Math.round((centro - mezzo) * 2) / 2), max: Math.min(100, Math.round((centro + mezzo) * 2) / 2) };
  });
  const scenarioMax = Math.max(60, ...righeScenario.map((r) => r.max));
  const stime = Object.fromEntries([...(d.liste || []), ...(d.minori || [])].map((l) => [semplice(l.nome), l.stima]));

  const indecisi = d.indecisi || null;
  const indecisiValori = (indecisi?.sondaggi || []).map((x) => x.indecisi).filter((v) => v != null);
  const pagella = d.pagella;
  // Dalla versione 0.8 le notizie non spostano piu' i numeri: restano come cronaca.
  const senzaNotizie = parseFloat(d.metodo) >= 0.8;
  const primaStima = storia[0]?.settimana || stima.settimana;

  return (
    <div className="termo">
      {isAdmin &&
      <div className={`termo-admin ${bozza ? 'bozza' : ''}`}>
          <span>
            <b>{bozza ? 'Bozza' : 'Pubblicata'}</b>
            {bozza ? ' · la vedi solo tu. I visitatori vedono la stima precedente, se c\'è.' : ' · visibile a tutti.'}
          </span>
          <button type="button" className="share-btn share-primary" disabled={salvo} onClick={() => cambiaStato(bozza ? 'pubblicata' : 'bozza')}>
            {salvo ? 'Salvo…' : bozza ? 'Pubblica' : 'Riporta in bozza'}
          </button>
          {errore && <span className="termo-errore">{errore}</span>}
        </div>}

      <div className="sond-grid termo-grid">
        <div>
          <div className="sondaggi-card t-o1">
            <div className="termo-testata">
              <span className="termo-badge"><Info size={14} aria-hidden="true" /> Stima · non è un sondaggio</span>
              <span className="termo-data">Settimana del {settimana}</span>
            </div>
            <h2>Le coalizioni oggi</h2>
            <div className="card-meta">Regionali Sicilia 2027 · stima GD Madonie News</div>
            {principali.length > 0 &&
            <div className="termo-big">
                {principali.map((c) =>
              <div key={c.nome}>
                    <span className="termo-big-pct">{pct(c.valore)}</span>
                    <span className="termo-big-nome"><i style={{ background: c.colore }} />{c.nome}</span>
                    {c.nota && <span className="termo-big-nota">{c.nota}</span>}
                    {c.min != null && c.max != null && <span className="termo-big-forbice">tra {num(c.min)} e {pct(c.max)}</span>}
                  </div>
              )}
              </div>}
            <div className="termo-stack" role="img" aria-label={coalizioni.map((c) => `${c.nome} ${pct(c.valore)}`).join(', ')}>
              {barra.map((c) => <span key={c.nome} style={{ width: `${c.valore}%`, background: c.colore }} />)}
            </div>
            <div className="termo-legenda">
              {altre.map((c) => <div key={c.nome}><i style={{ background: c.colore }} /><span>{c.nome}</span><b>{pct(c.valore)}</b></div>)}
            </div>
            {verdetto && <p className="termo-verdetto"><b>{verdetto.testa}</b> {verdetto.testo}</p>}
            {settimanale && <p className="termo-settimana">{settimanale}</p>}
            <div className="termo-andamento">
              <b>Andamento</b>
              {settimane.length >= 2 ?
              <>
                  <svg viewBox="0 0 300 116" role="img" aria-label={andamento.map((a) => `${a.nome}: oggi ${pct(a.punti[a.punti.length - 1])}`).join('; ') + (tratti.length > 1 ? '. La linea si interrompe dove è cambiato il metodo.' : '')}>
                    {griglia.map((v) => <g key={v} className="termo-griglia"><line x1="30" x2="262" y1={py(v)} y2={py(v)} /><text x="24" y={py(v) + 3} textAnchor="end">{v}%</text></g>)}
                    {tratti.slice(1).map(([k]) => <line key={k} className="termo-cambio" x1={(px(k) + px(k - 1)) / 2} x2={(px(k) + px(k - 1)) / 2} y1="6" y2="100" />)}
                    {andamento.map((a) =>
                  <g key={a.nome}>
                        {tratti.map(([da, fino], t) => {
                      const vecchio = t < tratti.length - 1;
                      const punti = a.punti.slice(da, fino + 1);
                      return (
                        <g key={da} opacity={vecchio ? .35 : 1}>
                              <polyline fill="none" stroke={a.colore} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" points={punti.map((v, k) => `${px(da + k)},${py(v)}`).join(' ')} />
                              {punti.map((v, k) => <circle key={k} cx={px(da + k)} cy={py(v)} r="2.8" fill={a.colore} />)}
                            </g>);
                    })}
                        <text className="termo-ora" x="264" y={py(a.punti[a.punti.length - 1]) + 4} fill={a.colore}>{pct(a.punti[a.punti.length - 1])}</text>
                      </g>
                  )}
                  </svg>
                  <div className="termo-andamento-piede"><span>{giorno(settimane[0].settimana, 'd MMM')}</span><span>{giorno(settimane[settimane.length - 1].settimana, 'd MMM')}</span></div>
                  {tratti.length > 1 && <p className="termo-piccolo">Dal {giorno(settimane[tratti[tratti.length - 1][0]].settimana, 'd MMMM')} (linea tratteggiata) il calcolo è stato corretto. Il salto tra prima e dopo dipende soprattutto da questo, non dagli elettori.</p>}
                </> :
              <span>È la prima stima: l'andamento settimana per settimana comparirà dal prossimo aggiornamento.</span>}
            </div>
          </div>

          <CercaComune className="t-o4" />
          {scenario &&
          <div className="sondaggi-card termo-scenario t-o6">
              <span className="termo-kicker">Scenario</span>
              <h2>{scenario.titolo}</h2>
              <div className="termo-scenario-righe">
                {righeScenario.map((r, i) =>
              <div key={r.nome}>
                    <div className="termo-riga-testa"><span>{r.nome}</span><b>tra {num(r.min)} e {pct(r.max)}</b></div>
                    <div className="termo-scenario-track"><span className={i === 0 ? 'a' : 'b'} style={{ width: `${r.centro / scenarioMax * 100}%` }} /></div>
                  </div>
              )}
              </div>
              {scenario.nota && <p>{scenario.nota}</p>}
            </div>}

          <div className="sondaggi-card t-o7">
            <h2>La corsa per il presidente</h2>
            <div className="card-meta">Chi vince davvero le Regionali</div>
            <p className="termo-testo">{d.presidente?.testo || 'Vince il candidato presidente più votato, non la coalizione di liste più forte. Nel 2022 Schifani prese il 42,1% contro il 50% delle sue liste, De Luca il 24% contro il 18%.'}</p>
            <div className="termo-fonti">{d.presidente?.stato || 'I candidati non sono ancora ufficiali. Quando lo saranno, qui comparirà la stima per il presidente. Intanto i sondaggi sui nomi sono in «Candidati Sicilia».'}</div>
          </div>

          {(d.eventi || []).length > 0 &&
          <div className="sondaggi-card t-o8">
              <h2>{senzaNotizie ? 'Cosa è successo' : 'Cosa ha mosso i numeri'}</h2>
              <div className="card-meta">{senzaNotizie ? 'I fatti politici più importanti. Non cambiano la stima.' : 'Gli eventi che pesano ancora e il loro effetto, in punti'}</div>
              <div className="termo-eventi">
                {d.eventi.map((e) =>
              <div key={e.titolo} className="termo-evento">
                    <span className="termo-evento-data">{e.data}</span>
                    <b>{e.titolo}</b>
                    <div className="termo-chips">
                      {(senzaNotizie ? [] : e.effetti || []).map((f) =>
                  <span key={f.lista} className={f.valore > 0 ? 'piu' : f.valore < 0 ? 'meno' : ''}>
                          {f.lista} {f.valore > 0 ? '+' : f.valore < 0 ? '−' : ''}{num(Math.abs(f.valore).toFixed(1))}
                        </span>
                  )}
                    </div>
                  </div>
              )}
              </div>
            </div>}
        </div>

        <div>
          <div className="sondaggi-card t-o2">
            <h2>Le liste</h2>
            <div className="card-meta">Il pallino è la stima. La fascia colorata è la forbice: il valore vero può stare ovunque lì dentro.</div>
            <div className="termo-asse" aria-hidden="true">{tacche.map((t, i) => <span key={t}>{num(t)}{i === tacche.length - 1 ? '%' : ''}</span>)}</div>
            {liste.map((l) =>
            <div className="termo-lista" key={l.nome}>
                <div className="poll-row">
                  {l.logo ? <img src={l.logo} alt="" style={{ width: 26, height: 26, borderRadius: '50%', objectFit: 'cover' }} /> : <span className="poll-dot" style={{ background: l.colore }} />}
                  <span className="poll-party">{l.nome}</span>
                  <span className="poll-pct">{pct(l.stima)}</span>
                </div>
                <div className="termo-range" role="img" aria-label={`${l.nome}: stima ${pct(l.stima)}, forbice ${forbice(l.min, l.max)}`}>
                  <span className="termo-band" style={{ left: pos(l.min), width: `calc(${pos(l.max)} - ${pos(l.min)})`, background: l.colore }} />
                  <span className="termo-dot" style={{ left: pos(l.stima), background: l.colore }} />
                </div>
                <div className="termo-lista-piede">
                  <span>Forbice {forbice(l.min, l.max)}</span>
                  {l.tendenza !== 'stabile' && <span className="termo-tendenza"><TendenzaIcona t={l.tendenza} />{l.tendenza_testo}</span>}
                </div>
              </div>
            )}
            {(d.minori || []).length > 0 &&
            <div className="termo-minori">
                <b>Liste minori</b>
                {d.minori.map((m) => <span key={m.nome}>{m.nome} <b>{pct(m.stima)}</b></span>)}
              </div>}
          </div>

          {Array.isArray(pagella) &&
          <div className="sondaggi-card t-o3">
              <h2>La pagella</h2>
              <div className="card-meta">Quanto ci avevamo preso: la stima pubblicata prima, messa accanto ai sondaggi usciti dopo e al voto vero</div>
              {pagella.length === 0 ?
            <p className="termo-testo">Ancora nessuna prova. Dalla prima stima ({giorno(primaStima)}) non è uscito nessun sondaggio siciliano e non si è votato. Appena succede, il confronto compare qui: anche quando sbagliamo.</p> :
            pagella.map((p) =>
            <div className="termo-prova" key={p.titolo}>
                  <span className="termo-evento-data">{p.tipo === 'voto' ? 'Voto vero' : 'Sondaggio'} · stima del {giorno(p.stima_del)}</span>
                  <b>{p.titolo}{p.committente ? ` (committente ${p.committente})` : ''}</b>
                  <span>Errore medio {num(p.errore_medio)} punti · {p.dentro} liste su {p.su} dentro la forbice</span>
                  <table>
                    <thead><tr><th>Lista</th><th>Stima</th><th>{p.tipo === 'voto' ? 'Voto' : 'Sondaggio'}</th></tr></thead>
                    <tbody>
                      {(p.righe || []).map((r) =>
                  <tr key={r.lista} className={r.reale >= r.min && r.reale <= r.max ? '' : 'fuori'}><td>{r.lista}</td><td>{pct(r.stima)}</td><td>{pct(r.reale)}</td></tr>
                  )}
                    </tbody>
                  </table>
                </div>
            )}
            </div>}

          <ConfermaComunali stime={stime} className="t-o9" />

          {indecisi && (indecisiValori.length > 0 || indecisi.affluenza_precedente) &&
          <Approfondisci titolo="Chi non ha ancora deciso" sotto="Il motivo principale per cui tutto può cambiare" className="t-o9">
              {indecisiValori.length > 0 &&
            <div className="termo-indecisi">
                  <span className="termo-big-pct">{forbice(Math.min(...indecisiValori), Math.max(...indecisiValori))}</span>
                  <span>degli intervistati non indica un partito, secondo i sondaggi usati. Le percentuali del Termometro sono calcolate solo su chi lo indica.</span>
                </div>}
              <div className="termo-legenda">
                {(indecisi.sondaggi || []).map((x) =>
              <div key={x.istituto + x.al}>
                    <span>{x.istituto}, {giorno(x.al, 'MMMM yyyy')}</span>
                    <b>{x.indecisi != null ? `${pct(x.indecisi)} indecisi` : `affluenza attesa ${String(x.affluenza).replace('-', '–')}`}</b>
                  </div>
              )}
                {indecisi.affluenza_precedente &&
              <div><span>{indecisi.affluenza_precedente.elezione}: ha votato</span><b>{pct(indecisi.affluenza_precedente.valore)}</b></div>}
              </div>
            </Approfondisci>}

          {attenzione.length > 0 &&
          <Approfondisci titolo="Di chi si parla" sotto="Titoli sui giornali siciliani in 14 giorni: attenzione, non consenso" className="t-o10">
              {attenzione.map((a) =>
            <div className="poll-item" key={a.nome}>
                  <div className="termo-riga-testa"><span className="poll-party">{a.nome}</span><span><b>{a.ora}</b> <small>· erano {a.prima}</small></span></div>
                  <div className="poll-track"><div className="poll-fill" style={{ width: `${a.ora / attMax * 100}%` }} /></div>
                </div>
            )}
            </Approfondisci>}

          <Approfondisci titolo="Come lo calcoliamo" sotto="Sondaggi usati, passaggi e limiti" className="t-o11">
            <ol className="termo-passi">
              <li><b>Partiamo dai sondaggi pubblicati.</b> Pesano di più i recenti, quelli con più interviste e gli istituti che in passato hanno sbagliato meno. Pesano meno quelli pagati da un partito e i dati lontani da tutti gli altri.</li>
              <li><b>Teniamo conto del voto vero.</b> Le ultime Regionali tirano un po' la stima verso di sé. Di più per le liste radicate nei territori, come Dc e Autonomisti, che i sondaggi del 2022 avevano sottovalutato.</li>
              {senzaNotizie ?
              <>
                  <li><b>Correggiamo i difetti costanti.</b> Abbiamo confrontato sondaggi e voto vero in otto Regioni, Sicilia compresa. Il Movimento 5 Stelle era sempre sopravvalutato: togliamo circa un quinto al suo dato nei sondaggi e lo dividiamo tra tutte le liste. Per gli altri partiti l'errore cambia da una Regione all'altra, quindi non correggiamo.</li>
                  <li><b>Le notizie non entrano nel numero.</b> Le abbiamo messe alla prova: indovinavano la direzione poco più di una volta su due.</li>
                </> :
              <li><b>Leggiamo la settimana.</b> Un fatto importante sposta la stima di poco, e il suo effetto si consuma col tempo. Le notizie da sole sono un segnale debole: contano meno dei sondaggi.</li>}
              <li><b>Diamo una forbice.</b> È misurata sugli errori veri fatti in passato, non scelta a occhio: più il voto è lontano e i sondaggi sono pochi, più è larga.</li>
              <li><b>Impariamo dagli errori.</b> Quando esce un sondaggio nuovo, o si vota, la stima già pubblicata riceve un voto nella pagella. In base a quello il calcolo si regola a piccoli passi. Dal 1° settembre 2027 il metodo si blocca: fino al voto non lo tocchiamo più.</li>
              <li><b>Controlliamo con i Comuni.</b> I risultati ufficiali delle Comunali dicono se la direzione è giusta. Non entrano nel numero.</li>
            </ol>
            {d.base?.testo &&
            <div className="termo-fonti" style={{ marginBottom: 10 }}><b>Quanto è solida la base.</b> {d.base.testo}</div>}
            {(d.sondaggi || []).length > 0 &&
            <div className="termo-fonti"><b>Sondaggi usati.</b> {d.sondaggi.join(' · ')}.</div>}
          </Approfondisci>
        </div>
      </div>

      <p className="termo-nota">Stima a cura di GD Madonie News. Non è un sondaggio e non ha valore statistico: nessuno è stato intervistato.</p>
    </div>);

}
