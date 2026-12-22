import { SAGOMA, PUNTI } from '@/lib/mappaSicilia';

// Riquadro in cima a "Come ha votato per la Regione": la Sicilia con un segnaposto sul comune,
// del colore dello schieramento arrivato primo, e le quote di tutti gli schieramenti.
// Voti di lista delle Regionali 2022. Il M5S sta da solo: nel 2022 correva separato dal Pd.

const AREE = {
  csx: { nome: 'Centrosinistra', su: 'sul centrosinistra', colore: '#E4032E' },
  cdx: { nome: 'Centrodestra', su: 'sul centrodestra', colore: '#2F5BD8' },
  m5s: { nome: 'M5S', su: 'sul M5S', colore: '#E0A800' },
  deluca: { nome: 'De Luca', su: 'su De Luca', colore: '#2E7D32' },
  altri: { nome: 'Altri', su: 'sugli altri', colore: '#8A91A6' }
};
const DA_COALIZIONE = { 'Campo largo': 'csx', Centrodestra: 'cdx', 'Sud chiama Nord': 'deluca' };
const IN_BILICO = 5; // sotto questi punti di distacco il segnaposto è metà e metà

const chiave = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const GOCCIA = 'M0 0C-14 -36 -58 -62 -58 -108A58 58 0 1 1 58 -108C58 -62 14 -36 0 0Z';
const MEZZA = 'M0 0C14 -36 58 -62 58 -108A58 58 0 0 0 0 -166Z';

// Il nome va dalla parte del segnaposto dove c'è più posto e si rimpicciolisce se non ci sta.
function etichetta(nome, x) {
  const larga = nome.length * 30;
  const sinistra = x - 76 > 1000 - x - 76;
  const posto = sinistra ? x - 76 : 1000 - x - 76;
  return { x: sinistra ? -76 : 76, ancora: sinistra ? 'end' : 'start', corpo: Math.min(56, Math.round(56 * posto / larga)) };
}

export default function MappinaComune({ scheda }) {
  const punto = PUNTI[`${scheda.provincia}-${chiave(scheda.comune)}`];
  const somme = { csx: 0, cdx: 0, m5s: 0, deluca: 0, altri: 0 };
  (scheda.partiti || []).forEach((p) => {
    somme[p.nome === 'Movimento 5 Stelle' ? 'm5s' : DA_COALIZIONE[p.area] || 'altri'] += Number(p.voti) || 0;
  });
  const totale = Object.values(somme).reduce((a, b) => a + b, 0);
  if (!punto || !totale) return null;

  const ordine = ['csx', 'cdx', 'm5s', 'deluca'].map((k) => ({ ...AREE[k], voti: somme[k] })).sort((a, b) => b.voti - a.voti);
  const [primo, secondo] = ordine;
  const righe = [...ordine, { ...AREE.altri, voti: somme.altri }].filter((r) => r.voti > 0);
  const voti = primo.voti - secondo.voti;
  const punti = voti / totale * 100;
  const bilico = punti < IN_BILICO;
  const testo = etichetta(scheda.comune, punto[0]);
  const distacco = voti === 0 ? `${primo.nome} e ${secondo.nome} alla pari` :
    bilico ? `${primo.nome} avanti di ${voti.toLocaleString('it-IT', { useGrouping: 'always' })} ${voti === 1 ? 'voto' : 'voti'} ${secondo.su}` :
      `${Math.round(punti)} punti di distacco ${secondo.su}`;

  return (
    <div className="termo-mappina">
      <div className="dentro">
        <svg viewBox="0 0 1000 735" role="img" aria-label={`${scheda.comune} sulla mappa della Sicilia`}>
          <path className="isola" d={SAGOMA} />
          <g transform={`translate(${punto[0]} ${punto[1]})`}>
            <path className="segno" d={GOCCIA} fill={primo.colore} />
            {bilico && <path d={MEZZA} fill={secondo.colore} />}
            <circle cy="-108" r="21" fill="#fff" />
            <text x={testo.x} y="-92" textAnchor={testo.ancora} fontSize={testo.corpo}>{scheda.comune}</text>
          </g>
        </svg>
        <div>
          <div className="termo-esito"><b>{bilico ? 'In bilico' : `${primo.nome} primo`}</b><span>{distacco}</span></div>
          <div className="termo-somma" aria-hidden="true">{righe.map((r) => <i key={r.nome} style={{ flex: r.voti, background: r.colore }} />)}</div>
          <div className="termo-quote">{righe.map((r) => <div key={r.nome}><i style={{ background: r.colore }} /><span>{r.nome}</span><b>{(r.voti / totale * 100).toFixed(1).replace('.', ',')}%</b></div>)}</div>
        </div>
      </div>
    </div>);
}
