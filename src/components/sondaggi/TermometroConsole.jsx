import { useEffect, useState } from 'react';

// Le tre parti grafiche del Termometro: l'indicatore, l'andamento e i termometri delle liste.

const num = (n) => String(n).replace('.', ',');
const pct = (n) => `${num(n)}%`;

// I colori dei partiti sono pensati per il fondo bianco: sul fondo notte si schiariscono quanto basta.
const luce = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#8FB0FF';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return `hsl(${Math.round(h * 60)} ${Math.round(Math.min(s, 0.92) * 100)}% ${Math.round(Math.max(l, 0.62) * 100)}%)`;
};

// Due tinte per ogni colore: una per il tema chiaro e una per quello scuro. Sceglie il CSS (.tc-col).
// Forza Italia ha una tinta sua: schiarita diventerebbe uguale a Fratelli d'Italia.
export const tinte = (colore, nome = '') => ({
  '--cl': colore === '#0F2A5C' || colore === '#0F1B3A' ? '#2F5BD8' : colore || '#2F5BD8',
  '--cd': nome.toLowerCase() === 'forza italia' ? '#5FD0FF' : luce(colore)
});

// Parte dallo zero e raggiunge il valore quando la pagina è pronta.
const usePronto = () => {
  const [pronto, setPronto] = useState(false);
  useEffect(() => { const t = setTimeout(() => setPronto(true), 120); return () => clearTimeout(t); }, []);
  return pronto;
};

const FONDO = 20; // punti di distanza a fine scala
const CX = 170, CY = 168;
const punto = (v, r) => {
  const a = (Math.max(-FONDO, Math.min(FONDO, v)) / FONDO) * 90 * Math.PI / 180;
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)];
};
const arco = (da, a, r) => {
  const [x1, y1] = punto(da, r), [x2, y2] = punto(a, r);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
};

// La lancetta segna la distanza tra le due coalizioni. Dentro la zona chiara nessuno è davvero avanti.
export function Indicatore({ sinistra, destra, margine, verdetto }) {
  const pronto = usePronto();
  const distanza = Math.round((destra.valore - sinistra.valore) * 10) / 10;
  const avanti = distanza >= 0 ? destra : sinistra;
  const tacche = Array.from({ length: FONDO * 2 }, (_, i) => i - FONDO);
  const gradi = Math.max(-1, Math.min(1, distanza / FONDO)) * 90;
  return (
    <div className="tc-indicatore">
      <svg viewBox="0 0 340 196" role="img" aria-label={`${verdetto.testa} ${avanti.nome} ha ${num(Math.abs(distanza))} punti in più. Margine di errore circa ${num(margine)} punti.`}>
        <path className="tc-zona" d={arco(-margine, margine, 156)} />
        {tacche.map((t) => {
          const c = t + 0.5;
          const accesa = distanza >= 0 ? c > 0 && c < distanza : c < 0 && c > distanza;
          return <path key={t} className="tc-col tc-tratto" style={c < 0 ? sinistra.tinte : destra.tinte} d={arco(t + 0.14, t + 0.86, 136)} strokeWidth="20" opacity={accesa ? 1 : Math.abs(c) <= margine ? 0.42 : 0.16} />;
        })}
        <path className="tc-filo" d={arco(-FONDO, FONDO, 118)} />
        <g className="tc-lancetta" style={{ transform: `rotate(${pronto ? gradi : 0}deg)`, transformOrigin: `${CX}px ${CY}px` }}>
          <path d={`M${CX} ${CY - 150}L${CX - 6} ${CY - 108}L${CX + 6} ${CY - 108}Z`} />
          <circle cx={CX} cy={CY - 104} r="4" />
        </g>
        <text className="tc-t1" x={CX} y="116" textAnchor="middle">{verdetto.testa.replace('.', '')}</text>
        <text className="tc-t2" x={CX} y="140" textAnchor="middle">distanza {num(Math.abs(distanza))} {Math.abs(distanza) === 1 ? 'punto' : 'punti'}</text>
        <text className="tc-t3" x={CX} y="158" textAnchor="middle">margine di errore ±{num(margine)}</text>
        <text className="tc-t3" x="34" y="188" textAnchor="middle">+{FONDO}</text>
        <text className="tc-t3" x="306" y="188" textAnchor="middle">+{FONDO}</text>
      </svg>
      <p className="tc-spiega">Finché la lancetta resta sotto l'arco in alto, la distanza è più piccola del margine di errore: nessuno è davvero avanti.</p>
      <div className="tc-sfida">
        {[sinistra, destra].map((c) =>
        <div key={c.nome} className="tc-col" style={c.tinte}>
            <span className="tc-num">{num(c.valore)}<i>%</i></span>
            <b>{c.nome}</b>
            {c.nota && <small>{c.nota}</small>}
            {c.min != null && <small className="tc-forbice">tra {num(c.min)} e {pct(c.max)}</small>}
          </div>
        )}
      </div>
    </div>);
}

const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const ms = (g) => new Date(`${g}T12:00:00Z`).getTime();

// Una linea sola, calcolata tutta con il metodo di oggi. Cerchi vuoti = voto vero; tratteggio = periodo senza sondaggi.
// punti: [{ giorno, tipo: 'voto' | 'stima', sinistra, destra }]
export function Andamento({ punti, sinistra, destra }) {
  const [tutto, setTutto] = useState(true);
  const fine = punti[punti.length - 1];
  const daMs = ms(fine.giorno) - 365 * 864e5;
  const visti = tutto ? punti : punti.filter((p) => ms(p.giorno) >= daMs);
  const voti = visti.filter((p) => p.tipo === 'voto'), stime = visti.filter((p) => p.tipo === 'stima');
  const L = 340, sx = 36, dx = 56, su = 14, H = 226, giu = 42;
  const t0 = ms(visti[0].giorno), t1 = ms(fine.giorno);
  const px = (g) => sx + (ms(g) - t0) / Math.max(1, t1 - t0) * (L - sx - dx);
  const valori = visti.flatMap((p) => [p.sinistra, p.destra]);
  const yMin = Math.floor((Math.min(...valori) - 1) / 5) * 5, yMax = Math.ceil((Math.max(...valori) + 1) / 5) * 5;
  const py = (v) => su + (yMax - v) / Math.max(1, yMax - yMin) * (H - su - giu);
  const griglia = []; for (let v = yMin; v <= yMax; v += yMax - yMin > 20 ? 10 : 5) griglia.push(v);
  const serie = [{ k: 'sinistra', c: sinistra }, { k: 'destra', c: destra }];
  const linea = (l, k) => l.map((p) => `${px(p.giorno).toFixed(1)},${py(p[k]).toFixed(1)}`).join(' ');
  const mese = (g) => `${MESI[+g.slice(5, 7) - 1]} ${g.slice(0, 4)}`;
  const y = serie.map(({ k }) => py(fine[k]));
  if (Math.abs(y[0] - y[1]) < 18) {
    const m = (y[0] + y[1]) / 2, verso = y[0] <= y[1] ? -1 : 1;
    y[0] = m + 9 * verso; y[1] = m - 9 * verso;
  }
  return (
    <>
      <div className="tc-scelta" role="group" aria-label="Periodo del grafico">
        <button type="button" aria-pressed={tutto} onClick={() => setTutto(true)}>Dal 2022</button>
        <button type="button" aria-pressed={!tutto} onClick={() => setTutto(false)}>Ultimo anno</button>
      </div>
      <svg className="tc-andamento" viewBox={`0 0 ${L} ${H}`} role="img" aria-label={`Da ${mese(visti[0].giorno)} a oggi. ${serie.map(({ k, c }) => `${c.nome}: da ${pct(visti[0][k])} a ${pct(fine[k])}`).join('; ')}.`}>
        {griglia.map((v) => <g key={v} className="tc-riga"><line x1={sx} x2={L - dx + 6} y1={py(v)} y2={py(v)} /><text x={sx - 7} y={py(v) + 4} textAnchor="end">{v}%</text></g>)}
        {voti.map((p) => <line key={p.giorno} className="tc-taglio" x1={px(p.giorno)} x2={px(p.giorno)} y1={su} y2={H - giu} />)}
        {serie.map(({ k, c }, i) =>
        <g key={k} className="tc-col" style={c.tinte}>
            {voti.length > 0 && stime.length > 0 && <polyline className="tc-tratto" strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round" opacity=".75" points={linea([...voti, stime[0]], k)} />}
            <polyline className="tc-tratto" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" points={linea(stime, k)} />
            {voti.map((p) => <circle key={p.giorno} className="tc-vuoto" cx={px(p.giorno)} cy={py(p[k])} r="5" />)}
            <circle cx={px(fine.giorno)} cy={py(fine[k])} r="9" className="tc-pieno" opacity=".25" />
            <circle cx={px(fine.giorno)} cy={py(fine[k])} r="4.5" className="tc-pieno" />
            <text className="tc-ora tc-pieno" x={L - dx + 11} y={y[i] + 5}>{num(fine[k])}</text>
          </g>
        )}
        {(tutto && voti.length > 0 ? voti : [visti[0]]).map((p, i) => {
          const [nome, anno] = (p.etichetta || mese(p.giorno)).split(' ');
          const x = i === 0 ? sx : px(p.giorno), dove = i === 0 ? 'start' : 'middle';
          return <text key={p.giorno} className="tc-data" textAnchor={dove}><tspan x={x} y={H - 22}>{nome}</tspan><tspan x={x} y={H - 7}>{anno}</tspan></text>;
        })}
        <text className="tc-data" x={px(fine.giorno)} y={H - 22} textAnchor="end">oggi</text>
      </svg>
      <p className="termo-piccolo">
        {tutto && voti.length > 0 && <>I cerchi vuoti sono il voto vero. Il tratteggio copre il periodo senza sondaggi siciliani. Nel 2022 Pd, M5S e sinistra correvano divisi: qui sono sommati. </>}
        Le stime sono calcolate tutte con lo stesso metodo.
      </p>
    </>);
}

const SIGLE = { "fratelli d'italia": 'FdI', 'sud chiama nord': 'ScN', 'forza italia': 'FI', 'partito democratico': 'Pd', 'movimento 5 stelle': 'M5S', controcorrente: 'CC', lega: 'Lega', 'democrazia cristiana': 'Dc', 'alleanza verdi-sinistra': 'Avs', 'movimento per le autonomie': 'MpA', 'futuro nazionale': 'FN' };

export function Termometri({ liste, scala }) {
  const pronto = usePronto();
  const h = (v) => `${Math.min(100, Math.max(0, v / scala * 100))}%`;
  const tacche = []; for (let v = 0; v <= scala; v += 5) tacche.push(v);
  return (
    <div className="tc-termometri">
      <div className="tc-scala" aria-hidden="true">{tacche.map((t) => <span key={t} style={{ bottom: h(t) }}>{t}%</span>)}</div>
      <ul>
        {liste.map((l) =>
        <li key={l.nome} className="tc-col" style={tinte(l.colore, l.nome)} aria-label={`${l.nome}: stima ${pct(l.stima)}, forbice ${num(l.min)}–${num(l.max)}%`}>
            <b className="tc-val">{num(l.stima)}</b>
            <span className="tc-tubo">
              <i className="tc-banda" style={{ bottom: h(l.min), height: h(l.max - l.min) }} />
              <i className="tc-mercurio" style={{ height: pronto ? h(l.stima) : 0 }} />
            </span>
            <span className="tc-bulbo">{l.logo ? <img src={l.logo} alt="" /> : null}</span>
            <span className="tc-sigla"><span>{SIGLE[l.nome.toLowerCase()] || l.nome}</span><em>{l.nome}</em></span>
            <small>{num(l.min)}–{num(l.max)}</small>
          </li>
        )}
      </ul>
      <p className="tc-nomi">{liste.filter((l) => SIGLE[l.nome.toLowerCase()]).map((l) => `${SIGLE[l.nome.toLowerCase()]} ${l.nome}`).join(' · ')}</p>
    </div>);
}
